import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  classifyStore,
  DATA_PREFIX,
  findStores,
  isServablePath,
  resolveServedRoot,
} from '@spatialdata/cli/catalog';
import { createStoreServer, storesPrefix } from '@spatialdata/cli/server';

export interface Stores {
  /** Origins the tile may fetch from. */
  origins: string[];
  list(): Promise<{ store: string; kind?: string }[]>;
  /** A path under the root, or an http(s) URL on an allowed origin, as a fetchable URL. */
  urlFor(store: string): Promise<string>;
  close(): void;
}

export const DEFAULT_STATE_DIR = join(homedir(), '.spatialdata-mcp');

/** Created once, then shared by every instance. */
async function secret(stateDir: string): Promise<string> {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const path = join(stateDir, 'secret');
  // Written elsewhere and linked into place, so an instance starting at the same moment
  // never reads a half-written one.
  const draft = join(stateDir, `secret.${randomUUID()}`);
  await writeFile(draft, randomBytes(32).toString('hex'), { mode: 0o600 });
  try {
    await link(draft, path);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  } finally {
    await unlink(draft);
  }
  return readFile(path, 'utf8');
}

/**
 * Serves `rootPath` on loopback under an unguessable path, so other pages cannot read it.
 *
 * Port and token depend only on the machine's secret and the root. A host may run several
 * instances at once and take the tile (with its allowed origins) from one and the tool
 * call (with the store URL) from another, so they must all agree. Whichever binds the
 * port serves; the others take over if it goes.
 */
export async function openStores(
  rootPath: string,
  allowedOrigins: string[] = [],
  stateDir: string = DEFAULT_STATE_DIR
): Promise<Stores> {
  const root = await resolveServedRoot(resolve(rootPath));
  const digest = createHmac('sha256', await secret(stateDir))
    .update(join(root.dir, root.only ?? ''))
    .digest();
  const token = digest.subarray(0, 16).toString('hex');
  // Below the ephemeral ranges, so the system does not hand it to something else.
  const port = 20000 + (digest.readUInt16BE(16) % 10000);
  const local = `http://127.0.0.1:${port}`;
  const remote = allowedOrigins.map((origin) => new URL(origin).origin);
  const server = createStoreServer({ root, token, appDir: null, loopbackOnly: true });

  /** Whether the port's owner serves our token, which only the same root and secret give. */
  const heldBySibling = async () => {
    const response = await fetch(`${local}${storesPrefix(token)}probe`, {
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    // The store server sends CORS headers under its own token only.
    return response?.headers.get('access-control-expose-headers')?.includes('ETag') ?? false;
  };

  const listen = () =>
    new Promise<void>((done, fail) => {
      if (server.listening) return done();
      const onError = (error: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        if (error.code !== 'EADDRINUSE') return fail(error);
        heldBySibling().then((sibling) =>
          sibling
            ? done()
            : fail(new Error(`Port ${port} is in use by another program, so no store is served.`))
        );
      };
      const onListening = () => {
        server.off('error', onError);
        done();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  // One attempt at a time: concurrent listen() calls on one server throw.
  let pending: Promise<void> | null = null;
  const ensureServing = () => {
    pending ??= listen().finally(() => {
      pending = null;
    });
    return pending;
  };
  // A taken port is reported by `urlFor`, rather than stopping the server from starting.
  await ensureServing().catch((error: unknown) => console.error(String(error)));
  const takeOver = setInterval(() => void ensureServing().catch(() => {}), 2000);
  takeOver.unref();

  return {
    origins: [local, ...remote],

    async list() {
      const found = await findStores(root);
      return Promise.all(
        found.map(async (store) => {
          const kind = await classifyStore(join(root.dir, ...store.split('/')));
          return { store, ...(kind && { kind }) };
        })
      );
    },

    async urlFor(store) {
      if (/^https?:\/\//i.test(store)) {
        const { origin } = new URL(store);
        if (!remote.includes(origin)) {
          throw new Error(
            `${origin} is not allowed. Restart the server with --allow-origin ${origin}.`
          );
        }
        return store;
      }
      const path = resolve(root.dir, store);
      const rel = relative(root.dir, path);
      const segments = rel.split(sep);
      if (isAbsolute(rel) || !isServablePath(segments, root.only)) {
        throw new Error(`${store} is not a .zarr or .zarr.zip store under ${root.dir}.`);
      }
      if (!(await stat(path).catch(() => null))) throw new Error(`${store} does not exist.`);
      await ensureServing();
      const encoded = segments.map(encodeURIComponent).join('/');
      return `${local}${storesPrefix(token)}${DATA_PREFIX}${encoded}`;
    },

    close() {
      clearInterval(takeOver);
      server.close();
      server.closeAllConnections();
    },
  };
}
