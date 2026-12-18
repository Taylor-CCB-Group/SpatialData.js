#!/usr/bin/env node
// What a single-file build is made of: node scripts/breakdown.mjs dist/viewer.html [...]
//
// Inlined WASM and workers sit in the file as long base64 runs or long string literals. This
// lists each one of 64 kB or more, names it (WASM by its `\0asm` magic, JS by marker strings),
// and looks inside decoded or quoted JS for more. What is left is the app's own code.
import { readFileSync, statSync } from 'node:fs';

const MIN = 64_000;
const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;

const B64 = new Uint8Array(128);
for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/') {
  B64[c.charCodeAt(0)] = 1;
}

/** Base64 runs, by a linear scan: a regex over a 9 MB run overflows the stack. */
function base64Runs(text) {
  const found = [];
  let start = -1;
  for (let i = 0; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 0;
    if (c < 128 && B64[c] === 1) {
      if (start < 0) start = i;
      continue;
    }
    if (start >= 0 && i - start >= MIN) {
      let end = i;
      while (text[end] === '=' && end - i < 2) end++;
      found.push({ start, end, type: 'base64' });
    }
    start = -1;
  }
  return found;
}

/**
 * Long string literals: a `?raw` import, or an inline worker's source. Bundlers put these right
 * after `=`, `(`, `,`, `:` or `[`; this scans from each such opening quote to the next unescaped
 * matching one. That finds them; it is not a JS tokenizer.
 */
function literals(text) {
  const found = [];
  for (const m of text.matchAll(/[=(,:[]\s*(["'`])/g)) {
    const quote = m[1];
    const start = m.index + m[0].length;
    let i = start;
    while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1;
    if (i - start >= MIN) found.push({ start, end: i, type: 'literal' });
  }
  return found;
}

function name(js) {
  const marks = [
    ['parquet', /readParquet|parquet_wasm|ParquetFile/],
    ['codecs', /blosc|zstd|openjph/i],
    ['worker', /self\.postMessage|onmessage/],
  ];
  return marks
    .filter(([, re]) => re.test(js))
    .map(([n]) => n)
    .join('+');
}

/** Rows for every inlined part of `text`, nested where one part holds another. */
function parts(text, depth = 0) {
  const lits = literals(text);
  const runs = base64Runs(text);
  // A literal that is one base64 run with a `data:` prefix is listed as the run.
  const outer = lits.filter(
    (l) => !runs.some((r) => r.start >= l.start && r.start - l.start < 64 && r.end >= l.end - 2)
  );
  const top = [
    ...outer,
    ...runs.filter((r) => !outer.some((l) => r.start >= l.start && r.end <= l.end)),
  ].sort((a, b) => a.start - b.start);
  return top.map((p) => {
    const before = text.slice(Math.max(0, p.start - 36), p.start).replace(/\s+/g, ' ');
    const row = { depth, size: p.end - p.start, before };
    if (p.type === 'base64') {
      const bytes = Buffer.from(text.slice(p.start, p.end), 'base64');
      if (bytes.readUInt32BE(0) === 0x0061736d) row.kind = 'wasm';
      else {
        const js = bytes.toString('utf8');
        row.kind = `js (base64) ${name(js)}`;
        row.inner = parts(js, depth + 1);
      }
    } else {
      const js = text.slice(p.start, p.end);
      row.kind = `js (string) ${name(js)}`;
      row.inner = parts(js, depth + 1);
    }
    return row;
  });
}

function print(rows) {
  for (const r of rows) {
    const pad = '  '.repeat(r.depth + 1);
    console.log(`${pad}${mb(r.size).padStart(8)}  ${r.kind.padEnd(30)} after …${r.before}`);
    if (r.inner) print(r.inner);
  }
}

for (const file of process.argv.slice(2)) {
  const text = readFileSync(file, 'utf8');
  const total = statSync(file).size;
  const rows = parts(text);
  console.log(`${file}: ${mb(total)}`);
  print(rows);
  const inlined = rows.reduce((sum, r) => sum + r.size, 0);
  console.log(`  ${mb(total - inlined).padStart(8)}  everything else`);
}
