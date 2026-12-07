import { readZarr } from '@spatialdata/core';

const ELEMENT_TYPES = ['images', 'labels', 'shapes', 'points'] as const;

export async function describeStore(url: string) {
  const sdata = await readZarr(url);
  const elements = ELEMENT_TYPES.flatMap((type) =>
    Object.entries(sdata[type] ?? {}).map(([name, element]) => ({
      name,
      type,
      coordinate_systems: element.coordinateSystems,
    }))
  );
  const tables = Object.entries(sdata.tables ?? {}).map(([name, table]) => ({
    name,
    annotates: table.getTableKeys().region,
    obs_columns: table.getObsColumnNames(),
  }));
  return { coordinate_systems: sdata.coordinateSystems, elements, tables };
}
