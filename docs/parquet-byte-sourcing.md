# Byte sourcing: the worker pool, and loaders.gl

**Status:** decision, 2026-09-24; re-checked against `main` 2026-12-01.

Answers the worker pool proposed in
[#192](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/192)'s closing note, and
whether to adopt `@loaders.gl/parquet`. The reader mechanics behind these decisions —
which API projects, which corrupts, what 0.8.0 changes — are in
[parquet-wasm-limitations.md](parquet-wasm-limitations.md) and not repeated here.

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | **Build the pool — for contention, not byte shuttling.** Different motives, different designs. | One worker serves points *and* shapes for every element on the canvas. See [Pool](#pool). |
| 2 | **Move byte sourcing to `ParquetFile`.** One gate left. | Correctness is available now, on the vendored build. Only the byte saving waits on 0.8.0. |
| 3 | **No `@loaders.gl/parquet`** — for now. | See [loaders.gl](#loadersgl). Version-bound, not structural. |
| 4 | **Keep `parquetFooterStats.ts`.** | Read-side `statistics()` is absent from every build including 0.9.0; [#863](https://github.com/kylebarron/parquet-wasm/issues/863). Delete it when that lands. |
| 5 | **Keep our own binary shapes layer.** | Unchanged from [shapes-nonblocking-tiled-loading](plans/shapes-nonblocking-tiled-loading.md). `@loaders.gl/geoarrow` is types and metadata helpers. |

## Pool

The original scope — parallelise shuttling raw row-group bytes across the worker
boundary — is answered by decision 2: the six `readParquetRowGroupBytesByGroupIndex`
call sites become `ParquetFile.read`, with no transferables, no neutered buffers and no
replay-after-crash problem. That needs no pool.

**The motive that survives is cross-element contention.** One worker serves all request
types for every element — points *and* shapes. A layer config with several elements is
the normal case. `self.onmessage` dispatches `void handleRequest(...)` with no queue and
no concurrency cap; requests interleave at `await`s, but every CPU span is synchronous
and blocks the thread:

| span | blocks |
|---|---|
| wasm parquet decode | everything |
| WKB parse + polygon tessellation | everything |
| `streamGeometryWithFeatures` — minutes on a 4M-row preload | everything, once per batch |

So shapes stall points, preloads stall tiles, and N elements contend rather than queue.
`ParquetFile` mitigates (projection cuts decoded IPC ~8x) but does not remove it.

The two motives do not want the same pool:

| | byte shuttling (original) | contention (actual) |
|---|---|---|
| shape | N workers, per-worker pending maps | same **+ admission control** |
| hard part | stream affinity, transferable replay | uncapped dispatch — N workers without a queue just moves the flood |
| element types | irrelevant | may want isolation, so a long preload cannot take every slot |

**Measure first**: synchronous span length per request type under a real multi-layer
config. That sets pool size, and whether admission control needs priorities or just a
depth limit.

Preserve (all commented in `parquetWorkerClient.ts`): the `ready` handshake
(`workerLoaded`, deliberately not `workerHasAnswered`), `RESTART_BUDGET` replenished
only on a successful response, stream affinity (one id, many messages — cancel must
reach the same worker), `armTimeout` measuring time since the *last* message, and
transferables being neutered by posting. `isParquetWorkerEnabled()` for a partial pool =
"can any worker take work", since one live worker still beats the main thread.

## loaders.gl

| Candidate | Verdict |
|---|---|
| `@loaders.gl/parquet` wasm loaders | **No.** Pins `parquet-wasm@^0.6.1` — the 0.6.x line, where `ParquetFile.read` *silently ignores* `rowGroups` and reads the whole file projected. Silent, not an error: the Morton path would degrade to a full scan without failing. |
| `@loaders.gl/parquet` `ParquetReader` (pure JS) | **No.** Genuinely capable — full Thrift `FileMetaData` including `statistics`, `readColumnChunk()`, `getDictionary()`, and a `ReadableFile` that sources its own bytes. But it is a JS decoder behind a JS Thrift stack and we need it only for the footer. |
| `@loaders.gl/geoarrow` | Already transitive. Types and metadata helpers; nothing to adopt. |
| `@geoarrow/deck.gl-layers` | **No** — cannot do dynamic per-feature hide/fade. Settled. |

Cost if taken: 7.7 MB dist and 8 new runtime deps (`thrift`, `varint`, `node-int64`,
`int53`, `async-mutex`, `object-stream`, `isomorphic-ws`, `util`), inside the
loaders.gl family we pin in `pnpm-workspace.yaml`. **Revisit when it moves past 0.6.x** —
the objection is the pinned version, not the library.

## Upstream

| Ask | Where | State (2026-12-01) |
|---|---|---|
| Per-row-group statistics | [#863](https://github.com/kylebarron/parquet-wasm/issues/863) | **Open, untouched since our 2026-09-24 comment.** The only gap that still costs us code. |
| Byte-source hook on `ParquetFile` | [#906](https://github.com/kylebarron/parquet-wasm/pull/906) | Open. **No longer blocking** — `storeBackedParquetBlob` (#272) shims `ParquetFile.fromFile` over a store with no URL. |
| Projected reads | [#758](https://github.com/kylebarron/parquet-wasm/issues/758) | Closed; shipped in 0.8.0. |
| Row-group bytes from a buffer | [#804](https://github.com/kylebarron/parquet-wasm/issues/804) | Closed — declined on spec grounds, correctly. `ParquetFile` is the better shape. |
| Refused/ignored-range panic | not filed | Still unfiled. [#198](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/198) added a footer-path defence (an over-long response demotes to whole-file reads); the `ParquetFile` streaming path still has only `serverSupportsStreamingRanges`' two-shape probe. |

**Ordering: the migration depends on #192** (merged) — `ParquetFile` is the API that
panics on a refused range, so moving paths onto it is only safe above the restart budget.
