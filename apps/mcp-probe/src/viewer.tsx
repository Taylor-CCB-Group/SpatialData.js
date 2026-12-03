import { App } from '@modelcontextprotocol/ext-apps';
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
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import codecWorkerSource from 'zarrextra/codec-worker?raw';
import { z } from 'zod';

// The tile is one HTML document, so workers start from inlined code rather than sibling files.
ensureWorkers({
  codec: {
    workerUrl: URL.createObjectURL(new Blob([codecWorkerSource], { type: 'text/javascript' })),
  },
  parquet: { createWorker: () => new ParquetWorker() },
});

const viewerArgs = z.object({
  store_url: z.string(),
  coordinate_system: z.string().optional(),
  elements: z.array(z.string()).optional(),
});
type ViewerArgs = z.infer<typeof viewerArgs>;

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

type Loaded = { sd: SpatialData; cs: string | null; stack: RenderStack };

type ViewReport = {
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

let lastReport: ViewReport | undefined;
let reportTimer: ReturnType<typeof setTimeout> | undefined;

function reportText(r: ViewReport): string {
  const lines = [
    `SpatialData viewer: ${r.store_url}`,
    `phase: ${r.phase}${r.error ? ` — ${r.error}` : ''}`,
  ];
  if (r.coordinate_system !== undefined) {
    lines.push(
      `coordinate system: ${r.coordinate_system} (of ${r.coordinate_systems?.join(', ')})`
    );
  }
  if (r.drawn) lines.push(`drawn: ${r.drawn.join(', ') || 'nothing'}`);
  if (r.not_drawn?.length) lines.push(`in store, not drawn: ${r.not_drawn.join(', ')}`);
  for (const [id, msgs] of Object.entries(r.layer_errors ?? {}))
    lines.push(`ERROR ${id}: ${msgs.join('; ')}`);
  for (const [id, msgs] of Object.entries(r.layer_notices ?? {}))
    lines.push(`notice ${id}: ${msgs.join('; ')}`);
  if (r.view) lines.push(`view: ${JSON.stringify(r.view)}`);
  return lines.join('\n');
}

// Debounced: pan/zoom and status churn settle before the model context is replaced.
function scheduleReport(r: ViewReport): void {
  lastReport = r;
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => {
    app
      .updateModelContext({
        content: [{ type: 'text', text: reportText(r) }],
        structuredContent: r,
      })
      .catch((e: unknown) => console.warn('updateModelContext failed', e));
  }, 500);
}

function elementIds(sd: SpatialData): string[] {
  return ELEMENT_TYPES.flatMap(([group, type]) =>
    Object.keys(sd[group] ?? {}).map((key) => `${type}:${key}`)
  );
}

function Viewer({ args }: { args: ViewerArgs }) {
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
    readZarr(args.store_url).then(
      (sd) => {
        if (cancelled) return;
        const cs = pickCoordinateSystem(sd, args.coordinate_system);
        setLoaded({
          sd,
          cs,
          stack: cs ? defaultRenderStack(sd, cs, args.elements) : { schemaVersion: 2, entries: [] },
        });
      },
      (e: unknown) => {
        if (!cancelled) setError(String(e));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [args]);

  const onEntryStatusChange = useCallback((id: string, status: EntryStatus | undefined) => {
    setStatuses(({ [id]: _old, ...rest }) => (status ? { ...rest, [id]: status } : rest));
  }, []);

  useEffect(() => {
    if (error) {
      scheduleReport({ store_url: args.store_url, phase: 'failed', error });
      return;
    }
    if (!loaded) {
      scheduleReport({ store_url: args.store_url, phase: 'opening' });
      return;
    }
    const drawn = loaded.stack.entries.map((e) => e.id);
    const pick = (f: (s: EntryStatus) => string[]) =>
      Object.fromEntries(
        Object.entries(statuses)
          .map(([id, s]) => [id, f(s)] as const)
          .filter(([, msgs]) => msgs.length > 0)
      );
    scheduleReport({
      store_url: args.store_url,
      phase: 'open',
      coordinate_system: loaded.cs,
      coordinate_systems: loaded.sd.coordinateSystems,
      drawn,
      not_drawn: elementIds(loaded.sd).filter((id) => !drawn.includes(id)),
      layer_errors: pick((s) => s.errors.map((e) => `${e.resource}: ${e.error.message}`)),
      layer_notices: pick((s) => s.notices.map((n) => n.message)),
      ...(viewState ? { view: { target: viewState.target, zoom: viewState.zoom } } : {}),
    });
  }, [args.store_url, error, loaded, statuses, viewState]);

  const errorCount = Object.values(statuses).reduce((n, s) => n + s.errors.length, 0);
  const status = error
    ? `Failed: ${error}`
    : !loaded
      ? `Opening ${args.store_url}…`
      : `${loaded.cs ?? 'no coordinate system'} · ${loaded.stack.entries.map((e) => e.id).join(', ') || 'nothing to show'}${errorCount ? ` · ${errorCount} error(s)` : ''}`;

  return (
    <div className="frame">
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
      <div className="status">{status}</div>
    </div>
  );
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root is missing');
const root = createRoot(rootEl);

const app = new App({ name: 'SpatialData viewer', version: '0.1.0' }, {}, { autoResize: true });

// Input and result usually carry the same arguments; render once per distinct set.
let shownKey = '';
function show(input: unknown): void {
  const parsed = viewerArgs.safeParse(input ?? {});
  if (!parsed.success) return;
  const key = JSON.stringify(parsed.data);
  if (key === shownKey) return;
  shownKey = key;
  root.render(<Viewer args={parsed.data} />);
}
// The input may omit store_url; the server's default then comes back in the result.
app.ontoolinput = ({ arguments: input }) => show(input);
app.ontoolresult = (result) => show(result.structuredContent);

app.registerTool(
  'get_view',
  {
    title: 'Read viewer state',
    description: 'What the tile is showing: coordinate system, drawn elements, load errors, view.',
  },
  async () => ({
    content: [{ type: 'text', text: lastReport ? reportText(lastReport) : 'Nothing shown yet.' }],
    ...(lastReport ? { structuredContent: lastReport } : {}),
  })
);

await app.connect();
