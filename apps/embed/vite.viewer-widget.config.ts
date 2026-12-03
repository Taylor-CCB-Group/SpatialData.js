import { defineConfig } from 'vite';

// anywidget loads one ES module, and marimo serves it from a virtual path that has no
// siblings, so workers, codecs and WASM are all inlined into dist/viewer-widget.js.
export default defineConfig({
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  worker: { format: 'es', rolldownOptions: { output: { codeSplitting: false } } },
  build: {
    lib: { entry: 'src/viewer/widget.tsx', formats: ['es'], fileName: () => 'viewer-widget.js' },
    outDir: 'dist',
    emptyOutDir: false,
    assetsInlineLimit: Number.POSITIVE_INFINITY,
    chunkSizeWarningLimit: 50_000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
