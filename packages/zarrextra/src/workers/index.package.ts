import {
  createWorkerChunkDecodeControls,
  defaultWorkerCount,
  type EnableWorkerChunkDecodeOptions,
} from './workerControls';
import { defaultWorkerUrl } from './workerUrl.package';

export type { ChunkCache, GetWorkerOptions } from '@fideus-labs/fizarrita';
export { decodeBytesInWorker, type WorkerByteCodec, workerByteCodec } from './workerByteCodec';
export type { EnableWorkerChunkDecodeOptions };
export { defaultWorkerCount };

const controls = createWorkerChunkDecodeControls(defaultWorkerUrl);

export const enableWorkerChunkDecode = controls.enableWorkerChunkDecode;
export const disableWorkerChunkDecode = controls.disableWorkerChunkDecode;
