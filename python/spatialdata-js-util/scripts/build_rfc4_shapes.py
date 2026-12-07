"""Write an RFC 4 (tiled shapes) copy of a shapes element with LucaMarconato/spatialdata#13, leaving its table alone.

    python build_rfc4_shapes.py SRC_SHAPES_ELEMENT OUT_ELEMENT
"""

import json
import sys
import time

from spatialdata._io.io_shapes import _read_shapes
from spatialdata._io.spatial_index import write_shapes_with_spatial_index

src, out = sys.argv[1], sys.argv[2]
t0 = time.time()
shapes = _read_shapes(src)
print(f"read {len(shapes):,} shapes in {time.time() - t0:.1f}s", flush=True)
md, _order = write_shapes_with_spatial_index(shapes, out)
print(json.dumps(md.to_dict()), f"{time.time() - t0:.1f}s", flush=True)
