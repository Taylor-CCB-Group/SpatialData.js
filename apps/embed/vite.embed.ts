import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';

/**
 * What the single-file viewer builds leave out. Each flag defaults to on in the packages, so the
 * demo, `sdjs serve` and npm consumers keep everything; only these builds turn them off.
 */
export const embedDefine = {
  // zarrextra's default codec worker URL: the viewer always passes its own.
  'globalThis.__SPATIALDATA_DEFAULT_CODEC_WORKER__': 'false',
  // Main-thread decode when a worker is missing or fails. Under the CSP the spec requires by
  // default it cannot run (no `wasm-unsafe-eval`); in an opaque-origin sandbox without a CSP it
  // is what draws shapes and points, since the parquet worker fails there.
  'globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__': 'false',
};

const shim = fileURLToPath(new URL('./src/fizarrita-create-worker.ts', import.meta.url));

/** fizarrita's default codec worker, which these builds never start; see the shim. */
export function withoutFizarritaDefaultWorker(): Plugin {
  return {
    name: 'embed:without-fizarrita-default-worker',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './create-worker.js' && importer?.includes('/@fideus-labs/fizarrita/')) {
        return shim;
      }
      return null;
    },
  };
}

const workerCodecIds = new Set(['blosc', 'zstd', 'lz4']);
const workerCodecPrefix = '\0embed:worker-codec:';

/**
 * Main-thread blosc, zstd and lz4, which zarrita loads on its own for arrays it reads outside
 * the worker pool (points-zarr's string columns, for instance). The flag that leaves out
 * main-thread parquet leaves these out too: zarrita gets codecs that send the bytes to the
 * codec worker, which already carries the same WASM. For the main bundle only.
 */
export function codecsInWorkerOnly(): Plugin | false {
  if (embedDefine['globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__'] !== 'false') return false;
  return {
    name: 'embed:codecs-in-worker-only',
    enforce: 'pre',
    resolveId(source) {
      const id = /^numcodecs\/(\w+)$/.exec(source)?.[1];
      return id && workerCodecIds.has(id) ? `${workerCodecPrefix}${id}` : null;
    },
    load(id) {
      if (!id.startsWith(workerCodecPrefix)) return null;
      const codecId = JSON.stringify(id.slice(workerCodecPrefix.length));
      return `import { workerByteCodec } from 'zarrextra/workers';\nexport default workerByteCodec(${codecId});\n`;
    },
  };
}

/**
 * Why the viewer starts its workers as classic workers, not module workers: Chromium refuses a
 * module worker from a `blob:null` URL, so in a sandbox without `allow-same-origin` neither
 * worker started and imagery, shapes and points could not decode. A classic worker starts there.
 */
export const workerFormat = 'iife';

/**
 * The codec worker the viewer starts, imported as `zarrextra/codec-worker?raw` so it can become a
 * blob URL for fizarrita. zarrextra ships it as an ES module, unminified; this serves the same
 * file rebundled as a minified classic script. zarrextra's published worker stays as it is.
 */
export function classicCodecWorker(): Plugin {
  return {
    name: 'embed:classic-codec-worker',
    enforce: 'pre',
    async load(id) {
      const [file, query] = id.split('?');
      if (query !== 'raw' || !/[\\/]zarrextra[\\/]dist[\\/]codec-worker\.js$/.test(file)) {
        return null;
      }
      const result = await build({
        configFile: false,
        logLevel: 'warn',
        // The worker's only `import.meta.url` is the base of an absolute `data:` URL.
        define: { 'import.meta.url': 'self.location.href' },
        build: {
          write: false,
          minify: true,
          lib: { entry: file, formats: [workerFormat], name: 'codecWorker' },
          rolldownOptions: { output: { codeSplitting: false } },
        },
      });
      const chunk = (Array.isArray(result) ? result : [result])
        .flatMap((output) => ('output' in output ? output.output : []))
        .find((item) => item.type === 'chunk');
      if (chunk?.type !== 'chunk') {
        this.error(`Rebundling ${file} as a classic worker produced no script`);
      }
      return `export default ${JSON.stringify(chunk.code)};`;
    },
  };
}
