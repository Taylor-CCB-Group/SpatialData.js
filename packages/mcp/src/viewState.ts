/**
 * What the tile last said about the store most recently shown. Kept in a file because the
 * instance that receives the tile's report need not be the one the model asks.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

export const tileState = z.looseObject({
  store_url: z.string(),
  phase: z.enum(['opening', 'open', 'failed']),
});
const record = z.object({ expect: z.string(), state: tileState.optional() });

export function viewStateIn(dir: string) {
  const path = join(dir, 'view.json');
  const read = async () => {
    try {
      return record.parse(JSON.parse(await readFile(path, 'utf8')));
    } catch {
      return undefined;
    }
  };
  const write = async (value: z.infer<typeof record>) => {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}`;
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await rename(temporary, path);
  };

  return {
    expect: (storeUrl: string) => write({ expect: storeUrl }),

    /** Reports from older tiles, still open in the conversation, are dropped. */
    async report(state: z.infer<typeof tileState>) {
      if ((await read())?.expect === state.store_url) {
        await write({ expect: state.store_url, state });
      }
    },

    /** Waits for the tile to finish opening, then briefly for its layers' errors. */
    async settled(timeoutMs: number, settleMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      let current = await read();
      while (current && Date.now() < deadline) {
        if (current.state && current.state.phase !== 'opening') {
          if (current.state.phase === 'open') await sleep(settleMs);
          return (await read())?.state;
        }
        await sleep(200);
        current = await read();
      }
      return current?.state;
    },
  };
}

export type ViewStateStore = ReturnType<typeof viewStateIn>;
