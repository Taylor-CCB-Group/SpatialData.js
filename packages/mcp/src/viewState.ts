/**
 * The viewers shown, and what their tiles have said. Kept in a file because the instance
 * that receives a tile's report need not be the one the model asks. It cannot know about
 * tiles the host has thrown away, so "open" means shown and not since reported paused.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

export const tileState = z.looseObject({
  store_url: z.string(),
  phase: z.enum(['opening', 'open', 'failed']),
});
export const tileReport = z.object({
  viewer: z.number(),
  paused: z.boolean(),
  state: tileState.optional(),
});
const entry = z.object({
  viewer: z.number(),
  store: z.string(),
  paused: z.boolean(),
  state: tileState.optional(),
});
/** Most recently shown or resumed first. */
const registry = z.array(entry);
type Entry = z.infer<typeof entry>;

export function viewStateIn(dir: string) {
  const path = join(dir, 'viewers.json');
  const read = async (): Promise<Entry[]> => {
    try {
      return registry.parse(JSON.parse(await readFile(path, 'utf8')));
    } catch {
      return [];
    }
  };
  const write = async (value: Entry[]) => {
    const temporary = `${path}.${randomUUID()}`;
    await writeFile(temporary, JSON.stringify(value.slice(0, 20)), { mode: 0o600 });
    await rename(temporary, path);
  };
  /**
   * One read-and-write at a time, across instances: reports arrive concurrently. A lock
   * older than a few seconds was left by an instance that died holding it.
   */
  const locked = async <T>(change: () => Promise<T>): Promise<T> => {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const lock = `${path}.lock`;
    for (;;) {
      try {
        await mkdir(lock);
        break;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
        const age = await stat(lock).then(
          (s) => Date.now() - s.mtimeMs,
          () => 0
        );
        if (age > 5000) await rm(lock, { recursive: true, force: true });
        else await sleep(20);
      }
    }
    try {
      return await change();
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  };
  const live = (entries: Entry[]) => entries.filter((e) => !e.paused);
  /** The viewer from the last show, which a resumed older one does not displace. */
  const latest = (entries: Entry[]) => [...entries].sort((a, b) => b.viewer - a.viewer).at(0);

  return {
    /** Records a new viewer and says which stores stay open and which will pause. */
    opened(viewer: number, store: string, max: number) {
      return locked(async () => {
        const entries = [{ viewer, store, paused: false }, ...(await read())];
        const open = live(entries);
        for (const evicted of open.slice(max)) evicted.paused = true;
        await write(entries);
        return {
          open: open.slice(0, max).map((e) => e.store),
          pausing: open.slice(max).map((e) => e.store),
        };
      });
    },

    report({ viewer, paused, state }: z.infer<typeof tileReport>) {
      return locked(async () => {
        const entries = await read();
        const index = entries.findIndex((e) => e.viewer === viewer);
        if (index < 0) return;
        const found = entries[index];
        const resumed = found.paused && !paused;
        found.paused = paused;
        if (state) found.state = state;
        if (resumed) entries.unshift(...entries.splice(index, 1));
        await write(entries);
      });
    },

    async openStores() {
      return live(await read()).map((e) => e.store);
    },

    /** Waits for the last viewer to finish opening, then briefly for its layers' errors. */
    async settled(timeoutMs: number, settleMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      let settledViewer: number | undefined;
      let current = latest(await read());
      while (current && Date.now() < deadline) {
        if (current.state && current.state.phase !== 'opening') {
          // Another show during the pause starts the wait again.
          if (current.state.phase === 'failed' || current.viewer === settledViewer) break;
          settledViewer = current.viewer;
          await sleep(settleMs);
        } else {
          await sleep(200);
        }
        current = latest(await read());
      }
      return current;
    },
  };
}

export type ViewStateStore = ReturnType<typeof viewStateIn>;
