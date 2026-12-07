import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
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

/** Serves `rootPath` on a loopback port, under a random token so other pages cannot read it. */
export async function openStores(rootPath: string, allowedOrigins: string[] = []): Promise<Stores> {
  const root = await resolveServedRoot(resolve(rootPath));
  const token = randomBytes(16).toString('hex');
  const server = createStoreServer({ root, token, appDir: null, loopbackOnly: true });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('Store server not bound');
  const local = `http://127.0.0.1:${address.port}`;
  const remote = allowedOrigins.map((origin) => new URL(origin).origin);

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
      const encoded = segments.map(encodeURIComponent).join('/');
      return `${local}${storesPrefix(token)}${DATA_PREFIX}${encoded}`;
    },

    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
