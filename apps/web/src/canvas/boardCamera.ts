import { clampZoom } from './boardInput';

export const OVERSCROLL_MIN_PX = 44;
export const OVERSCROLL_MAX_PX = 64;
export const SOLO_OPENING_SHORT_CELLS = 6;
export const SOLO_OPENING_LONG_CELLS = 10;
export const SOLO_OPENING_DESKTOP_MIN_WIDTH = 768;
export const SOLO_OPENING_DESKTOP_COLS = 30;
export const SOLO_OPENING_DESKTOP_ROWS = 15;

/**
 * Computes the dynamic Solo opening focus zoom:
 * - Mobile / narrow viewports: roughly 6x10 visible cells (oriented to portrait/landscape).
 * - Desktop / wide viewports: roughly 30x15 visible cells, clamped cleanly to never zoom out past the full board.
 */
export function computeOpeningFocusZoom(
  viewportWidth: number,
  viewportHeight: number,
  cellSizePx: number,
  fitScale = 1,
): number {
  const effectiveCell = cellSizePx * fitScale;
  if (viewportWidth <= 0 || viewportHeight <= 0 || effectiveCell <= 0) {
    return 1;
  }
  const isDesktopWide =
    viewportWidth > SOLO_OPENING_DESKTOP_MIN_WIDTH && viewportWidth > viewportHeight;
  let targetCols: number;
  let targetRows: number;
  if (isDesktopWide) {
    targetCols = SOLO_OPENING_DESKTOP_COLS;
    targetRows = SOLO_OPENING_DESKTOP_ROWS;
  } else {
    const isPortrait = viewportHeight >= viewportWidth;
    targetCols = isPortrait ? SOLO_OPENING_SHORT_CELLS : SOLO_OPENING_LONG_CELLS;
    targetRows = isPortrait ? SOLO_OPENING_LONG_CELLS : SOLO_OPENING_SHORT_CELLS;
  }
  const fitColsZoom = viewportWidth / (targetCols * effectiveCell);
  const fitRowsZoom = viewportHeight / (targetRows * effectiveCell);
  return clampZoom(Math.min(fitColsZoom, fitRowsZoom));
}

export interface CameraState {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

export interface ViewportBounds {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly boardWidth: number;
  readonly boardHeight: number;
}

/**
 * Returns inner overscroll padding around boards larger than the viewport so
 * corner and edge cells can be pulled comfortably inward.
 */
export function computeOverscrollPad(viewportSize: number): number {
  return Math.max(OVERSCROLL_MIN_PX, Math.min(OVERSCROLL_MAX_PX, Math.round(viewportSize * 0.14)));
}

/**
 * Computes allowed pan bounds along an axis so any edge or corner of the board
 * can be panned all the way to the center of the viewport at any active zoom level,
 * while preventing the board from being dragged completely past center off-screen.
 */
export function getCameraAxisBounds(
  scaledBoardSize: number,
  viewportSize: number,
  _overscrollPad = 0,
): { readonly minPan: number; readonly maxPan: number } {
  if (viewportSize <= 0 || scaledBoardSize <= 0) {
    return { minPan: 0, maxPan: 0 };
  }
  const halfViewport = viewportSize / 2;
  return {
    minPan: halfViewport - scaledBoardSize,
    maxPan: halfViewport,
  };
}

/**
 * Clamps pan along an axis within overscroll bounds without locking to center at 100%.
 */
export function clampCameraAxis(
  pan: number,
  scaledBoardSize: number,
  viewportSize: number,
  overscrollPad: number,
): number {
  const { minPan, maxPan } = getCameraAxisBounds(scaledBoardSize, viewportSize, overscrollPad);
  return Math.max(minPan, Math.min(maxPan, pan));
}

export function clampCamera(state: CameraState, bounds: ViewportBounds): CameraState {
  const zoom = clampZoom(state.zoom);
  const scaledW = bounds.boardWidth * zoom;
  const scaledH = bounds.boardHeight * zoom;
  const padX = computeOverscrollPad(bounds.viewportWidth);
  const padY = computeOverscrollPad(bounds.viewportHeight);
  return {
    zoom,
    panX: clampCameraAxis(state.panX, scaledW, bounds.viewportWidth, padX),
    panY: clampCameraAxis(state.panY, scaledH, bounds.viewportHeight, padY),
  };
}

export function centerCamera(zoom: number, bounds: ViewportBounds): CameraState {
  const z = clampZoom(zoom);
  return clampCamera(
    {
      zoom: z,
      panX: (bounds.viewportWidth - bounds.boardWidth * z) / 2,
      panY: (bounds.viewportHeight - bounds.boardHeight * z) / 2,
    },
    bounds,
  );
}

/**
 * Scales around an anchored viewport-local focal point while optionally moving
 * that anchor to a new target midpoint (simultaneous pinch-zoom + two-finger pan).
 */
export function zoomCameraAtPoint(
  state: CameraState,
  nextZoom: number,
  focalX: number,
  focalY: number,
  bounds: ViewportBounds,
  targetFocalX = focalX,
  targetFocalY = focalY,
): CameraState {
  const prevZoom = clampZoom(state.zoom);
  const clampedNext = clampZoom(nextZoom);
  const anchorX = (focalX - state.panX) / prevZoom;
  const anchorY = (focalY - state.panY) / prevZoom;
  return clampCamera(
    {
      zoom: clampedNext,
      panX: targetFocalX - anchorX * clampedNext,
      panY: targetFocalY - anchorY * clampedNext,
    },
    bounds,
  );
}

export function panCamera(
  state: CameraState,
  dx: number,
  dy: number,
  bounds: ViewportBounds,
): CameraState {
  return clampCamera(
    {
      zoom: state.zoom,
      panX: state.panX + dx,
      panY: state.panY + dy,
    },
    bounds,
  );
}

/**
 * Re-anchors the camera around the viewport center when the viewport resizes
 * (e.g., toggling Focus mode or expanding Details), preserving panned offsets
 * within overscroll bounds.
 */
export function adjustCameraForViewportResize(
  state: CameraState,
  prevViewportWidth: number,
  prevViewportHeight: number,
  nextBounds: ViewportBounds,
): CameraState {
  if (prevViewportWidth <= 0 || prevViewportHeight <= 0) {
    return clampCamera(state, nextBounds);
  }
  return clampCamera(
    {
      zoom: state.zoom,
      panX: state.panX + (nextBounds.viewportWidth - prevViewportWidth) / 2,
      panY: state.panY + (nextBounds.viewportHeight - prevViewportHeight) / 2,
    },
    nextBounds,
  );
}
