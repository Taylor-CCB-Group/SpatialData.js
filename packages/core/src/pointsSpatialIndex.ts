/**
 * Reader for points elements with the spatial index of SpatialData RFC 3 (tiled and
 * multiscale points, https://spatialdata-spec.scverse.org/rfcs/0003-tiled-points.html),
 * Zarr format (`0.1.0-draft+zarr`), as LucaMarconato/spatialdata#13 writes it.
 *
 * Experimental: the RFC is a draft. Also reads `experimental.feature_tiles`, our
 * per-feature tile index (`spatialdata_js_util.rfc3_feature_tiles`), when present.
 *
 * - `spatial/`: every point once, in disjoint bands by priority, coarsest band first;
 *   band l sorted by tile of level l's grid, then priority. Level l is bands L..l.
 * - `feature/` (optional): the same rows by feature, then priority. A feature at level
 *   l is one row range over the whole element.
 * - `experimental.feature_tiles/` (optional): each (feature, band) block re-sorted by
 *   tile, with each feature's occupied tiles and row counts, so a feature can be read
 *   in one region.
 */
import { type ChunkCache, getZarrChunk } from 'zarrextra';
import * as zarr from 'zarrita';
import { z } from 'zod';
import { ByteLruCache } from './memory/byteLruCache.js';
import type {
  PointsFeatureCatalog,
  PointsZarrTilingMetadata,
  SpatialBounds,
} from './pointsTiling.js';
import type { PointsZarrInBoundsOptions, PointsZarrInBoundsResult } from './pointsZarr.js';

/** `spatial_index.version` values this reader understands. */
export const SPATIAL_INDEX_SUPPORTED_VERSIONS: readonly string[] = ['0.1.0-draft+zarr'];

const FEATURE_TILES_GROUP = 'experimental.feature_tiles';

const levelSchema = z.object({
  origin: z.array(z.number()).min(2),
  tile_size: z.array(z.number().positive()).min(2),
  grid_shape: z.array(z.number().int().positive()).min(2),
  P: z.number().positive().max(1),
});

const spatialIndexSchema = z.looseObject({
  version: z.string(),
  axes: z.array(z.string()).min(2),
  feature_key: z.string().optional(),
  levels: z.array(levelSchema).min(1),
});

const attrsSchema = z.looseObject({
  spatialdata_attrs: z.looseObject({ feature_key: z.string() }),
  spatial_index: spatialIndexSchema,
});

const featureTilesAttrsSchema = z.looseObject({
  version: z.string(),
  grid_levels: z.array(z.number().int().nonnegative()),
});

const smallArraySchema = z.looseObject({
  shape: z.tuple([z.number().int().nonnegative()]),
  data_type: z.union([
    z.string(),
    z.object({
      name: z.literal('fixed_length_utf32'),
      configuration: z.object({ length_bytes: z.number().int().positive() }),
    }),
  ]),
  chunk_grid: z.object({
    configuration: z.object({ chunk_shape: z.tuple([z.number().int().positive()]) }),
  }),
  codecs: z.array(
    z.object({ name: z.string(), configuration: z.record(z.string(), z.unknown()).optional() })
  ),
  fill_value: z.unknown().optional(),
});

/** Whether a points element's attrs carry an RFC 3 spatial index (points, not shapes). */
export function isSpatialIndexPointsAttrs(attrs: unknown): boolean {
  if (typeof attrs !== 'object' || attrs === null || !('spatial_index' in attrs)) return false;
  return spatialIndexSchema.safeParse(attrs.spatial_index).success;
}

interface Level {
  index: number;
  /** Fraction of points in the level: those with priority < P. */
  P: number;
  originX: number;
  originY: number;
  tileX: number;
  tileY: number;
  nx: number;
  ny: number;
}

type Table = 'spatial' | 'feature';

interface RowRange {
  table: Table;
  lo: number;
  hi: number;
  /** Set for feature-major reads: every row is this feature. */
  feature?: number;
  /** Set for tile-major reads: every row is in this band. */
  band?: number;
}

/** One feature's tiles in one band, for range sums. */
interface FeatureTiles {
  tiles: Float64Array;
  /** `cum[i]` = rows of the feature in tiles `[0, i)`. */
  cum: Float64Array;
}

interface FeatureTilesEntry {
  readonly promise: Promise<FeatureTiles>;
  bytes: number;
}

const abortError = () => new DOMException('The read was aborted', 'AbortError');

function throwIfAborted(signal: AbortSignal | undefined) {
  if (signal?.aborted) throw abortError();
}

function memo<K, V>(cache: Map<K, Promise<V>>, key: K, make: () => Promise<V>): Promise<V> {
  const cached = cache.get(key);
  if (cached) return cached;
  const promise = make();
  cache.set(key, promise);
  promise.catch(() => {
    if (cache.get(key) === promise) cache.delete(key);
  });
  return promise;
}

function lowerBound(values: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function boundsArea(bounds: SpatialBounds): number {
  return Math.max(0, bounds.maxX - bounds.minX) * Math.max(0, bounds.maxY - bounds.minY);
}

/** Join ascending ranges of one table and one tag when no whole chunk lies between them. */
function mergeRanges(ranges: readonly RowRange[], chunkRows: number): RowRange[] {
  const chunk = (row: number) => Math.floor(row / chunkRows);
  const out: RowRange[] = [];
  for (const range of ranges) {
    const last = out[out.length - 1];
    if (
      last &&
      last.table === range.table &&
      last.feature === range.feature &&
      last.band === range.band &&
      range.lo >= last.lo &&
      chunk(range.lo) <= chunk(last.hi - 1) + 1
    ) {
      last.hi = Math.max(last.hi, range.hi);
    } else {
      out.push({ ...range });
    }
  }
  return out;
}

/** Bytes as a typed array of `dataType`, little-endian. */
function typedFromBytes(bytes: Uint8Array, dataType: string): Float64Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = { int32: 4, uint32: 4, int64: 8, uint64: 8, int16: 2, uint16: 2 }[dataType];
  if (width === undefined) throw new Error(`unsupported small-array dtype ${dataType}`);
  const n = bytes.byteLength / width;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const at = i * width;
    switch (dataType) {
      case 'int32':
        out[i] = view.getInt32(at, true);
        break;
      case 'uint32':
        out[i] = view.getUint32(at, true);
        break;
      case 'int64':
        out[i] = Number(view.getBigInt64(at, true));
        break;
      case 'uint64':
        out[i] = Number(view.getBigUint64(at, true));
        break;
      case 'int16':
        out[i] = view.getInt16(at, true);
        break;
      default:
        out[i] = view.getUint16(at, true);
    }
  }
  return out;
}

function stringsFromUtf32(bytes: Uint8Array, lengthBytes: number): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: string[] = [];
  for (let at = 0; at + lengthBytes <= bytes.byteLength; at += lengthBytes) {
    let s = '';
    for (let i = 0; i < lengthBytes; i += 4) {
      const cp = view.getUint32(at + i, true);
      if (cp === 0) break;
      s += String.fromCodePoint(cp);
    }
    out.push(s);
  }
  return out;
}

/**
 * An opened RFC 3 points element. Holds its own index caches.
 *
 * @experimental Reads a draft format; its API may change with the RFC.
 */
export class PointsSpatialIndexSource {
  readonly elementPath: string;
  readonly version: string;
  readonly axisNames: string[];
  readonly dims: 2 | 3;
  readonly featureKey: string;
  /** Whether the element has RFC 3's feature-major table. */
  readonly hasFeatureTable: boolean;
  readonly totalRows: number;
  readonly bounds: SpatialBounds;
  private readonly levels: readonly Level[];
  private readonly L: number;
  private readonly store: zarr.Readable;
  private readonly root: zarr.Location<zarr.Readable>;
  private readonly chunkCache?: ChunkCache;
  private readonly arrays = new Map<string, Promise<zarr.Array<zarr.DataType, zarr.Readable>>>();
  private readonly small = new Map<string, Promise<Float64Array | string[]>>();
  private readonly tileOffsetsCache = new Map<number, Promise<Float64Array>>();
  private readonly featureTilesCache: ByteLruCache<FeatureTilesEntry>;
  private readonly columnMaps = new Map<Table, Map<string, string>>();
  private featureNames: readonly string[] = [];
  /** Grid level of each band of `experimental.feature_tiles`, when present. */
  private featureTileGrids?: readonly number[];

  private constructor(
    store: zarr.Readable,
    elementPath: string,
    attrs: z.infer<typeof attrsSchema>,
    chunkCache: ChunkCache | undefined,
    featureTilesCacheBytes: number,
    totalRows: number
  ) {
    const index = attrs.spatial_index;
    this.store = store;
    this.root = zarr.root(store).resolve(elementPath);
    this.chunkCache = chunkCache;
    this.featureTilesCache = new ByteLruCache({
      maxBytes: featureTilesCacheBytes,
      sizeOf: (entry) => entry.bytes,
    });
    this.elementPath = elementPath;
    this.version = index.version;
    this.axisNames = index.axes;
    this.dims = index.axes.length >= 3 ? 3 : 2;
    this.featureKey = attrs.spatialdata_attrs.feature_key;
    this.hasFeatureTable = index.feature_key !== undefined;
    this.totalRows = totalRows;
    this.levels = index.levels.map((level, i) => ({
      index: i,
      P: level.P,
      originX: level.origin[0],
      originY: level.origin[1],
      tileX: level.tile_size[0],
      tileY: level.tile_size[1],
      nx: level.grid_shape[0],
      ny: level.grid_shape[1],
    }));
    this.L = this.levels.length - 1;
    const g = this.levels[0];
    this.bounds = {
      minX: g.originX,
      minY: g.originY,
      maxX: g.originX + g.nx * g.tileX,
      maxY: g.originY + g.ny * g.tileY,
    };
  }

  /**
   * Open the element at `elementPath`. Reads the tables' column names, the feature
   * names, the coarsest band's tile offsets and, when present, the feature-tile
   * index's metadata.
   */
  static async open(
    store: zarr.Readable,
    elementPath: string,
    rawAttrs: unknown,
    options?: { chunkCache?: ChunkCache; featureTilesCacheBytes?: number }
  ): Promise<PointsSpatialIndexSource> {
    const parsed = attrsSchema.safeParse(rawAttrs);
    if (!parsed.success) {
      throw new Error(
        `points element '${elementPath}' has an invalid spatial_index: ${parsed.error.message}`
      );
    }
    const index = parsed.data.spatial_index;
    if (!SPATIAL_INDEX_SUPPORTED_VERSIONS.includes(index.version)) {
      throw new Error(
        `points element '${elementPath}' has spatial_index ${index.version}; this reader supports ${SPATIAL_INDEX_SUPPORTED_VERSIONS.join(', ')}`
      );
    }
    for (const level of index.levels) {
      if (level.grid_shape.slice(2).some((n) => n !== 1)) {
        throw new Error(`points element '${elementPath}' is tiled along z; not supported`);
      }
    }
    const root = zarr.root(store).resolve(elementPath);
    const dfAttrs = (await zarr.open(root.resolve('spatial/points'), { kind: 'group' })).attrs;
    const shape = z.object({ 'df:shape': z.tuple([z.number(), z.number()]) }).parse(dfAttrs);
    const source = new PointsSpatialIndexSource(
      store,
      elementPath,
      parsed.data,
      options?.chunkCache,
      options?.featureTilesCacheBytes ?? 64 * 1024 * 1024,
      shape['df:shape'][0]
    );
    await source.loadColumns('spatial');
    if (source.hasFeatureTable) await source.loadColumns('feature');
    const featurePath = source.columnMaps.get('spatial')?.get(source.featureKey);
    if (!featurePath) {
      throw new Error(`points element '${elementPath}' has no '${source.featureKey}' column`);
    }
    source.featureNames = await source.readStrings(`${featurePath}/enum_values`);
    try {
      const group = await zarr.open(root.resolve(FEATURE_TILES_GROUP), { kind: 'group' });
      const extension = featureTilesAttrsSchema.safeParse(group.attrs);
      if (extension.success && extension.data.grid_levels.length === source.levels.length) {
        source.featureTileGrids = extension.data.grid_levels;
      }
    } catch {
      // absent: the RFC's own layout
    }
    return source;
  }

  /** Feature names; a point's feature code indexes this. */
  get features(): readonly string[] {
    return this.featureNames;
  }

  /** Whether reads of selected features can be limited to a region. */
  get hasFeatureTiles(): boolean {
    return this.featureTileGrids !== undefined;
  }

  get tilingMetadata(): PointsZarrTilingMetadata {
    return {
      kind: 'points-zarr',
      elementPath: this.elementPath,
      version: this.version,
      axisNames: this.axisNames,
      featureKey: this.featureKey,
      totalRows: this.totalRows,
      levelCount: this.levels.length,
      finestTileSize: Math.min(this.levels[0].tileX, this.levels[0].tileY),
      bounds: this.bounds,
    };
  }

  /** The feature catalog; counts only when the element has a feature-major table. */
  async featureCatalog(): Promise<PointsFeatureCatalog> {
    const counts = await this.featureCounts(0);
    return {
      featureKey: this.featureKey,
      entries: this.features.map((name, code) => ({ code, name, count: counts?.[code] })),
    };
  }

  /** Points per feature in a level, from the feature index; undefined without one. */
  async featureCounts(level = 0): Promise<Float64Array | undefined> {
    if (!this.hasFeatureTable) return undefined;
    const F = await this.featureOffsets(0);
    const end = level === 0 ? F.subarray(1) : await this.featureOffsets(level);
    return end.map((e, f) => e - F[f]);
  }

  /**
   * The points in `bounds` at the finest level whose expected count fits the budget.
   * Selected features each pick a level (smallest first, each taking an equal share of
   * what is left) and are read from whichever table reads fewer rows: their tiles in
   * the feature-major table when the feature-tile index exists, else the whole
   * feature, else the tile-major rows in view filtered to them (RFC 3, "Reading").
   */
  async loadInBounds(options: PointsZarrInBoundsOptions): Promise<PointsZarrInBoundsResult> {
    const { bounds, signal } = options;
    const area = boundsArea(options.levelBounds ?? bounds);
    const selection = options.featureCodes?.filter(
      (code) => Number.isInteger(code) && code >= 0 && code < this.features.length
    );
    let ranges: RowRange[];
    let levels: number[];
    let keep: ((code: number, band: number | undefined) => boolean) | undefined;

    if (!selection) {
      const level = await this.chooseAllFeaturesLevel(area, options.pointBudget);
      levels = [level];
      ranges = await this.tileRanges(level, bounds);
    } else if (selection.length === 0) {
      levels = [];
      ranges = [];
    } else if (!this.hasFeatureTable) {
      // RFC 3 without a feature index: no per-feature counts, so plan as for every
      // feature and filter what is read
      const level = await this.chooseAllFeaturesLevel(area, options.pointBudget);
      levels = selection.map(() => level);
      ranges = await this.tileRanges(level, bounds);
      const wanted = new Set(selection);
      keep = (code) => wanted.has(code);
    } else {
      levels = await this.chooseFeatureLevels(selection, area, options.pointBudget);
      throwIfAborted(signal);
      const finest = Math.min(...levels);
      const featureRanges: RowRange[] = [];
      for (const [i, feature] of selection.entries()) {
        featureRanges.push(...(await this.featureRanges(feature, levels[i], bounds)));
      }
      const tileRanges = await this.tileRanges(finest, bounds);
      const rows = (list: RowRange[]) => list.reduce((n, r) => n + r.hi - r.lo, 0);
      if (!this.hasFeatureTiles && rows(tileRanges) < rows(featureRanges)) {
        ranges = tileRanges;
        const levelOf = new Map(selection.map((feature, i) => [feature, levels[i]]));
        keep = (code, band) => {
          const level = levelOf.get(code);
          return level !== undefined && band !== undefined && band >= level;
        };
      } else {
        ranges = featureRanges;
      }
    }
    throwIfAborted(signal);

    const merged = mergeRanges(ranges, await this.chunkRows(ranges[0]?.table ?? 'spatial'));
    const parts = await Promise.all(merged.map((range) => this.readRange(range, signal)));
    throwIfAborted(signal);
    return this.filterToBounds(parts, bounds, levels, keep);
  }

  // --- planning ------------------------------------------------------------------

  /** Rows of level l (bands L..l): band L comes first, so band l's last offset. */
  private async levelRows(level: number): Promise<number> {
    const offsets = await this.tileOffsets(level);
    return offsets[offsets.length - 1];
  }

  /** Occupied area of a band's grid: points-per-area is measured where points are. */
  private async occupiedArea(band: number): Promise<number> {
    const offsets = await this.tileOffsets(band);
    let occupied = 0;
    for (let t = 0; t + 1 < offsets.length; t++) if (offsets[t + 1] > offsets[t]) occupied++;
    const { tileX, tileY } = this.levels[band];
    return Math.max(1, occupied) * tileX * tileY;
  }

  private async chooseAllFeaturesLevel(area: number, pointBudget: number): Promise<number> {
    let level = this.L;
    for (let l = this.L; l >= 0; l--) {
      const rows = await this.levelRows(l);
      const expected = Math.min(rows, (rows / (await this.occupiedArea(l))) * area);
      if (expected > pointBudget) break;
      level = l;
    }
    return level;
  }

  private async chooseFeatureLevels(
    selection: readonly number[],
    area: number,
    pointBudget: number
  ): Promise<number[]> {
    const counts = await Promise.all(this.levels.map((l) => this.featureCounts(l.index)));
    const spread = await this.featureSpread(selection);
    const expected = (feature: number, level: number) => {
      const count = counts[level]?.[feature] ?? 0;
      return Math.min(count, (count / spread(feature)) * area);
    };
    const order = selection
      .map((feature, i) => ({ feature, i, finest: expected(feature, 0) }))
      .sort((a, b) => a.finest - b.finest);
    const chosen = new Array<number>(selection.length).fill(this.L);
    let remaining = pointBudget;
    for (const [rank, { feature, i }] of order.entries()) {
      const share = remaining / (order.length - rank);
      let level = this.L;
      for (let l = 0; l <= this.L; l++) {
        if (expected(feature, l) <= share) {
          level = l;
          break;
        }
      }
      chosen[i] = level;
      remaining = Math.max(0, remaining - expected(feature, level));
    }
    return chosen;
  }

  /**
   * The area each feature covers. With the feature-tile index, its occupied tiles in
   * band 0; without, the element's occupied area, as if every feature were spread
   * over the whole section.
   */
  private async featureSpread(selection: readonly number[]): Promise<(feature: number) => number> {
    const whole = await this.occupiedArea(0);
    const grids = this.featureTileGrids;
    if (!grids) return () => whole;
    const { tileX, tileY } = this.levels[grids[0]];
    const spans = await Promise.all(selection.map((f) => this.featureTileSpan(0, f)));
    const areas = new Map(
      selection.map((f, i) => [f, Math.max(1, spans[i][1] - spans[i][0]) * tileX * tileY])
    );
    return (feature) => areas.get(feature) ?? whole;
  }

  /** Tile-major ranges for bands L..level: per band, one range per column of tiles. */
  private async tileRanges(level: number, bounds: SpatialBounds): Promise<RowRange[]> {
    const out: RowRange[] = [];
    for (let band = this.L; band >= level; band--) {
      const offsets = await this.tileOffsets(band);
      const { ix0, ix1, iy0, iy1, ny } = this.tileSpan(band, bounds);
      for (let ix = ix0; ix <= ix1; ix++) {
        const lo = offsets[ix * ny + iy0];
        const hi = offsets[ix * ny + iy1 + 1];
        if (hi > lo) out.push({ table: 'spatial', lo, hi, band });
      }
    }
    return out;
  }

  /** Feature-major ranges for one feature at a level: its tiles in view, or all of it. */
  private async featureRanges(
    feature: number,
    level: number,
    bounds: SpatialBounds
  ): Promise<RowRange[]> {
    const F = await this.featureOffsets(0);
    const grids = this.featureTileGrids;
    if (!grids) {
      const end = level === 0 ? F[feature + 1] : (await this.featureOffsets(level))[feature];
      return end > F[feature] ? [{ table: 'feature', lo: F[feature], hi: end, feature }] : [];
    }
    const out: RowRange[] = [];
    for (let band = this.L; band >= level; band--) {
      // band L starts at F[f]; band j < L starts where band j + 1 ends
      const start = band === this.L ? F[feature] : (await this.featureOffsets(band + 1))[feature];
      const end = band === 0 ? F[feature + 1] : (await this.featureOffsets(band))[feature];
      if (end <= start) continue;
      // the index costs at least one chunk of `tile` and of `count`; a block smaller
      // than that is cheaper to read whole (uncompressed sizes: a proxy)
      if ((end - start) * this.dims <= 2 * (await this.featureTileChunk(band))) {
        out.push({ table: 'feature', lo: start, hi: end, feature });
        continue;
      }
      const tiles = await this.featureTiles(band, feature);
      const { ix0, ix1, iy0, iy1, ny } = this.tileSpan(grids[band], bounds);
      for (let ix = ix0; ix <= ix1; ix++) {
        const i0 = lowerBound(tiles.tiles, ix * ny + iy0);
        const i1 = lowerBound(tiles.tiles, ix * ny + iy1 + 1);
        if (i1 > i0) {
          out.push({
            table: 'feature',
            lo: start + tiles.cum[i0],
            hi: start + tiles.cum[i1],
            feature,
          });
        }
      }
    }
    return out.sort((a, b) => a.lo - b.lo);
  }

  /** The tiles of a level's grid covering `bounds`, clamped to the grid. */
  private tileSpan(level: number, bounds: SpatialBounds) {
    const { originX, originY, tileX, tileY, nx, ny } = this.levels[level];
    const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, v));
    return {
      ix0: clamp(Math.floor((bounds.minX - originX) / tileX), nx),
      ix1: clamp(Math.floor((bounds.maxX - originX) / tileX), nx),
      iy0: clamp(Math.floor((bounds.minY - originY) / tileY), ny),
      iy1: clamp(Math.floor((bounds.maxY - originY) / tileY), ny),
      ny,
    };
  }

  // --- reading -------------------------------------------------------------------

  private async chunkRows(table: Table): Promise<number> {
    return (await this.open(this.columnPath(table, this.axisNames[0]))).chunks[0];
  }

  private columnPath(table: Table, name: string): string {
    const path = this.columnMaps.get(table)?.get(name);
    if (!path)
      throw new Error(`points element ${this.elementPath}/${table} has no '${name}' column`);
    return path;
  }

  private async readRange(range: RowRange, signal?: AbortSignal) {
    const axes = this.axisNames.slice(0, this.dims);
    const coordinates = Promise.all(
      axes.map((axis) =>
        this.readFloat32(this.columnPath(range.table, axis), range.lo, range.hi, signal)
      )
    );
    const codes =
      range.feature === undefined
        ? this.readNumbers(
            `${this.columnPath(range.table, this.featureKey)}/codes`,
            range.lo,
            range.hi,
            signal
          )
        : undefined;
    const [values, featureCodes] = await Promise.all([coordinates, codes]);
    return { range, coordinates: values, codes: featureCodes };
  }

  private filterToBounds(
    parts: { range: RowRange; coordinates: ArrayLike<number>[]; codes?: ArrayLike<number> }[],
    bounds: SpatialBounds,
    levels: number[],
    keep?: (code: number, band: number | undefined) => boolean
  ): PointsZarrInBoundsResult {
    const xEnd = bounds.maxX >= this.bounds.maxX;
    const yEnd = bounds.maxY >= this.bounds.maxY;
    const inside = (x: number, y: number) =>
      x >= bounds.minX &&
      (x < bounds.maxX || (xEnd && x === bounds.maxX)) &&
      y >= bounds.minY &&
      (y < bounds.maxY || (yEnd && y === bounds.maxY));
    const codeOf = (part: (typeof parts)[number], i: number) =>
      part.range.feature ?? part.codes?.[i] ?? 0;
    const accept = (part: (typeof parts)[number], i: number) =>
      inside(part.coordinates[0][i], part.coordinates[1][i]) &&
      (!keep || keep(codeOf(part, i), part.range.band));
    let rowsRead = 0;
    let n = 0;
    for (const part of parts) {
      rowsRead += part.range.hi - part.range.lo;
      for (let i = 0; i < part.coordinates[0].length; i++) if (accept(part, i)) n++;
    }
    const data = Array.from({ length: this.dims }, () => new Float32Array(n));
    const featureCodes = new Uint32Array(n);
    let out = 0;
    for (const part of parts) {
      for (let i = 0; i < part.coordinates[0].length; i++) {
        if (!accept(part, i)) continue;
        for (let d = 0; d < this.dims; d++) data[d][out] = part.coordinates[d][i];
        featureCodes[out] = codeOf(part, i);
        out++;
      }
    }
    return { data, featureCodes, pointCount: n, levels, rowsRead };
  }

  // --- index caches --------------------------------------------------------------

  private tileOffsets(band: number): Promise<Float64Array> {
    return memo(this.tileOffsetsCache, band, () =>
      this.readSmallNumbers(`spatial/tile_offsets/${band}`)
    );
  }

  /** `feature_offsets/<level>`: F (n_features + 1) at level 0, else E(level). */
  private featureOffsets(level: number): Promise<Float64Array> {
    return this.readSmallNumbers(`feature/feature_offsets/${level}`);
  }

  private featureTiles(band: number, feature: number): Promise<FeatureTiles> {
    const key = `${band}/${feature}`;
    const cached = this.featureTilesCache.get(key);
    if (cached) return cached.promise;
    const entry: FeatureTilesEntry = { promise: this.readFeatureTiles(band, feature), bytes: 0 };
    this.featureTilesCache.set(key, entry);
    entry.promise.then(
      ({ tiles, cum }) => {
        entry.bytes = tiles.byteLength + cum.byteLength;
        this.featureTilesCache.recountIf(key, entry);
      },
      () => this.featureTilesCache.deleteIf(key, entry)
    );
    return entry.promise;
  }

  /** Entries in one chunk of a band's feature-tile `tile` array (≤ its length). */
  private async featureTileChunk(band: number): Promise<number> {
    const arr = await this.open(`${FEATURE_TILES_GROUP}/${band}/tile`);
    return Math.min(arr.chunks[0], arr.shape[0]);
  }

  /** A feature's entries `[lo, hi)` in a band's feature-tile index: two integers of `ptr`. */
  private async featureTileSpan(band: number, feature: number): Promise<[number, number]> {
    const ptr = await this.readNumbers(`${FEATURE_TILES_GROUP}/${band}/ptr`, feature, feature + 2);
    return [ptr[0], ptr[1]];
  }

  private async readFeatureTiles(band: number, feature: number): Promise<FeatureTiles> {
    const base = `${FEATURE_TILES_GROUP}/${band}`;
    const [lo, hi] = await this.featureTileSpan(band, feature);
    const [tiles, counts] =
      hi > lo
        ? await Promise.all([
            this.readNumbers(`${base}/tile`, lo, hi),
            this.readNumbers(`${base}/count`, lo, hi),
          ])
        : [[], []];
    const cum = new Float64Array(counts.length + 1);
    for (let i = 0; i < counts.length; i++) cum[i + 1] = cum[i] + counts[i];
    return { tiles: Float64Array.from(tiles), cum };
  }

  private async loadColumns(table: Table): Promise<void> {
    const names = await this.readStrings(`${table}/points/columns`);
    this.columnMaps.set(
      table,
      new Map(names.map((name, i) => [name, `${table}/points/column_${i}`]))
    );
  }

  // --- typed reads ---------------------------------------------------------------

  private open(path: string) {
    return memo(this.arrays, path, () => zarr.open(this.root.resolve(path), { kind: 'array' }));
  }

  private get<D extends zarr.DataType>(
    arr: zarr.Array<D>,
    lo?: number,
    hi?: number,
    signal?: AbortSignal
  ) {
    const selection = lo === undefined ? [null] : [zarr.slice(lo, hi ?? null)];
    return getZarrChunk(arr, selection, { signal, cache: this.chunkCache });
  }

  private async readNumbers(
    path: string,
    lo?: number,
    hi?: number,
    signal?: AbortSignal
  ): Promise<ArrayLike<number>> {
    const arr = await this.open(path);
    if (arr.is('bigint')) {
      const chunk = await this.get(arr, lo, hi, signal);
      return Float64Array.from(chunk.data, Number);
    }
    if (arr.is('number')) return (await this.get(arr, lo, hi, signal)).data;
    throw new Error(`points array '${path}' is ${arr.dtype}, expected a number type`);
  }

  private async readFloat32(path: string, lo: number, hi: number, signal?: AbortSignal) {
    const arr = await this.open(path);
    if (arr.is('float32')) return (await this.get(arr, lo, hi, signal)).data;
    if (arr.is('number')) return Float32Array.from((await this.get(arr, lo, hi, signal)).data);
    throw new Error(`points coordinate array '${path}' is ${arr.dtype}, expected a float type`);
  }

  private async readSmallNumbers(path: string): Promise<Float64Array> {
    const value = await this.readSmall(path);
    if (Array.isArray(value)) throw new Error(`points array '${path}' holds strings`);
    return value;
  }

  private async readStrings(path: string): Promise<string[]> {
    const value = await this.readSmall(path);
    if (!Array.isArray(value)) throw new Error(`points array '${path}' holds numbers`);
    return value;
  }

  /**
   * A small unsharded 1-D array, decoded here rather than by zarrita: the writer uses
   * `fixed_length_utf32` names and `numcodecs.delta` offsets, which zarrita 0.7 lacks.
   */
  private readSmall(path: string): Promise<Float64Array | string[]> {
    return memo(this.small, path, async () => {
      const location = this.root.resolve(path);
      const metaBytes = await this.store.get(`${location.path}/zarr.json`);
      if (!metaBytes) throw new Error(`points array '${path}' is missing`);
      const meta = smallArraySchema.parse(JSON.parse(new TextDecoder().decode(metaBytes)));
      const [length] = meta.shape;
      const [chunkLength] = meta.chunk_grid.configuration.chunk_shape;
      const strings = typeof meta.data_type !== 'string';
      const parts: (Float64Array | string[])[] = [];
      for (let c = 0; c * chunkLength < length; c++) {
        const raw = await this.store.get(`${location.path}/c/${c}`);
        if (!raw) throw new Error(`points array '${path}' is missing chunk ${c}`);
        let bytes = raw;
        let delta = false;
        for (const codec of [...meta.codecs].reverse()) {
          if (codec.name === 'bytes' || codec.name === 'crc32c') continue;
          if (codec.name === 'numcodecs.delta') {
            delta = true;
            continue;
          }
          const factory = zarr.registry.get(codec.name);
          if (!factory) throw new Error(`points array '${path}' uses unknown codec ${codec.name}`);
          const Codec = await factory();
          const instance = Codec.fromConfig(codec.configuration ?? {}, {
            dataType: 'uint8',
            shape: [bytes.byteLength],
            codecs: [],
            fillValue: null,
          });
          const decoded = await instance.decode(bytes);
          if (!(decoded instanceof Uint8Array)) {
            throw new Error(`points array '${path}': ${codec.name} did not decode to bytes`);
          }
          bytes = decoded;
        }
        const rowsInChunk = Math.min(chunkLength, length - c * chunkLength);
        if (typeof meta.data_type !== 'string') {
          parts.push(
            stringsFromUtf32(bytes, meta.data_type.configuration.length_bytes).slice(0, rowsInChunk)
          );
        } else {
          const values = typedFromBytes(bytes, meta.data_type).subarray(0, rowsInChunk);
          if (delta) for (let i = 1; i < values.length; i++) values[i] += values[i - 1];
          parts.push(values);
        }
      }
      if (strings) return parts.flatMap((p) => (Array.isArray(p) ? p : []));
      const out = new Float64Array(length);
      let at = 0;
      for (const p of parts) {
        if (Array.isArray(p)) continue;
        out.set(p, at);
        at += p.length;
      }
      return out;
    });
  }
}
