---
'@spatialdata/vis': minor
---

`ensureCodecWorkers` (and `ensureWorkers({ codec })`) accept a `workerUrl`, for hosts that can't serve the codec worker beside the bundle, such as a single-file build passing a blob URL of `zarrextra/codec-worker`.
