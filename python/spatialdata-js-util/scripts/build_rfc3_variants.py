"""Write RFC 3 (tiled points) variants of the Atera transcripts with LucaMarconato/spatialdata#13.

Run with a venv that has that branch installed (pinned commit in the layouts README), not this package's.

    python build_rfc3_variants.py SRC_PARQUET_DIR OUT_ELEMENT [--crop x0 y0 x1 y1] [--tmp DIR] [--workers N]
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import dask.dataframe as dd
from spatialdata._io.spatial_index import write_points_with_spatial_index
from spatialdata.transformations import Scale
from spatialdata.transformations._utils import _set_transformations

COLUMNS = ["x", "y", "z", "feature_name", "cell_id", "overlaps_nucleus", "quality_score"]
# Atera morphology pixel size: points are in µm, global is pixels
SCALE = [4.7060546499067115, 4.7060546499067115, 1.0]


def load(src: Path, crop: list[float] | None) -> dd.DataFrame:
    # one partition per ~1M-row row group, so each worker holds little
    files = sorted(p for p in src.glob("part*.parquet") if not p.name.startswith("._"))
    if crop is None:
        ddf = dd.read_parquet([str(f) for f in files], columns=COLUMNS, split_row_groups=True)
    else:
        x0, y0, x1, y1 = crop
        filters = [("x", ">=", x0), ("x", "<", x1), ("y", ">=", y0), ("y", "<", y1)]
        df = dd.read_parquet([str(f) for f in files], columns=COLUMNS, filters=filters).compute()
        # the writer fails on empty partitions (#13 at fbc498c), which a filtered read leaves
        ddf = dd.from_pandas(df.reset_index(drop=True), npartitions=8)
    # set attrs directly: PointsModel.parse would scan the whole table to make the categories known
    ddf.attrs["spatialdata_attrs"] = {"feature_key": "feature_name", "instance_key": "cell_id"}
    _set_transformations(ddf, {"global": Scale(SCALE, axes=("x", "y", "z"))})
    return ddf


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--crop", type=float, nargs=4)
    ap.add_argument("--tmp", type=Path)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--rows-per-bucket", type=int, default=20_000_000)
    args = ap.parse_args()
    t0 = time.time()
    md, stats = write_points_with_spatial_index(
        load(args.src, args.crop),
        args.out,
        storage="zarr",
        tmp_dir=args.tmp,
        n_workers=args.workers,
        rows_per_bucket=args.rows_per_bucket,
        progress=lambda m: print(f"[{time.time() - t0:8.1f}s] {m}", flush=True),
    )
    stats.pop("parquet_sidecar", None)
    print(json.dumps({"metadata": md.to_dict(), "stats": stats}, indent=1, default=str))


if __name__ == "__main__":
    main()
