---
"@spatialdata/core": minor
"@spatialdata/vis": minor
---

Points elements with an RFC 3 spatial index (Zarr format, `0.1.0-draft+zarr`) now open and draw tile by tile, like points-zarr elements. `PointsElement.readStats` counts the bytes, requests and rows each element's tiled reads cost, and the points layer panel shows them with a reset button. Both are experimental.
