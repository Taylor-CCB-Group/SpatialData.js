# @spatialdata/layers

## 0.18.0

### Patch Changes

- Updated dependencies [[`fb1090c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/fb1090ce5dbacb0414581bc7f41fdcde1f7797c6), [`62c25d7`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/62c25d7da0cbc05ab889fd886f9f87663577fdfa), [`fb1090c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/fb1090ce5dbacb0414581bc7f41fdcde1f7797c6)]:
  - @spatialdata/core@0.18.0

## 0.17.1

### Patch Changes

- [#323](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/323) [`3fcfe78`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3fcfe78874b071f04d5affc5e8fa54a918ca13b6) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Shapes and labels layers no longer sort and serialise their `hiddenFeatureIds`, `fadedFeatureIds` and per-feature colour records on every render to check their caches, which made panning slow with several large filtered layers. Feature-state values are now compared by identity, then by content, so replace them rather than editing them in place.
- Updated dependencies []:
  - @spatialdata/core@0.17.1

## 0.17.0

### Minor Changes

- [#309](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/309) [`d0e1821`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/d0e1821e07953d7320eb2f2dba1bb65b7031c703) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Image layers take an `alphaFromIntensity: { threshold, gain }` option that sets opacity from brightness, so a dark-background image such as fluorescence or IMC can be drawn over brightfield like H&E. It works on WebGL and WebGPU and is saved with the image's Render Stack entry props. SpatialCanvas's image panel has an "Opacity from brightness" control for it.

- [#310](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/310) [`dbfa1b1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/dbfa1b123eb5845017a5ab3b317a4b127929eb98) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Render Stack leaf `blendMode` is now drawn for members of isolated groups (outside one it is still saved but not drawn). New blend modes `intersect`, `cut-out`, `xor` and `clip` make a layer act as a mask on what is beneath it in its group, for example to show where two segmentations overlap or disagree.

- [#315](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/315) [`956beeb`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/956beeb3dafc08bf28fb2cea157c79a44d9ddc77) Thanks [@xinaesthete](https://github.com/xinaesthete)! - New `applyWebGPUPresentationAlphaFix(device)`: with deck's experimental `_canvases` on WebGPU, each canvas is opaque, so empty or translucent parts of a view show black instead of the page behind. Call it from Deck's `onDeviceInitialized`, alongside `applyWebGPUViewFix`, to make them transparent as a single deck canvas is.

### Patch Changes

- [#315](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/315) [`956beeb`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/956beeb3dafc08bf28fb2cea157c79a44d9ddc77) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Isolated groups now keep their offscreen targets across canvases with deck's experimental `_canvases`. Cells of different sizes no longer reallocate and redraw their targets every frame, and a canvas no longer misses a contents change because a canvas drawn before it doesn't show the group.

- [#308](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/308) [`3db461c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3db461cd325bb41ddf4bfd650802c7b6f87df707) Thanks [@xinaesthete](https://github.com/xinaesthete)! - An image layer moved into or out of an isolated group now draws inside it, with the group's blend mode and opacity. Before, it could draw unblended, or not at all, until something else made it rebuild.

- [#313](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/313) [`b288d99`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/b288d99b747c555c826bc794dab28ca2553236fe) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Circle radii and `common`-unit polygon stroke widths now scale with the element's transform, so Visium spots in a downscaled coordinate system draw as spots instead of one merged blob.

- [#315](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/315) [`956beeb`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/956beeb3dafc08bf28fb2cea157c79a44d9ddc77) Thanks [@xinaesthete](https://github.com/xinaesthete)! - `applyWebGPUPickingFix` now also covers `_canvases` canvases that deck creates before `onDeviceInitialized` (those passed when the Deck is constructed), whose picks on WebGPU read the vertically mirrored point.
- Updated dependencies [[`b9c4a75`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/b9c4a75bcc745d1bc371eca9d28a8cb2d3604d77), [`dbfa1b1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/dbfa1b123eb5845017a5ab3b317a4b127929eb98)]:
  - @spatialdata/core@0.17.0

## 0.16.1

### Patch Changes

- [#295](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/295) [`cb58520`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/cb58520fc20f1a4db6df643a7eabb1ff8e7a8e6c) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Changing a polygon shapes layer's default fill colour no longer re-resolves every feature's colour, hidden and faded state. At 140k shapes a colour-picker step drops from about 70ms of main-thread work to under 3ms.

- [#302](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/302) [`80564cc`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/80564cc45c7339b371244dfa6efbdecbaf3336be) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Polygon shapes now draw holes and every part of a MultiPolygon; previously only the first part's exterior ring was drawn, filled solid. `FlatPolygonGeometry` gains optional `parts` (GeoArrow-style feature → part → ring offsets), and `positions` now holds every ring. A hovered feature's `polygon` is its first part with holes.
- Updated dependencies [[`996fde6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/996fde69a2060df4eea5beae30bb5225ec30d262), [`80564cc`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/80564cc45c7339b371244dfa6efbdecbaf3336be)]:
  - @spatialdata/core@0.16.1

## 0.16.0

### Minor Changes

- [#292](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/292) [`3c5835b`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3c5835bdcd310204c585a61a6ae8fadd1b47cc2d) Thanks [@xinaesthete](https://github.com/xinaesthete)! - The Render Stack is now a tree (`schemaVersion: 2`): a `group` entry holds its children as entries, with typed `opacity`, `blendMode` and `isolate` props, and ids are unique across the tree. `renderStackSchema` upgrades a saved v1 stack, and `migrateRenderStack(stack)` does the same as a plain function, returning notices for any child ids it dropped. Code that reads `stack.entries` directly sees only the top level; use `walkRenderStackEntries` or `findRenderStackEntry` to reach entries inside groups.
  
  `renderStackToDeckLayers(stack, { entryLayers, hostLayerResolver })` turns a stack into deck layers, wrapping each isolated group, or group with a blend mode other than `pass-through`, in an `IsolatedGroupLayer`. It needs no SpatialData or Viv, and `SpatialViewer` uses it when given `renderStack`. Feature pick events carry the resolved `entryId`, and `resolvePickedEntryId(info)` does the same for hosts reading deck picks themselves.
  
  `IsolatedGroupLayer` draws members under ids scoped to the group (`<group>/<member>`). Use `getIsolatedGroupMemberId(info)` for the member's own id; `getIsolatedGroupMember(info).id` is now the scoped one.

### Patch Changes

- Updated dependencies [[`3c5835b`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3c5835bdcd310204c585a61a6ae8fadd1b47cc2d)]:
  - @spatialdata/core@0.16.0

## 0.15.2

### Patch Changes

- Updated dependencies []:
  - @spatialdata/core@0.15.2

## 0.15.1

### Patch Changes

- Updated dependencies [[`4c15631`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/4c156318115fc994f045e2db59daf6d1676e49b3)]:
  - @spatialdata/core@0.15.1

## 0.15.0

### Patch Changes

- [#269](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/269) [`5b15c31`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/5b15c315250708a00ffe2ff11ab4ebe77b999410) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Tiled points layers now bound their tile cache by the bytes the tiles hold (`PointsTileGrid.maxCacheByteSize`, the row budget at `POINTS_TILE_ROW_BYTES`), with `maxCacheSize` only a 128-tile backstop. The cache used to hold 16 tiles, so zooming back over levels already visited refetched and rebuilt them.
- Updated dependencies [[`5b15c31`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/5b15c315250708a00ffe2ff11ab4ebe77b999410)]:
  - @spatialdata/core@0.15.0

## 0.14.0

### Minor Changes

- [#245](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/245) [`f3c6832`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/f3c6832731e4fce03db2ad6438de83d4d0421ef6) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Hovering a point now shows a tooltip with its feature name and position, on both the preloaded and tiled points paths. `onFeatureHover` / `onFeatureClick` emit the pick as well, so a host rendering its own tooltip gets it too.
  
  A points layer's per-row feature codes are now loaded whichever way `colorByFeature` is set, so the tooltip names the feature on a layer that is not coloured by it. For that to not turn colour on, `colorByFeature: false` now reaches the layer as a prop instead of being implied by withheld codes — a layer that asked for no colour-by-feature got it anyway when its codes were loaded for the filter, and now stays flat.
  
  `SpatialFeaturePickEvent` gains a `points` member: it has no `rowIndex` (a points element has no associated table), so reading `event.rowIndex` without narrowing on `elementKind` is now a type error.

- [#246](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/246) [`6a31343`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/6a31343ea479ba0562ef7cac0b98792a9be611e1) Thanks [@xinaesthete](https://github.com/xinaesthete)! - New `ShapesRendererAdapter` and `LabelsRendererAdapter`. Hand either one a resolved element's data plus a layer's props, and `render()` returns the deck layers — the identity-stable projections in between (prebuilt feature arrays, table-column fill colours, the per-label colour LUT) are held for you, so a repeated render does not rebuild GPU attributes. A `@spatialdata/vis` layer config satisfies the props they read, so it passes straight through.

### Patch Changes

- Updated dependencies [[`764ea88`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/764ea88539fc38dab8eafe713e84d39a53052022), [`c80928c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/c80928c6a041a3b699c5120bf9945d68dafb6d82), [`70e1200`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/70e1200d166257fa0785e610b3eecd6f6725c755), [`5a6ab26`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/5a6ab2631ee9b92afc09d8623daa7a8ff02ebec9), [`5a6ab26`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/5a6ab2631ee9b92afc09d8623daa7a8ff02ebec9), [`87b0a84`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/87b0a8417b23dfb11866a84f11f07f5a5777e50e), [`5abcb0d`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/5abcb0da0776e75cf3a569eabceabbdc8831c97f)]:
  - @spatialdata/core@0.14.0

## 0.13.2

### Patch Changes

- [#221](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/221) [`aa32030`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/aa320309d206f5663be2a00383eb39254d0b8017) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Experimental: a points element with a copy in merfisheyes' draft multiscale points-zarr layout (as its `experimental.points-zarr` subgroup, beside `points.parquet`) is drawn as level-of-detail tiles read from the copy; stores in merfisheyes' own layout open too. `getPointsTilingMetadata()` and `PointsResolver.getTilingMetadata()` now return `AnyPointsTilingMetadata`, so narrow on `kind === 'morton-points'` before reading Morton fields; `PointsTilingMetadata` itself is unchanged.
- Updated dependencies [[`abf6a72`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/abf6a72bb8b1348c06ea924fd67efefe7d5b4f34), [`aa32030`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/aa320309d206f5663be2a00383eb39254d0b8017)]:
  - @spatialdata/core@0.13.2

## 0.13.1

### Patch Changes

- [#216](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/216) [`9efa976`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/9efa9769e4bdc8e1a30bcd1f467480d00a9a8144) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Colour-by-feature now works on points elements with more features than the GPU's maximum texture size (e.g. a ~25k-gene whole-transcriptome panel), which previously drew every point uncoloured.
- Updated dependencies [[`3d71b82`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3d71b821d00eaa63593a7eac134082a98deca540)]:
  - @spatialdata/core@0.13.1

## 0.13.0

### Minor Changes

- [#210](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/210) [`4360733`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/4360733922afa61d50d1182b013cc519b586989d) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Experimental `IsolatedGroupLayer`: draws its member layers into an offscreen target and composites them with the group's opacity and blend mode, on WebGL and WebGPU. Views sharing a view state share one target, redrawn only when its members change. deck reports picks inside a group against the group; `getIsolatedGroupMember(info)` returns the member, and the SpatialCanvas viewers resolve tooltips and feature events through it.

- [#211](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/211) [`18045b7`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/18045b7133ae1ad9d11e92b01aa7ffa5a8d4ee1e) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Experimental `applyWebGPUViewFix(device)` works around two deck.gl 9.4 bugs on WebGPU: a view smaller than the canvas draws upside down, and a view with `clear: true` (Viv's OverviewView, for one) doesn't draw at all. The SpatialCanvas viewers now apply it with the picking fix. If you build your own Deck, call it from `onDeviceInitialized`.

### Patch Changes

- [#208](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/208) [`4217760`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/4217760639bc2e81f32e93e9769030d8cb13d449) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Opening another store no longer shows the previous store's points for a same-named points element.
- Updated dependencies [[`4217760`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/4217760639bc2e81f32e93e9769030d8cb13d449)]:
  - @spatialdata/core@0.13.0

## 0.12.0

### Minor Changes

- [#206](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/206) [`9aba2a1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/9aba2a1c603d46767df45e07b10b8639da0215f5) Thanks [@xinaesthete](https://github.com/xinaesthete)! - `deck.gl` is no longer a dependency or peer, so installing these packages no longer pulls in the ArcGIS, CARTO, Google Maps and Mapbox integrations. Instead, install `@deck.gl/core`, `@deck.gl/layers`, `@deck.gl/geo-layers`, `@deck.gl/react` and `@deck.gl/widgets` (~9.4). The last two are needed by Viv.

- [#204](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/204) [`bb7b60a`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/bb7b60a51f63ca62d376ec28abbad6879a46d2c4) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Experimental WebGPU support: images, labels, shapes and points now render when deck runs on a WebGPU device (`SpatialCanvas` takes `deckProps`, e.g. `{ deviceProps: { type: 'webgpu', adapters: [webgpuAdapter] } }`). deck.gl 9.4 picks the vertically mirrored pixel on WebGPU; the SpatialCanvas viewers correct this, and a Deck of your own needs `applyWebGPUPickingFix(device)` from `onDeviceInitialized`.

### Patch Changes

- [#201](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/201) [`918cc0e`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/918cc0ef436bd19d18d768c8f836c4619897e7ff) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Make labels pickable again on deck.gl 9.4
  
  Hovering or clicking a label stopped returning it after the deck.gl 9.4 update, so the hover highlight and tooltips did nothing.
- Updated dependencies []:
  - @spatialdata/core@0.12.0

## 0.11.1

### Patch Changes

- Updated dependencies [[`8bae23d`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/8bae23df056ec036eb32c1116b91ed5cabf5ebd4)]:
  - @spatialdata/core@0.11.1

## 0.11.0

### Minor Changes

- [#190](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/190) [`fe4764d`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/fe4764d061f8340428804c22abfca4956c279376) Thanks [@xinaesthete](https://github.com/xinaesthete)! - **Breaking:** the rendering stack moves to deck.gl 9.4, luma.gl 9.4 and Viv 0.23.
  
  Viv 0.23 peers on `~9.4.0` across `@deck.gl/*` and `@luma.gl/*`, so the three move
  together — a consumer cannot take this release while pinned to deck.gl 9.3.
  
  | Package         | Before   | After    |
  | --------------- | -------- | -------- |
  | `@hms-dbmi/viv` | `0.22.x` | `0.23.0` |
  | `deck.gl` / `@deck.gl/*` | `~9.3.7` | `~9.4.0` |
  | `@luma.gl/*`    | `~9.3.6` | `~9.4.2` |
  
  No source changes were needed: the layer, view and extension APIs we use are
  unchanged across both bumps.
  
  The `@loaders.gl/*` family is now pinned by an override. deck.gl and luma.gl both
  reach it through caret ranges while the loaders.gl packages pin their own siblings
  exactly, so on 9.4 pnpm resolved two variants of the family — which duplicated
  `@deck.gl/layers` and, more importantly, the global loader registry in
  `@loaders.gl/core`. deck.gl 9.3 happened to collapse to a single copy; 9.4 does not.
  The override restores one copy of each. Bump those entries as a set.

### Patch Changes

- Updated dependencies [[`0434be4`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/0434be46e5c4d345a8bd6c165a60ae16fe03e89a), [`8e91e40`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/8e91e40befac5292916e446f6cb20fa7be5c2b97), [`be8009f`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/be8009fda98cd0e434b9426934b411c45d63efac), [`be8009f`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/be8009fda98cd0e434b9426934b411c45d63efac), [`e1b30c6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/e1b30c632bed8b180d5a840773b385eac922e326), [`e1b30c6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/e1b30c632bed8b180d5a840773b385eac922e326), [`be8009f`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/be8009fda98cd0e434b9426934b411c45d63efac), [`be8009f`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/be8009fda98cd0e434b9426934b411c45d63efac), [`be8009f`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/be8009fda98cd0e434b9426934b411c45d63efac)]:
  - @spatialdata/core@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [[`625f5b1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/625f5b1a2daef873f1bfd29c518e2a201aa225a8), [`625f5b1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/625f5b1a2daef873f1bfd29c518e2a201aa225a8), [`e83af29`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/e83af29f19749e1c7afe3fa755f01386587700d9), [`625f5b1`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/625f5b1a2daef873f1bfd29c518e2a201aa225a8), [`b5a7f40`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/b5a7f4019687b029a48fc816e14ef63cfe6f62fd), [`b5a7f40`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/b5a7f4019687b029a48fc816e14ef63cfe6f62fd)]:
  - @spatialdata/core@0.10.0

## 0.9.0

### Patch Changes

- [#155](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/155) [`09bc5e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/09bc5e935281e1e9d4d67cd9d3a0aa5a1053a4bb) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Points: render Morton-indexed elements from viewport tiles, on by default.
  
  A points element backed by a Morton-ordered Parquet artifact now draws through deck's
  `TileLayer`, reading row groups for the viewport, instead of a memory-capped resident
  preload. A 12.1M-point Xenium `transcripts` element can be explored at full detail, and
  the resident memory cap no longer applies to it. Tiles colour by feature, honour the
  feature filter inside the row-group scan, and subdivide with zoom.
  
  `pointsTiling` defaults to `'auto'`, so every points element is probed once and takes the
  tiled path if — and only if — it can. Read the config through `pointsTilingEnabled(...)`
  rather than comparing to `'auto'`: the default has to mean the same thing to the resolver
  deciding what to load, the hook deciding what to render, and the panel drawing the
  checkbox. `pointsTiling: 'off'` restores the previous behaviour per layer.
  
  **Why on rather than opt-in.** On a Morton artifact the capped preload is not a neutral
  alternative: it keeps the first `cap` rows in FILE order, and file order there is a prefix
  of the Z-curve — a spatially skewed chunk of the slide rather than a sample of it.
  
  **What it costs, measured.** At the default zoomed-out framing of that 12.1M-point
  element the tiled path loads all 44 tiles — 12,165,029 points / ~158 MB, the whole
  artifact — against a 4M-row prefix for the preload. First paint on a fully zoomed-out
  view is ~3x the rows, in exchange for a correct picture that streams in 44 pieces instead
  of blocking on one decode. Zooming OUT is the one direction viewport tiling does not
  help, because there is no coarser representation to read; that wants a multi-resolution
  points pyramid, not a finer index. An element that cannot be tiled is unaffected beyond
  one probe (4 range reads / ~2.16 MB), cached with its metadata.
  
  Applying a feature filter does **not** reduce I/O, and the plan's original expectation
  that it would has been corrected: row groups are chosen *spatially*, and a gene's points
  are spread across all of them. It cuts what is uploaded and drawn — one gene takes a
  viewport tile from 3,128,988 points to 87,594 — not what is read. Narrowing the fetch by
  feature needs a feature-primary index (the open question in ADR 0002/0003).
  
  **The tile grid is derived from the artifact.** It was one fixed level
  (`minZoom`/`maxZoom: -1`), so every tile was 1024 local units at every zoom, and 1024 came
  from deck's defaults rather than from the data. `mortonTileGrid` now derives both ends
  from point density: the finest level stays at least one row group's footprint, the
  coarsest holds at most 400k rows, and `zoomOffset = log2(modelMatrixScale)` couples deck's
  `z` to tile spans expressed in local units. `maxCacheSize` comes from a row budget rather
  than deck's `5 x the selected tile count`, which on a coarse viewport of this element
  could retain ~220 tiles / ~71M rows against a 4M resident cap. Accounting only — nothing
  evicts by bytes yet (ADR 0005). `PointsLoaderCapabilities` gains `totalRows` and
  `maxRowsPerGroup`, which the grid is derived from, and `mortonTileGrid` applies its
  documented default (the resident points memory cap) when no `cacheRowBudget` is given.
  
  Tiling is per LAYER but the probe's answer is cached per ELEMENT, so every consumer
  combines the two (`usesTiledPath`, `isTiledFor`). Reading the probe alone left a layer
  rendering tiles after the user switched tiling off, while planning went back to
  preloading — both at once.
  
  Per package:
  
  - **`@spatialdata/core`** — `PointsResolver` gains a `tiling` resource (a one-key
    `RequestSlot` holding the element's tileable Morton metadata, or `null` when it cannot
    drive tiles) and reports what a tiled entry actually has: no `preload` resource (absent,
    not idle, so `isBlocking` skips it), world `bounds` from the artifact's own extent so
    auto-fit can frame the layer before a tile loads, geometry status driven by the probe.
    `blockingResources` covers `tiling` as well as `preload`. `scanMortonTableInBounds`
    appends a feature code per point in lockstep with the geometry, and
    `loadMortonPointsInBounds` projects the code column whenever the artifact **has** one
    rather than only when a filter is active — the no-filter "all features" view was
    precisely the case that arrived without codes. `planPointsLoads` moves here from
    `@spatialdata/layers` (re-exported there; no consumer import moves), and
    `transformAxisAlignedBounds` is new.
  `PointsDataEngine.ensureTilingMetadata` is idempotent once the probe has settled: a ready
  `RequestSlot` answers with a fresh resolved promise, so a repeat call would otherwise churn
  the layer's status loading→ready and re-run the resident release. A *failed* probe stays
  retryable.
  
  - **`@spatialdata/layers`** — `mortonTiledStrategy`, and
    `PointsRendererAdapter.getTiledResource` memoised on (element, metadata): a new resource
    identity would make `TileLayer` refetch every visible tile, so a pan would become a full
    reload.
  - **`@spatialdata/vis`** — the tiled branch in `getLayers`, tiled world bounds,
    `hasRenderableLayerData` counting a tiled element as drawable, viewport-tile progress
    feeding `isLoading`, and `pointsTiling` / `showTileDebugOverlay` panel controls.
  
  Three things a tiled layer got wrong once it was actually drawing, also fixed here. The
  resident window is now released when the probe settles — `plan()` stops *asking* for a
  preload, which is not the same as evicting one — along with its row-aligned codes and
  feature-index scan, though the catalog stays, since it describes the element rather than
  the window. The panel's truncation notice no longer reads "4,000,000 of 12,165,021 points
  in memory — capped" directly above "the memory cap does not apply"; it says nothing, and
  the memory-cap control is hidden. And point sizing is one behaviour instead of two: the
  tile path sized in fixed pixels while the preloaded path used world units, so a zoomed-out
  tiled layer drew every one of its millions of points as a fixed screen dot, saturating
  density into a flat mass and hardening every tile seam into what looked like a rendering
  fault. Both paths now size in world units with the model-matrix scale folded in.
  
  A short feature-codes array is dropped rather than padded, on both paths: the remaining
  points would read code 0 — a *valid* feature — and be confidently mis-coloured, which is
  worse than no colour at all.

- [#155](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/155) [`09bc5e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/09bc5e935281e1e9d4d67cd9d3a0aa5a1053a4bb) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Points: make the tile debug overlay tell the truth — tooltips, no stale tiles, no false
  errors.
  
  The overlay can only paint a rectangle a colour, so "which tile, and why" had nowhere to
  appear, and three separate things conspired to make good tiles look broken.
  
  **Tooltips.** `formatPointsTileDebugTooltip` and `isPointsTileDebugPickObject` were
  written, exported and tested, and the overlay's polygons already carried the pick kind —
  but nothing in `vis` consumed any of it, so hovering a tile did nothing. `getFeatureTooltip`
  now recognises a tile-debug pick and returns the formatted entry: tile id, status, the
  viewport's batch progress, index, bbox and clipped bbox, duration or elapsed, point count,
  load mode, and the error message.
  
  **Tiles deck had already dropped stayed painted.** `completedTilesById` is one of the
  sources the active set is rebuilt from and nothing pruned it, so the overlay only ever
  grew — including tiles from a zoom level the view had left, drawn over ground the current
  tiles had since rendered. Measured live: 62 rectangles for a 44-tile viewport, the extra
  18 at a zoom level no longer in use. Wiring deck's own `onTileUnload` is the right
  boundary: while a tile is in deck's cache it can be reused and belongs on the overlay;
  once evicted it does not. The multi-level grid is what made this visible — with a single
  fixed zoom level there was never a tile at another `z` to leave behind.
  
  That prunes a store while its layer lives. The store MAP needed the same treatment:
  deck's `finalize()` is also what runs when the layer itself goes away, so a layer that
  was hidden, removed, or switched to `pointsTiling: 'off'` mid-request left its last
  in-flight tile count behind in an append-only map — and the global "still loading"
  indicator aggregated it forever. Viewport-tile progress is now driven by the live layers
  rather than by that map, and a layer that leaves the tiled path (including through
  `reloadElement`, which resets the tiling slot underneath it) has its store dropped, so
  toggling tiling back on cannot repaint a previous session's tiles.
  
  **A superseded load reported over the one that replaced it.** Two loads for one tile can
  be in flight at once: deck restarts a tile whenever `needsReload` is set — after an abort,
  or when a `getTileData` update trigger changes, which the feature filter does on every
  toggle — and `Tile2DHeader.loadData` does not await the attempt it replaces. deck guards
  its own state with a `_loaderId` compared after the await, but the debug hooks run *inside*
  `getTileData`, upstream of that check. When the abandoned load rejected last, the overlay
  painted a tile red that deck was holding good content for. `onTileLoadStart` now returns an
  attempt id and `onTileLoadEnd` requires it back; the id is required rather than optional so
  that forgetting to pass it cannot quietly reinstate the race. The mirror case is covered
  too: a stale *success* would otherwise claim a tile is done when nothing has drawn it.
  
  **`aborted` no longer looks like an error.** It was a dusty red — `[180, 80, 80]` against
  `error`'s `[220, 60, 60]` — so a cancelled request was indistinguishable at a glance from
  a failed one, and four of those stale rectangles were sitting in `aborted` over perfectly
  good data. It is a violet now, at a low alpha, because a request the viewport moved on
  from is the least interesting thing on the overlay. `error` is additionally marked out by
  weight (`tileDebugStatusLineWidth`, 4px against 2px): `loaded` green against `error` red is
  the classic red-green pair, so hue alone does not carry it for everyone, and neither does
  opacity, since `loading` is deliberately fully opaque too. An abort also no longer sets
  `errorMessage` — it was the literal string `'aborted'`, which the new tooltip rendered as a
  row labelled **error** reading *aborted*, the same red herring in words. Red now means
  exactly one thing.
  
  Behaviour outside the overlay is unchanged throughout — these are reporting bugs. The
  points themselves were always correct.
  
  Also raises the timeout on the feature-catalog tests that build a parquet fixture through
  `uv run python`, matching the 120s their own `beforeAll` already uses. vitest's 5s default
  is not a budget for that, and they timed out intermittently under full-suite parallelism
  while passing in isolation. Pre-existing; reproduced on a clean tree.
- Updated dependencies [[`824576c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/824576c2012e41ba0d628863f7acb0b671948a55), [`824576c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/824576c2012e41ba0d628863f7acb0b671948a55), [`824576c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/824576c2012e41ba0d628863f7acb0b671948a55), [`824576c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/824576c2012e41ba0d628863f7acb0b671948a55), [`eeb7785`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/eeb7785b30f87e1fd42aeff52cedf6b69c30e9ab), [`eeb7785`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/eeb7785b30f87e1fd42aeff52cedf6b69c30e9ab), [`09bc5e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/09bc5e935281e1e9d4d67cd9d3a0aa5a1053a4bb), [`09bc5e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/09bc5e935281e1e9d4d67cd9d3a0aa5a1053a4bb), [`ceaf2ef`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/ceaf2ef378cd72cca2ae472c5fe3cb8b20142027), [`eeb7785`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/eeb7785b30f87e1fd42aeff52cedf6b69c30e9ab)]:
  - @spatialdata/core@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [[`dadcbf8`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/dadcbf81ea623c6e7b1b83728ff65faf1b2c3451), [`223e066`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/223e066a97bc01560cce868fd7455d2bd73212fc)]:
  - @spatialdata/core@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies []:
  - @spatialdata/core@0.7.0

## 0.6.0

### Minor Changes

- [#142](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/142) [`a0a3cc4`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/a0a3cc456dfaa139d7afbe886acb872bfebad86e) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Make a column's colours a property of the column, not of the features that loaded.

  Three things decided the encoding from whatever happened to be in view, so two
  layers over one annotation could disagree about what a colour means — which reads
  as a data difference rather than as a bug:

  - Category indices were assigned in **first-seen feature order**. A shapes layer
    walks the loader's geometry order and a labels layer walks the raster's ids, so
    the same `cell_type` column rendered in two different schemes on the two kinds.
    (`labelColorEncoding.spec.ts` claimed to cover this, but only pinned the indices
    on one kind; it now actually builds the column through both.) Categories are now
    ordered by value, with numeric-looking values ordered numerically so cluster 10
    follows cluster 9 rather than cluster 1.
  - Positional palettes cannot survive a category being **absent from a view** at
    all: `tumour` genuinely is the second category present when `stroma` is not.
    `categoricalPalette` therefore also accepts `{ byValue: { Tumour: [200, 30, 30] } }`,
    with an optional `fallback` for values it does not name (`'oklab'` by default, so
    an unnamed category keeps its own hue instead of merging into one bucket). This
    is the form to prefer in a saved stack, and the only form an embedding
    application can use to make a layer agree with its own charts.
  - The continuous ramp measured its extent from the loaded features. `numericDomain`
    pins it to the column's own range; values outside clamp rather than extrapolate.

  `numericRamp` also takes more than two stops now, spaced evenly across the domain,
  because the ramps people actually use are not two-stop — viridis, a diverging
  red/white/blue, or whatever a host has already chosen for the same column in its
  own UI. Approximating one by its endpoints loses the midpoint that made it
  meaningful. `numericScale: 'symlog'` goes with it: a counts or expression column
  whose mass sits near zero with a long tail collapses into the first stop under a
  linear position. Symmetric log rather than plain log, because these columns reach
  zero and below.

  `featureColorSchemeSignature` now takes the scheme as one object
  (`featureColorSchemeSignature(config.fillColorByColumn)`) rather than three
  positional arguments, so adding a term to the encoding cannot leave a call site
  silently keying on the old set — the failure mode there being a layer that keeps
  serving the previous colours after the scheme changed. Named palettes are
  serialised in sorted key order, since object key order is insertion order and a
  host rebuilding its palette each render need not insert in a stable one.

  **Colours will change** for existing categorical configs that relied on the
  implicit first-seen order. Pass `categoricalPalette: { byValue }` to fix a scheme
  in place.

### Patch Changes

- [#142](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/142) [`a0a3cc4`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/a0a3cc456dfaa139d7afbe886acb872bfebad86e) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Publish sourcemaps, and survive a colour scheme that does not match its own type.

  `core` shipped `index.js.map`; `layers`, `vis`, `avivatorish` and `react` did not.
  A crash inside one of them reached a consumer as
  `Le (…/.vite/deps/@spatialdata_layers.js:396)` — an esbuild-minified name with
  nothing to map it back to. An embedding application has only the built artifact to
  debug against, so it has to carry a map.

  `resolveCategoricalPalette` and the ramp sampler now always return a colour. A
  scheme arrives from a saved Render Stack, so its type is a claim about JSON rather
  than a guarantee: a palette object with no `byValue`, a list with a hole in it, or
  a ramp with fewer than two stops all used to return `undefined` and fail several
  frames later in the arithmetic that reads `rgb[0]`. Wrong colours can be seen and
  reported; that `TypeError` cannot.

- Updated dependencies [[`a0a3cc4`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/a0a3cc456dfaa139d7afbe886acb872bfebad86e)]:
  - @spatialdata/core@0.6.0

## 0.5.0

### Patch Changes

- [#108](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/108) [`8453d3c`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/8453d3ce1effba9078cc8b782804cb6a69bce654) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Stop bundling luma.gl into the published `@spatialdata/layers` artifact.

  The build externalized only the specifiers this package imports directly, so
  `@luma.gl/core`, `/engine` and `/shadertools` (plus `@probe.gl/*`) were pulled in
  transitively and shipped inside `dist/index.js` — 238 kB down to 92 kB now that they
  are not.

  Size was the least of it. deck.gl, Viv and this package must share ONE luma runtime.
  A consumer that also loads deck.gl got two `ShaderAssembler` classes, and
  `ShaderAssembler.getDefaultShaderAssembler()` is a static — so "the default shader
  assembler" meant different objects to deck and to Viv. Viv's `VivShaderAssembler`
  builds itself by copying that default's modules and hook functions, so it could copy
  from an assembler deck had never registered anything on, and every Viv-derived layer —
  labels included — then failed to compile its vertex shader for want of deck's
  `DECKGL_FILTER_*` hooks.

  The externals are now whole families by regex rather than a list of today's imports,
  matching what `@spatialdata/vis` has always done.

- Updated dependencies [[`3215b3b`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/3215b3b5346f7f751a04f51a8a3d9e3623fa2505), [`2c7e3c3`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/2c7e3c31ab3ce4c0fd509ff325bc8c02445fdfb0)]:
  - @spatialdata/core@0.5.0

## 0.4.0

### Minor Changes

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Decide continuous vs categorical from the column's declared kind, and let callers
  configure missing values.

  `TableElement.getObsColumnKinds` reports what the store says each obs column is —
  `numeric`, `categorical`, `string` or `boolean` — and `loadAssociatedTableFeatureRows`
  carries it alongside the values as `extraColumnKinds`. It is **synchronous**: opening a
  store already reads every node's attributes and array metadata into the tree, so a caller
  can ask what a column is before deciding whether to load it. Both zarr generations are
  read (v3 `data_type`, v2 numpy typestrings). `'auto'` mode now trusts that in
  preference to sniffing stringified values, which was wrong at both edges: one `NaN` made a
  float column look non-numeric, and integer cluster codes looked like a continuum. Value
  sniffing remains only as the fallback when no kind is available.

  `fillColorByColumn.missingValues` configures the rest: `treatAsMissing` adds
  store-specific sentinel strings (`'NA'`, `'unknown'`, …) that only the caller can
  recognise, and `render` chooses whether a feature with no value keeps the layer default,
  is hidden, or takes an explicit colour. `null` and `NaN` are always missing and are not
  configurable. Sentinels are excluded before the mode decision, the numeric extent and the
  category set, so a sentinel never becomes a category or drags a ramp.

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Let a host hand in precomputed feature colours as a buffer, for shapes and labels.

  `SpatialCanvasViewer` takes a `featureColorResolver` — a runtime attachment alongside
  `hostLayerResolver` / `vivImagePropsResolver` — returning a `FeatureColorBuffer`
  (`{ colors: Uint8Array; count: number }`) for a layer. Use it when colour comes from data
  a config cannot carry: a computed column, an annotation from outside the table, a live
  selection.

  Previously the only route was `featureState.fillColorByFeatureId`, which makes the host
  stringify integers it already had and costs a Map copy plus (for labels) a parse per
  entry, all to produce the buffer the renderer wanted anyway.

  The index means different things per kind, and the resolver context says which: for labels
  it is the raster's own pixel value; for shapes it is the position in the loaded geometry,
  so the context supplies the `featureIds` ordering to build against. A buffer wins over
  `featureState` rather than merging with it — bake hide and fade into the alpha.

  Also: `LabelColorLut` is now `FeatureColorBuffer` (`labelCount` → `count`) so both kinds
  share one currency.

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Let `fillColorByColumn` carry a colour scheme, and default categorical colouring to the
  unbounded OkLab scheme.

  `fillColorByColumn` on both shapes and labels layers now takes `categoricalPalette`
  (`'oklab'`, or your own RGB list, which cycles) and `numericRamp`. Both are
  JSON-serializable, so they survive a saved Render Stack.

  **Behaviour change:** the categorical default is now `'oklab'` — the same golden-angle
  OKLCh scheme `@spatialdata/layers` already used for points colour-by-feature. The previous
  six-colour palette cycled, so a column with more than six categories silently drew two
  categories in the same colour; the OkLab scheme is a pure function of the category index
  and has no length. Pass an explicit RGB list to pin specific colours.

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Filter and colour annotated labels elements with the same API as shapes.

  A labels layer now accepts `fillColorByColumn` (colour every label by an obs column of
  its associated table) and a `featureState` with the same fields and meanings a shapes
  layer's takes — `fillColorByFeatureId`, `hiddenFeatureIds`, `fadedFeatureIds`,
  `filteredOpacityMultiplier` — keyed by the label's integer instance id as a string.

  The mechanism mirrors shapes: the palette, numeric ramp and `'auto'` mode detection are
  now shared (`featureColorEncoding`), so the same column reads the same way on a shapes
  layer and on a labels layer over the same table. Where a shape resolves its colour from a
  per-feature texture indexed by feature index, a label resolves its colour from a
  per-label lookup table indexed by the raster's own pixel value, sampled in the bitmask
  fragment shader. Hidden labels are discarded, faded labels scale the channel's fill and
  outline opacities, and a hidden label is no longer pickable. The lookup table is owned by
  `LabelsLayer` and shared across tile sublayers, and is re-uploaded only when the
  feature-state it encodes actually changes.

- [#103](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/103) [`5c0d6dd`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/5c0d6ddf9f04dc7cf1c3ee962c85fbfedcff3796) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Highlight the labels feature under the cursor, the way shapes already do.

  Nothing to configure on either canvas surface: the highlight follows the same hover pick
  that feeds the tooltip, so it respects `hoverTooltipMode`. Hosts driving `LabelsLayer`
  directly get `highlightedLabelId` and an optional `highlightColor`.

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Add `featureState` to the labels sublayer schema, and export `SpatialLabelsSublayer`.

  `spatialLabelsSublayerSchema` now carries `fillColorByFeatureId`, `hiddenFeatureIds`,
  `fadedFeatureIds` and `filteredOpacityMultiplier` — the same field names and meanings
  `spatialShapesSublayerSchema` already had, keyed by the label's integer instance id as a
  string. It omits `strokeColorByFeatureId`: a label's outline is derived from its fill in
  the bitmask shader, so there is no per-label stroke to override.

  This closes the last place where a labels layer could not express what a shapes layer
  could.

### Patch Changes

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Depend on `@luma.gl/core` directly, so GPU resource types come from the library rather
  than being restated locally. `LabelsLayer` now types its LUT texture as luma's `Texture`;
  the package already depends on `@luma.gl/engine` and cannot realistically be used without
  luma core.

- [#95](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/95) [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Fix numeric columns being coloured as categorical when they contain `NaN`.

  `'auto'` mode asks whether every non-empty value parses as a finite number, and a
  non-finite number stringified to `"NaN"` — a non-empty value that does not parse. So a
  single failed embedding in a `UMAP1` column made the whole column categorical, and
  categorical mode then gave every distinct float its own colour.

  A non-finite `number` now normalises as missing, the way `null` already did: it does not
  influence the mode, and the cell keeps the layer's default colour. The _string_ `"NaN"` in
  a string column is untouched — there it may be a real category.

- [#98](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/98) [`ed2979d`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/ed2979de3ecf1eca95d2d78cabf79622b13c9c32) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Bump deck.gl to 9.3.7 and the luma.gl ecosystem to 9.3.6.

  The catalog entries for the `@deck.gl/*` packages move from `~9.3.5` to `~9.3.7`
  and the `@luma.gl/*` entries to `~9.3.6` (the latest 9.3 patch of each).
  `@spatialdata/layers` pinned `@luma.gl/engine` outside the catalog at `^9.3.5`;
  it now uses `catalog:` like every other deck/luma dependency, so the whole
  ecosystem stays on one version.

  The lockfile is also deduped: `@luma.gl/shadertools`, `@luma.gl/webgl` and
  `@luma.gl/gltf` reach us only as peers of the deck packages, so they had stayed
  at 9.3.5 while the directly-declared luma packages moved to 9.3.6. A mixed luma
  tree is the kind of thing that breaks deck at runtime rather than at build time,
  so they are now collapsed onto 9.3.6 with the rest.

- Updated dependencies [[`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811), [`baa54e9`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/baa54e9d25524901c6f33804da3b02d54bb89811), [`1925695`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/1925695a15e1d354bc8100e55fb6bfca85bfc951), [`0e0f2b5`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/0e0f2b5bd3a905c5cf4559ea80fe7017d195a083), [`886c6f2`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/886c6f2750998aaaf39c7ca617f048ecedade3bb)]:
  - @spatialdata/core@0.4.0

## 0.3.1

### Patch Changes

- [#90](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/90) [`671dd60`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/671dd602dda759bae1fe78ffd2572fba496ff6b1) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Fix a production shader compilation error when rendering shapes layers.

- Updated dependencies []:
  - @spatialdata/core@0.3.1

## 0.3.0

### Minor Changes

- [#88](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/88) [`6e153a6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/6e153a6e3e7e564d31b835828615d8145b6bc805) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Non-blocking shapes loading + a vertex-pulling `FlatPolygonLayer`.

  Shapes no longer gate first paint. The geometry column is decoded (WKB → flat buffers)
  **and tessellated** into render topology inside the geometry worker and transferred back
  zero-copy; `ShapesResolver.blockingResources` is now `[]`, and a main-thread tessellation
  fallback covers the no-worker path. This removes the full-element main-thread WKB decode
  that previously blocked behind the "Loading layer data…" overlay, and it lets Visium HD
  `square_002um` (~2.7M polygons) load without running out of memory.

  Polygon shapes now render through a new hand-rolled `FlatPolygonLayer`
  (`@spatialdata/layers`) instead of deck's `SolidPolygonLayer` + a `PathLayer` outline:

  - **Vertex pulling** — an attribute-less draw where the vertex shader reconstructs each
    vertex's position and a boundary edge-distance from two shared geometry textures via
    `gl_VertexID`, and imputes an anti-aliased outline with `fwidth` in the fragment shader
    (no separate outline layer). Per-frame cost ≈ the fill; geometry memory ≈ the stock
    indexed fill. Works on arbitrary polygons (cell segmentation, not just grids).
  - **Feature state via a per-feature colour texture** (the reusable "table column →
    buffer" primitive): colour-by-column, hide, and fade re-upload only a small texture,
    never the geometry buffers. Picking colours are computed in-shader from the feature
    index.
  - **Outline** is a lightened derivation of the fill, width-capped to a fraction of each
    shape's on-screen size and faded out for sub-pixel shapes — clear when zoomed in,
    non-dominating (no moiré) when zoomed out.

  New/changed public surface: `@spatialdata/core` exports `tessellateFlatPolygons` /
  `TessellatedPolygons` and carries the tessellated topology on `ShapesRenderData`;
  `@spatialdata/layers` exports `FlatPolygonLayer`. `@spatialdata/vis` decouples the
  one-shot auto-fit from the shapes-blocking transition so a shapes-only view still frames
  correctly.

  Also fixes a fill-colour "one column behind" bug (the feature-state runtime cache is now
  keyed on the fill-colour entry identity, not just its column signature); the hover/pan
  buffer-thrash from unstable deck `updateTrigger` arrays; and a per-feature colour-buffer
  thrash where two shapes layers sharing the default feature-state runtime rebuilt each
  other's (million-element) colour buffer on every frame — the `FlatPolygonLayer` colour
  cache is now keyed per layer.

  Known follow-ups: the main-thread GPU texture upload (~seconds on the largest elements)
  is not yet off the main thread — a WGSL/WebGPU variant (storage buffers instead of
  texture-packing) is the intended fix; explicit per-feature stroke override on the polygon
  path; non-blocking associated-table load.

### Patch Changes

- [#71](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/71) [`bd594e2`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/bd594e2e1efddffb4b9280d0970abd0aa84fed0e) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Fix multiscale labels rendering with an obviously wrong (vertically stretched, mis-placed) transformation when zoomed out past the coarsest resolution level.

  The `MultiscaleLabelsTileLayer` was configured with `minZoom: -20`, so deck.gl kept subdividing the tile grid below the deepest available resolution level. Past that level `getTileData` clamps to the deepest loader and returns the same data, but the tile bbox keeps doubling — so the bounds formula stretched that fixed data across an ever-larger world rect, far beyond the image extent. `minZoom` is now capped at `-(loader.length - 1)`, matching Viv's `MultiscaleImageLayer`, so the coarsest real tiles stay correctly placed at any zoom-out.

  Also adds the bbox-culling guards Viv's `renderSubLayers` applies (skip tiles with negative bbox edges or zero-sized data) for defense in depth. This is the underlying cause that [#44](https://github.com/Taylor-CCB-Group/SpatialData.js/issues/44) only masked by making sublayer ids unique.

- [#89](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/89) [`e94ba97`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/e94ba97d472bce02dc2efc4c561e478ed42645de) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Points: feature selection now works on large elements, and persists by name.

  **Selections persist as feature names.** `PointsLayerConfig.featureNames` is the
  durable, serializable form and what the UI writes. Codes are app-assigned for a
  dictionary-only element (a Xenium `transcripts` has `feature_name` and no code
  column), so a stored code could silently come back meaning a different feature.
  `featureCodes` still works and still takes effect at runtime, but names win when
  both are present. `resolveFeatureSelectionCodes` / `featureNamesForCodes` are
  exported from `@spatialdata/core` for converting between the two.

  **The feature scan now completes on large elements.** Previously, selecting a
  feature on a multi-million-row element frequently never resolved — the scan
  plateaued part-way through and the layer sat there. It now reads through
  `ParquetFile.stream({ columns, rowGroups })`, which fetches per column chunk, so
  the projection reaches the network instead of pulling whole row groups — all 12
  columns of a Xenium `transcripts` to use three. The scan runs in the points
  worker, keeping the parquet decode off the main thread. Selecting one gene from a 12.1M-row element now
  settles in ~1.0s, with main-thread time roughly a third of what the pre-streaming
  path cost.

  Also fixed along the way: a full-dataset catalog scan being silently cancelled by
  the resident preview settling underneath it (leaving counts stuck and colours
  mismatched); row-group chunks handing out the cached footer buffer, which the
  worker transfer detached (`DataCloneError`, dropping the element onto whole-file
  reads); parquet part layout being re-probed on every call; a server that answers
  a directory path with 500 rather than 404 wedging part traversal; and point size
  not accounting for an element's transform scale.

  Known limitation: for a dictionary-only element the fallback catalog path cannot
  tally per-feature counts, and it settles _successfully_ without them — so the
  retry path does not repair it and counts stay absent for the session. Names and
  selection are unaffected. Treat a missing count as unknown, not zero, and do not
  read the presence of counts as a signal that the scan completed.

- [#80](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/80) [`ab1b809`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/ab1b80989b66e27950f74b503c91348b90b60827) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Points/transcript rendering: composite layer, loading engine, and size controls.

  Points elements render through the `@spatialdata/layers` `PointsLayer` composite
  (ADR 0003) via a store-agnostic `resolvePointsRenderResource` boundary, backed by
  a new React-free `PointsDataEngine` that owns points loading, caching, and
  render-resource resolution. `@spatialdata/core` gains the points I/O foundation
  (bounded/capped loading, Morton tiling metadata, feature catalog, an opt-in
  worker, and vendored parquet-wasm with row-group range reads). SpatialCanvas adds
  a point-size control; preloaded points are sized in world units so they scale
  with zoom, clamped to a pixel range.

- [#79](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/79) [`8607083`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/86070837958ffb5761d004446b5a23a8520d6c79) Thanks [@xinaesthete](https://github.com/xinaesthete)! - SpatialCanvas hover/picking performance and Rules-of-React cleanup.

  Picking/tooltip performance:

  - New `hoverTooltipMode` prop (`'off' | 'simple' | 'aggregate'`, default
    `'aggregate'`) on `SpatialCanvas` and `SpatialCanvasViewer`, with a matching
    selector in the `SpatialCanvas` UI. `'aggregate'` reports every feature under
    the cursor across layers (`pickMultipleObjects` GPU passes); `'simple'`
    resolves the single top-most pick deck.gl already does for hover/highlight;
    `'off'` makes shape layers non-pickable entirely (no autoHighlight, no
    picking-buffer render) — the cheapest mode. Replaces the earlier boolean
    `aggregateHoverTooltips`.
  - Picking stays live through pan/zoom. The shapes layer keeps a `pickingEnabled`
    option (`@spatialdata/layers`) that `'off'` mode uses to drop picking, but it
    is no longer toggled by camera gestures — the `FlatPolygonLayer` pick pass is a
    single cheap vertex-pulled draw, so no gesture gate is needed.
  - Hover tooltip resolution is suppressed while a pointer button is held (drag),
    and the per-missing-layer supplemental aggregation pick is collapsed into a
    single batched pick. The hover-tooltip machinery (pick → tooltip → portal) is a
    single `useHoverFeatureTooltip` hook shared by both canvas surfaces.

  Rules-of-React fixes (eslint-plugin-react-hooks, `pnpm lint:react` now clean and
  the `react-lint` CI job is required): removed ref reads/writes during render and
  replaced setState-in-effect patterns with derived state in `@spatialdata/react`
  `useSpatialData` and the vis `Transforms`, `Table`, `Shapes`, `ImageView`, and
  `SpatialCanvas` components.

- Updated dependencies [[`e94ba97`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/e94ba97d472bce02dc2efc4c561e478ed42645de), [`ab1b809`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/ab1b80989b66e27950f74b503c91348b90b60827), [`6e153a6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/6e153a6e3e7e564d31b835828615d8145b6bc805)]:
  - @spatialdata/core@0.3.0

## 0.2.5

## 0.2.4

## 0.2.3

## 0.2.2

## 0.2.1

## 0.2.0

### Minor Changes

- [#49](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/49) [`7c7fdf6`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/7c7fdf6d86c726381c1eb9e44dd05a2fe08a8fea) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Add the render stack contract for ordered SpatialData and host-layer rendering, with React viewer adapters for resolving stack entries into Viv/deck output.

  Expose richer SpatialCanvas feature-pick events for labels and shapes, including `elementKind`, `spatialElement`, tooltip metadata, and runtime SpatialData context.

### Patch Changes

- [#44](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/44) [`2e74bea`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/2e74beaf44598debe9692f6da38b6584c4c04fa5) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Fix intermittent labels layer transform glitches when multiple multiscale labels layers are rendered together by making generated bitmask tile layer ids unique per tile resolution.

## 0.1.0

### Minor Changes

- [#42](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/42) [`0a73939`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/0a73939691b44b44204842e3d408a8d1114c2212) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Prepare the first MDV-targeted alpha prerelease.

## 0.1.0-next.0

### Minor Changes

- [#42](https://github.com/Taylor-CCB-Group/SpatialData.js/pull/42) [`0a73939`](https://github.com/Taylor-CCB-Group/SpatialData.js/commit/0a73939691b44b44204842e3d408a8d1114c2212) Thanks [@xinaesthete](https://github.com/xinaesthete)! - Prepare the first MDV-targeted alpha prerelease.
