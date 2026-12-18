import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * What the single-file viewer builds leave out. Each flag defaults to on in the packages, so the
 * demo, `sdjs serve` and npm consumers keep everything; only these builds turn them off.
 */
export const embedDefine = {
  // zarrextra's default codec worker URL: the viewer always passes its own.
  'globalThis.__SPATIALDATA_DEFAULT_CODEC_WORKER__': 'false',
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
