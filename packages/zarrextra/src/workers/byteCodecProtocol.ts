import * as zarr from 'zarrita';

/**
 * A bytes-to-bytes decode the main thread hands to the codec worker, for builds that keep the
 * compression codecs (blosc, zstd, lz4) only in the worker. The id is a string so fizarrita's
 * own dispatcher, which routes numeric ids, never takes the reply for one of its requests.
 */
export const DECODE_BYTES = 'zarrextra:decode-bytes';

export type CodecConfig = { name: string; configuration?: Record<string, unknown> };

export type DecodeBytesRequest = {
  type: typeof DECODE_BYTES;
  id: string;
  codec: CodecConfig;
  bytes: Uint8Array;
};

export type DecodeBytesReply =
  | { type: typeof DECODE_BYTES; id: string; bytes: Uint8Array }
  | { type: typeof DECODE_BYTES; id: string; error: string };

type BytesDecoder = { decode(bytes: Uint8Array): Uint8Array | Promise<Uint8Array> };
type BytesCodecEntry = {
  fromConfig(config: unknown, meta: { data_type: string; chunk_shape: number[] }): BytesDecoder;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A registry entry is usually a codec class, so a function with a static `fromConfig`. */
function isBytesCodecEntry(value: unknown): value is BytesCodecEntry {
  return (
    (typeof value === 'function' || isRecord(value)) &&
    'fromConfig' in value &&
    typeof value.fromConfig === 'function'
  );
}

export function isDecodeBytesRequest(message: unknown): message is DecodeBytesRequest {
  return isRecord(message) && message.type === DECODE_BYTES && typeof message.id === 'string';
}

export function isDecodeBytesReply(message: unknown, id: string): message is DecodeBytesReply {
  return isRecord(message) && message.type === DECODE_BYTES && message.id === id;
}

/** Decode one request with this thread's zarrita registry: the worker side of the exchange. */
export async function handleDecodeBytes(request: DecodeBytesRequest): Promise<DecodeBytesReply> {
  const { id, codec, bytes } = request;
  try {
    const entry: unknown = await zarr.registry.get(codec.name)?.();
    if (!isBytesCodecEntry(entry)) {
      throw new Error(`No codec "${codec.name}" in the codec worker`);
    }
    const decoder = entry.fromConfig(codec.configuration ?? {}, {
      data_type: 'uint8',
      chunk_shape: [bytes.length],
    });
    return { type: DECODE_BYTES, id, bytes: await decoder.decode(bytes) };
  } catch (error) {
    return {
      type: DECODE_BYTES,
      id,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
