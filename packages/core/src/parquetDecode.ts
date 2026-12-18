import { type Table as ArrowTable, tableFromIPC } from 'apache-arrow';
import { MAIN_THREAD_DECODE, NO_MAIN_THREAD_DECODE } from './mainThreadDecode.js';
import {
  getParquetModule,
  type ParquetModule,
  type ParquetWasmMetadata,
} from './parquetWasmLoader.js';
import {
  decodeParquetPartsInWorker,
  ensureParquetWorker,
  isParquetWorkerEnabled,
  readParquetFooterInWorker,
} from './workers/parquetWorkerClient.js';

/** parquet-wasm on this thread, or a rejection naming why not. */
export function getMainThreadParquetModule(): Promise<ParquetModule> {
  // The comparison is spelled out here, not read from MAIN_THREAD_DECODE, so that the bundler
  // folds it while tree-shaking and leaves parquet-wasm out of the main bundle.
  return globalThis.__SPATIALDATA_MAIN_THREAD_DECODE__ === false
    ? Promise.reject(new Error(`Cannot read parquet here: ${NO_MAIN_THREAD_DECODE}.`))
    : getParquetModule();
}

export type ParquetFooter = { schema: ArrowTable; metadata: ParquetWasmMetadata };

/**
 * The parquet-wasm reads a source makes outside its worker-specific paths: footers and whole
 * small tables. They run in the parquet worker when it is up, so a build can leave parquet-wasm
 * off the main thread, and on this thread otherwise.
 */
export type ParquetDecode = {
  /** Whether {@link readFooter} can answer; parquet-wasm builds without `readMetadata` cannot. */
  canReadFooter(): Promise<boolean>;
  /** Schema and row-group layout, from a footer (with its 8-byte tail) or a whole file. */
  readFooter(bytes: Uint8Array): Promise<ParquetFooter>;
  /** The schema alone, as an empty Arrow table. */
  readSchema(bytes: Uint8Array): Promise<ArrowTable>;
  /** A whole parquet file, optionally projected to `columns`. */
  readTable(bytes: Uint8Array, columns?: string[]): Promise<ArrowTable>;
};

/** The footer and its tail, so a schema read does not copy a whole file to the worker. */
function footerOf(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) {
    return bytes;
  }
  const footerLength = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 8, 4).getInt32(
    0,
    true
  );
  const size = footerLength + 8;
  return size > 0 && size <= bytes.length ? bytes.subarray(bytes.length - size) : bytes;
}

function onThisThread(module: ParquetModule): ParquetDecode {
  const readSchema = async (bytes: Uint8Array) =>
    tableFromIPC(module.readSchema(bytes).intoIPCStream());
  return {
    canReadFooter: async () => typeof module.readMetadata === 'function',
    readFooter: async (bytes) => {
      if (!module.readMetadata) {
        throw new Error('parquet-wasm readMetadata is unavailable');
      }
      return { schema: await readSchema(bytes), metadata: module.readMetadata(bytes) };
    },
    readSchema,
    readTable: async (bytes, columns) =>
      tableFromIPC(
        module.readParquet(bytes, columns?.length ? { columns } : undefined).intoIPCStream()
      ),
  };
}

const inWorker: ParquetDecode = {
  canReadFooter: async () => true,
  readFooter: (bytes) => readParquetFooterInWorker(footerOf(bytes)),
  readSchema: async (bytes) => (await readParquetFooterInWorker(footerOf(bytes))).schema,
  readTable: async (bytes, columns) =>
    await decodeParquetPartsInWorker([bytes], columns?.length ? columns : undefined),
};

/**
 * {@link ParquetDecode} through the parquet worker while it runs, else through `mainThread`.
 * A worker request that fails is retried on this thread when the build has that decode, and
 * is otherwise reported with the worker's error.
 */
export function parquetDecode(mainThread: () => Promise<ParquetModule>): ParquetDecode {
  const run = async <T>(read: (decode: ParquetDecode) => Promise<T>): Promise<T> => {
    ensureParquetWorker();
    if (isParquetWorkerEnabled()) {
      try {
        return await read(inWorker);
      } catch (error) {
        if (!MAIN_THREAD_DECODE) {
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(`Parquet worker read failed (${reason}); ${NO_MAIN_THREAD_DECODE}.`, {
            cause: error,
          });
        }
        console.warn(
          '[@spatialdata/core] parquet worker read failed; reading on the main thread.',
          error
        );
      }
    }
    return read(onThisThread(await mainThread()));
  };
  return {
    canReadFooter: () => run((decode) => decode.canReadFooter()),
    readFooter: (bytes) => run((decode) => decode.readFooter(bytes)),
    readSchema: (bytes) => run((decode) => decode.readSchema(bytes)),
    readTable: (bytes, columns) => run((decode) => decode.readTable(bytes, columns)),
  };
}
