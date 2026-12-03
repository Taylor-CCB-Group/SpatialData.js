import type { Layer, PickingInfo } from '@deck.gl/core';
import type { DeckGLProps, DeckGLRef } from '@deck.gl/react';
import { type SpatialData, viewStateFromBounds } from '@spatialdata/core';
import type { RenderStack } from '@spatialdata/layers';
import { useMeasure } from '@uidotdev/usehooks';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react';
import { ensureCodecWorkers } from '../codecWorkers';
import type { EntryStatus } from './entryStatus';
import type { FeatureColorResolver } from './featureColorResolver';
import {
  type HoverPointerEvent,
  isHoverDuringDrag,
  resolveHoveredLabel,
  resolvePickedEntryId,
} from './featureTooltipHover';
import { ImageLayerContextProvider } from './ImageLayerContext';
import {
  type RenderStackHostLayerResolver,
  type RenderStackLayerInputs,
  renderStackOrder,
  renderStackToLayerInputs,
  resolveRenderStackHostLayers,
  sortLayersByRenderStackOrder,
  type UnknownRenderStackHostLayerHandler,
} from './renderStackAdapters';
import type { SpatialCanvasTooltipRenderProps } from './SpatialFeatureTooltip';
import { SpatialViewer } from './SpatialViewer';
import { type CoordinateSystemUnit, resolveScaleBarSize } from './scaleBar';
import type { ElementsByType, LayerConfig, ShapesLayerPickEvent, ViewState } from './types';
import { useHoverFeatureTooltip } from './useHoverFeatureTooltip';
import {
  type LabelFeaturePickEventData,
  type PointsFeaturePickEventData,
  type ShapeFeaturePickEventData,
  useLayerData,
} from './useLayerData';
import { getAvailableElements } from './utils';
import { VivLoaderRegistryProvider } from './VivLoaderRegistry';
import type {
  VivImageExtensionResolver,
  VivImagePassthroughOptions,
  VivImagePropsResolver,
} from './vivImagePassthrough';

export type {
  FeatureColorResolver,
  FeatureColorResolverContext,
} from './featureColorResolver';
export type {
  VivImageExtensionResolver,
  VivImageLayerContext,
  VivImagePropsResolver,
} from './vivImagePassthrough';

export type SpatialCanvasViewerRenderTooltip =
  | false
  | ((props: SpatialCanvasTooltipRenderProps) => ReactNode);

/**
 * Hover tooltip / picking behaviour:
 * - `'off'`: no hover tooltip, and shape layers are made non-pickable (no
 *   autoHighlight, no picking buffer render) — the cheapest mode.
 * - `'simple'`: tooltip from the single top-most pick under the cursor.
 * - `'aggregate'` (default): tooltip aggregated across all layers under the cursor,
 *   which issues extra `pickMultipleObjects` GPU passes per pointer move.
 */
export type HoverTooltipMode = 'off' | 'simple' | 'aggregate';

/** Runtime narrowing for arbitrary strings (e.g. a `<select>` value) to a mode. */
export function isHoverTooltipMode(value: string): value is HoverTooltipMode {
  return value === 'off' || value === 'simple' || value === 'aggregate';
}

/**
 * The default hover tooltip mode for both SpatialCanvas surfaces. A single source of
 * truth so the headless viewer and the full-UI canvas can't drift apart.
 */
export const DEFAULT_HOVER_TOOLTIP_MODE: HoverTooltipMode = 'aggregate';

type SpatialFeaturePickEventRuntimeFields = {
  coordinateSystem: string | null;
  spatialData?: SpatialData | null;
  /** The Render Stack entry the pick came from. Inside an isolated group,
   *  `pickInfo.layer` names the group; this names the member. */
  entryId: string;
  pickInfo: PickingInfo;
};

export type ShapesSpatialFeaturePickEvent = ShapeFeaturePickEventData &
  SpatialFeaturePickEventRuntimeFields;

export type LabelsSpatialFeaturePickEvent = LabelFeaturePickEventData &
  SpatialFeaturePickEventRuntimeFields;

export type PointsSpatialFeaturePickEvent = PointsFeaturePickEventData &
  SpatialFeaturePickEventRuntimeFields;

export type SpatialFeaturePickEvent =
  | ShapesSpatialFeaturePickEvent
  | LabelsSpatialFeaturePickEvent
  | PointsSpatialFeaturePickEvent;

export interface SpatialCanvasViewerProps {
  spatialData?: SpatialData | null;
  coordinateSystem: string | null;
  renderStack?: RenderStack;
  /** @deprecated Prefer `renderStack.entries`. */
  layers?: Record<string, LayerConfig>;
  /** @deprecated Prefer `renderStack.entries`. */
  layerOrder?: string[];
  viewState: ViewState | null;
  onViewStateChange: (viewState: ViewState) => void;
  hostLayerResolver?: RenderStackHostLayerResolver;
  onUnknownHostLayer?: UnknownRenderStackHostLayerHandler;
  /** @deprecated Prefer host entries with `hostLayerResolver`. */
  deckLayers?: Layer[];
  deckProps?: Partial<DeckGLProps>;
  onHover?: (info: PickingInfo) => void;
  onClick?: (info: PickingInfo) => void;
  onFeatureHover?: (event: SpatialFeaturePickEvent) => void;
  onFeatureClick?: (event: SpatialFeaturePickEvent) => void;
  onShapeHover?: (event: ShapesLayerPickEvent) => void;
  onShapeClick?: (event: ShapesLayerPickEvent) => void;
  renderTooltip?: SpatialCanvasViewerRenderTooltip;
  tooltipContainer?: HTMLElement | null;
  showLoadingOverlay?: boolean;
  autoFit?: boolean;
  style?: CSSProperties;
  /**
   * Hover tooltip / picking behaviour: `'off'` | `'simple'` | `'aggregate'`
   * (default). See {@link HoverTooltipMode}. `'aggregate'` reports every feature
   * under the cursor across layers (extra GPU pick passes per move); `'off'`
   * disables shape picking entirely.
   */
  hoverTooltipMode?: HoverTooltipMode;
  /** Global fallback Viv LayerExtension instances for image layers. */
  vivImageExtensions?: unknown[];
  /** Per-image LayerExtension factory (runtime attachment). */
  vivImageExtensionResolver?: VivImageExtensionResolver;
  /** Per-image Viv prop overrides merged after saved `vivLayerProps` (runtime attachment). */
  vivImagePropsResolver?: VivImagePropsResolver;
  /**
   * Per-layer precomputed feature colours for shapes and labels (runtime
   * attachment). Use when colour is driven by data the config cannot carry — a
   * computed column, an external annotation, a live selection. See
   * `FeatureColorResolver` for the stability contract.
   */
  featureColorResolver?: FeatureColorResolver;
  /**
   * What one unit of the coordinate system is: a length unit (`'micrometer'`, `'µm'`) or a
   * size of one (`{ size: 0.2125, unit: 'µm' }`), overriding the dataset's metadata. The
   * scale bar measures the coordinate system, so without a length there is no scale bar.
   */
  coordinateSystemUnit?: CoordinateSystemUnit;
  /** Called when a layer's load errors or notices change; `undefined` once it has none. */
  onEntryStatusChange?: (layerId: string, status: EntryStatus | undefined) => void;
}

interface AutoFitInput {
  autoFit: boolean;
  hasEnabledLayers: boolean;
  width: number;
  height: number;
  isBlocking: boolean;
  viewState: ViewState | null;
}

export function shouldAutoFitSpatialView({
  autoFit,
  hasEnabledLayers,
  width,
  height,
  isBlocking,
  viewState,
}: AutoFitInput): boolean {
  return (
    autoFit && hasEnabledLayers && width > 0 && height > 0 && !isBlocking && viewState === null
  );
}

export function composeSpatialDeckLayers(
  generatedLayers: Layer[],
  externalLayers: Layer[] = []
): Layer[] {
  return [...generatedLayers.filter(Boolean), ...externalLayers.filter(Boolean)];
}

export function getEmptyElementsByType(): ElementsByType {
  return { images: [], shapes: [], points: [], labels: [] };
}

export function shouldRenderInternalTooltip(
  renderTooltip: SpatialCanvasViewerRenderTooltip | undefined
): boolean {
  return renderTooltip !== false;
}

export interface UseSpatialCanvasRendererOptions {
  spatialData?: SpatialData | null;
  coordinateSystem: string | null;
  renderStack: RenderStack;
  /**
   * Current view state.  When `undefined` the auto-fit effect is skipped
   * entirely, letting the caller manage auto-fit externally (e.g. in a
   * child component that subscribes to `viewState` independently so that
   * pan frames don't cause this hook to re-run).
   */
  viewState?: ViewState | null;
  /**
   * Required if `viewState` is provided and auto-fit is desired.
   */
  onViewStateChange?: (viewState: ViewState) => void;
  width: number;
  height: number;
  hostLayerResolver?: RenderStackHostLayerResolver;
  onUnknownHostLayer?: UnknownRenderStackHostLayerHandler;
  autoFit?: boolean;
  vivImageExtensions?: unknown[];
  vivImageExtensionResolver?: VivImageExtensionResolver;
  vivImagePropsResolver?: VivImagePropsResolver;
  featureColorResolver?: FeatureColorResolver;
  /**
   * Called when a layer's `getEntryStatus` changes, with `undefined` once it has
   * nothing to report or the layer is removed. Lets a host keep load failures in
   * its own state instead of reading them on every render.
   */
  onEntryStatusChange?: (layerId: string, status: EntryStatus | undefined) => void;
  /** See `SpatialCanvasViewerProps.coordinateSystemUnit`. */
  coordinateSystemUnit?: CoordinateSystemUnit;
}

interface UseSpatialCanvasRendererFromLayerInputsOptions {
  spatialData?: SpatialData | null;
  coordinateSystem: string | null;
  layerInputs: RenderStackLayerInputs;
  renderOrder?: string[];
  viewState?: ViewState | null;
  onViewStateChange?: (viewState: ViewState) => void;
  width: number;
  height: number;
  hostDeckLayers?: Layer[];
  externalDeckLayers?: Layer[];
  sortDeckLayers?: boolean;
  autoFit?: boolean;
  vivPassthrough?: VivImagePassthroughOptions;
  featureColorResolver?: FeatureColorResolver;
  /**
   * When false, shape layers are built non-pickable (autoHighlight off), so deck
   * does not render their geometry into the picking buffer. Used both for the
   * "off" tooltip mode and to suppress picking during pan/zoom. Defaults to true.
   */
  pickingEnabled?: boolean;
  /**
   * Called when a layer's `getEntryStatus` changes, with `undefined` once it has
   * nothing to report or the layer is removed. Lets a host keep load failures in
   * its own state instead of reading them on every render.
   */
  onEntryStatusChange?: (layerId: string, status: EntryStatus | undefined) => void;
  coordinateSystemUnit?: CoordinateSystemUnit;
}

export function useSpatialCanvasRendererFromLayerInputs({
  spatialData,
  coordinateSystem,
  layerInputs,
  renderOrder,
  viewState,
  onViewStateChange,
  width,
  height,
  hostDeckLayers,
  externalDeckLayers,
  sortDeckLayers,
  autoFit = true,
  vivPassthrough,
  featureColorResolver,
  pickingEnabled = true,
  onEntryStatusChange,
  coordinateSystemUnit,
}: UseSpatialCanvasRendererFromLayerInputsOptions) {
  ensureCodecWorkers();

  const availableElements = useMemo(() => {
    if (!spatialData || !coordinateSystem) {
      return getEmptyElementsByType();
    }
    return getAvailableElements(spatialData, coordinateSystem);
  }, [spatialData, coordinateSystem]);

  // Keyed on primitives so an inline `{ size, unit }` doesn't rebuild the bar every render.
  const declaredUnit =
    typeof coordinateSystemUnit === 'object' ? coordinateSystemUnit.unit : coordinateSystemUnit;
  const declaredSize =
    typeof coordinateSystemUnit === 'object' ? coordinateSystemUnit.size : undefined;
  const scaleBar = useMemo(
    () =>
      resolveScaleBarSize(
        spatialData,
        coordinateSystem,
        declaredSize === undefined || declaredUnit === undefined
          ? declaredUnit
          : { size: declaredSize, unit: declaredUnit }
      ),
    [spatialData, coordinateSystem, declaredUnit, declaredSize]
  );

  const resolvedLayerOrder = renderOrder ?? layerInputs.layerOrder;

  const layerData = useLayerData(
    layerInputs.layers,
    layerInputs.layerOrder,
    availableElements,
    coordinateSystem,
    spatialData ?? undefined,
    vivPassthrough,
    featureColorResolver
  );

  const generatedDeckLayers = layerData.getLayers({ pickingEnabled });
  const deckLayers = useMemo(() => {
    const composed = composeSpatialDeckLayers(generatedDeckLayers, [
      ...(hostDeckLayers ?? []),
      ...(externalDeckLayers ?? []),
    ]);
    return sortDeckLayers ? sortLayersByRenderStackOrder(composed, resolvedLayerOrder) : composed;
  }, [externalDeckLayers, generatedDeckLayers, hostDeckLayers, resolvedLayerOrder, sortDeckLayers]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally depends on stable members of layerData (getter + memoized flags), not the freshly-created object; see note and eslint-disable below.
  const vivLayerProps = useMemo(
    () => layerData.getVivLayerProps(),
    // useLayerData returns a fresh object every render, so we intentionally depend
    // on its stable members (the useCallback'd getter plus the memoized load flags)
    // rather than `layerData` itself, which would recompute this on every render.
    // The getter changes identity when image data lands; the flags do not track it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layerData.getVivLayerProps, vivPassthrough, layerData.isBlocking, layerData.isLoading]
  );

  const enabledLayerIds = useMemo(() => {
    return new Set(layerInputs.layerOrder.filter((id) => layerInputs.layers[id]?.visible));
  }, [layerInputs.layerOrder, layerInputs.layers]);
  const hasEnabledLayers = enabledLayerIds.size > 0;
  const hasExternalDeckLayers =
    (externalDeckLayers?.length ?? 0) > 0 || (hostDeckLayers?.length ?? 0) > 0;
  const hasRenderableInputs = hasEnabledLayers || hasExternalDeckLayers;
  const hasLayersDrawn = deckLayers.length > 0 || vivLayerProps.length > 0;

  // Latches once a visible layer has been observed loading. It lets the auto-fit
  // distinguish "no world bounds *yet*" (data still arriving — stay armed) from "no
  // world bounds *ever*" (everything settled without any — default the view). See
  // the effect below.
  const autoFitLoadingObservedRef = useRef(false);

  useEffect(() => {
    // Skip auto-fit when viewState is not managed by this hook (caller handles it).
    if (viewState === undefined || !onViewStateChange) return;
    if (
      !shouldAutoFitSpatialView({
        autoFit,
        hasEnabledLayers,
        width,
        height,
        isBlocking: layerData.isBlocking,
        viewState,
      })
    ) {
      return;
    }
    if (layerData.isLoading) {
      autoFitLoadingObservedRef.current = true;
    }
    const bounds = layerData.getWorldBoundsForVisibleLayers();
    if (bounds) {
      onViewStateChange(viewStateFromBounds(bounds, width, height));
      return;
    }
    // No world bounds. Non-blocking layers (shapes) can settle their geometry — and
    // thus their bounds — *after* this effect first fires, so defaulting the view
    // here unconditionally is what left a shapes-only view un-framed. Only default
    // once loading has actually run and finished without producing bounds; otherwise
    // stay armed (`viewState` stays null) and re-fit when `isLoading` next flips.
    if (autoFitLoadingObservedRef.current && !layerData.isLoading) {
      onViewStateChange({ target: [0, 0], zoom: 0 });
    }
    // useLayerData returns a fresh object every render, so we intentionally depend
    // on its stable members (memoized flags + useCallback'd bounds getter) rather
    // than `layerData` itself, which would re-run this effect on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    autoFit,
    hasEnabledLayers,
    height,
    layerData.isBlocking,
    layerData.isLoading,
    layerData.getWorldBoundsForVisibleLayers,
    onViewStateChange,
    viewState,
    width,
  ]);

  const onEntryStatusChangeRef = useRef(onEntryStatusChange);
  useEffect(() => {
    onEntryStatusChangeRef.current = onEntryStatusChange;
  });
  const reportedStatusesRef = useRef(new Map<string, EntryStatus>());
  // No dependency list: a status changes when a resolver settles or a host edits a
  // config in place, and neither shows up as a dependency here. Each run is one
  // cached read per layer, and statuses keep their identity until they change.
  useEffect(() => {
    const notify = onEntryStatusChangeRef.current;
    if (!notify) return;
    const reported = reportedStatusesRef.current;
    const layerIds = new Set(Object.keys(layerInputs.layers));
    for (const layerId of layerIds) {
      const status = layerData.getEntryStatus(layerId);
      if (status === reported.get(layerId)) continue;
      if (status) reported.set(layerId, status);
      else reported.delete(layerId);
      notify(layerId, status);
    }
    for (const layerId of [...reported.keys()]) {
      if (layerIds.has(layerId)) continue;
      reported.delete(layerId);
      notify(layerId, undefined);
    }
  });

  return {
    ...layerData,
    availableElements,
    deckLayers,
    enabledLayerIds,
    generatedDeckLayers,
    hasEnabledLayers,
    hasExternalDeckLayers,
    hasLayersDrawn,
    hasRenderableInputs,
    layerOrder: resolvedLayerOrder,
    scaleBar,
    vivLayerProps,
  };
}

export function useSpatialCanvasRenderer({
  spatialData,
  coordinateSystem,
  renderStack,
  viewState,
  onViewStateChange,
  width,
  height,
  hostLayerResolver,
  onUnknownHostLayer,
  autoFit = true,
  vivImageExtensions,
  vivImageExtensionResolver,
  vivImagePropsResolver,
  featureColorResolver,
  onEntryStatusChange,
  coordinateSystemUnit,
}: UseSpatialCanvasRendererOptions) {
  const layerInputs = useMemo(() => renderStackToLayerInputs(renderStack), [renderStack]);
  const hostDeckLayers = useMemo(
    () => resolveRenderStackHostLayers(renderStack, hostLayerResolver, onUnknownHostLayer),
    [hostLayerResolver, onUnknownHostLayer, renderStack]
  );
  const resolvedLayerOrder = useMemo(
    () => renderStackOrder(renderStack, layerInputs.layerOrder),
    [layerInputs.layerOrder, renderStack]
  );
  const vivPassthrough = useMemo(
    (): VivImagePassthroughOptions => ({
      vivImageExtensions,
      vivImageExtensionResolver,
      vivImagePropsResolver,
    }),
    [vivImageExtensionResolver, vivImageExtensions, vivImagePropsResolver]
  );

  return useSpatialCanvasRendererFromLayerInputs({
    spatialData,
    coordinateSystem,
    layerInputs,
    renderOrder: resolvedLayerOrder,
    viewState,
    onViewStateChange,
    width,
    height,
    hostDeckLayers,
    sortDeckLayers: true,
    autoFit,
    vivPassthrough,
    featureColorResolver,
    onEntryStatusChange,
    coordinateSystemUnit,
  });
}

const viewerRootStyle: CSSProperties = {
  width: '100%',
  height: '100%',
  minHeight: 0,
  minWidth: 0,
  position: 'relative',
  overflow: 'hidden',
};

const placeholderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  color: '#666',
  fontSize: '14px',
};

const overlayStyle: CSSProperties = {
  position: 'absolute',
  top: 8,
  right: 8,
  padding: '4px 8px',
  backgroundColor: 'rgba(0,0,0,0.7)',
  color: '#fff',
  fontSize: '11px',
  borderRadius: 4,
};

function SpatialCanvasViewerInner({
  spatialData,
  coordinateSystem,
  renderStack,
  layers,
  layerOrder,
  viewState,
  onViewStateChange,
  hostLayerResolver,
  onUnknownHostLayer,
  deckLayers: externalDeckLayers,
  deckProps,
  onHover,
  onClick,
  onFeatureHover,
  onFeatureClick,
  onShapeHover,
  onShapeClick,
  renderTooltip,
  tooltipContainer,
  showLoadingOverlay = true,
  autoFit = true,
  style,
  hoverTooltipMode = DEFAULT_HOVER_TOOLTIP_MODE,
  vivImageExtensions,
  vivImageExtensionResolver,
  vivImagePropsResolver,
  featureColorResolver,
  coordinateSystemUnit,
  onEntryStatusChange,
}: SpatialCanvasViewerProps) {
  const [measureRef, { width, height }] = useMeasure();
  const deckRef = useRef<DeckGLRef | null>(null);
  // Shapes are pickable whenever hover tooltips are on. Picking stays live through
  // pan/zoom: the FlatPolygonLayer picking pass is a single vertex-pulled draw, so
  // the old "suppress picking during camera moves" gate (a full-geometry pick draw
  // on the SolidPolygonLayer + PathLayer path) is no longer needed.
  const pickingEnabled = hoverTooltipMode !== 'off';

  const vw = width ?? 0;
  const vh = height ?? 0;
  const layerInputs = useMemo(() => {
    if (renderStack) {
      return renderStackToLayerInputs(renderStack);
    }
    return { layers: layers ?? {}, layerOrder: layerOrder ?? [] };
  }, [layerOrder, layers, renderStack]);
  const hostDeckLayers = useMemo(
    () => resolveRenderStackHostLayers(renderStack, hostLayerResolver, onUnknownHostLayer),
    [hostLayerResolver, onUnknownHostLayer, renderStack]
  );
  const resolvedLayerOrder = useMemo(
    () => renderStackOrder(renderStack, layerInputs.layerOrder),
    [layerInputs.layerOrder, renderStack]
  );
  const vivPassthrough = useMemo(
    (): VivImagePassthroughOptions => ({
      vivImageExtensions,
      vivImageExtensionResolver,
      vivImagePropsResolver,
    }),
    [vivImageExtensionResolver, vivImageExtensions, vivImagePropsResolver]
  );
  const renderer = useSpatialCanvasRendererFromLayerInputs({
    spatialData,
    coordinateSystem,
    layerInputs,
    renderOrder: resolvedLayerOrder,
    viewState,
    onViewStateChange,
    width: vw,
    height: vh,
    hostDeckLayers,
    externalDeckLayers,
    sortDeckLayers: Boolean(renderStack),
    autoFit,
    vivPassthrough,
    featureColorResolver,
    pickingEnabled,
    onEntryStatusChange,
    coordinateSystemUnit,
  });
  const hoverPickLayerIds = useMemo(
    () => Array.from(renderer.enabledLayerIds),
    [renderer.enabledLayerIds]
  );

  // Shared hover-tooltip machinery (pick → tooltip → portal). See
  // useHoverFeatureTooltip; the pick-event callbacks below stay component-local.
  const { containerRef, resolveTooltip, clearTooltip, tooltipPortal } = useHoverFeatureTooltip({
    enabled: hoverTooltipMode !== 'off',
    aggregate: hoverTooltipMode === 'aggregate',
    getFeatureTooltip: renderer.getFeatureTooltip,
    hoverPickLayerIds,
    deckRef,
    renderTooltip,
    tooltipContainer,
  });

  const handleHover = useCallback(
    (info: PickingInfo, event?: HoverPointerEvent) => {
      onHover?.(info);
      // While panning/dragging, deck keeps firing hover events; the gesture is
      // changing the view, not inspecting features, so suppress tooltip work.
      if (isHoverDuringDrag(event)) {
        clearTooltip();
        // Drop the highlight too: the pointer is steering the camera, so a label
        // left lit under it would read as a selection the gesture did not make.
        renderer.setHoveredLabel(null);
        return;
      }
      // Cleared unless this hover lands on a label — moving onto empty space, onto a
      // different layer kind, or off the canvas all resolve to null. Shared with the
      // full-UI `SpatialCanvas`, which has its own `handleHover`.
      renderer.setHoveredLabel(
        resolveHoveredLabel(info, (layerId) => layerInputs.layers[layerId]?.type === 'labels')
      );
      if (info.picked && typeof info.x === 'number' && typeof info.y === 'number') {
        const entryId = resolvePickedEntryId(info);
        const featurePickEvent = renderer.getFeaturePickEvent(entryId, {
          index: info.index,
          object: info.object,
        });
        if (featurePickEvent) {
          onFeatureHover?.({
            ...featurePickEvent,
            coordinateSystem,
            spatialData,
            entryId,
            pickInfo: info,
          });
        }
        const shapePickEvent = renderer.getShapePickEvent(entryId, {
          index: info.index,
          object: info.object,
        });
        if (shapePickEvent) {
          onShapeHover?.({
            ...shapePickEvent,
            coordinateSystem,
            pickInfo: info,
          });
        }
      }
      resolveTooltip(info);
    },
    [
      clearTooltip,
      coordinateSystem,
      layerInputs.layers,
      onFeatureHover,
      onHover,
      onShapeHover,
      renderer,
      resolveTooltip,
      spatialData,
    ]
  );

  const handleClick = useCallback(
    (info: PickingInfo) => {
      onClick?.(info);
      if (!info.picked) {
        return;
      }
      const entryId = resolvePickedEntryId(info);
      const featurePickEvent = renderer.getFeaturePickEvent(entryId, {
        index: info.index,
        object: info.object,
      });
      if (featurePickEvent) {
        onFeatureClick?.({
          ...featurePickEvent,
          coordinateSystem,
          spatialData,
          entryId,
          pickInfo: info,
        });
      }
      const shapePickEvent = renderer.getShapePickEvent(entryId, {
        index: info.index,
        object: info.object,
      });
      if (shapePickEvent) {
        onShapeClick?.({
          ...shapePickEvent,
          coordinateSystem,
          pickInfo: info,
        });
      }
    },
    [coordinateSystem, onClick, onFeatureClick, onShapeClick, renderer, spatialData]
  );

  const handleViewerRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node;
      measureRef(node);
    },
    [measureRef, containerRef]
  );

  const getLayerLoadStateByElementKey = useCallback(
    (elementKey: string) => {
      for (const layerId of layerInputs.layerOrder) {
        const layer = layerInputs.layers[layerId];
        if (layer?.type === 'image' && layer.elementKey === elementKey) {
          return renderer.getLayerLoadState(layerId);
        }
      }
      return undefined;
    },
    [layerInputs.layerOrder, layerInputs.layers, renderer]
  );

  return (
    <ImageLayerContextProvider
      getImageLoadedDataByElementKey={renderer.getImageLoadedDataByElementKey}
      getLayerLoadStateByElementKey={getLayerLoadStateByElementKey}
    >
      <div ref={handleViewerRef} style={{ ...viewerRootStyle, ...style }}>
        {!spatialData && !renderer.hasRenderableInputs ? (
          <div style={placeholderStyle}>No spatial data available</div>
        ) : !renderer.hasRenderableInputs ? (
          <div style={placeholderStyle}>
            {coordinateSystem ? 'No layers to display' : 'No coordinate system selected'}
          </div>
        ) : viewState === null && renderer.hasEnabledLayers ? (
          <div style={placeholderStyle}>
            {renderer.isBlocking ? 'Loading layer data...' : 'Framing view...'}
          </div>
        ) : (
          <>
            <SpatialViewer
              width={vw}
              height={vh}
              viewState={viewState}
              onViewStateChange={onViewStateChange}
              layers={renderer.deckLayers}
              layerOrder={renderer.layerOrder}
              renderStack={renderStack}
              vivLayerProps={renderer.vivLayerProps.length > 0 ? renderer.vivLayerProps : undefined}
              onHover={hoverTooltipMode === 'off' ? undefined : handleHover}
              onClick={handleClick}
              deckProps={deckProps}
              deckRef={deckRef}
              scaleBar={renderer.scaleBar}
            />
            {showLoadingOverlay && renderer.isBlocking && (
              <div style={overlayStyle}>Loading layer data...</div>
            )}
            {showLoadingOverlay && renderer.isLoading && !renderer.isBlocking && (
              <div style={{ ...overlayStyle, backgroundColor: 'rgba(20,20,20,0.78)' }}>
                Refreshing layer metadata...
              </div>
            )}
            {!renderer.hasLayersDrawn && !renderer.isBlocking && (
              <div style={{ ...placeholderStyle, position: 'absolute', inset: 0 }}>
                No layers to display
              </div>
            )}
          </>
        )}
      </div>
      {tooltipPortal}
    </ImageLayerContextProvider>
  );
}

export function SpatialCanvasViewer(props: SpatialCanvasViewerProps) {
  return (
    <VivLoaderRegistryProvider>
      <SpatialCanvasViewerInner {...props} />
    </VivLoaderRegistryProvider>
  );
}

export default SpatialCanvasViewer;
