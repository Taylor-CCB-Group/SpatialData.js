import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeStore } from '../src/describe.ts';
import { openStores, type Stores } from '../src/stores.ts';

describe('stores', () => {
  let dir: string;
  let stores: Stores;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sd-mcp-'));
    await mkdir(join(dir, 'root', 'run 1', 'a.zarr'), { recursive: true });
    await writeFile(join(dir, 'root', 'run 1', 'a.zarr', 'zarr.json'), '{"attributes":{}}');
    await mkdir(join(dir, 'outside.zarr'));
    stores = await openStores(join(dir, 'root'), ['https://data.example.org']);
  });
  afterAll(async () => {
    stores.close();
    await rm(dir, { recursive: true });
  });

  it('serves a listed store at the URL it hands out', async () => {
    const [{ store }] = await stores.list();
    const url = await stores.urlFor(store);
    expect((await fetch(`${url}/zarr.json`)).status).toBe(200);
    expect(new URL(url).origin).toBe(stores.origins[0]);
  });

  it('refuses paths outside the root, non-stores and unlisted origins', async () => {
    await expect(stores.urlFor('../outside.zarr')).rejects.toThrow(/not a .zarr/);
    await expect(stores.urlFor(join(dir, 'outside.zarr'))).rejects.toThrow(/not a .zarr/);
    await expect(stores.urlFor('run 1')).rejects.toThrow(/not a .zarr/);
    await expect(stores.urlFor('https://other.example.org/x.zarr')).rejects.toThrow(/not allowed/);
    await expect(stores.urlFor('https://data.example.org/x.zarr')).resolves.toBe(
      'https://data.example.org/x.zarr'
    );
  });
});

const fixtures = fileURLToPath(new URL('../../../test-fixtures/v0.8.0/', import.meta.url));

// Reads through the built core in Node, which is how the published server runs.
describe.skipIf(!existsSync(join(fixtures, 'blobs.zarr')))('describeStore', () => {
  it('lists elements, coordinate systems and tables', async () => {
    const stores = await openStores(fixtures);
    try {
      const description = await describeStore(await stores.urlFor('blobs.zarr'));
      expect(description.coordinate_systems).toContain('global');
      expect(description.elements.map((e) => e.name)).toContain('blobs_image');
      expect(description.tables.map((t) => t.name)).toEqual(['table']);
    } finally {
      stores.close();
    }
  });
});
