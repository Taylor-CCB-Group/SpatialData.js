/**
 * Stands in for fizarrita's `create-worker.js` in the embed builds (see vite.embed.ts). The
 * original's `createDefaultWorker` is a `new Worker(new URL(...))` that makes the bundler build
 * and emit a 1.4 MB sibling worker a tile cannot load; zarrextra always passes a URL instead.
 */
const noDefault = () => new Error('This build has no default codec worker: pass workerUrl.');

export const DEFAULT_WORKER_URL = undefined;

export function createDefaultWorker(): Worker {
  throw noDefault();
}

export function createCodecWorker(workerUrl?: string | URL): Worker {
  if (workerUrl === undefined) throw noDefault();
  // Classic, like the viewer's codec worker script: see `workerFormat` in vite.embed.ts.
  return new Worker(workerUrl);
}
