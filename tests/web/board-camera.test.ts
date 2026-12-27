import { describe, expect, it } from 'vitest';
import {
  adjustCameraForViewportResize,
  centerCamera,
  clampCamera,
  computeOpeningFocusZoom,
  computeOverscrollPad,
  OVERSCROLL_MAX_PX,
  OVERSCROLL_MIN_PX,
  panCamera,
  zoomCameraAtPoint,
} from '../../apps/web/src/canvas/boardCamera';
import { BOARD_MAX_ZOOM, BOARD_MIN_ZOOM } from '../../apps/web/src/canvas/boardInput';
import { BoardRenderer } from '../../apps/web/src/canvas/boardRenderer';

describe('boardCamera focal-point zoom, centering, and overscroll', () => {
  it('centers boards initially at 100% and lets any edge reach the viewport center', () => {
    const bounds = {
      viewportWidth: 360,
      viewportHeight: 500,
      boardWidth: 320,
      boardHeight: 320,
    };
    const cam = centerCamera(1, bounds);
    expect(cam).toEqual({ zoom: 1, panX: 20, panY: 90 });

    // Small drag at 100% zoom moves freely instead of snapping back to center.
    const nudged = panCamera(cam, -30, 25, bounds);
    expect(nudged).toEqual({ zoom: 1, panX: -10, panY: 115 });

    // Large drag clamps cleanly when the board edge reaches the viewport center.
    const minClamped = panCamera(cam, -500, -500, bounds);
    expect(minClamped).toEqual({ zoom: 1, panX: 180 - 320, panY: 250 - 320 });
    const maxClamped = panCamera(cam, 500, 500, bounds);
    expect(maxClamped).toEqual({ zoom: 1, panX: 180, panY: 250 });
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

  it('clamps minimum zoom strictly to 1.0 and max zoom to 8.0', () => {
    const bounds = {
      viewportWidth: 360,
      viewportHeight: 420,
      boardWidth: 320,
      boardHeight: 320,
    };
    expect(BOARD_MIN_ZOOM).toBe(1);
    expect(BOARD_MAX_ZOOM).toBe(8);

    const low = clampCamera({ zoom: 0.4, panX: 0, panY: 0 }, bounds);
    expect(low.zoom).toBe(1);
    expect(low.panX).toBe(0);
    expect(low.panY).toBe(0);

    const high = clampCamera({ zoom: 12, panX: 0, panY: 0 }, bounds);
    expect(high.zoom).toBe(8);
  });

  it('allows any corner of a zoomed board to pan all the way to the viewport center', () => {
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

    // Top-left corner (0, 0) reaches viewport center (200, 200).
    const topLeft = panCamera(start, 9999, 9999, bounds);
    expect(topLeft.panX).toBe(200);
    expect(topLeft.panY).toBe(200);

    // Bottom-right corner (640, 640) reaches viewport center (200, 200).
    const bottomRight = panCamera(start, -9999, -9999, bounds);
    expect(bottomRight.panX).toBe(200 - 640);
    expect(bottomRight.panY).toBe(200 - 640);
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

  it('computes separate Solo opening zoom targets for mobile (~6x10) and desktop (~30x15)', () => {
    // Portrait mobile: 375x640, Intermediate cell 23px -> min(375/(6*23), 640/(10*23)) = 2.717
    const portraitZoom = computeOpeningFocusZoom(375, 640, 23, 1);
    expect(portraitZoom).toBeCloseTo(375 / (6 * 23), 2);
    expect(375 / (23 * portraitZoom)).toBeCloseTo(6, 1);

    // Narrow landscape mobile (<=768px): keeps ~10x6 framing.
    const narrowLandscapeZoom = computeOpeningFocusZoom(720, 420, 24, 1);
    expect(narrowLandscapeZoom).toBeCloseTo(420 / (6 * 24), 2);

    // Desktop wide viewport: 1280x700, Intermediate cell 35px -> min(1280/(30*35), 700/(15*35)) = 1.219
    const desktopIntZoom = computeOpeningFocusZoom(1280, 700, 35, 1);
    expect(desktopIntZoom).toBeCloseTo(1280 / (30 * 35), 2);
    expect(1280 / (35 * desktopIntZoom)).toBeCloseTo(30, 1);

    // Desktop wide viewport: 1280x700, Expert cell 29px -> min(1280/(30*29), 700/(15*29)) = 1.471
    const desktopExpZoom = computeOpeningFocusZoom(1280, 700, 29, 1);
    expect(desktopExpZoom).toBeCloseTo(1280 / (30 * 29), 2);

    // Smaller desktop viewport with large cells clamps cleanly to 1.0 (never zooms out past full board).
    expect(computeOpeningFocusZoom(1024, 620, 35, 1)).toBe(BOARD_MIN_ZOOM);

    // Always safely clamped within [BOARD_MIN_ZOOM, BOARD_MAX_ZOOM].
    expect(computeOpeningFocusZoom(300, 400, 80, 1)).toBe(BOARD_MIN_ZOOM);
    expect(computeOpeningFocusZoom(2000, 1600, 6, 1)).toBe(BOARD_MAX_ZOOM);
    expect(computeOpeningFocusZoom(0, 0, 24, 1)).toBe(1);
  });

  it('locks camera pan and zoom during endgame animation and unlocks afterward for inspection', () => {
    const noop = () => {};
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const makeEmitter = () => ({
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener: noop,
    });
    const vp = {
      ...makeEmitter(),
      clientWidth: 400,
      clientHeight: 400,
      style: { cursor: '', transform: '', transformOrigin: '' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    };
    const canvas = {
      ...makeEmitter(),
      parentElement: vp,
      classList: { add: noop, remove: noop, toggle: () => false },
      width: 320,
      height: 320,
      style: { width: '320px', height: '320px', cursor: '', transform: '', transformOrigin: '' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 320 }),
      getContext: () =>
        new Proxy(
          { measureText: () => ({ width: 8 }) },
          { get: (t, p) => (p in t ? (t as Record<PropertyKey, unknown>)[p] : noop), set: () => true },
        ),
    } as unknown as HTMLCanvasElement;
    const origWindow = globalThis.window;
    globalThis.window = {
      devicePixelRatio: 1,
      innerWidth: 1200,
      ...makeEmitter(),
    } as unknown as Window & typeof globalThis;

    try {
      const renderer = new BoardRenderer(canvas, {
        interactive: true,
        desktopCameraControls: true,
        callbacks: { isInputEnabled: () => false },
      });
      renderer.render({
        boardKey: 'lock-test',
        width: 4,
        height: 4,
        cells: new Array(16).fill('hidden'),
        values: new Int8Array(16).fill(-1),
      });

      renderer.setCameraInputLocked(true);
      expect(renderer.isCameraInputLocked()).toBe(true);
      renderer.setZoom(3, { center: true });
      expect(renderer.getZoom()).toBe(1);

      let wheelPrevented = false;
      const wheelHandlers = listeners.get('wheel') ?? [];
      for (const h of wheelHandlers) {
        h({ deltaY: -120, deltaMode: 0, ctrlKey: false, clientX: 200, clientY: 200, preventDefault: () => { wheelPrevented = true; } });
      }
      expect(wheelPrevented).toBe(true);
      expect(renderer.getZoom()).toBe(1);

      renderer.setCameraInputLocked(false);
      expect(renderer.isCameraInputLocked()).toBe(false);
      renderer.setZoom(2.5, { center: true });
      expect(renderer.getZoom()).toBe(2.5);

      // Mine-hit shake transforms the outer board frame wrapper and clears on destroy/disabled.
      const animCtrl = (renderer as unknown as { anim: { syncBoard: (k: string, c: string[], t: number, w: number) => void } }).anim;
      animCtrl.syncBoard('shake-test', new Array(16).fill('hidden'), 1000, 4);
      const hitCells = new Array(16).fill('hidden');
      hitCells[0] = 'mine_hit';
      renderer.render({
        boardKey: 'shake-test',
        width: 4,
        height: 4,
        cells: hitCells,
        values: new Int8Array(16).fill(-1),
        nowMs: 1020,
      });
      expect(vp.style.transform).toContain('translate3d(');
      renderer.setAnimationsEnabled(false);
      expect(vp.style.transform).toBe('');

      renderer.destroy();
    } finally {
      globalThis.window = origWindow;
    }
  });

  it('renders interactive zoomed 40x30 boards crisply at viewport size without CSS transform upscaling', () => {
    const noop = () => {};
    const scaleCalls: Array<[number, number]> = [];
    const vp = {
      addEventListener: noop,
      removeEventListener: noop,
      clientWidth: 640,
      clientHeight: 480,
      style: { cursor: '', transform: '', transformOrigin: '' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    };
    const canvas = {
      addEventListener: noop,
      removeEventListener: noop,
      parentElement: vp,
      classList: { add: noop, remove: noop, toggle: () => false },
      width: 0,
      height: 0,
      style: { width: '', height: '', cursor: '', transform: '', transformOrigin: '' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
      getContext: () =>
        new Proxy(
          {
            scale: (sx: number, sy: number) => scaleCalls.push([sx, sy]),
            measureText: () => ({ width: 8 }),
          },
          { get: (t, p) => (p in t ? (t as Record<PropertyKey, unknown>)[p] : noop), set: () => true },
        ),
    } as unknown as HTMLCanvasElement;
    const origWindow = globalThis.window;
    globalThis.window = {
      devicePixelRatio: 2,
      innerWidth: 1280,
      addEventListener: noop,
      removeEventListener: noop,
    } as unknown as Window & typeof globalThis;

    try {
      const renderer = new BoardRenderer(canvas, {
        interactive: true,
        desktopCameraControls: true,
        callbacks: { isInputEnabled: () => true },
      });
      const bigData = {
        boardKey: 'big-40x30',
        width: 40,
        height: 30,
        cells: new Array(1200).fill('hidden') as Array<'hidden'>,
        values: new Int8Array(1200).fill(-1),
      };
      renderer.render(bigData);
      // Backing buffer matches visible viewport * DPR (1280x960), not full 40x30 board * 8x zoom.
      expect(canvas.width).toBe(1280);
      expect(canvas.height).toBe(960);
      expect(canvas.style.transform).toBe('');

      scaleCalls.length = 0;
      renderer.setZoom(8, { center: true });
      renderer.render(bigData);
      expect(canvas.width).toBe(1280);
      expect(canvas.height).toBe(960);
      expect(canvas.style.transform).toBe('');
      expect(scaleCalls.some(([sx, sy]) => Math.abs(sx - 8) < 0.01 && Math.abs(sy - 8) < 0.01)).toBe(true);
      renderer.destroy();
    } finally {
      globalThis.window = origWindow;
    }
  });
});
