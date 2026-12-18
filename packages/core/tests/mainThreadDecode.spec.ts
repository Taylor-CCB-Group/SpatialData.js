import { tableFromArrays, tableToIPC } from 'apache-arrow';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMainThreadParquetModule, parquetDecode } from '../src/parquetDecode.js';

describe('main-thread parquet decode', () => {
  afterEach(() => {
    globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__ = undefined;
  });

  it('is refused, naming why, where a build turns it off', async () => {
    globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__ = false;
    await expect(getMainThreadParquetModule()).rejects.toThrow(
      /no main-thread parquet decode: it reads parquet in the parquet worker only/
    );
  });

  it('reads on this thread when there is no worker', async () => {
    // Node has no Worker, so every read goes to the module it is given.
    const ipc = tableToIPC(tableFromArrays({ x: Float32Array.from([1, 2, 3]) }));
    const readParquet = vi.fn(() => ({ intoIPCStream: () => ipc }));
    const decode = parquetDecode(async () => ({
      readParquet,
      readSchema: () => ({ intoIPCStream: () => ipc }),
    }));
    const table = await decode.readTable(new Uint8Array(4), ['x']);
    expect(table.numRows).toBe(3);
    expect(readParquet).toHaveBeenCalledWith(expect.any(Uint8Array), { columns: ['x'] });
    // Without readMetadata, footers cannot be read here, as before.
    expect(await decode.canReadFooter()).toBe(false);
  });
});
