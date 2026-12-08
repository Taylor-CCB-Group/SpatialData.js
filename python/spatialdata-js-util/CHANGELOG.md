# spatialdata-js-util

## 0.5.0

### Minor Changes

- [#339](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/339) [`3b849fb`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3b849fb90b66551c42335e583ad62def27f2ac7f) Thanks [@xinaesthete](https://github.com/xinaesthete)! - `write_points_zarr` takes `hash_p` and `id_key` to derive each point's level from a 16-bit hash, as RFC 3's priority `p`, so the sample no longer depends on how the input is split into frames, or, given an id column, on its order. Defaults write the same stores as before.

## 0.4.0

### Minor Changes

- [#294](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/294) [`996fde6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/996fde69a2060df4eea5beae30bb5225ec30d262) Thanks [@xinaesthete](https://github.com/xinaesthete)! - New `spatialdata-js-util serve [root]` browses local stores in the SpatialData.js viewer. It is the `sdjs` server, which the package now depends on.

## 0.3.1

### Patch Changes

- [#285](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/285) [`242a52a`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/242a52ad13b1e1402470d0180753b3dd13507e7a) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Adding pyramid levels keeps the image's channel names. New levels were numbered `0, 1, …`, so an image with named channels came out with mismatched levels that SpatialData refused to write.

## 0.3.0

### Minor Changes

- [#282](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/282) [`4f66800`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/4f66800acded853ad37fb06caed682bc226acd75) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Billion-row stores now convert in bounded memory. `points morton-from-zarr` and `tables to-csc` work out of core above `--memory-budget` (default 4G) and write the same result as before; the Morton sort spills to `--temp-dir` (default: beside the output), the CSC conversion beside the table. Image recompression and `points add-zarr` no longer load whole levels at once. Commands that copy a store refuse a destination containing the source instead of deleting it.

- [#276](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/276) [`bb699f1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/bb699f10967e28379786c520d029efdc6bd48b2a) Thanks [@xinaesthete](https://github.com/xinaesthete)! - New `write_spatialdata(sdata, path)` writes a `SpatialData` like `sdata.write` but copies points elements that are unchanged since reading as files, instead of re-encoding every partition through dask (tens of GB of RAM on transcript-scale points), and writes nullable string columns on AnnData versions that refuse them. `recompress_spatialdata` now uses it for an in-memory source, writes straight to the destination rather than copying the store twice, and takes `temp_dir` to put its intermediate copies somewhere other than the system temp directory.
  
  Also new: `zip_directory(source, zip_path)` and `spatialdata-js-util zip SOURCE ZIP` pack a store into the uncompressed zip that `zarrextra`'s `ZipStore` range-reads; and `remove_tree`, which the package now uses instead of `shutil.rmtree`, so deleting a directory on an exFAT volume under macOS no longer fails when `._*` sidecar files vanish mid-walk.

## 0.2.0

### Minor Changes

- [#240](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/240) [`e841339`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/e84133978c5cbdc2376c085d17dc3903b26ded23) Thanks [@xinaesthete](https://github.com/xinaesthete)! - `ensure_pyramids(sdata)` gives the raster elements of an in-memory `SpatialData` the overview levels they lack, without writing or recompressing anything, so a caller about to `sdata.write()` pays for no extra copies. `add_pyramids_in_place(store)` (CLI: `images add-pyramid STORE --in-place`) does the same to an existing store, appending new level arrays beside the old ones instead of copying the store; levels it adds use plain zarr codecs, never an image codec.
  
  Behaviour change: `add_pyramids`, `images add-pyramid` and `recompress_spatialdata(pyramid=True)` now give levels to any element whose coarsest level is larger than `min_size` (or, with an explicit level count, that has fewer levels than asked for), instead of skipping every element with more than one level. Existing levels are kept and new ones are coarsened from the coarsest; such elements report `action: "extended"` (a single-resolution element now reports `"extended"` rather than `"rebuilt"`). `force` still rebuilds every element from full resolution and reports `"rebuilt"`. Skipped elements report a new `reason`.

### Patch Changes

- [#249](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/249) [`13633fe`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/13633fec2059c58cbc42f62dc4e425c22ccd4ec3) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Require `imagecodecs>=2026.6.26`, the first release with HTJ2K in its wheels for every platform. With an older `imagecodecs` kept by a lockfile, HTJ2K encoding silently needed Node.js; falling back to the Node-based encoder now also emits a `RuntimeWarning`.
