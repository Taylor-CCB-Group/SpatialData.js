/**
 * The viewer, independent of where it is mounted. Hosts (an MCP App tile, an anywidget)
 * only translate their inputs into `setInput` and forward `subscribe` to wherever their
 * state goes.
 */
import { readZarr, type SpatialData } from '@spatialdata/core';
import ParquetWorker from '@spatialdata/core/parquet-worker?worker&inline';
import {
  type EntryStatus,
  ensureWorkers,
  type RenderStack,
  type RenderStackSpatialEntry,
  SpatialCanvasViewer,
  type ViewState,
} from '@spatialdata/vis';
import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import codecWorkerSource from 'zarrextra/codec-worker?raw';
import { z } from 'zod';

// Every host gets one file, so workers start from inlined code rather than sibling files.
ensureWorkers({
  codec: {
    workerUrl: URL.createObjectURL(new Blob([codecWorkerSource], { type: 'text/javascript' })),
  },
  parquet: { createWorker: () => new ParquetWorker() },
});

export const viewerInput = z.object({
  store_url: z.string(),
  coordinate_system: z.string().optional(),
  elements: z.array(z.string()).optional(),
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
};

export interface ViewerController {
  /** Show a store; a repeat of the current input is ignored. */
  setInput(input: ViewerInput): void;
  getState(): ViewerState | undefined;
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

type Loaded = { sd: SpatialData; cs: string | null; stack: RenderStack };

// Inline rather than a stylesheet: in marimo the widget lives in a shadow root.
const frameStyle: CSSProperties = { position: 'relative', height: '100%', background: '#000' };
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

function Viewer({ input, onState }: { input: ViewerInput; onState: (s: ViewerState) => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewState, setViewState] = useState<ViewState | null>(null);
  const [statuses, setStatuses] = useState<Record<string, EntryStatus>>({});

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
    });
  }, [input.store_url, error, loaded, statuses, viewState, onState]);

  const errorCount = Object.values(statuses).reduce((n, s) => n + s.errors.length, 0);
  const status = error
    ? `Failed: ${error}`
    : !loaded
      ? `Opening ${input.store_url}…`
      : `${loaded.cs ?? 'no coordinate system'} · ${loaded.stack.entries.map((e) => e.id).join(', ') || 'nothing to show'}${errorCount ? ` · ${errorCount} error(s)` : ''}`;

  return (
    <div style={frameStyle}>
      {loaded && (
        <SpatialCanvasViewer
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
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onState = (next: ViewerState) => {
    state = next;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const listener of listeners) listener(next);
    }, 500);
  };

  return {
    setInput(input) {
      const key = JSON.stringify(input);
      if (key === inputKey) return;
      inputKey = key;
      root.render(<Viewer input={input} onState={onState} />);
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
