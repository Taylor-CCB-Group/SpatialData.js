import { readFile } from 'node:fs/promises';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { describeStore } from './describe.ts';
import type { Stores } from './stores.ts';
import { tileState, type ViewStateStore } from './viewState.ts';

const VIEWER_URI = 'ui://spatialdata/viewer.html';
// app/ sits beside both src/ and dist/.
const VIEWER_FILE = new URL('../app/viewer.html', import.meta.url);

const store = z
  .string()
  .describe('A store path from list_stores, or the URL of a store on an allowed origin.');

const reply = (value: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  structuredContent: value,
});

export function createServer(stores: Stores, view: ViewStateStore): McpServer {
  const server = new McpServer({ name: 'spatialdata', version: '0.0.0' });

  server.registerTool(
    'list_stores',
    {
      title: 'List SpatialData stores',
      description: 'The SpatialData .zarr stores in the folder this server was given.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => reply({ stores: await stores.list() })
  );

  server.registerTool(
    'describe_store',
    {
      title: 'Describe SpatialData store',
      description:
        "A store's coordinate systems, elements (images, labels, shapes, points) and tables.",
      inputSchema: z.object({ store }),
      annotations: { readOnlyHint: true },
    },
    async (args) => reply(await describeStore(await stores.urlFor(args.store)))
  );

  registerAppTool(
    server,
    'show_spatialdata',
    {
      title: 'Show SpatialData store',
      description:
        'Open a viewer tile on a store: by default the first image and every labels and shapes ' +
        'element in one coordinate system. Points are only drawn when named in `elements`.',
      inputSchema: z.object({
        store,
        coordinate_system: z
          .string()
          .describe("Defaults to 'global', else the first one found.")
          .optional(),
        elements: z
          .array(z.string())
          .describe('Element names to draw instead of the default selection.')
          .optional(),
        backend: z
          .enum(['webgpu', 'webgl'])
          .describe('Defaults to WebGPU, falling back to WebGL where there is no adapter.')
          .optional(),
      }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: VIEWER_URI } },
    },
    async ({ store: name, coordinate_system, elements, backend }) => {
      const store_url = await stores.urlFor(name);
      await view.expect(store_url);
      return {
        content: [
          {
            type: 'text',
            text:
              `Opening a viewer on ${name}. This does not mean it loaded: ` +
              'call viewer_status to find out what it is showing, or why it failed.',
          },
        ],
        // The tile reads its input from here: it needs the URL, not the name.
        structuredContent: { store_url, coordinate_system, elements, backend },
      };
    }
  );

  server.registerTool(
    'viewer_status',
    {
      title: 'Check the viewer',
      description:
        'What the viewer from the last show_spatialdata call is showing, or its error. ' +
        'Waits while it is still opening.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      const state = await view.settled(20_000);
      if (state) return reply(state);
      return reply({
        phase: 'unknown',
        note: 'The viewer has not reported. It may not have been drawn by this host.',
      });
    }
  );

  // Hidden from the model: the tile calls this.
  registerAppTool(
    server,
    'report_view',
    {
      title: 'Report viewer state',
      description: 'Called by the viewer tile to record what it is showing.',
      inputSchema: z.object({ state: tileState }),
      _meta: { ui: { resourceUri: VIEWER_URI, visibility: ['app'] } },
    },
    async ({ state }) => {
      await view.report(state);
      return { content: [{ type: 'text', text: 'Recorded.' }] };
    }
  );

  registerAppResource(
    server,
    'SpatialData viewer',
    VIEWER_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: VIEWER_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: await readFile(VIEWER_FILE, 'utf8'),
          _meta: { ui: { csp: { connectDomains: stores.origins } } },
        },
      ],
    })
  );

  return server;
}
