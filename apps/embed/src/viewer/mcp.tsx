/** The viewer as an MCP App View: tool arguments in, model context out. */
import { App } from '@modelcontextprotocol/ext-apps';
import { createViewer, describeState, viewerInput } from './createViewer';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root is missing');
const viewer = createViewer(rootEl);

const app = new App({ name: 'SpatialData viewer', version: '0.1.0' }, {}, { autoResize: true });

function show(input: unknown): void {
  const parsed = viewerInput.safeParse(input ?? {});
  if (parsed.success) viewer.setInput(parsed.data);
}
// The input may omit store_url; the server's default then comes back in the result.
app.ontoolinput = ({ arguments: input }) => show(input);
app.ontoolresult = (result) => show(result.structuredContent);

viewer.subscribe((state) => {
  app
    .updateModelContext({
      content: [{ type: 'text', text: describeState(state) }],
      structuredContent: state,
    })
    .catch((e: unknown) => console.warn('updateModelContext failed', e));
});

app.registerTool(
  'get_view',
  {
    title: 'Read viewer state',
    description: 'What the tile is showing: coordinate system, drawn elements, load errors, view.',
  },
  async () => {
    const state = viewer.getState();
    return {
      content: [{ type: 'text', text: state ? describeState(state) : 'Nothing shown yet.' }],
      ...(state ? { structuredContent: state } : {}),
    };
  }
);

await app.connect();
