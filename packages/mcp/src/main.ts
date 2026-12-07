#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { startHttp } from './http.ts';
import { createServer } from './server.ts';
import { DEFAULT_STATE_DIR, openStores } from './stores.ts';
import { viewStateIn } from './viewState.ts';

const USAGE = `spatialdata-mcp [folder] [--allow-origin <origin>]... [--http <port>]

Serves the SpatialData stores under folder (default: the current directory) to an MCP
host over stdio. --allow-origin also permits stores on that web origin.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'allow-origin': { type: 'string', multiple: true },
    http: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help || positionals.length > 1) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}

// stdout carries the protocol; libraries that log must not write to it.
console.log = console.info = console.debug = console.error;

const stores = await openStores(positionals[0] ?? '.', values['allow-origin']);
const view = viewStateIn(DEFAULT_STATE_DIR);
if (values.http) {
  startHttp(stores, view, Number(values.http));
} else {
  await createServer(stores, view).connect(new StdioServerTransport());
  // The store server would otherwise keep the process alive after the host goes.
  process.stdin.on('end', () => {
    stores.close();
    process.exit(0);
  });
}
