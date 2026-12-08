import { type ChunkCache, type GetWorkerOptions, getWorker } from '@fideus-labs/fizarrita';
import { WorkerPool } from '@fideus-labs/worker-pool';
import { setChunkDecodeBackend, setFizarritaGetWorker } from '../chunkDecode';

export type { ChunkCache } from '@fideus-labs/fizarrita';

export type EnableWorkerChunkDecodeOptions = {
  /** Decode workers in the pool. Defaults to {@link defaultWorkerCount}. */
  workers?: number;
  workerUrl?: string | URL;
  useSharedArrayBuffer?: boolean;
  cache?: ChunkCache;
};

export type WorkerUrlFactory = () => string | URL;

/**
 * Decode workers when none are asked for: all but two cores, from 2 to 8.
 *
 * Two cores are left for the main thread and the browser's own work. The ceiling
 * is there because a page rarely has more chunk requests in flight than that (six
 * HTTP/1.1 connections per origin, more over HTTP/2), and each worker holds its
 * own codec instances.
 */
export function defaultWorkerCount(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  if (!cores) {
    return 4;
  }
  return Math.max(2, Math.min(cores - 2, 8));
}

setFizarritaGetWorker(getWorker);

export function createWorkerChunkDecodeControls(defaultWorkerUrl: WorkerUrlFactory) {
  let activePool: WorkerPool | undefined;

  /** Enable fizarrita worker-pool chunk decode for all subsequent getZarrChunk reads. */
  function enableWorkerChunkDecode(options: EnableWorkerChunkDecodeOptions = {}) {
    const workers = options.workers ?? defaultWorkerCount();
    if (!Number.isInteger(workers) || workers < 1) {
      throw new RangeError(`workers must be a positive integer, not ${workers}`);
    }
    if (activePool) {
      disableWorkerChunkDecode();
    }

    const pool = new WorkerPool(workers);
    activePool = pool;

    const workerUrl = options.workerUrl ?? defaultWorkerUrl();
    setChunkDecodeBackend({
      kind: 'fizarrita',
      pool,
      options: {
        workerUrl,
        useSharedArrayBuffer: options.useSharedArrayBuffer,
        cache: options.cache,
      },
    });

    return pool;
  }

  /** Terminate worker pool and restore main-thread zarr.get chunk decode. */
  function disableWorkerChunkDecode() {
    if (activePool) {
      activePool.terminateWorkers();
      activePool = undefined;
    }
    setChunkDecodeBackend({ kind: 'main' });
  }

  return {
    enableWorkerChunkDecode,
    disableWorkerChunkDecode,
  };
}

export type { GetWorkerOptions };
