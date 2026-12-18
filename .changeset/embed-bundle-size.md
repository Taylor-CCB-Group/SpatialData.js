---
'zarrextra': minor
'@spatialdata/core': patch
---

Parquet footer, schema and metadata reads now go to the parquet worker when it is running, instead of loading parquet-wasm on the main thread for them. zarrextra exports `workerByteCodec` and `decodeBytesInWorker`, which decode blosc, zstd or lz4 in the codec worker pool. Single-file builds can set `globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__` and `globalThis.__SPATIALDATA_DEFAULT_CODEC_WORKER__` to `false` with `define` to leave out main-thread parquet decode and the default codec worker URL. Without them nothing changes.
