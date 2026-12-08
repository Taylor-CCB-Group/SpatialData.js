---
'zarrextra': minor
'@spatialdata/vis': minor
---

The chunk-decode worker pool now defaults to all but two cores, from 2 to 8 workers (was at most 4), so a host that requests many chunks at once keeps more of them decoding. `ensureCodecWorkers` (and `ensureWorkers({ codec })`) accept `workers` to set the count, `enableWorkerChunkDecode` refuses a count that is not a positive integer, and zarrextra exports `defaultWorkerCount()`.
