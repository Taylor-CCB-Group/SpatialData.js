declare global {
  /**
   * `false` only in single-file builds that always pass `workerUrl` (apps/embed's viewer,
   * through Vite's `define`). There the consumer's bundler would otherwise inline the whole codec
   * worker, 3 MB, as a data: URL that nothing reads. Unset everywhere else, which keeps the
   * default.
   */
  var __SPATIALDATA_DEFAULT_CODEC_WORKER__: false | undefined;
}

export function defaultWorkerUrl(): URL {
  if (globalThis.__SPATIALDATA_DEFAULT_CODEC_WORKER__ === false) {
    throw new Error('This build of zarrextra has no default codec worker: pass workerUrl.');
  }
  const workerFile = './codec-worker.js';
  return new URL(workerFile, import.meta.url);
}
