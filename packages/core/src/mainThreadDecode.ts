declare global {
  /**
   * `false` only in builds that decode in workers alone (apps/embed's single-file viewer, through
   * Vite's `define`), which then leave the main-thread decoders out: main-thread parquet-wasm is
   * another 8.8 MB there. Unset everywhere else, which keeps the main-thread decode the workers
   * fall back to.
   */
  var __SPATIALDATA_MAIN_THREAD_DECODE__: false | undefined;
}

export const MAIN_THREAD_DECODE = globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__ !== false;

export const NO_MAIN_THREAD_DECODE =
  'this build has no main-thread parquet decode: it reads parquet in the parquet worker only';

/** What happens to parquet reads once the worker is gone, for its warnings. */
export const AFTER_WORKER_FAILS = MAIN_THREAD_DECODE
  ? 'continuing on the main thread'
  : `parquet is unavailable, since ${NO_MAIN_THREAD_DECODE}`;
