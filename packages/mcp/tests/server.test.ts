import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeStore } from '../src/describe.ts';
import { openStores, type Stores } from '../src/stores.ts';
import { viewStateIn } from '../src/viewState.ts';

describe('stores', () => {
  let dir: string;
  let stores: Stores;
  let state: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sd-mcp-'));
    await mkdir(join(dir, 'root', 'run 1', 'a.zarr'), { recursive: true });
    await writeFile(join(dir, 'root', 'run 1', 'a.zarr', 'zarr.json'), '{"attributes":{}}');
    await mkdir(join(dir, 'outside.zarr'));
    state = join(dir, 'state');
    stores = await openStores(join(dir, 'root'), ['https://data.example.org'], state);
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

  it('gives every instance the same URL, and keeps serving when one goes', async () => {
    const first = await openStores(join(dir, 'root', 'run 1'), [], state);
    const second = await openStores(join(dir, 'root', 'run 1'), [], state);
    try {
      const url = await first.urlFor('a.zarr');
      expect(await second.urlFor('a.zarr')).toBe(url);
      expect(second.origins).toEqual(first.origins);
      first.close();
      await second.urlFor('a.zarr');
      expect((await fetch(`${url}/zarr.json`)).status).toBe(200);
    } finally {
      first.close();
      second.close();
    }
  });

  it("hands the tile's report to whichever instance is asked", async () => {
    const asked = viewStateIn(state);
    await viewStateIn(state).opened(1, 'a.zarr', 3);
    expect(await asked.settled(0)).toMatchObject({ store: 'a.zarr' });
    await viewStateIn(state).report({
      viewer: 1,
      paused: false,
      state: { store_url: 'http://a', phase: 'failed', error: 'nope' },
    });
    expect((await asked.settled(1000))?.state).toMatchObject({ error: 'nope' });
  });

  it('keeps only the newest viewers open, and lets a resumed one back in', async () => {
    const view = viewStateIn(join(dir, 'viewers'));
    await view.opened(1, 'a', 2);
    await view.opened(2, 'b', 2);
    expect(await view.opened(3, 'c', 2)).toEqual({ open: ['c', 'b'], pausing: ['a'] });
    await view.report({ viewer: 1, paused: false });
    expect(await view.opened(4, 'd', 2)).toEqual({ open: ['d', 'a'], pausing: ['c', 'b'] });
  });

  it('says so when another program holds its port', async () => {
    const mine = await openStores(join(dir, 'root', 'run 1'), [], state);
    const port = Number(new URL(mine.origins[0]).port);
    mine.close();
    const other = createServer((_, res) => res.end('hello'));
    await new Promise<void>((done) => other.listen(port, '127.0.0.1', done));
    const blocked = await openStores(join(dir, 'root', 'run 1'), [], state);
    try {
      await expect(blocked.urlFor('a.zarr')).rejects.toThrow(/in use by another program/);
    } finally {
      blocked.close();
      other.close();
      other.closeAllConnections();
    }
  });

  it('keeps every viewer when instances record at once', async () => {
    const shared = join(dir, 'concurrent');
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => viewStateIn(shared).opened(i + 1, `s${i}`, 20))
    );
    expect(await viewStateIn(shared).openStores()).toHaveLength(8);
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
    const state = await mkdtemp(join(tmpdir(), 'sd-mcp-state-'));
    const stores = await openStores(fixtures, [], state);
    try {
      const description = await describeStore(await stores.urlFor('blobs.zarr'));
      expect(description.coordinate_systems).toContain('global');
      expect(description.elements.map((e) => e.name)).toContain('blobs_image');
      expect(description.tables.map((t) => t.name)).toEqual(['table']);
      const byName = Object.fromEntries(description.elements.map((e) => [e.name, e]));
      expect(byName.blobs_image).toMatchObject({ levels: [{ shape: [3, 512, 512] }] });
      expect(byName.blobs_circles).toMatchObject({ count: 5 });
      expect(byName.blobs_points).toMatchObject({ count: expect.any(Number) });
      expect(description.tables[0].rows).toBeGreaterThan(0);
      expect(description.tables[0].variables).toBeGreaterThan(0);
    } finally {
      stores.close();
    }
  });
});
