import { App } from '@modelcontextprotocol/ext-apps';
import { readZarr, type SpatialData } from '@spatialdata/core';
import ParquetWorker from '@spatialdata/core/parquet-worker?worker&inline';
import {
  ensureWorkers,
  type RenderStack,
  type RenderStackSpatialEntry,
  SpatialCanvasViewer,
  type ViewState,
} from '@spatialdata/vis';
import { useEffect, useState } from 'react';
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

function Viewer({ args }: { args: ViewerArgs }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewState, setViewState] = useState<ViewState | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setError(null);
    setViewState(null);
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

  const status = error
    ? `Failed: ${error}`
    : !loaded
      ? `Opening ${args.store_url}…`
      : `${loaded.cs ?? 'no coordinate system'} · ${loaded.stack.entries.map((e) => e.id).join(', ') || 'nothing to show'}`;

  return (
    <div className="frame">
      {loaded && (
        <SpatialCanvasViewer
          spatialData={loaded.sd}
          coordinateSystem={loaded.cs}
          renderStack={loaded.stack}
          viewState={viewState}
          onViewStateChange={setViewState}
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
// The input may omit store_url; the server's default then comes back in the result.
app.ontoolinput = ({ arguments: input }) => {
  const parsed = viewerArgs.safeParse(input ?? {});
  if (parsed.success) root.render(<Viewer args={parsed.data} />);
};
app.ontoolresult = (result) => {
  const parsed = viewerArgs.safeParse(result.structuredContent);
  if (parsed.success) root.render(<Viewer args={parsed.data} />);
};
await app.connect();
