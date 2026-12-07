/**
 * The viewer, independent of where it is mounted. Hosts (an MCP App tile, an anywidget)
 * only translate their inputs into `setInput` and forward `subscribe` to wherever their
 * state goes.
 */
import type { Device } from '@luma.gl/core';
import { webgpuAdapter } from '@luma.gl/webgpu';
import {
  disableParquetWorker,
  enableParquetWorker,
  readZarr,
  type SpatialData,
} from '@spatialdata/core';
import ParquetWorker from '@spatialdata/core/parquet-worker?worker&inline';
import {
  type EntryStatus,
  ensureWorkers,
  getChunkCache,
  type RenderStack,
  type RenderStackSpatialEntry,
  SpatialCanvasViewer,
  type ViewState,
} from '@spatialdata/vis';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import codecWorkerSource from 'zarrextra/codec-worker?raw';
import { disableWorkerChunkDecode, enableWorkerChunkDecode } from 'zarrextra/workers';
import { z } from 'zod';

// Every host gets one file, so workers start from inlined code rather than sibling files.
const codecWorkerUrl = URL.createObjectURL(
  new Blob([codecWorkerSource], { type: 'text/javascript' })
);
const createParquetWorker = () => new ParquetWorker();
let workers: 'unstarted' | 'running' | 'stopped' = 'unstarted';

function startWorkers(): void {
  if (workers === 'unstarted') {
    ensureWorkers({
      codec: { workerUrl: codecWorkerUrl },
      parquet: { createWorker: createParquetWorker },
    });
  } else if (workers === 'stopped') {
    // `ensureWorkers` only ever starts them once.
    enableWorkerChunkDecode({ workerUrl: codecWorkerUrl, cache: getChunkCache() });
    enableParquetWorker({ createWorker: createParquetWorker });
  }
  workers = 'running';
}

/** Ends the workers, with their WASM heaps, and drops the decoded chunks. */
function stopWorkers(): void {
  if (workers !== 'running') return;
  disableWorkerChunkDecode();
  disableParquetWorker();
  getChunkCache()?.clear();
  workers = 'stopped';
}

export const viewerInput = z.object({
  store_url: z.string(),
  coordinate_system: z.string().optional(),
  elements: z.array(z.string()).optional(),
  /** WebGPU unless the browser has no adapter, in which case WebGL. */
  backend: z.enum(['webgpu', 'webgl']).optional(),
});
export type ViewerInput = z.infer<typeof viewerInput>;

/** What the viewer is showing, in a form an agent or a notebook cell can read. */
export type ViewerState = {
  store_url: string;
  phase: 'opening' | 'open' | 'failed';
  error?: string;
  coordinate_system?: string | null;
  coordinate_systems?: string[];
  drawn?: string[];
  not_drawn?: string[];
  layer_errors?: Record<string, string[]>;
  layer_notices?: Record<string, string[]>;
  view?: { target?: unknown; zoom?: unknown };
  /** The device deck actually created, and why it differs from the request if it does. */
  backend?: string;
  backend_note?: string;
};

export interface ViewerController {
  /** Show a store; a repeat of the current input is ignored. */
  setInput(input: ViewerInput): void;
  getState(): ViewerState | undefined;
  /** Give up the data, workers and GPU device, offering a button that calls `onShow`. */
  release(onShow: () => void): void;
  /** Open the current input again after `release`. */
  resume(): void;
  /** Called once state has been still for a moment, so pan and zoom don't flood hosts. */
  subscribe(listener: (state: ViewerState) => void): () => void;
  destroy(): void;
}

export function describeState(s: ViewerState): string {
  const lines = [
    `SpatialData viewer: ${s.store_url}`,
    `phase: ${s.phase}${s.error ? ` — ${s.error}` : ''}`,
  ];
  if (s.coordinate_system !== undefined) {
    lines.push(
      `coordinate system: ${s.coordinate_system} (of ${s.coordinate_systems?.join(', ')})`
    );
  }
  if (s.backend) lines.push(`backend: ${s.backend}${s.backend_note ? ` (${s.backend_note})` : ''}`);
  if (s.drawn) lines.push(`drawn: ${s.drawn.join(', ') || 'nothing'}`);
  if (s.not_drawn?.length) lines.push(`in store, not drawn: ${s.not_drawn.join(', ')}`);
  for (const [id, msgs] of Object.entries(s.layer_errors ?? {})) {
    lines.push(`ERROR ${id}: ${msgs.join('; ')}`);
  }
  for (const [id, msgs] of Object.entries(s.layer_notices ?? {})) {
    lines.push(`notice ${id}: ${msgs.join('; ')}`);
  }
  if (s.view) lines.push(`view: ${JSON.stringify(s.view)}`);
  return lines.join('\n');
}

type ElementType = RenderStackSpatialEntry['source']['elementType'];
const ELEMENT_TYPES = [
  ['images', 'image'],
  ['labels', 'labels'],
  ['shapes', 'shapes'],
  ['points', 'points'],
] as const satisfies readonly (readonly [keyof SpatialData, ElementType])[];

function pickCoordinateSystem(sd: SpatialData, requested?: string): string | null {
  const all = sd.coordinateSystems;
  if (requested && all.includes(requested)) return requested;
  return all.includes('global') ? 'global' : (all[0] ?? null);
}

/**
 * Without an explicit list: the first image, every labels and shapes element, no points
 * (a transcripts table can be millions of rows; ask for it by name).
 */
function defaultRenderStack(sd: SpatialData, cs: string, only?: string[]): RenderStack {
  const entries: RenderStackSpatialEntry[] = [];
  for (const [group, elementType] of ELEMENT_TYPES) {
    const elements = Object.entries(sd[group] ?? {}).filter(([key, el]) =>
      only ? only.includes(key) : el.coordinateSystems.includes(cs)
    );
    const chosen = only
      ? elements
      : elementType === 'image'
        ? elements.slice(0, 1)
        : elementType === 'points'
          ? []
          : elements;
    for (const [key] of chosen) {
      entries.push({
        kind: 'spatial',
        id: `${elementType}:${key}`,
        visible: true,
        source: { elementType, elementKey: key },
        props: { opacity: elementType === 'image' ? 1 : 0.7 },
      });
    }
  }
  return { schemaVersion: 2, entries };
}

function elementIds(sd: SpatialData): string[] {
  return ELEMENT_TYPES.flatMap(([group, type]) =>
    Object.keys(sd[group] ?? {}).map((key) => `${type}:${key}`)
  );
}

type Backend = 'webgpu' | 'webgl';
type BackendChoice = { backend: Backend; note?: string };

let webgpuAdapterFound: Promise<boolean> | undefined;
function hasWebGPU(): Promise<boolean> {
  webgpuAdapterFound ??= (async () => {
    try {
      return Boolean(await navigator.gpu?.requestAdapter());
    } catch {
      return false;
    }
  })();
  return webgpuAdapterFound;
}

async function chooseBackend(requested: Backend = 'webgpu'): Promise<BackendChoice> {
  if (requested === 'webgl') return { backend: 'webgl' };
  return (await hasWebGPU())
    ? { backend: 'webgpu' }
    : { backend: 'webgl', note: 'no WebGPU adapter in this browser' };
}

type Loaded = { sd: SpatialData; cs: string | null; stack: RenderStack };

// Inline rather than a stylesheet: in marimo the widget lives in a shadow root.
const frameStyle: CSSProperties = { position: 'relative', height: '100%', background: '#000' };
const pausedStyle: CSSProperties = {
  display: 'flex',
  gap: 12,
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  color: '#ddd',
  font: '13px system-ui, sans-serif',
};
const statusStyle: CSSProperties = {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  padding: '4px 8px',
  color: '#ddd',
  background: 'rgb(0 0 0 / 0.55)',
  font: '12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace',
  pointerEvents: 'none',
};

type DataInput = Omit<ViewerInput, 'backend'>;

function Viewer({
  input,
  backend,
  onState,
}: {
  input: DataInput;
  backend: ViewerInput['backend'];
  onState: (s: ViewerState) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewState, setViewState] = useState<ViewState | null>(null);
  const [statuses, setStatuses] = useState<Record<string, EntryStatus>>({});
  const [choice, setChoice] = useState<BackendChoice | null>(null);
  const [deviceType, setDeviceType] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setChoice(null);
    setDeviceType(null);
    setStatuses({});
    void chooseBackend(backend).then((c) => {
      if (!cancelled) setChoice(c);
    });
    return () => {
      cancelled = true;
    };
  }, [backend]);

  // deck leaves the device it made alive, so destroy it once its canvas has gone.
  const device = useRef<Device | null>(null);
  useEffect(
    () => () => {
      const gone = device.current;
      device.current = null;
      setTimeout(() => gone?.destroy(), 0);
    },
    [choice?.backend]
  );

  // Stable per backend: deck creates its device once, from the first deckProps it sees.
  const deckProps = useMemo(() => {
    const onDeviceInitialized = (created: Device) => {
      device.current = created;
      setDeviceType(created.type);
    };
    return choice?.backend === 'webgpu'
      ? { deviceProps: { type: 'webgpu' as const, adapters: [webgpuAdapter] }, onDeviceInitialized }
      : { onDeviceInitialized };
  }, [choice?.backend]);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setError(null);
    setViewState(null);
    setStatuses({});
    readZarr(input.store_url).then(
      (sd) => {
        if (cancelled) return;
        const cs = pickCoordinateSystem(sd, input.coordinate_system);
        setLoaded({
          sd,
          cs,
          stack: cs
            ? defaultRenderStack(sd, cs, input.elements)
            : { schemaVersion: 2, entries: [] },
        });
      },
      (e: unknown) => {
        if (!cancelled) setError(String(e));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [input]);

  const onEntryStatusChange = useCallback((id: string, status: EntryStatus | undefined) => {
    setStatuses(({ [id]: _old, ...rest }) => (status ? { ...rest, [id]: status } : rest));
  }, []);

  useEffect(() => {
    if (error) {
      onState({ store_url: input.store_url, phase: 'failed', error });
      return;
    }
    if (!loaded) {
      onState({ store_url: input.store_url, phase: 'opening' });
      return;
    }
    const drawn = loaded.stack.entries.map((e) => e.id);
    const collect = (f: (s: EntryStatus) => string[]) =>
      Object.fromEntries(
        Object.entries(statuses)
          .map(([id, s]) => [id, f(s)] as const)
          .filter(([, msgs]) => msgs.length > 0)
      );
    onState({
      store_url: input.store_url,
      phase: 'open',
      coordinate_system: loaded.cs,
      coordinate_systems: loaded.sd.coordinateSystems,
      drawn,
      not_drawn: elementIds(loaded.sd).filter((id) => !drawn.includes(id)),
      layer_errors: collect((s) => s.errors.map((e) => `${e.resource}: ${e.error.message}`)),
      layer_notices: collect((s) => s.notices.map((n) => n.message)),
      ...(viewState ? { view: { target: viewState.target, zoom: viewState.zoom } } : {}),
      ...(deviceType ? { backend: deviceType } : {}),
      ...(choice?.note ? { backend_note: choice.note } : {}),
    });
  }, [input.store_url, error, loaded, statuses, viewState, deviceType, choice, onState]);

  const errorCount = Object.values(statuses).reduce((n, s) => n + s.errors.length, 0);
  const status = error
    ? `Failed: ${error}`
    : !loaded
      ? `Opening ${input.store_url}…`
      : `${loaded.cs ?? 'no coordinate system'} · ${loaded.stack.entries.map((e) => e.id).join(', ') || 'nothing to show'}${deviceType ? ` · ${deviceType}` : ''}${errorCount ? ` · ${errorCount} error(s)` : ''}`;

  return (
    <div style={frameStyle}>
      {loaded && choice && (
        <SpatialCanvasViewer
          key={choice.backend}
          deckProps={deckProps}
          spatialData={loaded.sd}
          coordinateSystem={loaded.cs}
          renderStack={loaded.stack}
          viewState={viewState}
          onViewStateChange={setViewState}
          onEntryStatusChange={onEntryStatusChange}
          style={{ width: '100%', height: '100%' }}
        />
      )}
      <div style={statusStyle}>{status}</div>
    </div>
  );
}

/** Mount a viewer in `el`, which must have a height. */
export function createViewer(el: HTMLElement): ViewerController {
  const root = createRoot(el);
  const listeners = new Set<(state: ViewerState) => void>();
  let state: ViewerState | undefined;
  let inputKey = '';
  // Kept by identity while unchanged, so a backend switch doesn't re-read the store.
  let data: DataInput | undefined;
  let dataKey = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onState = (next: ViewerState) => {
    state = next;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const listener of listeners) listener(next);
    }, 500);
  };

  let backend: ViewerInput['backend'];
  let onShow: (() => void) | null = null;

  const render = () => {
    if (onShow) {
      root.render(
        <div style={frameStyle}>
          <div style={pausedStyle}>
            <span>Paused to save memory{data ? `: ${data.store_url.split('/').pop()}` : ''}</span>
            <button type="button" onClick={onShow}>
              Show
            </button>
          </div>
        </div>
      );
    } else if (data) {
      startWorkers();
      root.render(<Viewer input={data} backend={backend} onState={onState} />);
    }
  };

  return {
    setInput(input) {
      const key = JSON.stringify(input);
      if (key === inputKey) return;
      inputKey = key;
      const { backend: nextBackend, ...nextData } = input;
      backend = nextBackend;
      const nextDataKey = JSON.stringify(nextData);
      if (!data || nextDataKey !== dataKey) {
        data = nextData;
        dataKey = nextDataKey;
      }
      render();
    },
    release(show) {
      clearTimeout(timer);
      state = undefined;
      onShow = show;
      render();
      // After React has unmounted the canvas, which still talks to the workers.
      setTimeout(stopWorkers, 0);
    },
    resume() {
      onShow = null;
      render();
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      clearTimeout(timer);
      listeners.clear();
      root.unmount();
    },
  };
}
