import type * as zarr from 'zarrita';

/** What a points element's tiled reads have cost since the last reset. */
export interface PointsReadStatsSnapshot {
  /** Store reads of array data (whole chunks and byte ranges), not metadata documents. */
  requests: number;
  /** Bytes those reads returned: what crossed the network. */
  bytes: number;
  /** Region reads served. */
  loads: number;
  /** Rows decoded and filtered for those reads. */
  rowsRead: number;
  /** Points those reads returned. */
  pointsReturned: number;
  /** Decoded chunks the element holds now, when it keeps a chunk cache. */
  cacheBytes: number;
}

const ZERO: PointsReadStatsSnapshot = {
  requests: 0,
  bytes: 0,
  loads: 0,
  rowsRead: 0,
  pointsReturned: 0,
  cacheBytes: 0,
};

/**
 * Counters for one points element's tiled reads, for a readout that compares layouts.
 * Listeners are told at most once per microtask, and the snapshot keeps its identity
 * between changes, so it suits `useSyncExternalStore`.
 *
 * @experimental
 */
export class PointsReadStats {
  private current: PointsReadStatsSnapshot = ZERO;
  private readonly listeners = new Set<() => void>();
  private pending = false;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): PointsReadStatsSnapshot => this.current;

  reset(cacheBytes = this.current.cacheBytes): void {
    this.update({ ...ZERO, cacheBytes });
  }

  recordRequest(bytes: number): void {
    this.update({
      ...this.current,
      requests: this.current.requests + 1,
      bytes: this.current.bytes + bytes,
    });
  }

  recordLoad(rowsRead: number, pointsReturned: number, cacheBytes: number): void {
    this.update({
      ...this.current,
      loads: this.current.loads + 1,
      rowsRead: this.current.rowsRead + rowsRead,
      pointsReturned: this.current.pointsReturned + pointsReturned,
      cacheBytes,
    });
  }

  private update(next: PointsReadStatsSnapshot): void {
    this.current = next;
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      for (const listener of this.listeners) listener();
    });
  }
}

// Metadata may be answered from consolidated metadata above the network, so it isn't counted.
const METADATA = /(^|\/)(zarr\.json|\.zarray|\.zgroup|\.zattrs|\.zmetadata)$/;

/** `store`, with every array-data read it serves counted into `stats`. */
export function countingStore(store: zarr.Readable, stats: PointsReadStats): zarr.Readable {
  const record = (key: string, bytes: Uint8Array | undefined) => {
    if (!METADATA.test(key)) stats.recordRequest(bytes?.byteLength ?? 0);
  };
  const counted: zarr.Readable = {
    async get(key, options) {
      const bytes = await store.get(key, options);
      record(key, bytes);
      return bytes;
    },
  };
  const getRange = store.getRange?.bind(store);
  if (getRange) {
    counted.getRange = async (key, range, options) => {
      const bytes = await getRange(key, range, options);
      record(key, bytes);
      return bytes;
    };
  }
  return counted;
}
