import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileSystemStore } from '@zarrita/storage';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PointsElement } from '../../packages/core/src/models/index.js';
import { readZarr } from '../../packages/core/src/store/index.js';

/**
 * The RFC 3 reader against a store written by the RFC's own experimental writer
 * (LucaMarconato/spatialdata#13, pinned in `python/rfc3/`). Three
 * elements hold the same 6,000 points: `tm` (tile-major only), `fm` (with the
 * feature-major table) and `pair` (feature-major plus `experimental.feature_tiles`).
 * Answers come from the input points; reads are observed at the store.
 */

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = join(projectRoot, 'test-fixtures/rfc3-points');

function ensureFixture() {
  if (existsSync(join(fixture, 'expected.json'))) return;
  execSync(
    `uv run --directory python/rfc3 generate_fixture.py --output-dir ${JSON.stringify(fixture)}`,
    { cwd: projectRoot, stdio: 'inherit' }
  );
}

interface Expected {
  genes: string[];
  counts: number[];
  bbox: [number, number, number, number];
  in_bbox_by_gene: number[];
  in_bbox: number;
  n: number;
}

type AbsolutePath = `/${string}`;
type RangeQuery = { offset: number; length: number } | { suffixLength: number };

class CountingStore {
  readonly reads: { key: string; bytes: number }[] = [];
  private readonly inner = new FileSystemStore(join(fixture, 'store.zarr'));

  async get(key: AbsolutePath) {
    const bytes = await this.inner.get(key);
    this.reads.push({ key, bytes: bytes?.byteLength ?? 0 });
    return bytes;
  }

  async getRange(key: AbsolutePath, range: RangeQuery) {
    const bytes = await this.inner.getRange(key, range);
    this.reads.push({ key, bytes: bytes?.byteLength ?? 0 });
    return bytes;
  }

  /** Bytes of per-point columns read, not of offsets, names or metadata. */
  pointBytes() {
    return this.reads
      .filter((r) => /\/points\/column_\d+\/(codes\/)?c\//.test(r.key))
      .reduce((n, r) => n + r.bytes, 0);
  }

  reset() {
    this.reads.length = 0;
  }
}

let minX: number;
let minY: number;
let maxX: number;
let maxY: number;
let bbox: { minX: number; minY: number; maxX: number; maxY: number };
const UNLIMITED = Number.POSITIVE_INFINITY;

let expected: Expected;
let store: CountingStore;
let elements: Record<'tm' | 'fm' | 'pair', PointsElement>;

beforeAll(() => {
  ensureFixture();
  expected = JSON.parse(readFileSync(join(fixture, 'expected.json'), 'utf8'));
  [minX, minY, maxX, maxY] = expected.bbox;
  bbox = { minX, minY, maxX, maxY };
}, 600_000);

beforeEach(async () => {
  store = new CountingStore();
  const sdata = await readZarr(store);
  const get = (key: string) => {
    const element = sdata.points?.[key];
    if (!element) throw new Error(`fixture has no points/${key}`);
    return element;
  };
  elements = { tm: get('tm'), fm: get('fm'), pair: get('pair') };
  store.reset();
});

describe.each(['tm', 'fm', 'pair'] as const)('RFC 3 element %s', (name) => {
  it('opens as a spatial index and lists its features', async () => {
    const element = elements[name];
    expect(element.storage).toBe('spatial-index');
    const metadata = await element.getPointsTilingMetadata();
    expect(metadata).toMatchObject({
      kind: 'points-zarr',
      version: '0.1.0-draft+zarr',
      featureKey: 'gene',
      totalRows: expected.n,
    });
    const catalog = await element.listFeatures();
    expect(catalog?.entries.map((e) => e.name)).toEqual(expected.genes);
    // counts exist only through the feature-major table
    const counts = catalog?.entries.map((e) => e.count);
    expect(counts).toEqual(name === 'tm' ? expected.genes.map(() => undefined) : expected.counts);
  });

  it('returns every point in a region at level 0', async () => {
    const result = await elements[name].loadPointsZarrInBounds({
      bounds: bbox,
      pointBudget: UNLIMITED,
    });
    expect(result.levels).toEqual([0]);
    expect(result.pointCount).toBe(expected.in_bbox);
  });

  it('returns exactly the selected features in a region', async () => {
    const result = await elements[name].loadPointsZarrInBounds({
      bounds: bbox,
      featureCodes: [0, 2],
      pointBudget: UNLIMITED,
    });
    expect(result.levels).toEqual([0, 0]);
    expect(result.pointCount).toBe(expected.in_bbox_by_gene[0] + expected.in_bbox_by_gene[2]);
    expect(new Set(result.featureCodes)).toEqual(new Set([0, 2]));
    const [xs, ys] = result.data;
    for (let i = 0; i < result.pointCount; i++) {
      expect(xs[i] >= minX && xs[i] < maxX && ys[i] >= minY && ys[i] < maxY).toBe(true);
    }
  });

  it('reads a coarser level when the budget is small', async () => {
    const whole = { minX: 0, minY: 0, maxX: 1000, maxY: 600 };
    const result = await elements[name].loadPointsZarrInBounds({
      bounds: whole,
      pointBudget: 400,
    });
    expect(result.levels[0]).toBeGreaterThan(0);
    expect(result.pointCount).toBeLessThan(expected.n / 4);
    expect(result.pointCount).toBeGreaterThan(0);
  });
});

describe('reading one feature in one region', () => {
  const read = (name: 'fm' | 'pair', feature: number) =>
    elements[name].loadPointsZarrInBounds({
      bounds: bbox,
      featureCodes: [feature],
      pointBudget: UNLIMITED,
    });

  it('reads fewer rows with the feature-tile index than either RFC table', async () => {
    // without the index, a common gene is read from the tile-major rows in view
    // (fewer than the whole gene) and filtered
    const fm = await read('fm', 0);
    const fmBytes = store.pointBytes();
    store.reset();
    const pair = await read('pair', 0);
    const pairBytes = store.pointBytes();
    expect(pair.pointCount).toBe(fm.pointCount);
    expect(fm.rowsRead).toBeLessThan(expected.counts[0]);
    expect(pair.rowsRead).toBeLessThan(fm.rowsRead);
    expect(pairBytes).toBeLessThan(fmBytes);
  });

  it('reads little of a feature that is absent from the region', async () => {
    // Delta lives in one corner, outside the region; only the coarse bands' large tiles
    // reach both
    const pair = await read('pair', 3);
    const pairBytes = store.pointBytes();
    store.reset();
    const fm = await read('fm', 3);
    expect(pair.pointCount).toBe(0);
    expect(fm.pointCount).toBe(0);
    expect(fm.rowsRead).toBe(expected.counts[3]);
    expect(pair.rowsRead).toBeLessThan(expected.counts[3] / 4);
    expect(pairBytes).toBeLessThan(store.pointBytes());
  });

  it('reads a block smaller than an index chunk without the index', async () => {
    // Delta's coarse-band blocks are each smaller than one chunk of the index
    const result = await elements.pair.loadPointsZarrInBounds({
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 600 },
      featureCodes: [3],
      pointBudget: 50,
    });
    expect(result.levels[0]).toBeGreaterThan(0);
    const indexReads = store.reads.filter((r) => /feature_tiles\/\d+\/(tile|count)\/c/.test(r.key));
    expect(indexReads).toEqual([]);
    expect(result.rowsRead).toBeGreaterThan(0);
  });
});

describe('read stats', () => {
  it('counts what the element read from the store, and resets', async () => {
    const element = elements.pair;
    const result = await element.loadPointsZarrInBounds({
      bounds: bbox,
      featureCodes: [1],
      pointBudget: UNLIMITED,
    });
    const stats = element.readStats.snapshot();
    expect(stats.loads).toBe(1);
    expect(stats.rowsRead).toBe(result.rowsRead);
    expect(stats.pointsReturned).toBe(result.pointCount);
    const data = store.reads.filter((r) => !/(zarr\.json|\.zattrs|\.zgroup|\.zarray)$/.test(r.key));
    expect(stats.requests).toBe(data.length);
    expect(stats.bytes).toBe(data.reduce((n, r) => n + r.bytes, 0));
    element.readStats.reset();
    expect(element.readStats.snapshot()).toMatchObject({ requests: 0, bytes: 0, loads: 0 });
  });
});
