import { type Table, tableFromIPC } from 'apache-arrow';
import { AFTER_WORKER_FAILS } from '../mainThreadDecode.js';
import type { ParquetWasmMetadata } from '../parquetWasmLoader.js';
import type { PointsFeatureCatalog } from '../pointsTiling.js';
import type { FlatShapeGeometry } from '../shapesGeometryDecode.js';
import type { PointsColumnarData } from '../spatialViewFit.js';
import {
  columnarDataFromWorkerResult,
  type ParquetRowGroupBytesChunk,
  type ParquetWorkerMessage,
  type ParquetWorkerPayload,
  type ParquetWorkerRequest,
  type ParquetWorkerResponse,
  type ParquetWorkerStreamChunk,
  type PointsBounds,
} from './parquetWorkerProtocol.js';

let worker: Worker | undefined;
let nextRequestId = 0;

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout?: ReturnType<typeof setTimeout>;
  /**
   * Set only for a STREAMING request, and only by {@link postStreamingRequest} — its
   * generator's sink, not a caller-supplied callback. Its presence makes an interim
   * message legal for this id, and tells the timeout and abort paths to cancel: a
   * stream the worker is not told about keeps fetching.
   */
  deliverChunk?: (chunk: ParquetWorkerStreamChunk) => void;
  /**
   * Whether any interim chunk has been delivered. A stream that fails after this
   * has already handed the caller usable rows, so the failure is not equivalent
   * to one that failed before producing anything — see the note on
   * {@link streamGeometryWithFeaturesInWorker}.
   */
  deliveredChunk: boolean;
  /** Detach the abort listener when the request settles, however it settles. */
  removeAbortListener?: () => void;
};

const pending = new Map<number, PendingRequest>();

// Safety net: if the worker was enabled but is not functionally wired (e.g. a
// host points enableParquetWorker() at a URL that loads but whose module never
// posts a response), a request would otherwise await forever. After this budget
// with no reply we reject the request so the caller falls back to the main
// thread (every *InWorker helper is wrapped in a try/catch fallback). Generous
// by default because a working worker legitimately spends many seconds decoding
// large parquet; the timeout is meant to catch a *silent* worker, not a slow one.
//
// It measures time SINCE THE LAST MESSAGE for this request, not time since the
// request was posted. For the request/response types those are the same thing —
// exactly one message ever arrives. For a stream they are not: a 4M-row preload
// runs for minutes while posting a batch every few hundred ms, and a
// time-since-posted budget would abandon a perfectly healthy stream mid-flight.
// Re-arming per message keeps the meaning the comment above claims: catch a
// worker that has gone silent, not one that is taking a while.
let requestTimeoutMs = 30_000;

/** Override the per-request worker timeout (ms). Set to 0/Infinity to disable. */
export function setParquetWorkerRequestTimeout(ms: number) {
  requestTimeoutMs = ms;
}

/**
 * The same silence budget, for readers that are not the worker.
 *
 * `ParquetFile.stream()` can also be driven on the main thread, where it has exactly
 * the failure this budget exists to catch: parquet-wasm answers a refused HTTP range by
 * panicking and leaving its promise unsettled. Sharing the knob keeps one meaning —
 * "catch a reader that has gone silent, not one that is slow" — and one thing for a
 * host to tune.
 */
export function parquetRequestTimeoutMs(): number {
  return requestTimeoutMs;
}

/** Remove a pending request, clearing its timeout, and return its callbacks. */
function settlePending(id: number) {
  const entry = pending.get(id);
  if (!entry) {
    return undefined;
  }
  if (entry.timeout !== undefined) {
    clearTimeout(entry.timeout);
  }
  entry.removeAbortListener?.();
  pending.delete(id);
  return entry;
}

/**
 * (Re)start the silence watchdog for a still-pending request. Called when the
 * request is posted and again after every message it receives, so the budget is
 * time-since-last-message; see {@link requestTimeoutMs}.
 */
function armTimeout(id: number) {
  const entry = pending.get(id);
  if (!entry) {
    return;
  }
  if (entry.timeout !== undefined) {
    clearTimeout(entry.timeout);
    entry.timeout = undefined;
  }
  if (!(requestTimeoutMs > 0 && Number.isFinite(requestTimeoutMs))) {
    return;
  }
  const budget = requestTimeoutMs;
  entry.timeout = setTimeout(() => {
    const stalled = settlePending(id);
    if (!stalled) {
      return;
    }
    if (stalled.deliverChunk) {
      // Stop the worker fetching a payload nobody is left to receive.
      cancelWorkerStream(id);
    }
    stalled.reject(
      new Error(
        stalled.deliveredChunk
          ? `Parquet worker stream went quiet for ${budget}ms; falling back to the main thread`
          : `Parquet worker did not respond within ${budget}ms; falling back to the main thread`
      )
    );
  }, budget);
}

/**
 * Ask the worker to abandon a stream, fire and forget.
 *
 * The cancel travels with a fresh id and registers no pending entry, so the
 * worker's acknowledgement lands on an unknown id and is ignored. Awaiting it
 * would only add a second request that can itself time out, on a path that is
 * already giving up.
 */
function cancelWorkerStream(streamRequestId: number) {
  const activeWorker = worker;
  if (!activeWorker) {
    return;
  }
  const message: ParquetWorkerMessage = {
    id: ++nextRequestId,
    direction: 'request',
    request: { type: 'cancelParquetStream', streamRequestId },
  };
  activeWorker.postMessage(message);
}

/**
 * Whether this worker has ever answered — the test for "did it actually load?".
 *
 * A worker whose URL 404s fires one `error` event and is then silent forever, which
 * has to be told apart from a live worker that threw on one request: the first is a
 * wiring mistake to give up on, the second leaves the worker usable.
 */
let workerHasAnswered = false;
/**
 * Set by the worker's unsolicited `ready` message, i.e. its bundle evaluated.
 *
 * This is the signal that tells a wiring mistake from a crash, and it is deliberately
 * NOT {@link workerHasAnswered}: parquet-wasm answers a refused HTTP range by panicking
 * with `RuntimeError: unreachable` and leaving its promise unsettled, so a perfectly
 * well-wired worker can die before it ever replies to anything. Keying on "has it
 * answered?" read that as "it never loaded" and switched the worker off for the rest of
 * the page.
 */
let workerLoaded = false;
/**
 * Options the live worker was started with, so a crash can be recovered by starting an
 * identical one. Without this a restart would have to re-derive the URL and would get
 * the default rather than the host's.
 */
let activeOptions: EnableParquetWorkerOptions = {};
/**
 * Restarts left for the current worker. Bounded because the crash may be deterministic —
 * a store whose every request panics would otherwise respawn forever, turning one broken
 * element into an unbounded loop of worker construction. Replenished by
 * {@link RESTART_BUDGET} when a request it was waiting for comes back SUCCESSFUL, so a
 * long session that hits an occasional bad range keeps recovering, while a worker that
 * only ever errors or crashes runs the budget down and stops.
 */
let restartsRemaining = 0;
const RESTART_BUDGET = 3;
/**
 * Latch: the worker failed to load, so `ensureParquetWorker` should stop rebuilding
 * it. An explicit `enableParquetWorker()` clears it — the caller is presumably
 * passing a different `workerUrl`.
 */
let startupFailed = false;

let enabled = false;
// Parquet worker is opt-in: hosts call enableParquetWorker() (or
// setParquetWorkerDefaultEnabled(true)) once they have wired the worker bundle.
// Auto-enabling in every browser caused loadPoints() to hang forever wherever
// the worker isn't functionally wired (e.g. Vite dev serving core from source),
// because the worker branch awaits a response that never arrives and the
// main-thread fallback only triggers on a rejection, not a stuck promise.
let defaultEnabled = false;

function ensureWorkerListener() {
  if (!worker) {
    return;
  }
  worker.onmessage = (event: MessageEvent<ParquetWorkerMessage>) => {
    const message = event.data;
    if (message.direction === 'ready') {
      workerLoaded = true;
      return;
    }
    if (message.direction === 'stream') {
      workerHasAnswered = true;
      // Deliberately `pending.get`, not `settlePending`: an interim message must
      // leave the entry in place, because the terminal response is still to come.
      // This is the whole difference between this protocol and the strict
      // request/response one it grew out of.
      const streaming = pending.get(message.id);
      if (!streaming?.deliverChunk) {
        // Either the request already settled (timed out, aborted, or the worker
        // died) and a batch was in flight behind the cancel, or a non-streaming
        // request somehow got one. Dropping it is right in both cases.
        return;
      }
      streaming.deliveredChunk = true;
      armTimeout(message.id);
      try {
        streaming.deliverChunk(message.chunk);
      } catch (error) {
        // The consumer threw on a batch, so it cannot use the rest of the stream.
        settlePending(message.id)?.reject(
          error instanceof Error ? error : new Error(String(error))
        );
        cancelWorkerStream(message.id);
      }
      return;
    }
    if (message.direction !== 'response') {
      return;
    }
    workerHasAnswered = true;
    const entry = settlePending(message.id);
    if (!entry) {
      return;
    }
    if (message.response.ok) {
      // Only a SUCCESSFUL answer to a request we were waiting for counts as recovery.
      // Refilling on any response let two weaker things vouch for the worker: an
      // `ok: false`, which says it is responsive but not that it is working, and a
      // reply landing on an unknown id — which every `cancelParquetStream` ack does,
      // by design. A worker that errors and then crashes on each attempt would have
      // refilled its own budget indefinitely, which is the unbounded respawn the
      // budget exists to stop.
      restartsRemaining = RESTART_BUDGET;
      entry.resolve(message.response.result);
    } else {
      entry.reject(new Error(message.response.error));
    }
  };
  worker.onerror = (event) => {
    const detail = event.message || 'Parquet worker error';
    if (workerLoaded || workerHasAnswered) {
      // Loaded, then died — the parquet-wasm panic case. Answering first does NOT make
      // it survivable: a panic poisons the wasm instance, so a worker that served the
      // metadata and catalog requests and then hit a refused range is just as dead as
      // one that never spoke. Gating recovery on "has not answered yet" made this, the
      // common case, unrecoverable, and left a dead worker installed with
      // `isParquetWorkerEnabled()` still true so every later request waited out
      // `armTimeout`. Nothing is wrong with the wiring, so replace it.
      restartAfterCrash(detail);
      return;
    }
    // Never answered, so it never loaded — usually a `workerUrl` that does not
    // resolve. Give up on it, rather than leave `isParquetWorkerEnabled()` true for
    // a worker that cannot reply: callers then take their main-thread fallback, and
    // the one caller without one fails immediately instead of hanging to a timeout.
    disableParquetWorker(
      new Error(
        `Parquet worker failed to start (${detail}); falling back to the main thread. ` +
          'If the worker bundle is not served next to @spatialdata/core, pass its URL: ' +
          'enableParquetWorker({ workerUrl }).'
      )
    );
    startupFailed = true; // After the disable, which clears it.
    console.warn(
      `[@spatialdata/core] parquet worker failed to start (${detail}); ` +
        `${AFTER_WORKER_FAILS}. Pass enableParquetWorker({ workerUrl }) with a ` +
        'bundler-resolved URL for @spatialdata/core/parquet-worker.'
    );
  };
}

type PostRequestOptions = {
  /**
   * Abandon the request when this fires. For a stream that also posts a cancel,
   * so a superseded load stops costing bandwidth in the worker rather than
   * merely stopping being listened to.
   */
  signal?: AbortSignal;
};

/**
 * Abandoning `signal` settles the pending entry and, for a stream, tells the worker
 * to stop fetching. Shared by the request/response and streaming posts.
 */
function attachAbort(id: number, entry: PendingRequest, signal: AbortSignal | undefined) {
  if (!signal) {
    return;
  }
  const onAbort = () => {
    const aborted = settlePending(id);
    if (!aborted) {
      return;
    }
    if (aborted.deliverChunk) {
      cancelWorkerStream(id);
    }
    aborted.reject(new DOMException('Aborted', 'AbortError'));
  };
  signal.addEventListener('abort', onAbort, { once: true });
  entry.removeAbortListener = () => {
    signal.removeEventListener('abort', onAbort);
  };
}

function postRequest<T>(
  request: ParquetWorkerRequest,
  transferables: Transferable[] = [],
  options: PostRequestOptions = {}
): Promise<T> {
  const activeWorker = worker;
  if (!activeWorker) {
    return Promise.reject(new Error('Parquet worker is not enabled'));
  }
  const { signal } = options;
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  const id = ++nextRequestId;
  return new Promise<T>((resolve, reject) => {
    const entry: PendingRequest = {
      resolve: resolve as (value: unknown) => void,
      reject,
      deliveredChunk: false,
    };
    pending.set(id, entry);
    attachAbort(id, entry, signal);
    armTimeout(id);
    const message: ParquetWorkerMessage = { id, direction: 'request', request };
    try {
      if (transferables.length > 0) {
        activeWorker.postMessage(message, transferables);
      } else {
        activeWorker.postMessage(message);
      }
    } catch (error) {
      // The request never left, so the entry registered a line ago describes
      // nothing: without this it sits in `pending` with an armed watchdog, and
      // `attachAbort`'s listener stays on the caller's signal for its lifetime.
      // A restart counts `pending` as its in-flight set, so a phantom entry also
      // makes the worker look busier than it is.
      settlePending(id);
      reject(describePostFailure(error, request, transferables));
    }
  });
}

/**
 * Whether a transferable has already been given away.
 *
 * `ArrayBuffer.prototype.detached` is ES2024 and this package's `lib` is ES2022, so
 * it is read through a structural type rather than by widening the whole package for
 * one diagnostic. Where it is missing, a detached buffer still reports `byteLength`
 * 0 — which an empty buffer does too, but an empty one would not have failed the
 * post that brought us here.
 */
function isDetachedBuffer(value: Transferable): boolean {
  if (!(value instanceof ArrayBuffer)) {
    return false;
  }
  const buffer: { detached?: boolean; byteLength: number } = value;
  return buffer.detached ?? buffer.byteLength === 0;
}

/**
 * Say what a refused `postMessage` means, because the browser will not.
 *
 * A payload whose buffers a previous request already TRANSFERRED fails here with
 * `DataCloneError: ArrayBuffer at index 0 is already detached` — no request type, no
 * path, and phrased as if the worker were at fault. Callers turn that into "worker
 * decode failed; falling back to the main thread", which is the wrong place to look:
 * the bytes were spent before the post, by whoever handed them over twice.
 *
 * Detaching is what makes the transfer worth having, so the fix is ownership, not
 * copying — `VShapesSource.loadFlatShapeGeometry` copies precisely because its bytes
 * come from a CACHE it must not empty, and
 * `VTableSource.readParquetRowGroupBytesByGroupIndex` copies its footer for the same
 * reason. Part bytes are whole files (100MB+ on a points element), so that path
 * cannot defend itself the same way; it has to be handed bytes nobody else holds,
 * and this names the failure when it is not.
 */
function describePostFailure(
  error: unknown,
  request: ParquetWorkerRequest,
  transferables: Transferable[]
): Error {
  const detached = transferables.some(isDetachedBuffer);
  if (!detached) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return new Error(
    `Cannot post ${request.type} to the parquet worker: its bytes were already ` +
      'transferred by an earlier request, so nothing is left to send. The payload ' +
      'has to be re-read rather than reused.',
    { cause: error }
  );
}

/**
 * Post a STREAMING request, yielding its interim chunks and returning the terminal
 * response's result.
 *
 * The worker boundary stays push (`postMessage` is push), so this sits on top of the
 * message plumbing: chunks land in a queue and the generator drains it. What it buys
 * is semantics the callback shape could only state in prose — partial failure is
 * `try`/`catch` around the loop, `break` runs the `finally` below and cancels, and
 * the queue makes read-ahead depth visible. Credit-based backpressure (the worker
 * waiting before decoding on) is a further step, worth taking only if depth hurts.
 *
 * No transferables: streaming requests carry plain descriptors and the worker
 * range-fetches the bytes itself.
 */
async function* postStreamingRequest<T>(
  request: ParquetWorkerRequest,
  options: PostRequestOptions = {}
): AsyncGenerator<ParquetWorkerStreamChunk, T> {
  const activeWorker = worker;
  if (!activeWorker) {
    throw new Error('Parquet worker is not enabled');
  }
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const id = ++nextRequestId;
  const queue: ParquetWorkerStreamChunk[] = [];
  let settled: { ok: true; value: T } | { ok: false; error: Error } | undefined;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };

  const entry: PendingRequest = {
    resolve: (value) => {
      settled = { ok: true, value: value as T };
      notify();
    },
    reject: (error) => {
      settled = { ok: false, error };
      notify();
    },
    deliveredChunk: false,
    deliverChunk: (chunk) => {
      queue.push(chunk);
      notify();
    },
  };
  pending.set(id, entry);
  attachAbort(id, entry, options.signal);
  armTimeout(id);
  activeWorker.postMessage({ id, direction: 'request', request } satisfies ParquetWorkerMessage);

  try {
    for (;;) {
      // Queue before terminal state, always: chunks that arrived alongside the end
      // (or a rejection) are still the caller's — dropping them would discard rows
      // the worker already decoded and sent.
      const chunk = queue.shift();
      if (chunk !== undefined) {
        yield chunk;
        continue;
      }
      if (settled) {
        if (settled.ok) {
          return settled.value;
        }
        throw settled.error;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    // The consumer left early — `break`, an exception, or collection. On a normal
    // end the message handler has already settled this id, so this is a no-op.
    if (pending.has(id)) {
      settlePending(id);
      cancelWorkerStream(id);
    }
  }
}

export function transferablesForParquetPayload(
  parts?: Uint8Array[],
  rowGroups?: ParquetRowGroupBytesChunk[]
): Transferable[] {
  const transferables: Transferable[] = [];
  if (parts) {
    for (const part of parts) {
      transferables.push(part.buffer);
    }
  }
  if (rowGroups) {
    for (const chunk of rowGroups) {
      transferables.push(chunk.schemaBytes.buffer, chunk.rowGroupBytes.buffer);
    }
  }
  return transferables;
}

function transferablesForRequest(request: ParquetWorkerRequest): Transferable[] {
  switch (request.type) {
    case 'decodeParquetRowFeatureCodes':
    case 'scanParquetFeatureCounts':
    case 'decodeParquetGeometryCapped':
    case 'decodeGeometryWithFeatures':
    case 'scanParquetByFeatureCodes':
    case 'scanParquetFeatureCatalog':
      return transferablesForParquetPayload(request.parts, request.rowGroups);
    case 'scanMortonRowGroupsInBounds':
      return transferablesForParquetPayload(undefined, request.rowGroups);
    case 'decodeShapesGeometry':
      return transferablesForParquetPayload(request.parts);
  }
  return [];
}

export type EnableParquetWorkerOptions = {
  /**
   * Where the worker bundle lives, from an import your bundler resolves. In Vite:
   * `import workerUrl from '@spatialdata/core/parquet-worker?worker&url'`.
   *
   * Omit only when core is loaded as published ESM without being re-bundled — a dev
   * server, an import map, a CDN — where `dist/parquet-worker.js` really does sit
   * next to the chunk asking for it.
   */
  workerUrl?: string | URL;
  /**
   * Build the Worker yourself, for bundlers that cannot hand back a URL for a
   * *bundled* worker. webpack is the case this exists for: it only builds a worker
   * when it can see the `new Worker(new URL(...))` form literally, and only when that
   * URL points at a file in your own source.
   *
   * ```ts
   * // parquetWorkerEntry.ts — one line, in YOUR source tree
   * import '@spatialdata/core/parquet-worker';
   * ```
   *
   * ```ts
   * enableParquetWorker({
   *   createWorker: () =>
   *     new Worker(new URL('./parquetWorkerEntry.ts', import.meta.url), {
   *       type: 'module',
   *     }),
   * });
   * ```
   *
   * The local file is not ceremony. Pointing the URL straight at the bare specifier —
   * `new URL('@spatialdata/core/parquet-worker', import.meta.url)` — resolves to this
   * package's published `dist/parquet-worker.js` and makes webpack emit *that file* as
   * a static asset, still carrying its relative imports to sibling chunks and a bare
   * `apache-arrow`: 9kB whose every import 404s. Measured, not theorised.
   *
   * A factory rather than a `Worker`, because enabling tears down and rebuilds: an
   * instance could only be used once. Takes precedence over {@link workerUrl}.
   */
  createWorker?: () => Worker;
};

/**
 * The published `dist/parquet-worker.js`, resolved at runtime — correct wherever core
 * is loaded as published ESM (dev server, import map, CDN). A bundled application
 * must pass `workerUrl` instead; see {@link enableParquetWorker}.
 *
 * Both details here were measured. `@vite-ignore` stays: without it *this* package's
 * lib build resolves the URL and bakes an absolute `/assets/parquet-worker-<hash>.js`
 * into the published chunk. And the filename stays a literal rather than the variable
 * `zarrextra/workers` hides its worker name behind (docs/worker-bundling): that trick
 * makes a consumer emit the published file as a *static asset*, which only works for
 * a self-contained worker. This one imports sibling chunks and bare `apache-arrow`,
 * so it emitted 11.5kB whose every import 404s.
 */
function defaultWorkerUrl(): URL | undefined {
  // `import.meta` is replaced with `{}` in this package's CJS output, so there is no
  // base to resolve against and `new URL(x, undefined)` throws `Invalid URL`. A CJS
  // host has to pass `workerUrl` or `createWorker`; say so rather than throw.
  // Read through `unknown` rather than asserting a shape: the cjs build replaces
  // `import.meta` with `{}`, so this genuinely may not be a string at runtime and the
  // type should say so rather than be talked out of it.
  const base: unknown = import.meta.url;
  if (typeof base !== 'string') {
    return undefined;
  }
  return new URL(/* @vite-ignore */ './parquet-worker.js', base);
}

export function isParquetWorkerEnabled(): boolean {
  return enabled && worker !== undefined;
}

/**
 * Replace a worker that loaded and then crashed, keeping the feature available.
 *
 * In-flight requests cannot be carried over — their transferables were neutered by the
 * post that killed the worker — so they are rejected with a reason that says recovery
 * happened. That is the honest outcome: the caller's retry runs against a live worker
 * instead of a permanently disabled one, which is the difference between a UI "Retry"
 * button that works and one that cannot ever succeed.
 */
function restartAfterCrash(detail: string) {
  if (restartsRemaining <= 0) {
    disableParquetWorker(
      new Error(`Parquet worker crashed repeatedly (${detail}); ${AFTER_WORKER_FAILS}.`)
    );
    startupFailed = true; // After the disable, which clears it.
    console.warn(
      `[@spatialdata/core] parquet worker crashed ${RESTART_BUDGET} times without ` +
        `recovering (${detail}); ${AFTER_WORKER_FAILS}.`
    );
    return;
  }
  const remaining = restartsRemaining - 1;
  const options = activeOptions;
  console.warn(
    `[@spatialdata/core] parquet worker crashed (${detail}); restarting it ` +
      `(${remaining} restart${remaining === 1 ? '' : 's'} left before giving up).`
  );
  // Reject before the rebuild so the reason names the crash: `enableParquetWorker`
  // tears the old worker down, and its generic "disabled" reason would otherwise be
  // what the caller reports for a worker that is already coming back.
  rejectAllPending(
    new Error(`Parquet worker crashed (${detail}) and was restarted; retry the request.`)
  );
  enableParquetWorker(options);
  restartsRemaining = remaining;
}

/**
 * Start the parquet worker, moving parquet decodes and scans off the main thread.
 *
 * A bundled application passes `workerUrl`, and the import that produces it is what
 * makes the worker part of that build — including the parquet-wasm the worker loads
 * on its own side. In Vite:
 *
 * ```ts
 * import workerUrl from '@spatialdata/core/parquet-worker?worker&url';
 * enableParquetWorker({ workerUrl });
 * ```
 *
 * Omit it only where core is not re-bundled; see {@link defaultWorkerUrl}.
 *
 * A worker that fails to load is switched off rather than left to time out, so a bad
 * URL costs performance, not correctness — except for
 * `loadPointsMatchingFeatureCodes`, which has no main-thread fallback and throws.
 * Gate any UI for it on {@link isParquetWorkerEnabled}.
 */
export function enableParquetWorker(options: EnableParquetWorkerOptions = {}) {
  if (typeof Worker === 'undefined') {
    return;
  }
  if (worker) {
    disableParquetWorker();
  }
  // A fresh attempt, even after a dead worker latched `ensureParquetWorker` off.
  startupFailed = false;
  workerHasAnswered = false;
  workerLoaded = false;
  activeOptions = options;
  restartsRemaining = RESTART_BUDGET;
  // Constructing a Worker can throw synchronously — a `createWorker` factory is host
  // code, and `new Worker` itself throws on a URL the browser rejects or a CSP that
  // forbids it. Everything else here treats a bad worker as a performance cost rather
  // than a failure, and a throw would break that promise by taking out the caller's
  // render instead. Degrade the same way a dead worker does.
  try {
    if (options.createWorker) {
      worker = options.createWorker();
    } else if (options.workerUrl) {
      worker = new Worker(options.workerUrl, { type: 'module' });
    } else {
      const url = defaultWorkerUrl();
      if (!url) {
        startupFailed = true;
        console.warn(
          '[@spatialdata/core] no default parquet worker URL is available in a CommonJS ' +
            'build; pass enableParquetWorker({ workerUrl }) or ({ createWorker }). ' +
            `${AFTER_WORKER_FAILS}.`
        );
        return;
      }
      worker = new Worker(url, { type: 'module' });
    }
  } catch (error) {
    worker = undefined;
    enabled = false;
    startupFailed = true;
    console.warn(
      `[@spatialdata/core] parquet worker could not be constructed (${
        error instanceof Error ? error.message : String(error)
      }); ${AFTER_WORKER_FAILS}.`
    );
    return;
  }
  ensureWorkerListener();
  enabled = true;
}

/** Fail every in-flight request with the same reason. */
function rejectAllPending(reason: Error) {
  for (const [id] of [...pending]) {
    settlePending(id)?.reject(reason);
  }
}

export function disableParquetWorker(reason?: Error) {
  enabled = false;
  // Teardown forgets what was learned about the worker that just went away.
  startupFailed = false;
  workerHasAnswered = false;
  workerLoaded = false;
  if (worker) {
    worker.terminate();
    worker = undefined;
  }
  rejectAllPending(reason ?? new Error('Parquet worker disabled'));
}

export function setParquetWorkerDefaultEnabled(value: boolean) {
  defaultEnabled = value;
}

export function ensureParquetWorker(options: EnableParquetWorkerOptions = {}) {
  if (!enabled && defaultEnabled && !startupFailed) {
    enableParquetWorker(options);
  }
}

export async function filterColumnarByFeatureCodesInWorker(
  data: PointsColumnarData,
  featureCodes: readonly number[] | undefined,
  sourceFeatureCodes: ArrayLike<number>
): Promise<PointsColumnarData> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    const { filterColumnarByFeatureCodes } = await import('../pointsTiling.js');
    return filterColumnarByFeatureCodes(data, featureCodes, sourceFeatureCodes);
  }

  const xs =
    data.data[0] instanceof Float32Array
      ? data.data[0]
      : Float32Array.from(data.data[0] as ArrayLike<number>);
  const ys =
    data.data[1] instanceof Float32Array
      ? data.data[1]
      : Float32Array.from(data.data[1] as ArrayLike<number>);
  const zs = data.data[2]
    ? data.data[2] instanceof Float32Array
      ? data.data[2]
      : Float32Array.from(data.data[2] as ArrayLike<number>)
    : undefined;

  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>({
    type: 'filterColumnarByFeatureCodes',
    xs,
    ys,
    zs,
    featureCodes,
    sourceFeatureCodes,
  });

  if (result.kind !== 'columnar') {
    throw new Error('Unexpected parquet worker response for filterColumnarByFeatureCodes');
  }
  return columnarDataFromWorkerResult(result);
}

export type DecodeParquetRowFeatureCodesInput = {
  parts?: Uint8Array[];
  rowGroups?: ParquetRowGroupBytesChunk[];
  columns: string[];
  maxRows?: number;
  featureKey: string;
  featureCodeColumnName?: string;
  featureCodeEntries?: ReadonlyArray<{ name: string; code: number }>;
};

export async function decodeParquetRowFeatureCodesInWorker(
  input: DecodeParquetRowFeatureCodesInput
): Promise<Int32Array | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    return null;
  }
  if (!input.parts?.length && !input.rowGroups?.length) {
    return null;
  }
  if (input.parts?.length && input.rowGroups?.length) {
    throw new Error('decodeParquetRowFeatureCodesInWorker requires parts or rowGroups, not both');
  }
  const request: Extract<ParquetWorkerRequest, { type: 'decodeParquetRowFeatureCodes' }> = {
    type: 'decodeParquetRowFeatureCodes',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'rowFeatureCodes') {
    throw new Error('Unexpected parquet worker response for decodeParquetRowFeatureCodes');
  }
  return result.codes;
}

export type ScanParquetFeatureCatalogInput = {
  rowGroups?: ParquetRowGroupBytesChunk[];
  parts: Uint8Array[];
  columns: string[];
  featureKey: string;
  featureCodeColumnName?: string;
  skipMortonSentinels?: boolean;
};

export async function scanParquetFeatureCatalogInWorker(
  input: ScanParquetFeatureCatalogInput
): Promise<PointsFeatureCatalog | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled() || input.parts.length === 0) {
    return null;
  }
  const request: Extract<ParquetWorkerRequest, { type: 'scanParquetFeatureCatalog' }> = {
    type: 'scanParquetFeatureCatalog',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'catalog') {
    throw new Error('Unexpected parquet worker response for scanParquetFeatureCatalog');
  }
  return result.catalog;
}

export type DecodeParquetGeometryCappedInput = ParquetWorkerPayload & {
  axisNames: string[];
  columns: string[];
  maxRows: number;
  featureKey?: string;
  featureCodeColumnName?: string;
  featureCodeEntries?: ReadonlyArray<{ name: string; code: number }>;
};

export async function decodeParquetGeometryCappedInWorker(
  input: DecodeParquetGeometryCappedInput
): Promise<{
  shape: number[];
  data: ArrayLike<number>[];
  featureCodes?: Int32Array;
} | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    return null;
  }
  if (!input.parts?.length && !input.rowGroups?.length) {
    return null;
  }
  if (input.parts?.length && input.rowGroups?.length) {
    throw new Error('decodeParquetGeometryCappedInWorker requires parts or rowGroups, not both');
  }
  const request: Extract<ParquetWorkerRequest, { type: 'decodeParquetGeometryCapped' }> = {
    type: 'decodeParquetGeometryCapped',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'columnar') {
    throw new Error('Unexpected parquet worker response for decodeParquetGeometryCapped');
  }
  const data = result.zs ? [result.xs, result.ys, result.zs] : [result.xs, result.ys];
  return {
    shape: result.shape,
    data,
    featureCodes: result.featureCodes,
  };
}

export type DecodeGeometryWithFeaturesInput = ParquetWorkerPayload & {
  axisNames: string[];
  columns: string[];
  maxRows?: number;
  featureKey: string;
  featureCodeColumnName?: string;
};

/**
 * Off-thread codes-with-geometry preload: decode geometry + per-row feature
 * codes + the feature catalog from one projected decode in the worker. The
 * caller fetches whole row-group (or part) bytes via async range reads, so the
 * CPU-heavy decode never blocks the main thread. Returns null when the worker is
 * disabled or the payload is empty (caller falls back to the main-thread decode).
 */
export async function decodeGeometryWithFeaturesInWorker(
  input: DecodeGeometryWithFeaturesInput
): Promise<{
  shape: number[];
  data: ArrayLike<number>[];
  featureCodes?: Int32Array;
  featureCatalog?: PointsFeatureCatalog;
} | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    return null;
  }
  if (!input.parts?.length && !input.rowGroups?.length) {
    return null;
  }
  if (input.parts?.length && input.rowGroups?.length) {
    throw new Error('decodeGeometryWithFeaturesInWorker requires parts or rowGroups, not both');
  }
  const request: Extract<ParquetWorkerRequest, { type: 'decodeGeometryWithFeatures' }> = {
    type: 'decodeGeometryWithFeatures',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'geometryWithFeatures') {
    throw new Error('Unexpected parquet worker response for decodeGeometryWithFeatures');
  }
  const data = result.zs ? [result.xs, result.ys, result.zs] : [result.xs, result.ys];
  return {
    shape: result.shape,
    data,
    ...(result.featureCodes ? { featureCodes: result.featureCodes } : {}),
    ...(result.featureCatalog ? { featureCatalog: result.featureCatalog } : {}),
  };
}

export type StreamGeometryWithFeaturesInput = {
  /**
   * Range-readable absolute URLs for the dataset's parts, in order. The CALLER
   * establishes that they are servable (`canStreamParquetByUrl` plus a
   * `serverSupportsStreamingRanges` probe per origin) — the worker cannot probe
   * cheaply, and the reader panics rather than erroring on a refused range.
   */
  partUrls: string[];
  axisNames: string[];
  featureKey: string;
  maxRows: number;
  batchSize: number;
  /** Superseded load: cancels the worker's fetching, not just our listening. */
  signal?: AbortSignal;
};

export type StreamGeometryWithFeaturesEnd = {
  /** Rows emitted across every batch — what the caller should have accumulated. */
  rows: number;
  /** False when a part's projection lacked the feature column; rows are uncoloured. */
  sawFeatureColumn: boolean;
};

/**
 * Progressive geometry+colour preload, decoded ENTIRELY in the worker.
 *
 * The worker range-fetches each part itself and posts batches back as it decodes
 * them, so the main thread's only per-batch work is copying the batch into its
 * accumulator. That is the point: the equivalent main-thread stream
 * (`VPointsSource.streamPointsWithFeaturesByUrl`) keeps the progressive paint but
 * does the parquet decode on the UI thread, which is where a 4M-row Xenium
 * element's tens of seconds of long tasks come from.
 *
 * Yields each decoded batch and RETURNS the stream's end summary — or `null` when
 * the worker is off or there is nothing to read, matching the other `*InWorker`
 * helpers, so the caller falls through to the main-thread stream.
 *
 * ON FAILURE it THROWS, even when batches were already yielded. There is no
 * partial-success return, deliberately: downstream reads `preloadTruncated` and the
 * row cap, not "how far did the stream get", so reporting a truncated preload as
 * success would silently drop points and skew the per-feature tallies. Throwing
 * sends the caller to the main-thread stream, which restarts from row 0.
 *
 * Batches already yielded are therefore not a commitment — the consumer took n
 * items, then it threw. They are safe to have painted: each carries the catalog
 * matching its own codes, reconciled by the same `remapRowFeatureCodes` handoff that
 * already spans preload and full scan. `break` tells the worker to stop fetching;
 * see {@link postStreamingRequest}.
 */
export async function* streamGeometryWithFeaturesInWorker(
  input: StreamGeometryWithFeaturesInput
): AsyncGenerator<ParquetWorkerStreamChunk, StreamGeometryWithFeaturesEnd | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    return null;
  }
  if (input.partUrls.length === 0 || input.maxRows <= 0) {
    return null;
  }
  const { signal, ...rest } = input;
  const request: Extract<ParquetWorkerRequest, { type: 'streamGeometryWithFeatures' }> = {
    type: 'streamGeometryWithFeatures',
    ...rest,
  };
  const result = yield* postStreamingRequest<
    Extract<ParquetWorkerResponse, { ok: true }>['result']
  >(request, signal ? { signal } : {});
  if (result.kind !== 'geometryWithFeaturesStreamEnd') {
    throw new Error('Unexpected parquet worker response for streamGeometryWithFeatures');
  }
  return { rows: result.rows, sawFeatureColumn: result.sawFeatureColumn };
}

export type DecodeShapesGeometryInput = {
  parts: Uint8Array[];
  geometryColumnName: string;
  geometryKind: 'polygon' | 'circle' | 'point';
};

/**
 * Off-thread shapes geometry decode: parse the WKB geometry column into flat
 * transferable buffers in the worker, so the CPU-heavy WKB parse never blocks the
 * main thread. Returns `null` when the worker is disabled or there are no bytes —
 * the caller falls back to the identical main-thread decode.
 */
export async function decodeShapesGeometryInWorker(
  input: DecodeShapesGeometryInput
): Promise<FlatShapeGeometry | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled() || input.parts.length === 0) {
    return null;
  }
  const request: Extract<ParquetWorkerRequest, { type: 'decodeShapesGeometry' }> = {
    type: 'decodeShapesGeometry',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind === 'shapesGeometryPolygon') {
    return {
      kind: 'polygon',
      positions: result.positions,
      startIndices: result.startIndices,
      parts: result.parts,
      featureCount: result.featureCount,
      tessellation: result.tessellation,
    };
  }
  if (result.kind === 'shapesGeometryPoint') {
    return { kind: 'point', xs: result.xs, ys: result.ys, featureCount: result.featureCount };
  }
  throw new Error('Unexpected parquet worker response for decodeShapesGeometry');
}

export async function countFeatureCodesInWorker(
  sourceFeatureCodes: ArrayLike<number>
): Promise<Map<number, number>> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    const { countFeatureCodesHistogram } = await import('../pointsFeatures.js');
    return countFeatureCodesHistogram(sourceFeatureCodes);
  }
  const codesArray =
    sourceFeatureCodes instanceof Int32Array
      ? sourceFeatureCodes
      : Int32Array.from(sourceFeatureCodes);
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>({
    type: 'countFeatureCodes',
    sourceFeatureCodes: codesArray,
  });
  if (result.kind !== 'featureCounts') {
    throw new Error('Unexpected parquet worker response for countFeatureCodes');
  }
  const counts = new Map<number, number>();
  for (let index = 0; index < result.codes.length; index += 1) {
    counts.set(result.codes[index], result.counts[index]);
  }
  return counts;
}

export type ScanParquetFeatureCountsInput = ParquetWorkerPayload & {
  featureKey: string;
  featureCodeColumnName?: string;
};

export async function scanParquetFeatureCountsInWorker(
  input: ScanParquetFeatureCountsInput
): Promise<Map<number, number> | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    return null;
  }
  if (!input.parts?.length && !input.rowGroups?.length) {
    return null;
  }
  const request: Extract<ParquetWorkerRequest, { type: 'scanParquetFeatureCounts' }> = {
    type: 'scanParquetFeatureCounts',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'featureCounts') {
    throw new Error('Unexpected parquet worker response for scanParquetFeatureCounts');
  }
  const counts = new Map<number, number>();
  for (let index = 0; index < result.codes.length; index += 1) {
    counts.set(result.codes[index], result.counts[index]);
  }
  return counts;
}

export type ScanParquetByFeatureCodesInput = ParquetWorkerPayload & {
  /** Stream variant: the worker fetches only the projected columns from this URL
   * (see the protocol type). Mutually exclusive with `parts`/`rowGroups`. */
  streamUrl?: string;
  streamRowGroups?: number[];
  streamColumns?: string[];
  axisNames: string[];
  featureKey: string;
  featureCodeColumnName?: string;
  featureCodes: readonly number[];
  memoryCap: number;
  /** Authoritative name→code entries for dict-only elements (no code column). */
  featureCodeEntries?: ReadonlyArray<{ name: string; code: number }>;
};

export async function scanParquetByFeatureCodesInWorker(
  input: ScanParquetByFeatureCodesInput
): Promise<{
  data: PointsColumnarData;
  matchedRows: number;
  scannedRows: number;
} | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    return null;
  }
  if (!input.parts?.length && !input.rowGroups?.length && !input.streamUrl) {
    return null;
  }
  const request: Extract<ParquetWorkerRequest, { type: 'scanParquetByFeatureCodes' }> = {
    type: 'scanParquetByFeatureCodes',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'columnarScan') {
    throw new Error('Unexpected parquet worker response for scanParquetByFeatureCodes');
  }
  return {
    data: columnarDataFromWorkerResult(result),
    matchedRows: result.matchedRows,
    scannedRows: result.scannedRows,
  };
}

export type ScanMortonRowGroupsInBoundsInput = {
  rowGroups: ParquetRowGroupBytesChunk[];
  bounds: PointsBounds;
  axisNames: string[];
  mortonCodeColumnName: string;
  featureCodeColumnName?: string;
  featureCodes?: readonly number[];
  passthroughColumns?: readonly string[];
};

export async function scanMortonRowGroupsInBoundsInWorker(
  input: ScanMortonRowGroupsInBoundsInput
): Promise<PointsColumnarData | null> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled() || input.rowGroups.length === 0) {
    return null;
  }
  const request: Extract<ParquetWorkerRequest, { type: 'scanMortonRowGroupsInBounds' }> = {
    type: 'scanMortonRowGroupsInBounds',
    ...input,
  };
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>(
    request,
    transferablesForRequest(request)
  );
  if (result.kind !== 'columnar') {
    throw new Error('Unexpected parquet worker response for scanMortonRowGroupsInBounds');
  }
  return columnarDataFromWorkerResult(result);
}

/**
 * A parquet footer read in the worker: the schema as an Arrow table, and the row-group layout
 * in the shape `readMetadata` gives on the main thread, as plain numbers rather than wasm
 * handles. Accepts a footer (with its 8-byte tail) or a whole file.
 */
export async function readParquetFooterInWorker(
  footerBytes: Uint8Array
): Promise<{ schema: Table; metadata: ParquetWasmMetadata }> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    throw new Error('Parquet worker is required for readParquetFooterInWorker');
  }
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>({
    type: 'readParquetFooter',
    footerBytes,
  });
  if (result.kind !== 'parquetFooter') {
    throw new Error('Unexpected parquet worker response for readParquetFooter');
  }
  const { numRows, rowGroups } = result;
  return {
    schema: tableFromIPC(result.schemaIpc),
    metadata: {
      fileMetadata: () => ({ numRows: () => numRows }),
      numRowGroups: () => rowGroups.length / 3,
      rowGroup: (index) => ({
        numRows: () => rowGroups[index * 3],
        fileOffset: () => rowGroups[index * 3 + 1],
        compressedSize: () => rowGroups[index * 3 + 2],
      }),
    },
  };
}

export async function decodeParquetPartsInWorker(
  parts: Uint8Array[],
  columns?: string[],
  maxRows?: number
): Promise<ReturnType<typeof tableFromIPC>> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    throw new Error('Parquet worker is required for decodeParquetPartsInWorker');
  }
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>({
    type: 'decodeParquetParts',
    parts,
    columns,
    maxRows,
  });
  if (result.kind !== 'parquetTable') {
    throw new Error('Unexpected parquet worker response for decodeParquetParts');
  }
  return tableFromIPC(result.tableIpc);
}

export async function buildFeatureCatalogInWorker(
  featureKey: string,
  tableIpc: Uint8Array
): Promise<PointsFeatureCatalog> {
  ensureParquetWorker();
  if (!isParquetWorkerEnabled()) {
    throw new Error('Parquet worker is required for buildFeatureCatalogInWorker');
  }
  const result = await postRequest<Extract<ParquetWorkerResponse, { ok: true }>['result']>({
    type: 'buildFeatureCatalog',
    featureKey,
    tableIpc,
  });
  if (result.kind !== 'catalog') {
    throw new Error('Unexpected parquet worker response for buildFeatureCatalog');
  }
  return result.catalog;
}
