#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { startHttp } from './http.ts';
import { createServer } from './server.ts';
import { DEFAULT_STATE_DIR, openStores } from './stores.ts';
import { viewStateIn } from './viewState.ts';

const USAGE = `spatialdata-mcp [folder] [--allow-origin <origin>]... [--max-viewers <n>] [--http <port>]

Serves the SpatialData stores under folder (default: the current directory) to an MCP
host over stdio. --allow-origin also permits stores on that web origin. --max-viewers
(default 3) is how many viewer tiles keep their data loaded.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'allow-origin': { type: 'string', multiple: true },
    http: { type: 'string' },
    'max-viewers': { type: 'string', default: '3' },
    help: { type: 'boolean', short: 'h' },
  },
});

const maxViewers = Number(values['max-viewers']);
if (values.help || positionals.length > 1 || !(Number.isInteger(maxViewers) && maxViewers > 0)) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}

// stdout carries the protocol; libraries that log must not write to it.
console.log = console.info = console.debug = console.error;

const stores = await openStores(positionals[0] ?? '.', values['allow-origin']);
const view = viewStateIn(DEFAULT_STATE_DIR);
if (values.http) {
  startHttp(stores, view, maxViewers, Number(values.http));
} else {
  await createServer(stores, view, maxViewers).connect(new StdioServerTransport());
  // The store server would otherwise keep the process alive after the host goes.
  process.stdin.on('end', () => {
    stores.close();
    process.exit(0);
  });
}
