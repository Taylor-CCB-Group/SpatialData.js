import { createCodecWorker } from '@fideus-labs/fizarrita';
import type { WorkerLike } from '@fideus-labs/worker-pool';
import { getChunkDecodeBackend } from '../chunkDecode';
import {
  type CodecConfig,
  DECODE_BYTES,
  type DecodeBytesRequest,
  isDecodeBytesReply,
} from './byteCodecProtocol';

let nextRequest = 0;

function request(worker: WorkerLike, message: DecodeBytesRequest): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const settle = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    const onMessage = (event: { data: unknown }) => {
      const reply = event.data;
      if (!isDecodeBytesReply(reply, message.id)) return;
      settle();
      if ('error' in reply) reject(new Error(reply.error));
      else resolve(reply.bytes);
    };
    const onError = (event: { message?: string }) => {
      settle();
      reject(new Error(event.message ?? 'Codec worker error'));
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(message, [message.bytes.buffer]);
  });
}

/**
 * Decode `bytes` with `codec` in the codec worker pool that `enableWorkerChunkDecode` started.
 * Fails if no pool is running: there is no main-thread fallback here by design.
 */
export async function decodeBytesInWorker(
  codec: CodecConfig,
  bytes: Uint8Array
): Promise<Uint8Array> {
  const backend = getChunkDecodeBackend();
  if (backend.kind !== 'fizarrita') {
    throw new Error(
      `Cannot decode ${codec.name}: this build has it only in the codec worker, and no worker pool is running`
    );
  }
  const workerUrl = backend.options?.workerUrl;
  const message: DecodeBytesRequest = {
    type: DECODE_BYTES,
    id: `${DECODE_BYTES}:${nextRequest++}`,
    codec,
    // A copy, so transferring it leaves the caller's buffer (often a view into a shard) intact.
    bytes: bytes.slice(),
  };
  const { promise } = backend.pool.runTasks([
    async (slot: WorkerLike | null) => {
      const worker = slot ?? createCodecWorker(workerUrl);
      try {
        return { worker, result: await request(worker, message) };
      } catch (error) {
        if (slot == null) worker.terminate();
        throw error;
      }
    },
  ]);
  const [decoded] = await promise;
  return decoded;
}

/**
 * A zarrita registry entry for `codecId` that decodes in the codec worker. Single-file builds
 * put these in place of numcodecs' blosc, zstd and lz4 so the main bundle carries no copy of
 * their WASM.
 */
export type WorkerByteCodec = {
  kind: 'bytes_to_bytes';
  decode(bytes: Uint8Array): Promise<Uint8Array>;
  encode(): never;
};

export function workerByteCodec(codecId: string): {
  codecId: string;
  fromConfig(configuration?: Record<string, unknown>): WorkerByteCodec;
} {
  return {
    codecId,
    fromConfig(configuration = {}) {
      const codec = { name: codecId, configuration };
      return {
        kind: 'bytes_to_bytes',
        decode: (bytes: Uint8Array) => decodeBytesInWorker(codec, bytes),
        encode(): never {
          throw new Error(
            `This build cannot encode ${codecId}: it decodes it only in the codec worker`
          );
        },
      };
    },
  };
}
