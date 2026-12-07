---
"@spatialdata/core": patch
---

A points-zarr element now keeps at most 64 MB of per-feature tile index (`POINTS_ZARR_FEATURE_TILES_CACHE_BYTES`), dropping the least recently used genes, so browsing many genes no longer grows memory without limit. `PointsZarrSource.open` takes `featureTilesCacheBytes` to change it.
