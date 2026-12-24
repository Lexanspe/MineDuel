import { describe, expect, it } from 'vitest';
import {
  adjustCameraForViewportResize,
  centerCamera,
  clampCamera,
  computeOverscrollPad,
  OVERSCROLL_MAX_PX,
  OVERSCROLL_MIN_PX,
  panCamera,
  zoomCameraAtPoint,
} from '../../apps/web/src/canvas/boardCamera';
import { BOARD_MAX_ZOOM, BOARD_MIN_ZOOM } from '../../apps/web/src/canvas/boardInput';

describe('boardCamera focal-point zoom, centering, and overscroll', () => {
  it('centers boards initially at 100% and allows overscroll panning without losing the board', () => {
    const bounds = {
      viewportWidth: 360,
      viewportHeight: 500,
      boardWidth: 320,
      boardHeight: 320,
    };
    const cam = centerCamera(1, bounds);
    expect(cam).toEqual({ zoom: 1, panX: 20, panY: 90 });

    const padX = computeOverscrollPad(bounds.viewportWidth);
    const padY = computeOverscrollPad(bounds.viewportHeight);

    // Small drag at 100% zoom moves freely instead of snapping back to center.
    const nudged = panCamera(cam, -30, 25, bounds);
    expect(nudged).toEqual({ zoom: 1, panX: -10, panY: 115 });

    // Large drag clamps cleanly to ±pad overscroll bounds around center.
    const minClamped = panCamera(cam, -500, -500, bounds);
    expect(minClamped).toEqual({ zoom: 1, panX: 20 - padX, panY: 90 - padY });
    const maxClamped = panCamera(cam, 500, 500, bounds);
    expect(maxClamped).toEqual({ zoom: 1, panX: 20 + padX, panY: 90 + padY });
  });

  it('keeps the exact board point anchored under the pinch midpoint during zoom and simultaneous pan', () => {
    const bounds = {
      viewportWidth: 400,
      viewportHeight: 400,
      boardWidth: 320,
      boardHeight: 320,
    };
    const start = centerCamera(1.5, bounds); // scaled 480x480
    const focalX = 250;
    const focalY = 180;
    const boardAnchorX = (focalX - start.panX) / start.zoom;
    const boardAnchorY = (focalY - start.panY) / start.zoom;

    const targetX = 220;
    const targetY = 205;
    const next = zoomCameraAtPoint(start, 2.5, focalX, focalY, bounds, targetX, targetY);
    expect(next.zoom).toBe(2.5);
    expect((targetX - next.panX) / next.zoom).toBeCloseTo(boardAnchorX, 4);
    expect((targetY - next.panY) / next.zoom).toBeCloseTo(boardAnchorY, 4);
  });

  it('clamps minimum zoom strictly to 1.0 and max zoom to 3.5', () => {
    const bounds = {
      viewportWidth: 360,
      viewportHeight: 420,
      boardWidth: 320,
      boardHeight: 320,
    };
    expect(BOARD_MIN_ZOOM).toBe(1);
    expect(BOARD_MAX_ZOOM).toBe(3.5);

    const low = clampCamera({ zoom: 0.4, panX: 0, panY: 0 }, bounds);
    expect(low.zoom).toBe(1);
    expect(low.panX).toBe(0);
    expect(low.panY).toBe(0);

    const high = clampCamera({ zoom: 9, panX: 0, panY: 0 }, bounds);
    expect(high.zoom).toBe(3.5);
  });

  it('permits 44-64px overscroll padding around edges while preventing off-screen loss', () => {
    const pad = computeOverscrollPad(400);
    expect(pad).toBeGreaterThanOrEqual(OVERSCROLL_MIN_PX);
    expect(pad).toBeLessThanOrEqual(OVERSCROLL_MAX_PX);

    const bounds = {
      viewportWidth: 400,
      viewportHeight: 400,
      boardWidth: 320,
      boardHeight: 320,
    };
    const start = centerCamera(2, bounds); // scaled 640x640

    const topLeft = panCamera(start, 9999, 9999, bounds);
    expect(topLeft.panX).toBe(pad);
    expect(topLeft.panY).toBe(pad);

    const bottomRight = panCamera(start, -9999, -9999, bounds);
    expect(bottomRight.panX).toBe(400 - 640 - pad);
    expect(bottomRight.panY).toBe(400 - 640 - pad);
  });

  it('re-centers centered boards and keeps panned offsets anchored on viewport resize', () => {
    const baseBounds = {
      viewportWidth: 378,
      viewportHeight: 422,
      boardWidth: 368,
      boardHeight: 368,
    };
    const centered = centerCamera(1, baseBounds);
    expect(centered).toEqual({ zoom: 1, panX: 5, panY: 27 });

    // Expanding vertically when Focus mode turns ON keeps the board centered.
    const expandedBounds = { ...baseBounds, viewportHeight: 650 };
    const afterExpand = adjustCameraForViewportResize(
      centered,
      baseBounds.viewportWidth,
      baseBounds.viewportHeight,
      expandedBounds,
    );
    expect(afterExpand).toEqual({ zoom: 1, panX: 5, panY: 141 });

    // Shrinking when Details expands shifts smoothly back to the smaller center.
    const afterShrink = adjustCameraForViewportResize(
      afterExpand,
      expandedBounds.viewportWidth,
      expandedBounds.viewportHeight,
      baseBounds,
    );
    expect(afterShrink).toEqual({ zoom: 1, panX: 5, panY: 27 });

    // Panned offset relative to center is preserved and clamped within overscroll bounds.
    const panned = panCamera(centered, 20, -18, baseBounds);
    const pannedExpanded = adjustCameraForViewportResize(
      panned,
      baseBounds.viewportWidth,
      baseBounds.viewportHeight,
      expandedBounds,
    );
    expect(pannedExpanded).toEqual({ zoom: 1, panX: 25, panY: 123 });

    // Invalid previous dimensions fall back safely to clamping.
    expect(adjustCameraForViewportResize(panned, 0, 0, expandedBounds)).toEqual(
      clampCamera(panned, expandedBounds),
    );
  });
});
