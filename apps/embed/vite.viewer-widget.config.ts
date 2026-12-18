import { defineConfig } from 'vite';
import {
  codecsInWorkerOnly,
  embedDefine,
  minifiedCodecWorker,
  withoutFizarritaDefaultWorker,
} from './vite.embed';

// anywidget loads one ES module, and marimo serves it from a virtual path that has no
// siblings, so workers, codecs and WASM are all inlined into dist/viewer-widget.js.
export default defineConfig({
  plugins: [withoutFizarritaDefaultWorker(), codecsInWorkerOnly(), minifiedCodecWorker()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), ...embedDefine },
  worker: {
    format: 'es',
    plugins: () => [withoutFizarritaDefaultWorker()],
    rolldownOptions: { output: { codeSplitting: false } },
  },
  build: {
    lib: { entry: 'src/viewer/widget.tsx', formats: ['es'], fileName: () => 'viewer-widget.js' },
    outDir: 'dist',
    emptyOutDir: false,
    assetsInlineLimit: Number.POSITIVE_INFINITY,
    chunkSizeWarningLimit: 50_000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
