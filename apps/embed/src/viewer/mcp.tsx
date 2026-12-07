/** The viewer as an MCP App View: tool arguments in, model context out. */
import { App } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import { createViewer, describeState, viewerInput } from './createViewer';
import { type LiveSlot, liveSlot } from './liveViewers';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root is missing');
const viewer = createViewer(rootEl);

const app = new App({ name: 'SpatialData viewer', version: '0.1.0' }, {}, { autoResize: true });

// What the server adds to the tool result so tiles can share out the memory.
const placement = z.object({
  viewer_id: z.number().default(() => Date.now()),
  max_viewers: z.number().default(3),
});

let viewerId: number | undefined;
let slot: LiveSlot | undefined;
let paused = false;
let reported = '';

function report(state?: Record<string, unknown>): void {
  if (viewerId === undefined) return;
  const message = { viewer: viewerId, paused, ...(state ? { state } : {}) };
  const key = JSON.stringify(message);
  if (key === reported) return;
  reported = key;
  app.callServerTool({ name: 'report_view', arguments: message }).catch((e: unknown) => {
    // So the next state, even an identical one after a pan, sends it again.
    if (reported === key) reported = '';
    console.warn('report_view failed', e);
  });
}

function updateContext(text: string, structuredContent?: Record<string, unknown>): void {
  app
    .updateModelContext({ content: [{ type: 'text', text }], structuredContent })
    .catch((e: unknown) => console.warn('updateModelContext failed', e));
}

function pause(): void {
  paused = true;
  viewer.release(() => {
    paused = false;
    slot?.claim(Date.now());
    viewer.resume();
    report();
  });
  report();
  updateContext('This SpatialData viewer is paused to save memory.');
}

function show(input: unknown): void {
  const parsed = viewerInput.safeParse(input ?? {});
  if (!parsed.success) return;
  if (!slot) {
    const { viewer_id, max_viewers } = placement.parse(input);
    viewerId = viewer_id;
    slot = liveSlot(viewer_id, max_viewers, pause);
    if (slot.superseded) pause();
    else slot.claim(viewer_id);
  }
  viewer.setInput(parsed.data);
}
// The input names a store; the result carries its URL.
app.ontoolinput = ({ arguments: input }) => show(input);
app.ontoolresult = (result) => show(result.structuredContent);

// A fetch the host's CSP refuses only says "Failed to fetch"; this says why.
const blocked = new Set<string>();
document.addEventListener('securitypolicyviolation', (event) => {
  blocked.add(`${event.violatedDirective} blocked ${event.blockedURI}`);
});

viewer.subscribe((state) => {
  // So a server can answer the model in the same turn; model context only arrives with the
  // user's next message. Without `view`, so panning does not send a report.
  report({ ...state, view: undefined, ...(blocked.size > 0 ? { blocked: [...blocked] } : {}) });
  updateContext(describeState(state), state);
});

app.registerTool(
  'get_view',
  {
    title: 'Read viewer state',
    description: 'What the tile is showing: coordinate system, drawn elements, load errors, view.',
  },
  async () => {
    const state = viewer.getState();
    const none = paused ? 'Paused to save memory.' : 'Nothing shown yet.';
    return {
      content: [{ type: 'text', text: state ? describeState(state) : none }],
      ...(state ? { structuredContent: state } : {}),
    };
  }
);

await app.connect();
