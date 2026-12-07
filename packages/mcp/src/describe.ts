import {
  describeElementIssue,
  type ElementIssue,
  rasterLevelsFromTree,
  readZarr,
  type SpatialData,
} from '@spatialdata/core';
import { ZARRAY_KEY } from 'zarrextra';

/** Above this many, a viewer draws slowly and may run out of memory. */
const MANY_SHAPES = 500_000;

type Elements<K extends 'images' | 'labels' | 'shapes' | 'points'> = NonNullable<SpatialData[K]>;
type Raster = Elements<'images'>[string] | Elements<'labels'>[string];

const warnings = (issues: readonly ElementIssue[]) =>
  issues.length > 0 ? { warnings: issues.map(describeElementIssue) } : {};

/** A count that cannot be read (an unusual layout) is left out, not an error. */
const optional = (count: Promise<number>) => count.catch(() => undefined);

function describeRaster(element: Raster) {
  const levels = rasterLevelsFromTree(element.parsed, element.scaleLevels).map((level) => ({
    shape: level.shape,
    chunks: level.chunks,
    decoded_bytes: level.shape.reduce((a, b) => a * b, level.bytesPerElement),
  }));
  return {
    axes: element.attrs.multiscales[0]?.axes.map((axis: { name: string }) => axis.name),
    levels,
    ...warnings(element.getIssues()),
  };
}

// Typed loosely: core's and zarrextra's declarations do not resolve fully under NodeNext.
const isNode = (value: unknown): value is Record<string | symbol, unknown> =>
  typeof value === 'object' && value !== null;

/** First dimension of the arrays in a table's `obs` or `var` group. */
function dataframeLength(table: unknown, group: 'obs' | 'var'): number | undefined {
  const frame = isNode(table) ? table[group] : undefined;
  if (!isNode(frame)) return undefined;
  for (const column of Object.values(frame)) {
    // A nullable column is a group holding `values` and `mask`.
    const node = isNode(column) && isNode(column.values) ? column.values : column;
    const metadata = isNode(node) ? node[ZARRAY_KEY] : undefined;
    const shape = isNode(metadata) ? metadata.shape : undefined;
    if (Array.isArray(shape) && typeof shape[0] === 'number') return shape[0];
  }
  return undefined;
}

export async function describeStore(url: string) {
  const sdata = await readZarr(url);
  const common = (name: string, element: { coordinateSystems: string[] }) => ({
    name,
    coordinate_systems: element.coordinateSystems,
  });

  const elements = await Promise.all([
    ...(['images', 'labels'] as const).flatMap((type) =>
      Object.entries(sdata[type] ?? {}).map(async ([name, element]) => ({
        type,
        ...common(name, element),
        ...describeRaster(element),
      }))
    ),
    ...Object.entries(sdata.shapes ?? {}).map(async ([name, element]) => {
      const count = await optional(element.getParquetRowCount());
      const issues = warnings(element.getIssues()).warnings ?? [];
      if (count !== undefined && count > MANY_SHAPES) {
        issues.push(
          `${count} shapes are drawn all at once; this may be slow or run out of memory.`
        );
      }
      return {
        type: 'shapes' as const,
        ...common(name, element),
        count,
        ...(issues.length > 0 ? { warnings: issues } : {}),
      };
    }),
    ...Object.entries(sdata.points ?? {}).map(async ([name, element]) => ({
      type: 'points' as const,
      ...common(name, element),
      count: await optional(element.getParquetRowCount()),
      ...warnings(element.getIssues()),
    })),
  ]);

  const tables = Object.entries(sdata.tables ?? {}).map(([name, table]) => ({
    name,
    annotates: table.getTableKeys().region,
    rows: dataframeLength(table.parsed, 'obs'),
    variables: dataframeLength(table.parsed, 'var'),
    obs_columns: table.getObsColumnNames(),
  }));
  return { coordinate_systems: sdata.coordinateSystems, elements, tables };
}
