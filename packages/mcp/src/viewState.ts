/**
 * The viewers shown, and what their tiles have said. Kept in a file because the instance
 * that receives a tile's report need not be the one the model asks. It cannot know about
 * tiles the host has thrown away, so "open" means shown and not since reported paused.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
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
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}`;
    await writeFile(temporary, JSON.stringify(value.slice(0, 20)), { mode: 0o600 });
    await rename(temporary, path);
  };
  const live = (entries: Entry[]) => entries.filter((e) => !e.paused);
  /** The viewer from the last show, which a resumed older one does not displace. */
  const latest = (entries: Entry[]) => [...entries].sort((a, b) => b.viewer - a.viewer).at(0);

  return {
    /** Records a new viewer and says which stores stay open and which will pause. */
    async opened(viewer: number, store: string, max: number) {
      const entries = [{ viewer, store, paused: false }, ...(await read())];
      const open = live(entries);
      for (const evicted of open.slice(max)) evicted.paused = true;
      await write(entries);
      return {
        open: open.slice(0, max).map((e) => e.store),
        pausing: open.slice(max).map((e) => e.store),
      };
    },

    async report({ viewer, paused, state }: z.infer<typeof tileReport>) {
      const entries = await read();
      const index = entries.findIndex((e) => e.viewer === viewer);
      if (index < 0) return;
      const found = entries[index];
      const resumed = found.paused && !paused;
      found.paused = paused;
      if (state) found.state = state;
      if (resumed) entries.unshift(...entries.splice(index, 1));
      await write(entries);
    },

    async openStores() {
      return live(await read()).map((e) => e.store);
    },

    /** Waits for the last viewer to finish opening, then briefly for its layers' errors. */
    async settled(timeoutMs: number, settleMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      let current = latest(await read());
      while (current && Date.now() < deadline) {
        if (current.state && current.state.phase !== 'opening') {
          if (current.state.phase === 'open') await sleep(settleMs);
          return latest(await read());
        }
        await sleep(200);
        current = latest(await read());
      }
      return current;
    },
  };
}

export type ViewStateStore = ReturnType<typeof viewStateIn>;
