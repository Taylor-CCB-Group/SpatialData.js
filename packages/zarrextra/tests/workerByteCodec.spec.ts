import type { WorkerLike } from '@fideus-labs/worker-pool';
import { gzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setChunkDecodeBackend } from '../src/chunkDecode';
import { handleDecodeBytes, isDecodeBytesRequest } from '../src/workers/byteCodecProtocol';
import { workerByteCodec } from '../src/workers/workerByteCodec';

/** A stand-in codec worker that answers decode requests on this thread, as the real one does. */
class InThreadCodecWorker implements WorkerLike {
  private listeners = new Set<(event: { data: unknown }) => void>();
  received: unknown[] = [];
  postMessage(message: unknown) {
    this.received.push(message);
    if (!isDecodeBytesRequest(message)) return;
    void handleDecodeBytes(message).then((reply) => {
      for (const listener of this.listeners) listener({ data: reply });
    });
  }
  terminate() {}
  addEventListener(type: string, listener: (event: { data: unknown }) => void) {
    if (type === 'message') this.listeners.add(listener);
  }
  removeEventListener(type: string, listener: (event: { data: unknown }) => void) {
    if (type === 'message') this.listeners.delete(listener);
  }
}

function poolWith(worker: WorkerLike) {
  return {
    runTasks: vi.fn(
      (tasks: Array<(slot: WorkerLike | null) => Promise<{ result: Uint8Array }>>) => ({
        runId: 0,
        promise: Promise.all(tasks.map(async (task) => (await task(worker)).result)),
      })
    ),
  };
}

describe('workerByteCodec', () => {
  afterEach(() => setChunkDecodeBackend({ kind: 'main' }));

  it('decodes in the codec worker and leaves the caller its bytes', async () => {
    const worker = new InThreadCodecWorker();
    const pool = poolWith(worker);
    // @ts-expect-error A pool that only runs tasks: all the byte codec uses.
    setChunkDecodeBackend({ kind: 'fizarrita', pool });

    const plain = new TextEncoder().encode('points-zarr column names '.repeat(20));
    const compressed = gzipSync(plain);
    const before = compressed.slice();

    const decoded = await workerByteCodec('gzip').fromConfig({ level: 1 }).decode(compressed);

    expect(new TextDecoder().decode(decoded)).toBe(new TextDecoder().decode(plain));
    expect(compressed).toEqual(before);
    expect(worker.received).toHaveLength(1);
  });

  it('reports the codec worker error', async () => {
    // @ts-expect-error A pool that only runs tasks: all the byte codec uses.
    setChunkDecodeBackend({ kind: 'fizarrita', pool: poolWith(new InThreadCodecWorker()) });
    await expect(
      workerByteCodec('no-such-codec').fromConfig().decode(new Uint8Array(4))
    ).rejects.toThrow('No codec "no-such-codec" in the codec worker');
  });

  it('refuses to decode when no worker pool is running', async () => {
    await expect(workerByteCodec('zstd').fromConfig().decode(new Uint8Array(4))).rejects.toThrow(
      'Cannot decode zstd: this build has it only in the codec worker'
    );
  });

  it('cannot encode', () => {
    expect(() => workerByteCodec('zstd').fromConfig().encode()).toThrow('cannot encode zstd');
  });
});
