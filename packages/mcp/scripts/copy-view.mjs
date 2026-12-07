// The tile is built by apps/embed (a devDependency, so `pnpm -r build` orders it first)
// and shipped inside this package.
import { cpSync, mkdirSync } from 'node:fs';

mkdirSync(new URL('../app/', import.meta.url), { recursive: true });
cpSync(
  new URL('../../../apps/embed/dist/viewer.html', import.meta.url),
  new URL('../app/viewer.html', import.meta.url)
);
