"""A per-feature tile index for RFC 3 (tiled points) Zarr elements, as an experimental extension.

RFC 3 sorts each feature's rows in the feature-major table by priority, so a feature at a level is one row range
over the whole dataset. This rewrites that table in place so that each (feature, band) block is sorted by
(tile, priority), and records each feature's occupied tiles and row counts per band. A reader can then read one
feature in one region. Block boundaries, and so ``feature_offsets``, don't move: a reader that doesn't know the
extension still reads every point of a feature at a level.

Layout, beside ``spatial/`` and ``feature/``::

    experimental.feature_tiles/<band>/ptr     int64, n_features + 1: feature f's entries are [ptr[f], ptr[f + 1])
    experimental.feature_tiles/<band>/tile    uint32: tile ids, ascending per feature
    experimental.feature_tiles/<band>/count   uint32: rows of that feature in that tile

Each band's tiles are those of level ``attrs["grid_levels"][band]``: the band's own level, or a coarser one when
``coarsen`` is set. RFC 3's default level-0 tile holds about 10,000 points; indexed per feature at that size, a
whole-transcriptome section needs hundreds of millions of entries, so a coarser index grid is the useful default.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import zarr

FEATURE_TILES_GROUP = "experimental.feature_tiles"
FEATURE_TILES_VERSION = "0.1"


def _tile_ids(coords: np.ndarray, level: dict[str, Any]) -> np.ndarray:
    origin = np.asarray(level["origin"], dtype=np.float64)
    size = np.asarray(level["tile_size"], dtype=np.float64)
    shape = np.asarray(level["grid_shape"], dtype=np.int64)
    t = np.clip(np.floor((coords - origin) / size).astype(np.int64), 0, shape - 1)
    return np.ravel_multi_index(tuple(t.T), tuple(shape)).astype(np.int64)


def add_feature_tiles(
    element: str | Path,
    *,
    coarsen: int = 2,
    window_rows: int = 20_000_000,
    progress: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Re-sort the feature-major table of an RFC 3 Zarr element by tile and write its per-feature tile index."""
    log = progress or (lambda _m: None)
    group = zarr.open_group(str(element), mode="r+")
    md = group.attrs["spatial_index"]
    if not str(md["version"]).endswith("+zarr"):
        raise ValueError(f"{element}: only the Zarr format is supported, got {md['version']}")
    if "feature_key" not in md:
        raise ValueError(f"{element}: no feature-major table")
    levels = md["levels"]
    L = len(levels) - 1
    grid_levels = [min(lv + coarsen, L) for lv in range(L + 1)]
    table = group["feature/points"]
    names = [str(n) for n in table["columns"][:]]
    arrays: list[Any] = []
    for i in range(len(names)):
        node = table[f"column_{i}"]
        arrays.append(node[node.attrs["enum:codes"][0]] if isinstance(node, zarr.Group) else node)
    axis_arrays = [arrays[names.index(a)] for a in md["axes"]]

    offsets = group["feature/feature_offsets"]
    F = np.asarray(offsets["0"][:], dtype=np.int64)
    n_features = len(F) - 1
    # band l of feature f ends at ends[l][f] and starts where band l + 1 ends; band L starts at F[f]
    ends = [F[1:]] + [np.asarray(offsets[str(lv)][:], dtype=np.int64) for lv in range(1, L + 1)]
    starts = [ends[lv + 1] if lv < L else F[:-1] for lv in range(L + 1)]

    entries: list[list[tuple[np.ndarray, np.ndarray, np.ndarray]]] = [[] for _ in range(L + 1)]
    f0 = 0
    while f0 < n_features:
        f1 = f0 + 1
        while f1 < n_features and F[f1 + 1] - F[f0] <= window_rows:
            f1 += 1
        lo, hi = int(F[f0]), int(F[f1])
        log(f"features {f0}..{f1 - 1}: rows {lo:,}..{hi:,}")
        if hi > lo:
            coords = np.stack([a[lo:hi] for a in axis_arrays], axis=1).astype(np.float64)
            # rank = L - band, so blocks keep their stored order: coarsest band first
            block = np.empty(hi - lo, dtype=np.int64)
            tile = np.empty(hi - lo, dtype=np.int64)
            for lv in range(L + 1):
                for f in range(f0, f1):
                    a, b = int(starts[lv][f]) - lo, int(ends[lv][f]) - lo
                    if b > a:
                        block[a:b] = f * (L + 1) + (L - lv)
                        tile[a:b] = _tile_ids(coords[a:b], levels[grid_levels[lv]])
            # blocks are contiguous and ascending, so this moves rows only within a block, and the stable sort
            # keeps priority order within each tile
            perm = np.lexsort((tile, block))
            for arr in arrays:
                arr[lo:hi] = arr[lo:hi][perm]
            block, tile = block[perm], tile[perm]
            run_start = np.concatenate([[0], np.flatnonzero((np.diff(block) != 0) | (np.diff(tile) != 0)) + 1])
            run_len = np.diff(np.concatenate([run_start, [hi - lo]]))
            run_block = block[run_start]
            run_tile = tile[run_start]
            for lv in range(L + 1):
                sel = (run_block % (L + 1)) == (L - lv)
                entries[lv].append((run_block[sel] // (L + 1), run_tile[sel], run_len[sel]))
        f0 = f1

    out = group.require_group(FEATURE_TILES_GROUP)
    out.attrs.update(
        {"version": FEATURE_TILES_VERSION, "feature_key": md["feature_key"], "grid_levels": grid_levels}
    )
    stats: dict[str, Any] = {"entries": []}
    for lv in range(L + 1):
        parts = entries[lv]
        feats = np.concatenate([p[0] for p in parts]) if parts else np.empty(0, np.int64)
        tiles = np.concatenate([p[1] for p in parts]) if parts else np.empty(0, np.int64)
        counts = np.concatenate([p[2] for p in parts]) if parts else np.empty(0, np.int64)
        ptr = np.zeros(n_features + 1, dtype=np.int64)
        np.add.at(ptr, feats + 1, 1)
        ptr = np.cumsum(ptr)
        band = out.require_group(str(lv))
        # small chunks: a reader fetches one feature's pointers and entries, not the whole band
        chunk = (max(1, min(len(tiles), 65_536)),)
        band.create_array("ptr", data=ptr, chunks=(max(1, min(len(ptr), 4_096)),), overwrite=True)
        band.create_array("tile", data=tiles.astype(np.uint32), chunks=chunk, overwrite=True)
        band.create_array("count", data=counts.astype(np.uint32), chunks=chunk, overwrite=True)
        stats["entries"].append(len(tiles))
        log(f"band {lv}: {len(tiles):,} (feature, tile) entries")
    return stats
