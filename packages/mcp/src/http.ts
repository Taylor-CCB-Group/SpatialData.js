/** Loopback HTTP transport, for browser-based hosts such as the apps/embed harness. */
import { createServer as createHttpServer } from 'node:http';
import {
  localhostHostValidation,
  localhostOriginValidation,
  NodeStreamableHTTPServerTransport,
} from '@modelcontextprotocol/node';
import { createServer } from './server.ts';
import type { Stores } from './stores.ts';
import type { ViewStateStore } from './viewState.ts';

export function startHttp(
  stores: Stores,
  view: ViewStateStore,
  maxViewers: number,
  port: number
): void {
  const validateHost = localhostHostValidation();
  const validateOrigin = localhostOriginValidation();

  const httpServer = createHttpServer(async (req, res) => {
    if (!validateHost(req, res) || !validateOrigin(req, res)) return;
    if (req.headers.origin) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-Id'
      );
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, Mcp-Protocol-Version');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    // Stateless: a fresh server and transport per request.
    const server = createServer(stores, view, maxViewers);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error('MCP error:', error);
      if (!res.headersSent) res.writeHead(500).end();
    }
  });

  httpServer.listen(port, '127.0.0.1', () => {
    console.error(`MCP server: http://127.0.0.1:${port}/mcp`);
  });
}
