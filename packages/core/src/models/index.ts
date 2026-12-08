import * as ad from 'anndata.js';
import { createPrefixedStore } from 'zarrextra';
import type * as zarr from 'zarrita';
import { type ElementIssue, NO_ISSUES } from '../issues';
import { ByteLruCache } from '../memory/byteLruCache.js';
import type { PointsLoadOptions, PointsLoadProgress } from '../pointsLoadOptions.js';
import { countingStore, PointsReadStats } from '../pointsReadStats.js';
import { isSpatialIndexPointsAttrs, PointsSpatialIndexSource } from '../pointsSpatialIndex.js';
import type { AnyPointsTilingMetadata, PointsFeatureCatalog } from '../pointsTiling.js';
import {
  isPointsZarrAttrs,
  POINTS_ZARR_CACHE_BYTES,
  POINTS_ZARR_SIDECAR,
  type PointsZarrInBoundsOptions,
  type PointsZarrInBoundsResult,
  PointsZarrSource,
} from '../pointsZarr.js';
import { assessRasterLevels, rasterLevelsFromTree } from '../rasterLayout';
import {
  type Axis,
  type CoordinateTransformation,
  type PointsAttrs,
  pointsAttrsSchema,
  type RasterAttrs,
  rasterAttrsSchema,
  type ShapesAttrs,
  shapesAttrsSchema,
  type TableAttrs,
  tableAttrsSchema,
} from '../schemas';
import type { ShapesRenderData } from '../shapes';
import { isSpatialData, loadFeatureRowIndexByFeatureIndex } from '../tableAssociations';
import { type BaseTransformation, Identity, parseTransforms } from '../transformations';
import type {
  BadFileHandler,
  ElementName,
  Result,
  SDataProps,
  TableColumnData,
  TableColumnKind,
  ZAttrsAny,
  ZarrDataType,
  ZarrTree,
} from '../types';
import { Err, getArrayDtype, getChildGroup, getNodeAttrs, isTextDataType, Ok } from '../types';
import { assessCoordinateUnits } from '../units';
import { NULLABLE_ENCODING_KINDS } from './nullableArrays';
import SpatialDataPointsSource from './VPointsSource';
import SpatialDataShapesSource from './VShapesSource';
import SpatialDataTableSource from './VTableSource';

/**
 * Parameters for creating element instances.
 * For internal use only and subject to change.
 */
export type ElementParams<T extends ElementName = ElementName> = {
  sdata: SDataProps;
  name: T;
  key: string;
  onBadFiles?: BadFileHandler;
};

// ============================================
// Abstract Base Classes
// ============================================

/**
 * Base class for all SpatialData elements.
 * Handles common functionality like URL construction and raw attrs access.
 */
abstract class AbstractElement<T extends ElementName> {
  readonly kind: T;
  readonly key: string;
  readonly path: string;
  readonly url?: string;
  protected readonly sdata: SDataProps;
  protected readonly rawAttrs: ZAttrsAny;
  /**
   * The element's own node in the tree.
   *
   * Narrowed to a group here, once, so no subclass has to re-litigate the
   * union: every SpatialData element is a group on disk (a multiscale, a
   * dataframe, an AnnData), and one that arrives as an array is a store we
   * cannot read, not a case to handle further down.
   */
  protected readonly parsed: ZarrTree;

  /** Issues with how this element is stored; see {@link ElementIssue}. None unless a subclass judges some. */
  getIssues(): readonly ElementIssue[] {
    return NO_ISSUES;
  }

  /**
   * {@link getIssues} plus any issue that can only be judged by reading from the store.
   * A subclass with such issues overrides this; the default has none.
   */
  async assessIssues(): Promise<readonly ElementIssue[]> {
    return this.getIssues();
  }

  constructor({ sdata, name, key }: ElementParams<T>) {
    this.sdata = sdata;
    this.kind = name;
    this.key = key;
    this.path = `${name}/${key}`;
    this.url = sdata.url ? `${sdata.url}/${this.path}` : undefined;

    const { tree } = sdata.rootStore;
    if (!tree) {
      throw new Error('Tree store contents not available');
    }
    const elementTypeGroup = getChildGroup(tree, name);
    if (!elementTypeGroup) {
      throw new Error(`Unknown element type: ${name}`);
    }
    const elementGroup = getChildGroup(elementTypeGroup, key);
    if (!elementGroup) {
      throw new Error(`Unknown element key: ${key}`);
    }
    this.parsed = elementGroup;
    this.rawAttrs = getNodeAttrs(elementGroup) ?? {};
  }
}

const DEFAULT_COORDINATE_SYSTEM = 'global';

/**
 * Error returned when a requested coordinate system is not available.
 */
export class CoordinateSystemNotFoundError extends Error {
  readonly coordinateSystem: string;
  readonly elementKey: string;
  readonly availableCoordinateSystems: string[];

  constructor(coordinateSystem: string, elementKey: string, available: string[]) {
    super(
      `No transformation to coordinate system '${coordinateSystem}' is available for element '${elementKey}'.\n` +
        `Available coordinate systems: [${available.join(', ')}]`
    );
    this.name = 'CoordinateSystemNotFoundError';
    this.coordinateSystem = coordinateSystem;
    this.elementKey = elementKey;
    this.availableCoordinateSystems = available;
  }
}

/**
 * Base class for spatial elements (everything except tables).
 * Spatial elements have coordinate transformations.
 */
abstract class AbstractSpatialElement<
  TKind extends Exclude<ElementName, 'tables'>,
  TAttrs,
> extends AbstractElement<TKind> {
  abstract readonly attrs: TAttrs;

  /**
   * Subclasses must implement this to provide access to their raw coordinate transformations.
   * Different element types store transforms in different locations.
   */
  protected abstract get rawCoordinateTransformations(): CoordinateTransformation | undefined;

  private unitIssues?: readonly ElementIssue[];

  /** Transforms into a coordinate system without a length unit. Memoized, so the array identity is stable. */
  override getIssues(): readonly ElementIssue[] {
    this.unitIssues ??= assessCoordinateUnits(this.getAllTransformations());
    return this.unitIssues;
  }

  /**
   * Get the list of coordinate systems this element has transformations to.
   */
  get coordinateSystems(): string[] {
    const transforms = this.rawCoordinateTransformations;
    if (!transforms) return [];

    const systems = new Set<string>();
    for (const t of transforms) {
      const output = (t as { output?: { name?: string } }).output;
      systems.add(output?.name ?? DEFAULT_COORDINATE_SYSTEM);
    }
    return Array.from(systems);
  }

  /**
   * Get coordinate transformation for this element to a target coordinate system.
   * Returns a Result that the caller can unwrap or handle.
   *
   * @param toCoordinateSystem - Target coordinate system name. Defaults to 'global'.
   * @returns Result containing the transformation, or an error if not found
   *
   * @example
   * ```ts
   * const result = element.getTransformation('global');
   * if (result.ok) {
   *   const matrix = result.value.toMatrix();
   * } else {
   *   console.error(result.error.availableCoordinateSystems);
   * }
   *
   * // Or unwrap to throw on error:
   * const transform = unwrap(element.getTransformation('global'));
   * ```
   */
  getTransformation(
    toCoordinateSystem: string = DEFAULT_COORDINATE_SYSTEM
  ): Result<BaseTransformation, CoordinateSystemNotFoundError> {
    const allTransforms = this.getAllTransformations();

    const transform = allTransforms.get(toCoordinateSystem);
    if (!transform) {
      const available = Array.from(allTransforms.keys());
      return Err(new CoordinateSystemNotFoundError(toCoordinateSystem, this.key, available));
    }

    return Ok(transform);
  }

  /**
   * Get all coordinate system mappings for this element.
   * Groups transformations by their output coordinate system name.
   * @returns A Map from output coordinate system name to BaseTransformation
   */
  getAllTransformations(): Map<string, BaseTransformation> {
    const result = new Map<string, BaseTransformation>();
    const transforms = this.rawCoordinateTransformations;

    if (!transforms) return result;

    // Group raw transforms by output coordinate system
    const grouped = new Map<string, CoordinateTransformation>();
    for (const t of transforms) {
      const output = (t as { output?: { name?: string } }).output;
      const outputName = output?.name ?? DEFAULT_COORDINATE_SYSTEM;

      const existing = grouped.get(outputName);
      if (existing) {
        grouped.set(outputName, [...existing, t]);
      } else {
        grouped.set(outputName, [t]);
      }
    }

    // Parse each group into a BaseTransformation
    for (const [csName, coordTransforms] of grouped.entries()) {
      result.set(csName, parseTransforms(coordTransforms));
    }

    return result;
  }
}

export type TableKeys = {
  region: string[];
  regionKey: string;
  instanceKey: string;
};

/**
 * AnnData `encoding-type` values that settle the kind on their own.
 *
 * The nullable encodings have to be listed here rather than left to the dtype
 * branch below: they are groups of `values` + `mask`, so there is no array
 * metadata on the node itself to fall back to. Leaving them out is not a
 * missing edge case — AnnData 0.13 writes string columns this way by default on
 * zarr v3, `obs/_index` included, so the columns that most need a declared kind
 * are exactly the ones that would arrive without one.
 */
const OBS_KIND_BY_ENCODING: Record<string, TableColumnKind> = {
  categorical: 'categorical',
  'string-array': 'string',
  ...NULLABLE_ENCODING_KINDS,
};

/**
 * Classify a normalised zarr data type.
 *
 * Reading `zarrita`'s vocabulary rather than a raw typestring is what keeps this
 * in step with the loaders: `getArrayDtype` folds v2's numpy typestrings
 * (`<f8`, `|b1`, `|O`) and v3's names (`float64`, `bool`, `string`) into the same
 * `DataType` an opened array reports, and `isTextDataType` is the same question
 * `AnnDataSource` asks of that opened array. The two layers agree because they
 * share the definition, not because both happen to spell it the same way.
 *
 * Total: what remains after text and booleans is numeric or bigint, either of
 * which a "colour by" UI treats as a number.
 */
function classifyObsDtype(dtype: ZarrDataType): TableColumnKind {
  if (isTextDataType(dtype)) return 'string';
  if (dtype === 'bool') return 'boolean';
  return 'numeric';
}

/**
 * What an obs column is, from consolidated metadata alone — no I/O, and no need
 * for the column to have been loaded.
 *
 * This is the whole reason the kind does not need an async accessor: opening a
 * store already reads every node's attributes and array metadata into the tree, so
 * the `encoding-type` that tells a categorical from a string array, and the dtype
 * that tells a float from a bool, are sitting there before anyone asks for values.
 *
 * Total by construction — an unrecognised node yields `undefined`, which every
 * consumer already handles as "decide some other way".
 */
export function classifyObsColumnNode(node: unknown): TableColumnKind | undefined {
  const attrs = getNodeAttrs(node);
  const encoding = attrs?.['encoding-type'];
  // Own properties only: the encoding name came out of a store, so it can be
  // `constructor` as easily as `categorical`, and an unguarded lookup would
  // answer that with `Object` and return it as if it were a column kind.
  if (typeof encoding === 'string' && Object.hasOwn(OBS_KIND_BY_ENCODING, encoding)) {
    return OBS_KIND_BY_ENCODING[encoding];
  }
  // Older AnnData writes a `categories` attribute pointing at the levels instead
  // of an `encoding-type` — the same form `_loadColumn` has always had to accept.
  if (attrs && 'categories' in attrs) return 'categorical';

  // A group that said nothing about itself above (a nullable column, a
  // categorical) has no dtype of its own, and reports `undefined` here.
  const dtype = getArrayDtype(node);
  return dtype ? classifyObsDtype(dtype) : undefined;
}

// ============================================
// Table Element (non-spatial)
// ============================================

/**
 * Element representing an AnnData table.
 * Tables don't have spatial transformations.
 */
export class TableElement extends AbstractElement<'tables'> {
  readonly attrs: TableAttrs;
  private anndataPromise?: Promise<ad.AnnData<zarr.Readable, zarr.NumberDataType, zarr.Uint32>>;
  private readonly anndataStore: zarr.Readable;
  private readonly tableSource: SpatialDataTableSource;

  constructor(params: ElementParams<'tables'>) {
    super(params);
    // parse attrs through schema
    const result = tableAttrsSchema.safeParse(this.rawAttrs);
    if (!result.success) {
      throw result.error;
    }
    this.attrs = result.data;
    this.anndataStore = createPrefixedStore(params.sdata.rootStore.zarritaStore, this.path);
    this.tableSource = new SpatialDataTableSource({
      store: params.sdata.rootStore.zarritaStore,
      fileType: '.zarr',
    });
  }

  /**
   * Load the table as an AnnData.js object.
   */
  async getAnnDataJS(): Promise<ad.AnnData<zarr.Readable, zarr.NumberDataType, zarr.Uint32>> {
    if (!this.anndataPromise) {
      this.anndataPromise = ad.readZarr(this.anndataStore);
    }
    return await this.anndataPromise;
  }

  /**
   * Equivalent of SpatialData's Python-side `get_table_keys()`.
   * Returns normalized table association metadata, always exposing `region`
   * as an array for easier downstream matching.
   *
   * When the table has no region association metadata, `region` is an empty
   * array and `regionKey` / `instanceKey` are empty strings (subject to revision).
   */
  getTableKeys(): TableKeys {
    const { region, region_key, instance_key } = this.attrs;
    if (!region || !region_key || !instance_key) {
      return {
        region: [],
        regionKey: '',
        instanceKey: '',
      };
    }
    return {
      region: Array.isArray(region) ? region : [region],
      regionKey: region_key,
      instanceKey: instance_key,
    };
  }

  /**
   * The `obs` group node, or `undefined` when this table has no `obs` or the
   * node turns out to be an array rather than a group.
   */
  private getObsGroup(): ZarrTree | undefined {
    return getChildGroup(this.parsed, 'obs');
  }

  /**
   * Name of the obs array holding the dataframe index, as declared by the
   * `_index` attribute AnnData writes on the `obs` group. Literally `_index`
   * when the index is unnamed (the `blobs` fixture), otherwise the index's own
   * name (e.g. `cell_id`).
   */
  getObsIndexColumnName(): string | undefined {
    const indexName = getNodeAttrs(this.getObsGroup())?._index;
    return typeof indexName === 'string' ? indexName : undefined;
  }

  /**
   * Get available obs column names from the parsed tree.
   *
   * The index array is excluded: it sits alongside the columns in the `obs`
   * group but is the row label, not a column of the dataframe, and it is already
   * reachable as `loadObsIndex()` / `getObsIndexColumnName()`. Offering it as a
   * column would surface AnnData's internal `_index` name in the UI.
   */
  getObsColumnNames(): string[] {
    const obsNode = this.getObsGroup();
    if (!obsNode) {
      return [];
    }
    const indexName = this.getObsIndexColumnName();
    return Object.keys(obsNode).filter((columnName) => columnName !== indexName);
  }

  /**
   * Load the effective row ids for this table, respecting `instance_key`.
   *
   * This stays on our zarr-backed loader path rather than depending on
   * `anndata.js`, since tooltip/association reads should work even when the
   * AnnData wrapper lags behind newer string dtype support.
   */
  async loadObsIndex(): Promise<string[]> {
    return this.tableSource.loadObsIndex(`tables/${this.key}`);
  }

  /**
   * Load specific obs columns by column name.
   *
   * Column-level reads use the same direct zarr/parquet path as `loadObsIndex`
   * so feature-association helpers are not blocked on `anndata.js`.
   */
  async loadObsColumns(columnNames: string[]): Promise<Array<TableColumnData | undefined>> {
    return this.tableSource.loadObsColumns(
      columnNames.map((columnName) => `tables/${this.key}/obs/${columnName}`)
    ) as Promise<Array<TableColumnData | undefined>>;
  }

  /**
   * The declared kind of each named obs column — what the store says it is, not
   * what its decoded values look like.
   *
   * Synchronous, and deliberately so: this reads the consolidated metadata already
   * held in the tree, exactly as {@link getObsColumnNames} does. A caller can ask
   * what a column is *before* deciding whether to load it — which is what a UI
   * offering "colour by" wants, and what an async accessor could not give it.
   *
   * `undefined` for a column that is absent or whose node we do not recognise.
   */
  getObsColumnKinds(columnNames: string[]): Array<TableColumnKind | undefined> {
    const obsNode = this.getObsGroup();
    if (!obsNode) {
      return columnNames.map(() => undefined);
    }
    return columnNames.map((columnName) => classifyObsColumnNode(obsNode[columnName]));
  }
}

// ============================================
// Raster Elements (images & labels)
// ============================================

/**
 * The schema admits axes whose `type` is missing or unrecognised. Transforms map by axis name
 * only for `space` axes, so treat axes named x/y/z as spatial rather than dropping their values.
 */
function withTypedXYZ(axes: Axis[]): Axis[] {
  return axes.map((a) =>
    a.type !== 'space' &&
    a.type !== 'channel' &&
    a.type !== 'time' &&
    ['x', 'y', 'z'].includes(a.name.toLowerCase())
      ? { ...a, type: 'space' }
      : a
  );
}

/**
 * Base class for raster elements (images and labels).
 * These share OME-NGFF multiscale structure and transformation logic.
 */
abstract class RasterElement<T extends 'images' | 'labels'> extends AbstractSpatialElement<
  T,
  RasterAttrs
> {
  readonly attrs: RasterAttrs;
  private prefixedStore?: zarr.AsyncReadable;

  constructor(params: ElementParams<T>) {
    super(params);

    // Parse attrs through schema
    const result = rasterAttrsSchema.safeParse(this.rawAttrs);
    if (!result.success) {
      throw result.error;
    }
    this.attrs = result.data;
  }

  /**
   * Get the spatial axes from the first multiscale definition.
   */
  get spatialAxes() {
    return this.attrs.multiscales[0]?.axes.filter((a) => a.type === 'space') ?? [];
  }

  /**
   * Number of spatial dimensions (2 or 3).
   */
  get ndim(): 2 | 3 {
    return this.spatialAxes.length >= 3 ? 3 : 2;
  }

  /**
   * Whether this element has multiple resolution levels.
   */
  get isMultiscale(): boolean {
    return (this.attrs.multiscales[0]?.datasets.length ?? 0) > 1;
  }

  /**
   * Paths to all scale levels.
   */
  get scaleLevels(): string[] {
    return this.attrs.multiscales[0]?.datasets.map((d) => d.path) ?? [];
  }

  /**
   * Store view rooted at this raster element.
   *
   * Consumers that need codec-aware array loading should use this instead of
   * reconstructing a URL and letting downstream libraries create their own store.
   *
   * Memoized, and that matters beyond saving an object allocation: the chunk
   * cache downstream is keyed **by store instance**. fizarrita assigns each store
   * object an id from a `WeakMap` and builds keys as `store_N:{path}:{chunkKey}`,
   * while `createPrefixedStore` returns a fresh object literal every call — so
   * handing out a new view per caller would give the same chunk a different key
   * per view, and the cache would fill with duplicates that never hit. One stable
   * view per element is what makes the cache a cache.
   */
  getStore(): zarr.AsyncReadable {
    this.prefixedStore ??= createPrefixedStore(this.sdata.rootStore.zarritaStore, this.path);
    return this.prefixedStore;
  }

  private issues?: readonly ElementIssue[];

  /**
   * Layout problems that make this element slow however well the client behaves, judged
   * from the consolidated metadata, then the transform issues every spatial element has.
   */
  override getIssues(): readonly ElementIssue[] {
    this.issues ??= [
      ...assessRasterLevels(rasterLevelsFromTree(this.parsed, this.scaleLevels)),
      ...super.getIssues(),
    ];
    return this.issues;
  }

  /**
   * For raster elements, transformations are in multiscales[0].coordinateTransformations.
   */
  protected get rawCoordinateTransformations(): CoordinateTransformation | undefined {
    return this.attrs.multiscales[0]?.coordinateTransformations;
  }

  /**
   * Get transforms for a specific resolution level.
   * Returns both element-level and dataset-level transforms.
   */
  getTransformationForLevel(level: number | string, toCoordinateSystem?: string) {
    const multiscale = this.attrs.multiscales[0];
    const datasets = multiscale?.datasets ?? [];
    const dataset =
      typeof level === 'number' ? datasets[level] : datasets.find((d) => d.path === level);

    if (!dataset) return undefined;

    const datasetTransforms = dataset.coordinateTransformations;

    return {
      element: this.getTransformation(toCoordinateSystem),
      dataset: datasetTransforms
        ? parseTransforms(datasetTransforms, multiscale && withTypedXYZ(multiscale.axes))
        : new Identity(),
    };
  }
}

/**
 * Image element - raster data representing images.
 */
export class ImageElement extends RasterElement<'images'> {
  /**
   * Get channel metadata from omero attrs.
   */
  get channels() {
    return this.attrs.omero?.channels ?? [];
  }
}

/**
 * Labels element - raster data representing segmentation labels.
 *
 * Conceptually, labels and shapes both expose spatial "features" that can be
 * associated with table rows. For labels this will eventually come from picked
 * raster values (for example ObjectID-style segment ids), whereas shapes expose
 * feature identity via their row/index arrays.
 */
export class LabelsElement extends RasterElement<'labels'> {
  // Labels-specific methods can be added here
  // e.g., colormap, picked-feature identity / table association helpers, etc.
}

// ============================================
// Shapes Element
// ============================================

/**
 * Element representing geometric shapes (polygons, circles, etc.).
 */
export class ShapesElement extends AbstractSpatialElement<'shapes', ShapesAttrs> {
  readonly attrs: ShapesAttrs;
  private readonly vShapes: SpatialDataShapesSource;

  constructor(params: ElementParams<'shapes'>) {
    super(params);

    // Parse attrs through schema
    const result = shapesAttrsSchema.safeParse(this.rawAttrs);
    if (!result.success) {
      throw result.error;
    }
    this.attrs = result.data;

    // Initialize the Vitessce-derived shapes source for loading geometry
    this.vShapes = new SpatialDataShapesSource({
      store: params.sdata.rootStore.zarritaStore,
      fileType: '.zarr',
    });
  }

  /**
   * Transformations are at attrs.coordinateTransformations with input/output refs.
   */
  protected get rawCoordinateTransformations(): CoordinateTransformation | undefined {
    return this.attrs.coordinateTransformations;
  }

  /** Number of shapes, from the parquet footer. Zarr-array shapes are not counted. */
  getParquetRowCount() {
    return this.vShapes.getShapesParquetRowCount(`shapes/${this.key}`);
  }

  /**
   * Load polygon geometry data.
   */
  async loadPolygonShapes() {
    return this.vShapes.loadPolygonShapes(`shapes/${this.key}/geometry`);
  }

  /**
   * Load circle/point geometry data.
   */
  async loadCircleShapes() {
    return this.vShapes.loadCircleShapes(`shapes/${this.key}/geometry`);
  }

  /**
   * Load stable feature ids for this shapes element.
   *
   * This is the preferred high-level API when the caller wants to associate a
   * picked shape with table rows. It corresponds to the same conceptual role
   * that picked label values will play for segmentation rasters.
   */
  async loadFeatureIds() {
    return this.vShapes.loadShapesIndex(`shapes/${this.key}`);
  }

  async loadRenderData(): Promise<ShapesRenderData> {
    const renderData = await this.vShapes.loadShapesRenderData(`shapes/${this.key}`);
    const spatialData = isSpatialData(this.sdata) ? this.sdata : undefined;
    renderData.rowIndexByFeatureIndex = await loadFeatureRowIndexByFeatureIndex({
      spatialData,
      kind: 'shapes',
      key: this.key,
      featureIds: renderData.featureIds,
    });
    return renderData;
  }
}

// ============================================
// Points Element
// ============================================

/**
 * Element representing point cloud data.
 */
export class PointsElement extends AbstractSpatialElement<'points', PointsAttrs> {
  readonly attrs: PointsAttrs;
  /**
   * What the element itself is: a standard `points.parquet` (optionally Morton-sorted),
   * a points-zarr group in its place, as merfisheyes writes it (`pointsZarr.ts`), or an
   * RFC 3 spatial index in Zarr (`pointsSpatialIndex.ts`).
   */
  readonly storage: 'parquet' | 'points-zarr' | 'spatial-index';
  /**
   * Where this element's points-zarr copy is, if it has one: the element itself, or
   * its {@link POINTS_ZARR_SIDECAR} subgroup beside `points.parquet` (ADR 0006). When
   * present, tiles and the feature catalog are read from it.
   *
   * @experimental
   */
  readonly pointsZarrPath?: string;
  private readonly pointsZarrAttrs?: unknown;
  /**
   * What this element's tiled reads have cost, for comparing layouts.
   *
   * @experimental
   */
  readonly readStats = new PointsReadStats();
  private readonly vPoints: SpatialDataPointsSource;
  private zarrSource?: Promise<PointsZarrSource | PointsSpatialIndexSource>;
  private zarrChunks?: ByteLruCache<zarr.Chunk<zarr.DataType>>;
  constructor(params: ElementParams<'points'>) {
    super(params);
    const sidecar = getChildGroup(this.parsed, POINTS_ZARR_SIDECAR);
    const sidecarAttrs = sidecar ? getNodeAttrs(sidecar) : undefined;
    if (isSpatialIndexPointsAttrs(this.rawAttrs)) {
      this.storage = 'spatial-index';
      this.pointsZarrPath = this.path;
      this.pointsZarrAttrs = this.rawAttrs;
    } else if (isPointsZarrAttrs(this.rawAttrs)) {
      this.storage = 'points-zarr';
      this.pointsZarrPath = this.path;
      this.pointsZarrAttrs = this.rawAttrs;
    } else {
      this.storage = 'parquet';
      if (isPointsZarrAttrs(sidecarAttrs)) {
        this.pointsZarrPath = `${this.path}/${POINTS_ZARR_SIDECAR}`;
        this.pointsZarrAttrs = sidecarAttrs;
      }
    }

    // Parse attrs through schema
    const result = pointsAttrsSchema.safeParse(this.rawAttrs);
    if (!result.success) {
      throw result.error;
    }
    this.attrs = result.data;
    this.vPoints = new SpatialDataPointsSource({
      store: params.sdata.rootStore.zarritaStore,
      fileType: '.zarr',
    });
  }

  /**
   * Transformations are at attrs.coordinateTransformations with input/output refs.
   */
  protected get rawCoordinateTransformations(): CoordinateTransformation | undefined {
    return this.attrs.coordinateTransformations;
  }

  /** The multiscale Zarr reader, opened once. Only when {@link pointsZarrPath} is set. */
  private pointsZarr(): Promise<PointsZarrSource | PointsSpatialIndexSource> {
    const path = this.pointsZarrPath;
    if (path === undefined) {
      return Promise.reject(new Error(`points/${this.key} has no points-zarr copy`));
    }
    // Its own chunk cache, shared by the element's tiles and its layers, and kept
    // across a retried open. Filled only when chunks decode on the codec workers. Points arrays are numeric, so every chunk is a typed array.
    this.zarrChunks ??= new ByteLruCache<zarr.Chunk<zarr.DataType>>({
      maxBytes: POINTS_ZARR_CACHE_BYTES,
      sizeOf: (chunk) => {
        const data: { byteLength?: number; length: number } = chunk.data;
        return data.byteLength ?? data.length;
      },
    });
    const open =
      this.storage === 'spatial-index' ? PointsSpatialIndexSource.open : PointsZarrSource.open;
    const store = countingStore(this.sdata.rootStore.zarritaStore, this.readStats);
    this.zarrSource ??= open(store, path, this.pointsZarrAttrs, {
      chunkCache: this.zarrChunks,
    }).catch((error) => {
      // Not cached as failed: a transient read error must be retryable.
      this.zarrSource = undefined;
      throw error;
    });
    return this.zarrSource;
  }

  /**
   * Throw for a parquet-only read on a points-zarr element. Such an element has no
   * resident form to preload: it is drawn tile by tile ({@link loadPointsZarrInBounds}).
   */
  private requireParquet(method: string) {
    if (this.storage !== 'parquet') {
      throw new Error(
        `${method} reads points.parquet; points/${this.key} is a points-zarr element, read through its tiles`
      );
    }
  }

  async loadPoints(options?: PointsLoadOptions) {
    this.requireParquet('loadPoints');
    return this.vPoints.loadPoints(`points/${this.key}`, options);
  }

  /**
   * This element's points as an async iterable, yielding the growing result — the
   * pull-style form of {@link loadPoints}. See `SpatialDataPointsSource.streamPoints`.
   *
   * ```ts
   * for await (const progress of element.streamPoints({ includeFeatureCodes: true })) {
   *   draw(progress.partialResult);
   * }
   * ```
   */
  streamPoints(options?: PointsLoadOptions) {
    this.requireParquet('streamPoints');
    return this.vPoints.streamPoints(`points/${this.key}`, options);
  }

  async loadRowFeatureCodes(options?: {
    memoryCap?: number;
    featureCatalog?: PointsFeatureCatalog | null;
    signal?: AbortSignal;
  }) {
    this.requireParquet('loadRowFeatureCodes');
    return this.vPoints.loadPointsRowFeatureCodes(`points/${this.key}`, options);
  }

  /**
   * Load only the points whose feature code is in `featureCodes`, scanning the
   * whole dataset. For a feature-ordered file the footer-stats index skips every
   * row group that can't match, so this touches only the few row groups the
   * selected features live in; unsorted files fall back to a full scan.
   */
  async loadPointsMatchingFeatureCodes(options: {
    memoryCap: number;
    featureCodes: readonly number[];
    /** @deprecated Prefer {@link streamPointsMatchingFeatureCodes}. */
    onProgress?: (progress: PointsLoadProgress) => void;
    featureCodeByName?: ReadonlyMap<string, number>;
    /** Aborts the scan between row-group chunks when it is superseded. */
    signal?: AbortSignal;
  }) {
    this.requireParquet('loadPointsMatchingFeatureCodes');
    return this.vPoints.loadPointsMatchingFeatureCodes(`points/${this.key}`, options);
  }

  /** The async-iterable form of {@link loadPointsMatchingFeatureCodes}. */
  streamPointsMatchingFeatureCodes(options: {
    memoryCap: number;
    featureCodes: readonly number[];
    featureCodeByName?: ReadonlyMap<string, number>;
    signal?: AbortSignal;
  }) {
    this.requireParquet('streamPointsMatchingFeatureCodes');
    return this.vPoints.streamPointsMatchingFeatureCodes(`points/${this.key}`, options);
  }

  /**
   * Read from the points-zarr copy when there is one, else from `points.parquet`. A
   * copy beside a standard element is optional (ADR 0006), so one that cannot be read
   * (an unknown `points:version`, a failed read) falls back to the parquet; an element
   * that *is* a points-zarr group has no other copy, so its errors stand.
   */
  private async fromCopyOr<T>(
    copy: (source: PointsZarrSource | PointsSpatialIndexSource) => T | Promise<T>,
    parquet: () => Promise<T>
  ): Promise<T> {
    if (this.pointsZarrPath === undefined) return parquet();
    try {
      return await copy(await this.pointsZarr());
    } catch (error) {
      if (this.storage !== 'parquet') throw error;
      console.warn(
        `points/${this.key}: its points-zarr copy is unreadable; using points.parquet`,
        error
      );
      return parquet();
    }
  }

  async loadFeatureCounts(): Promise<Map<number, number>> {
    return this.fromCopyOr(
      async (source) => {
        const counts = (await source.featureCounts()) ?? [];
        const byCode = new Map<number, number>();
        for (let code = 0; code < counts.length; code++) byCode.set(code, counts[code]);
        return byCode;
      },
      () => this.vPoints.loadFeatureCounts(`points/${this.key}`)
    );
  }

  async listFeaturesWithCounts(options?: {
    /** Called with the names-only catalog before the (slow) counts scan, so a panel
     * can list features while counts are still loading. */
    onPartialCatalog?: (catalog: PointsFeatureCatalog) => void;
  }): Promise<PointsFeatureCatalog | null> {
    // A points-zarr copy's enum is authoritative and its index counts are exact, so it
    // answers even when the standard copy is the one being drawn: the preload's
    // dictionary codes are re-expressed against this catalog by name.
    // Exact counts from the index: no partial phase to report.
    return this.fromCopyOr(
      (source) => source.featureCatalog(),
      () => this.vPoints.listPointsFeaturesWithCounts(`points/${this.key}`, options)
    );
  }

  async getPointsTilingMetadata(): Promise<AnyPointsTilingMetadata | null> {
    return this.fromCopyOr<AnyPointsTilingMetadata | null>(
      (source) => source.tilingMetadata,
      () => this.vPoints.getPointsTilingMetadata(`points/${this.key}`)
    );
  }

  async loadPointsInBounds(options: Parameters<SpatialDataPointsSource['loadPointsInBounds']>[1]) {
    this.requireParquet('loadPointsInBounds');
    return this.vPoints.loadPointsInBounds(`points/${this.key}`, options);
  }

  /**
   * A region of this element's points-zarr copy, at the level its budget allows.
   *
   * @experimental
   */
  async loadPointsZarrInBounds(
    options: PointsZarrInBoundsOptions
  ): Promise<PointsZarrInBoundsResult> {
    const result = await (await this.pointsZarr()).loadInBounds(options);
    this.readStats.recordLoad(result.rowsRead, result.pointCount, this.zarrChunks?.byteLength ?? 0);
    return result;
  }

  async listFeatures(): Promise<PointsFeatureCatalog | null> {
    return this.fromCopyOr(
      (source) => source.featureCatalog(),
      () => this.vPoints.listPointsFeatures(`points/${this.key}`)
    );
  }

  async getParquetRowCount() {
    this.requireParquet('getParquetRowCount');
    return this.vPoints.getPointsParquetRowCount(`points/${this.key}`);
  }
}

// ============================================
// Factory
// ============================================

/**
 * Factory functions for creating element instances.
 * Using functions instead of constructors directly allows proper type inference
 * when indexing into the map.
 */
const elementFactories = {
  tables: (p: ElementParams<'tables'>) => new TableElement(p),
  shapes: (p: ElementParams<'shapes'>) => new ShapesElement(p),
  images: (p: ElementParams<'images'>) => new ImageElement(p),
  labels: (p: ElementParams<'labels'>) => new LabelsElement(p),
  points: (p: ElementParams<'points'>) => new PointsElement(p),
} as const;

/**
 * Type map from element names to their instance types.
 */
export type ElementInstanceMap = {
  [K in ElementName]: ReturnType<(typeof elementFactories)[K]>;
};

/**
 * Union of all element types.
 */
export type AnyElement = ElementInstanceMap[ElementName];

/**
 * Union of spatial element types (excludes tables).
 */
export type SpatialElement = ElementInstanceMap[Exclude<ElementName, 'tables'>];

/**
 * Create an element instance for a given element type.
 *
 * @param name - The element type ('tables', 'shapes', 'images', 'labels', 'points')
 * @param sdata - The SpatialData properties
 * @param key - The element key within the SpatialData object
 * @returns A typed element instance
 */
export function createElement<T extends ElementName>(
  name: T,
  sdata: SDataProps,
  key: string
): ElementInstanceMap[T] {
  // Cast needed because TypeScript can't correlate the generic T with the factory map lookup
  // See: https://github.com/microsoft/TypeScript/issues/30581
  const factory = elementFactories[name] as unknown as (
    p: ElementParams<T>
  ) => ElementInstanceMap[T];
  return factory({ sdata, name, key });
}

/**
 * Load all elements of a given type from a SpatialData object.
 *
 * @param sdata - The SpatialData properties
 * @param name - The element type to load
 * @returns A record mapping element keys to element instances
 */
export function loadElements<T extends ElementName>(
  sdata: SDataProps,
  name: T
): Record<string, ElementInstanceMap[T]> | undefined {
  const { tree } = sdata.rootStore;
  if (!tree) {
    throw new Error('Tree store contents not available');
  }
  const elementTypeGroup = getChildGroup(tree, name);
  if (!elementTypeGroup) {
    return undefined;
  }

  const keys = Object.keys(elementTypeGroup);
  if (keys.length === 0) {
    return undefined;
  }

  const result: Record<string, ElementInstanceMap[T]> = {};
  for (const key of keys) {
    try {
      result[key] = createElement(name, sdata, key);
    } catch (error) {
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      if (sdata.onBadFiles) {
        sdata.onBadFiles(`${name}/${key}`, normalizedError);
      } else {
        console.error(normalizedError);
      }
    }
  }
  return result;
}

// Re-export types that may be useful externally
export type { CoordinateTransformation, PointsAttrs, RasterAttrs, ShapesAttrs };
