"""Rewrite an unsharded Zarr v3 array as a sharded one, copying the encoded chunks as they are.

    python shard_array.py ARRAY_DIR OUT_DIR --shard 1 8192 8192

The chunks become the inner chunks of ``sharding_indexed`` (index at the end, ``bytes`` + ``crc32c``), so nothing
is decoded or re-encoded and any codec works. Only the ``default`` chunk key encoding with ``/`` is handled. Each
shard is checked against its source chunks after it is written.
"""

from __future__ import annotations

import argparse
import itertools
import json
import math
import struct
from pathlib import Path

import google_crc32c

EMPTY = 2**64 - 1


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--shard", type=int, nargs="+", required=True)
    args = ap.parse_args()

    meta = json.loads((args.src / "zarr.json").read_text())
    enc = meta["chunk_key_encoding"]
    if enc["name"] != "default" or enc.get("configuration", {}).get("separator", "/") != "/":
        raise SystemExit(f"unsupported chunk key encoding {enc}")
    if any(c["name"] == "sharding_indexed" for c in meta["codecs"]):
        raise SystemExit("already sharded")
    shape = meta["shape"]
    chunk = meta["chunk_grid"]["configuration"]["chunk_shape"]
    shard = args.shard
    if len(shard) != len(shape) or any(s % c for s, c in zip(shard, chunk)):
        raise SystemExit(f"shard {shard} must be a multiple of chunk {chunk}")
    # a shard larger than the array would hold only empty slots
    shard = [min(s, math.ceil(n / c) * c) for s, c, n in zip(shard, chunk, shape)]
    per = [s // c for s, c in zip(shard, chunk)]
    grid = [math.ceil(n / s) for n, s in zip(shape, shard)]

    args.out.mkdir(parents=True)
    n_shards = n_chunks = 0
    for sc in itertools.product(*(range(g) for g in grid)):
        body = bytearray()
        index = []
        sources = []
        for ic in itertools.product(*(range(p) for p in per)):
            cc = [s * p + i for s, p, i in zip(sc, per, ic)]
            path = args.src / "c" / Path(*map(str, cc))
            if path.exists():
                data = path.read_bytes()
                index.append((len(body), len(data)))
                body += data
                sources.append((len(index) - 1, path))
            else:
                index.append((EMPTY, EMPTY))
        if not sources:
            continue
        raw = b"".join(struct.pack("<QQ", o, n) for o, n in index)
        blob = bytes(body) + raw + struct.pack("<I", google_crc32c.value(raw))
        dst = args.out / "c" / Path(*map(str, sc))
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(blob)
        written = dst.read_bytes()
        for i, path in sources:
            o, n = index[i]
            if written[o : o + n] != path.read_bytes():
                raise SystemExit(f"mismatch in {dst} for {path}")
        n_shards += 1
        n_chunks += len(sources)

    out_meta = dict(meta)
    out_meta["chunk_grid"] = {"name": "regular", "configuration": {"chunk_shape": shard}}
    out_meta["codecs"] = [
        {
            "name": "sharding_indexed",
            "configuration": {
                "chunk_shape": chunk,
                "codecs": meta["codecs"],
                "index_codecs": [{"name": "bytes", "configuration": {"endian": "little"}}, {"name": "crc32c"}],
                "index_location": "end",
            },
        }
    ]
    (args.out / "zarr.json").write_text(json.dumps(out_meta, indent=2))
    print(f"{args.src}: {n_chunks} chunks into {n_shards} shards of {shard}")


if __name__ == "__main__":
    main()
