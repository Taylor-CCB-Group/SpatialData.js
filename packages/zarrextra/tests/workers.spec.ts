import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getChunkDecodeBackend } from '../src/chunkDecode';
import { disableWorkerChunkDecode, enableWorkerChunkDecode } from '../src/workers/index';
import {
  disableWorkerChunkDecode as disablePackageWorkerChunkDecode,
  enableWorkerChunkDecode as enablePackageWorkerChunkDecode,
} from '../src/workers/index.package';

vi.mock('@fideus-labs/worker-pool', () => {
  class MockWorkerPool {
    terminateWorkers = vi.fn();
    constructor(readonly size: number) {}
  }
  return { WorkerPool: MockWorkerPool };
});

// The bundler's types are not a direct dependency, so derive them from vite's `build`.
type BuildResult = Awaited<ReturnType<typeof build>>;
type RollupOutput = Extract<BuildResult, { output: unknown }>;
type OutputItem = RollupOutput['output'][number];
type OutputChunk = Extract<OutputItem, { type: 'chunk' }>;

function rollupOutputs(output: BuildResult): RollupOutput[] {
  const outputs = Array.isArray(output) ? output : [output];
  return outputs.filter((o): o is RollupOutput => 'output' in o);
}

function isChunk(item: OutputItem): item is OutputChunk {
  return item.type === 'chunk';
}

describe('worker chunk decode setup', () => {
  afterEach(() => {
    disableWorkerChunkDecode();
    disablePackageWorkerChunkDecode();
  });

  it('enables the fizarrita chunk decode backend', () => {
    enableWorkerChunkDecode({ workers: 2 });
    const backend = getChunkDecodeBackend();
    expect(getChunkDecodeBackend()).toMatchObject({
      kind: 'fizarrita',
    });
    expect(backend.kind === 'fizarrita' && backend.options?.workerUrl).toBeTruthy();
  });

  it.each([
    [undefined, 4],
    [1, 2],
    [4, 2],
    [6, 4],
    [12, 8],
    [32, 8],
  ])('starts a default pool sized for %s cores at %s workers', (cores, size) => {
    vi.stubGlobal('navigator', { hardwareConcurrency: cores });
    try {
      expect(enableWorkerChunkDecode()).toMatchObject({ size });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('takes an explicit worker count, and refuses one that is not a positive integer', () => {
    expect(enableWorkerChunkDecode({ workers: 3 })).toMatchObject({ size: 3 });
    for (const bad of [0, -1, 2.5, Number.NaN]) {
      expect(() => enableWorkerChunkDecode({ workers: bad })).toThrow(RangeError);
    }
    // A refused count leaves the running pool in place.
    expect(getChunkDecodeBackend().kind).toBe('fizarrita');
  });

  it('resets to main-thread decode on disable', () => {
    const pool = enableWorkerChunkDecode({ workers: 2 });
    disableWorkerChunkDecode();
    expect(getChunkDecodeBackend()).toEqual({ kind: 'main' });
    expect(pool.terminateWorkers).toHaveBeenCalledOnce();
  });

  it('uses the packaged worker asset from the package entry', () => {
    enablePackageWorkerChunkDecode({ workers: 2 });
    const backend = getChunkDecodeBackend();
    expect(backend.kind).toBe('fizarrita');

    if (backend.kind !== 'fizarrita') {
      throw new Error(`Expected fizarrita backend, got ${backend.kind}`);
    }

    const workerUrl = String(backend.options?.workerUrl);
    expect(workerUrl).toContain('codec-worker.js');
    expect(workerUrl).not.toContain('codec-worker.ts');
  });

  it.each([
    // zarrextra's own codec-worker build.
    ['without tree-shaking', false],
    // An app bundling the source worker via `?worker`, as the vis demo does: fizarrita
    // declares `sideEffects: false`, so a bare import of its handler is dropped here.
    ['with tree-shaking', undefined],
  ])('bundles the fizarrita codec-worker message handler %s', async (_label, treeshake) => {
    const bundle = await build({
      configFile: false,
      logLevel: 'silent',
      build: {
        write: false,
        sourcemap: false,
        target: 'es2022',
        lib: {
          entry: resolve(
            fileURLToPath(new URL('.', import.meta.url)),
            '../src/workers/codec-worker.ts'
          ),
          formats: ['es'],
          fileName: () => 'codec-worker.js',
        },
        rollupOptions: {
          external: () => false,
          treeshake,
          output: {
            codeSplitting: false,
          },
        },
      },
    });

    const code = rollupOutputs(bundle)
      .flatMap((output) => output.output.filter(isChunk))
      .map((chunk) => chunk.code)
      .join('\n');

    expect(code).toContain('init_ok');
    expect(code).toContain('No pipeline for metaId');
  });
});
