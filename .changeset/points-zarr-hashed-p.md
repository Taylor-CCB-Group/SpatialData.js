---
"spatialdata-js-util": minor
---

`write_points_zarr` takes `hash_p` and `id_key` to derive each point's level from a 16-bit hash, as RFC 3's priority `p`, so the sample no longer depends on how the input is split into frames, or, given an id column, on its order. Defaults write the same stores as before.
