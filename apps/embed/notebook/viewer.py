import marimo

app = marimo.App()


@app.cell
def _():
    import os
    import sys
    from pathlib import Path

    import marimo as mo

    sys.path.insert(0, str(Path(__file__).parent))
    from spatialdata_viewer import SpatialDataViewer

    store_url = os.environ.get(
        "STORE_URL",
        "https://oranus.cmd.ox.ac.uk/publicprojects/project/13/spatial/Atera_v1_WTA_Kidney_non_diseased_FFPE.zarr",
    )
    return SpatialDataViewer, mo, store_url


@app.cell
def _(SpatialDataViewer, mo, store_url):
    viewer = mo.ui.anywidget(SpatialDataViewer(store_url=store_url))
    viewer
    return (viewer,)


@app.cell
def _(mo, viewer):
    # Re-runs whenever the viewer's state settles: after loading, and after each pan or zoom.
    state = viewer.value.get("state") or {}
    mo.md(
        f"**{state.get('phase', 'waiting')}** · drawn: {', '.join(state.get('drawn', [])) or '—'}"
        f" · view: `{state.get('view')}`"
    )
    return


if __name__ == "__main__":
    app.run()
