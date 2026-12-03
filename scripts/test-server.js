#!/usr/bin/env node
/**
 * Simple static file server for serving test fixtures.
 *
 * Serves the test-fixtures directory so that fixtures can be accessed
 * via HTTP URLs for testing with FetchStore.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE_SERVER_PORT } from './fixture-server-port.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, '..');
const fixturesDir = join(projectRoot, 'test-fixtures');

const PORT = FIXTURE_SERVER_PORT;

/**
 * Get MIME type for a file based on extension
 */
function getMimeType(filePath) {
  const ext = extname(filePath).toLowerCase();
  const mimeTypes = {
    '.json': 'application/json',
    '.zarr': 'application/octet-stream',
    '.zattrs': 'application/json',
    '.zarray': 'application/json',
    '.zgroup': 'application/json',
    '.zmetadata': 'application/json',
    '.html': 'text/html',
    '.txt': 'text/plain',
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

/**
 * Generate HTML directory listing
 */
/**
 * Escape HTML special characters
 */
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function generateDirectoryListing(files, currentPath, basePath) {
  const items = files
    .map((file) => {
      const isDir = file.isDirectory;
      const safeName = escapeHtml(file.name);
      const href = `${currentPath}/${encodeURIComponent(file.name)}${isDir ? '/' : ''}`;
      const icon = isDir ? '📁' : '📄';
      return `<li><a href="${href}">${icon} ${safeName}</a></li>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html>
<head>
  <title>Test Fixtures - ${currentPath}</title>
  <style>
    body { font-family: monospace; padding: 20px; }
    ul { list-style: none; padding: 0; }
    li { padding: 5px 0; }
    a { text-decoration: none; color: #0066cc; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <h1>Test Fixtures</h1>
  <p>Path: ${currentPath}</p>
  <ul>
    ${items}
  </ul>
</body>
</html>`;
}

/**
 * Parse a single-range `Range` header against a known file size.
 *
 * Returns `null` when the header is absent or is a form we deliberately ignore
 * (multiple ranges, a unit other than bytes) — the caller then serves a plain 200,
 * which is what RFC 9110 allows for a range we choose not to honour.
 * Returns `'unsatisfiable'` for a syntactically valid range that falls outside the
 * file, which must be a 416 rather than a 200.
 *
 * Suffix ranges (`bytes=-N`) are the shape that matters most here: the parquet
 * readers find the footer by asking for the last few bytes, and a server that
 * answers those with the whole file makes them read a garbage footer length.
 */
function parseRange(rangeHeader, size) {
  if (!rangeHeader) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') {
    return null;
  }

  let start;
  let end;
  if (rawStart === '') {
    // Suffix range: the last `rawEnd` bytes. Asking for more than the file holds
    // is legal and means "the whole file".
    const suffixLength = Number(rawEnd);
    if (suffixLength === 0) {
      return 'unsatisfiable';
    }
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }

  if (start >= size || start > end) {
    return 'unsatisfiable';
  }
  return { start, end };
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
};

// On errors too, so a browser sees the 404 instead of a CORS failure that looks like a network block.
const ERROR_HEADERS = { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' };

/**
 * Handle HTTP request
 */
async function handleRequest(req, res) {
  try {
    // Remove query string and normalize path
    const urlPath = new URL(req.url, `http://${req.headers.host}`).pathname;

    // Answer preflights whether or not the path exists, so a missing fixture's GET
    // still reaches the server and comes back as a readable 404.
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    // Identity/health endpoint so tooling (e.g. the vis dev preflight) can tell
    // an already-running SpatialData fixture server apart from a foreign server.
    if (urlPath === '/__fixture-health__') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'X-SpatialData-Fixture-Server': '1',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({ server: 'spatialdata-fixture-server', port: PORT }));
      return;
    }

    // Remove leading /test-fixtures if present (for cleaner URLs)
    let filePath = urlPath.startsWith('/test-fixtures')
      ? urlPath.slice('/test-fixtures'.length)
      : urlPath;

    // Remove leading slash
    filePath = filePath.startsWith('/') ? filePath.slice(1) : filePath;

    // Resolve to fixtures directory
    const fullPath = join(fixturesDir, filePath);

    // Security: ensure path is within fixtures directory
    if (!fullPath.startsWith(fixturesDir)) {
      res.writeHead(403, ERROR_HEADERS);
      res.end('Forbidden');
      return;
    }

    // Check if path exists
    const stats = await stat(fullPath).catch(() => null);

    if (!stats) {
      res.writeHead(404, ERROR_HEADERS);
      res.end('Not Found');
      return;
    }

    // Handle directory listing
    if (stats.isDirectory()) {
      const files = await readdir(fullPath, { withFileTypes: true });
      const fileList = files.map((file) => ({
        name: file.name,
        isDirectory: file.isDirectory(),
      }));

      const html = generateDirectoryListing(fileList, urlPath, '/test-fixtures');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
      return;
    }

    // Serve file
    const content = await readFile(fullPath);
    const mimeType = getMimeType(fullPath);

    // Add CORS headers for cross-origin requests
    const commonHeaders = {
      'Content-Type': mimeType,
      ...CORS_HEADERS,
      'Accept-Ranges': 'bytes',
    };

    const range = parseRange(req.headers.range, content.length);

    if (range === 'unsatisfiable') {
      res.writeHead(416, {
        ...commonHeaders,
        'Content-Range': `bytes */${content.length}`,
        'Content-Length': 0,
      });
      res.end();
      return;
    }

    if (range) {
      const body = content.subarray(range.start, range.end + 1);
      res.writeHead(206, {
        ...commonHeaders,
        'Content-Range': `bytes ${range.start}-${range.end}/${content.length}`,
        'Content-Length': body.length,
      });
      res.end(body);
      return;
    }

    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': content.length,
    });

    res.end(content);
  } catch (error) {
    console.error('Error handling request:', error);
    res.writeHead(500, ERROR_HEADERS);
    res.end('Internal Server Error');
  }
}

// Create and start server
const server = createServer(handleRequest);

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `Fixture server port ${PORT} is already in use. Run \`pnpm dev:stop\` to clear stale SpatialData dev processes, or set SPATIALDATA_FIXTURE_PORT to another port.`
    );
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, () => {
  console.log(`Test fixture server running at http://localhost:${PORT}`);
  console.log(`Serving fixtures from: ${fixturesDir}`);
  console.log(`\nAccess fixtures at: http://localhost:${PORT}/test-fixtures/`);
  console.log('Press Ctrl+C to stop\n');
});

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  server.close(() => {
    console.log('Server stopped');
    process.exit(0);
  });
});
