# Embed bundle size

Brief for the work on `apps/embed`'s single-file viewer (`dist/viewer.html`, the MCP App tile and
the anywidget). Context: [claude-embedding.md](claude-embedding.md).

The viewer is 29.7 MB (9.2 MB gzipped). Rendering is not the problem: 27 MB of it is WASM and worker
code, much of it duplicated or dead. Fixing the build roughly halves it without touching WebGL,
deck.gl or React. Getting under 10 MB, where the MCP SDK's stdio client takes the resource with no
`maxBufferSize` change, needs parquet out of the default tile.

## What is in it

Measured on `main` at 6c561ec (`vite build --config vite.viewer.config.ts`), base64 sizes as they
sit in the file:

| Part | Size | Why it is there |
| --- | --- | --- |
| parquet-wasm, main-thread copy | 8.8 MB | `@spatialdata/core` imports it for the decode it falls back to when the parquet worker fails |
| parquet worker (`@spatialdata/core/parquet-worker?worker&inline`) | 9.2 MB | its own parquet-wasm (8.8 MB) plus glue, as one inline string |
| codec worker as a `data:text/javascript;base64` URL | 4.3 MB | a bare `new URL("data:…", import.meta.url)` expression that nothing reads. It is zarrextra's or fizarrita's default worker URL, inlined by `assetsInlineLimit: Infinity` and kept because `new URL` can throw |
| codec worker (`zarrextra/codec-worker?raw`) | 3.2 MB | the one the viewer starts. Inlined unminified: `?raw` skips the worker build's minifier |
| codecs on the main thread (blosc, zstd, openjph, …) | 1.4 MB | main-thread decode fallback |
| everything else (React, deck.gl, Viv, luma, the app) | about 2.7 MB | |

The build also writes `dist/codec-worker-*.js` (1.4 MB), fizarrita's default worker as a sibling
file. A tile cannot load it, and the viewer never asks for it.

To repeat the breakdown, decode each long base64 run in the HTML and check for the `\0asm` magic
number. A script that does this takes a few minutes to write and is worth keeping beside the build.

## Order of work

Largest and safest first. Measure after each step and put the number in the PR.

1. **Remove the dead 4.3 MB worker URL.** Find which package's default `new URL(...)` it is.
   Either make the default lazy (built only when no `workerUrl` is passed, for example behind a
   function the caller never calls) or give hosts that bring their own worker an entry point
   without one. Also stop emitting the unused sibling file.
2. **One parquet-wasm, in the worker.** In embed builds, drop the main-thread copy behind a
   compile-time flag (`define`, so the minifier removes the code), not by deleting the fallback.
   With the flag off, a failed worker gives a clear error instead of a fallback. First check
   whether anything uses parquet-wasm on the main thread while the worker is running (metadata or
   schema reads). If something does, move it into the worker. Dynamic `import()` does not help:
   with `codeSplitting: false` and the single-file plugin, it is inlined just the same.
3. **The same flag for the main-thread codecs** (1.4 MB).
4. **Minify the codec worker.** Build it as a worker (`?worker&inline`, as the parquet worker is) or
   from a minified prebuilt asset, instead of `?raw`.
5. **Then look at rendering.** Measure the WebGL paths in deck.gl and luma only after steps 1–4.
   The whole of "everything else" is about 2.7 MB, so dropping WebGL saves less than any step above.
   It is still worth doing if it is cheap: the tile's hosts all have WebGPU. Use the same kind of
   flag, so the demo keeps WebGL.
6. **Parquet out of the default tile.** Options, not yet chosen:
   - fetch the parquet worker only when a store has parquet elements (Desktop allows fetching it
     from the loopback server into a blob worker; the CSP the spec requires by default does not);
   - a zarr-only tile, for stores whose points and shapes are zarr. That waits on the zarr
     points and shapes drafts (ADR 0006, `points-zarr-reader-spike.md`).

Steps 1–4 should bring the file to about 13 MB; step 6 to about 4 MB.

## Constraints

- **Flags, not deletion.** The demo, `sdjs serve` and the npm packages keep every fallback. Only
  the embed builds (`vite.viewer.config.ts`, `vite.viewer-widget.config.ts`) turn them off. Name the
  flags for what they remove (for example `MAIN_THREAD_DECODE`), and default them to on.
- **Know what a fallback buys before removing it.** Under the CSP the spec requires by default,
  blob workers and WASM compilation are both blocked (`script-src` without `wasm-unsafe-eval`), so a
  main-thread WASM fallback fails there too. Claude Desktop allows both, so there it is never used.
  The case where it might matter is an opaque-origin sandbox, where module workers fail. Check
  that case with the harness (`?sandbox=opaque`) and say what the flag costs there before turning
  it off.
- **No `SharedArrayBuffer`**, as now: embedded hosts are not cross-origin isolated.
- Keep one self-contained file. Hosts like marimo cannot serve sibling files.

## Checks

- The harness (`pnpm --filter @spatialdata/embed harness`) in `?csp=none`, `?csp=spec` and
  `?sandbox=opaque`: each reports what it did before, or the PR says what changed and why.
- A real store opens in the viewer tile: an image, labels, shapes and points (parquet), with
  `viewer_status` reporting no errors. The oranus demo store covers all of these.
- In Claude Desktop if available, since it is the only host measured so far.
- Repo tests and typecheck, as CI runs them.

## Not in scope

The viewer's behaviour, the MCP tools, and what the controller reports. intraspatial's planned
graph tile (`docs/mcp-graph-server.md` in that repo) faces the same limits and will reuse whatever
flag and worker conventions land here.
