import { clampZoom } from './boardInput';

export const OVERSCROLL_MIN_PX = 44;
export const OVERSCROLL_MAX_PX = 64;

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
 * Computes allowed pan bounds along an axis, always including overscroll padding
 * (even at 100% zoom when the board fits inside the viewport) while keeping a
 * minimum portion of the board visible so it can never be dragged off-screen.
 */
export function getCameraAxisBounds(
  scaledBoardSize: number,
  viewportSize: number,
  overscrollPad: number,
): { readonly minPan: number; readonly maxPan: number } {
  if (viewportSize <= 0 || scaledBoardSize <= 0) {
    return { minPan: 0, maxPan: 0 };
  }
  const pad = Math.min(overscrollPad, Math.floor(viewportSize * 0.35));
  const minVisible = Math.min(scaledBoardSize, Math.max(64, Math.floor(viewportSize * 0.35)));
  const hardMin = minVisible - scaledBoardSize;
  const hardMax = viewportSize - minVisible;

  if (scaledBoardSize > viewportSize) {
    return {
      minPan: Math.max(hardMin, viewportSize - scaledBoardSize - pad),
      maxPan: Math.min(hardMax, pad),
    };
  }

  const center = (viewportSize - scaledBoardSize) / 2;
  return {
    minPan: Math.max(hardMin, center - pad),
    maxPan: Math.min(hardMax, center + pad),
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
