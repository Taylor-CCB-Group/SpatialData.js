"""Write the RFC 3 test fixture: one store, three elements of the same points, plus the expected answers.

    pnpm test:fixtures:generate:rfc3   (or let tests/integration/rfc3Points.test.ts generate it)
"""

import argparse
import json
import shutil
from pathlib import Path

import dask.dataframe as dd
import numpy as np
import pandas as pd
import zarr
from spatialdata._io.spatial_index import write_points_with_spatial_index
from spatialdata.transformations import Identity
from spatialdata.transformations._utils import _set_transformations
from spatialdata_js_util.rfc3_feature_tiles import add_feature_tiles

ap = argparse.ArgumentParser()
ap.add_argument("--output-dir", type=Path, required=True)
out = ap.parse_args().output_dir.resolve()
out.mkdir(parents=True, exist_ok=True)
store = out / "store.zarr"
shutil.rmtree(store, ignore_errors=True)
zarr.open_group(store, mode="w", zarr_format=3).require_group("points")

rng = np.random.default_rng(3)
n = 6000
genes = ["Alpha", "Beta", "Gamma", "Delta"]
x = rng.uniform(0, 1000, n).astype(np.float32)
y = rng.uniform(0, 600, n).astype(np.float32)
f = rng.choice(4, n, p=[0.6, 0.25, 0.1, 0.05])
# Delta lives in one corner, so a region read of it should skip the rest of the section
corner = f == 3
x[corner] = rng.uniform(0, 200, corner.sum()).astype(np.float32)
y[corner] = rng.uniform(0, 150, corner.sum()).astype(np.float32)
z = rng.uniform(-5, 5, n).astype(np.float32)
df = pd.DataFrame({"x": x, "y": y, "z": z, "gene": pd.Categorical.from_codes(f, categories=genes)})


def points() -> dd.DataFrame:
    ddf = dd.from_pandas(df, npartitions=3)
    ddf.attrs["spatialdata_attrs"] = {"feature_key": "gene"}
    _set_transformations(ddf, {"global": Identity()})
    return ddf


kw = dict(storage="zarr", target_points_per_tile=60, zarr_chunk_length=64, zarr_shard_length=256)
write_points_with_spatial_index(points(), store / "points" / "fm", **kw)
write_points_with_spatial_index(points(), store / "points" / "pair", **kw)
add_feature_tiles(store / "points" / "pair", coarsen=0)
# tile-major only: the writer always adds the feature table when a feature key is set, so drop it
write_points_with_spatial_index(points(), store / "points" / "tm", **kw)
shutil.rmtree(store / "points" / "tm" / "feature")
g = zarr.open_group(store / "points" / "tm", mode="r+")
md = dict(g.attrs["spatial_index"])
md.pop("feature_key")
g.attrs["spatial_index"] = md
zarr.consolidate_metadata(store)

bbox = [250.0, 100.0, 520.0, 330.0]
inside = (x >= bbox[0]) & (x < bbox[2]) & (y >= bbox[1]) & (y < bbox[3])
expected = {
    "genes": genes,
    "counts": [int((f == i).sum()) for i in range(4)],
    "bbox": bbox,
    "in_bbox_by_gene": [int((inside & (f == i)).sum()) for i in range(4)],
    "in_bbox": int(inside.sum()),
    "n": n,
}
(out / "expected.json").write_text(json.dumps(expected, indent=1))
print(json.dumps(expected))
