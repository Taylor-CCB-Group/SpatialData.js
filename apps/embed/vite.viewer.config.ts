import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import {
  classicCodecWorker,
  codecsInWorkerOnly,
  embedDefine,
  withoutFizarritaDefaultWorker,
  workerFormat,
} from './vite.embed';

// The viewer View: React, deck.gl, Viv and both workers inlined into one HTML document.
export default defineConfig(({ mode }) => ({
  plugins: [
    withoutFizarritaDefaultWorker(),
    codecsInWorkerOnly(),
    classicCodecWorker(),
    viteSingleFile(),
  ],
  define: embedDefine,
  worker: {
    format: workerFormat,
    plugins: () => [withoutFizarritaDefaultWorker()],
    rolldownOptions: { output: { codeSplitting: false } },
  },
  build: {
    sourcemap: mode === 'development' ? 'inline' : false,
    minify: mode !== 'development',
    // Inline every asset (parquet-wasm's .wasm included) so nothing is fetched beside the page.
    assetsInlineLimit: Number.POSITIVE_INFINITY,
    chunkSizeWarningLimit: 50_000,
    // Codecs and parquet-wasm are dynamic imports; a tile cannot fetch them as siblings.
    rolldownOptions: { input: 'viewer.html', output: { codeSplitting: false } },
    outDir: 'dist',
    emptyOutDir: false,
  },
}));
