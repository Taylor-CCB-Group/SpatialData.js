"""The SpatialData viewer as an anywidget (marimo, Jupyter).

Build the module first: `pnpm --filter @spatialdata/mcp-probe build`.
"""

from pathlib import Path

import anywidget
import traitlets

WIDGET_JS = Path(__file__).parent.parent / "dist" / "viewer-widget.js"


class SpatialDataViewer(anywidget.AnyWidget):
    _esm = WIDGET_JS
    store_url = traitlets.Unicode("").tag(sync=True)
    coordinate_system = traitlets.Unicode(None, allow_none=True).tag(sync=True)
    elements = traitlets.List(traitlets.Unicode(), default_value=None, allow_none=True).tag(sync=True)
    # "webgpu" (falls back to WebGL without an adapter) or "webgl".
    backend = traitlets.Unicode(None, allow_none=True).tag(sync=True)
    height = traitlets.Int(480).tag(sync=True)
    # Written by the viewer: what it is showing, its load errors, and the current view.
    state = traitlets.Dict().tag(sync=True)
