"""Move staged layout variants into an MDV project's SpatialData store and add a linked comparison view.

    python assemble_layouts_project.py PROJECT_DIR STAGING_DIR

Moves STAGING_DIR/{points,shapes}/* into the project's store, adds them to the store's consolidated metadata,
and writes a view with one spatial chart per points element, their cameras linked. Stdlib only.
"""

from __future__ import annotations

import copy
import json
import os
import sys
from pathlib import Path

VIEW = "Points layouts"
# chart title per element; order is the layout of the view
VARIANTS = {
    "transcripts": "points-zarr 0.1 (pair index, 100 µm tiles)",
    "transcripts_rfc3_tm": "RFC 3: tile-major only",
    "transcripts_rfc3_fm": "RFC 3: tile-major + feature-major",
    "transcripts_rfc3_pair": "RFC 3 + per-feature tile index",
}


def strip_appledouble(root: Path) -> None:
    for dirpath, _dirs, files in os.walk(root):
        for f in files:
            p = Path(dirpath) / f
            if f.startswith("._") and p.stat().st_size < 5000:
                p.unlink()


def consolidate(store: Path, element_dirs: list[Path]) -> None:
    root_json = store / "zarr.json"
    root = json.loads(root_json.read_text())
    meta = root["consolidated_metadata"]["metadata"]
    for element in element_dirs:
        for dirpath, _dirs, files in os.walk(element):
            if "zarr.json" in files:
                node = Path(dirpath) / "zarr.json"
                key = str(Path(dirpath).relative_to(store))
                meta[key] = json.loads(node.read_text())
    root_json.write_text(json.dumps(root, indent=2))


def main() -> None:
    project, staging = Path(sys.argv[1]), Path(sys.argv[2])
    datasources = json.loads((project / "datasources.json").read_text())
    region = next(
        r for ds in datasources for r in ds.get("regions", {}).get("all_regions", {}).values() if "spatial" in r
    )
    store = project / "spatial" / region["spatial"]["file"]
    moved = []
    for kind in ("points", "shapes"):
        for src in sorted((staging / kind).glob("*")):
            if src.name.startswith("._"):
                continue
            dst = store / kind / src.name
            if dst.exists():
                raise SystemExit(f"{dst} exists")
            src.rename(dst)
            moved.append(dst)
            print(f"moved {src.name} -> {dst}")
    for element in moved:
        strip_appledouble(element)
    consolidate(store, moved)

    views = json.loads((project / "views.json").read_text())
    default = views["default"]
    ds_name, charts = next((k, v) for k, v in default["initialCharts"].items() if v)
    template = next(c for c in charts if c.get("type") == "SpatialDataMdvRegionReact")
    image = [e for e in template["renderStack"]["entries"] if e.get("source", {}).get("elementType") == "image"]
    new_charts = []
    for i, (key, title) in enumerate(VARIANTS.items()):
        chart = copy.deepcopy(template)
        chart["id"] = f"layout_{i}"
        chart["title"] = f"{key}: {title}"
        chart["gsposition"] = [6 * (i % 2), 4 * (i // 2)]
        chart["gssize"] = [6, 4]
        chart["renderStack"] = {
            "schemaVersion": 1,
            "entries": copy.deepcopy(image)
            + [
                {
                    "kind": "spatial",
                    "id": f"spatialdata-points-{key}",
                    "visible": True,
                    "source": {"elementType": "points", "elementKey": key},
                    "props": {"opacity": 1, "pointSize": 4},
                }
            ],
        }
        new_charts.append(chart)
    views[VIEW] = {
        "dataSources": {ds_name: {"layout": "gridstack", "panelWidth": 100}},
        "initialCharts": {ds_name: new_charts},
        "links": [{"type": "view_state", "linked_charts": [c["id"] for c in new_charts]}],
    }
    (project / "views.json").write_text(json.dumps(views, indent=2))
    state = json.loads((project / "state.json").read_text())
    if VIEW not in state["all_views"]:
        state["all_views"].append(VIEW)
    (project / "state.json").write_text(json.dumps(state, indent=2))
    print(f"view '{VIEW}' with {len(new_charts)} linked charts")


if __name__ == "__main__":
    main()
