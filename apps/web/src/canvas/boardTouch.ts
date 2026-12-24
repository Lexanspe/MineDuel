import {
  clampCamera,
  panCamera,
  type CameraState,
  type ViewportBounds,
} from './boardCamera';
import { computePinchZoom, isTouchDrag } from './boardInput';

export interface TouchSample {
  readonly id: number;
  readonly clientX: number;
  readonly clientY: number;
}

export interface ViewportRect {
  readonly left: number;
  readonly top: number;
}

export interface TouchStartResult {
  readonly preventDefault: boolean;
  readonly cancelLongPress: boolean;
  readonly startLongPress: boolean;
  readonly tapCandidate: TouchSample | null;
}

export interface TouchMoveResult {
  readonly preventDefault: boolean;
  readonly cancelLongPress: boolean;
  readonly camera: CameraState;
  readonly cameraChanged: boolean;
  readonly zoomChanged: boolean;
}

export interface TouchEndResult {
  readonly cancelLongPress: boolean;
  readonly shouldTap: boolean;
  readonly tapClientX: number;
  readonly tapClientY: number;
  readonly needsPostPinchRender: boolean;
}

function cameraDiffers(a: CameraState, b: CameraState): boolean {
  return (
    Math.abs(a.zoom - b.zoom) > 0.0001 ||
    Math.abs(a.panX - b.panX) > 0.0001 ||
    Math.abs(a.panY - b.panY) > 0.0001
  );
}

/**
 * Pure multi-touch gesture state machine handling pinch-zoom, single-finger pan,
 * seamless 2 -> 1 and 1 -> 2 handoffs, 3 -> 2 re-anchoring, and tap/long-press suppression.
 */
export class BoardTouchController {
  private readonly activeTouches = new Map<number, TouchSample>();
  private panTouchId: number | null = null;
  private startX = 0;
  private startY = 0;
  private prevX = 0;
  private prevY = 0;
  private hasDragged = false;
  private wasMultiTouch = false;
  private longPressFired = false;
  private isPinching = false;
  private pinchIds: readonly [number, number] | null = null;
  private pinchStartDist = 0;
  private pinchStartZoom = 1;
  private pinchAnchorX = 0;
  private pinchAnchorY = 0;
  private zoomChangedInGesture = false;

  private syncActiveTouches(touches: readonly TouchSample[]): void {
    this.activeTouches.clear();
    for (const t of touches) {
      this.activeTouches.set(t.id, t);
    }
  }

  private beginPinch(
    t0: TouchSample,
    t1: TouchSample,
    camera: CameraState,
    vpRect: ViewportRect,
  ): void {
    this.isPinching = true;
    this.wasMultiTouch = true;
    this.hasDragged = true;
    this.panTouchId = null;
    this.pinchIds = [t0.id, t1.id];

    const midX = (t0.clientX + t1.clientX) / 2 - vpRect.left;
    const midY = (t0.clientY + t1.clientY) / 2 - vpRect.top;
    this.pinchStartDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    this.pinchStartZoom = camera.zoom;
    this.pinchAnchorX = (midX - camera.panX) / camera.zoom;
    this.pinchAnchorY = (midY - camera.panY) / camera.zoom;
  }

  private anchorSinglePan(rem: TouchSample, fromMultiTouch: boolean): void {
    this.isPinching = false;
    this.pinchIds = null;
    this.pinchStartDist = 0;
    this.panTouchId = rem.id;
    this.startX = rem.clientX;
    this.startY = rem.clientY;
    this.prevX = rem.clientX;
    this.prevY = rem.clientY;
    if (fromMultiTouch) {
      this.hasDragged = true;
      this.wasMultiTouch = true;
      this.longPressFired = false;
    }
  }

  reset(): void {
    this.activeTouches.clear();
    this.panTouchId = null;
    this.startX = 0;
    this.startY = 0;
    this.prevX = 0;
    this.prevY = 0;
    this.hasDragged = false;
    this.wasMultiTouch = false;
    this.longPressFired = false;
    this.isPinching = false;
    this.pinchIds = null;
    this.pinchStartDist = 0;
    this.pinchStartZoom = 1;
    this.pinchAnchorX = 0;
    this.pinchAnchorY = 0;
    this.zoomChangedInGesture = false;
  }

  isMultiTouchGesture(): boolean {
    return this.isPinching || this.wasMultiTouch;
  }

  canFireLongPress(): boolean {
    return (
      !this.hasDragged &&
      !this.isPinching &&
      !this.wasMultiTouch &&
      this.panTouchId !== null &&
      this.activeTouches.size === 1
    );
  }

  markLongPressFired(): void {
    this.longPressFired = true;
  }

  onTouchStart(
    touches: readonly TouchSample[],
    camera: CameraState,
    vpRect: ViewportRect,
    canInteract: boolean,
    canPan: boolean,
  ): TouchStartResult {
    this.syncActiveTouches(touches);

    if (touches.length >= 2) {
      this.beginPinch(touches[0]!, touches[1]!, camera, vpRect);
      return {
        preventDefault: true,
        cancelLongPress: true,
        startLongPress: false,
        tapCandidate: null,
      };
    }

    if (touches.length === 1) {
      const t = touches[0]!;
      if (this.isPinching || this.wasMultiTouch) {
        this.anchorSinglePan(t, true);
        return {
          preventDefault: false,
          cancelLongPress: true,
          startLongPress: false,
          tapCandidate: null,
        };
      }

      if (!canInteract && !canPan) {
        return {
          preventDefault: false,
          cancelLongPress: true,
          startLongPress: false,
          tapCandidate: null,
        };
      }

      this.panTouchId = t.id;
      this.startX = t.clientX;
      this.startY = t.clientY;
      this.prevX = t.clientX;
      this.prevY = t.clientY;
      this.hasDragged = false;
      this.wasMultiTouch = false;
      this.longPressFired = false;
      this.zoomChangedInGesture = false;

      return {
        preventDefault: false,
        cancelLongPress: true,
        startLongPress: canInteract,
        tapCandidate: canInteract ? t : null,
      };
    }

    return {
      preventDefault: false,
      cancelLongPress: true,
      startLongPress: false,
      tapCandidate: null,
    };
  }

  onTouchMove(
    touches: readonly TouchSample[],
    camera: CameraState,
    bounds: ViewportBounds,
    vpRect: ViewportRect,
    canPan: boolean,
  ): TouchMoveResult {
    this.syncActiveTouches(touches);

    if (touches.length >= 2) {
      const tracked0 = this.pinchIds ? this.activeTouches.get(this.pinchIds[0]) : undefined;
      const tracked1 = this.pinchIds ? this.activeTouches.get(this.pinchIds[1]) : undefined;
      const pair0 = tracked0 && tracked1 ? tracked0 : touches[0]!;
      const pair1 = tracked0 && tracked1 ? tracked1 : touches[1]!;

      if (
        !this.isPinching ||
        this.pinchStartDist <= 0 ||
        !this.pinchIds ||
        pair0.id !== this.pinchIds[0] ||
        pair1.id !== this.pinchIds[1]
      ) {
        this.beginPinch(pair0, pair1, camera, vpRect);
        return {
          preventDefault: true,
          cancelLongPress: true,
          camera,
          cameraChanged: false,
          zoomChanged: false,
        };
      }

      const dist = Math.hypot(pair1.clientX - pair0.clientX, pair1.clientY - pair0.clientY);
      const curMidX = (pair0.clientX + pair1.clientX) / 2 - vpRect.left;
      const curMidY = (pair0.clientY + pair1.clientY) / 2 - vpRect.top;
      const nextZoom = computePinchZoom(this.pinchStartZoom, this.pinchStartDist, dist);
      const nextCamera = clampCamera(
        {
          zoom: nextZoom,
          panX: curMidX - this.pinchAnchorX * nextZoom,
          panY: curMidY - this.pinchAnchorY * nextZoom,
        },
        bounds,
      );
      const zoomChanged = Math.abs(nextCamera.zoom - camera.zoom) > 0.0001;
      if (zoomChanged) {
        this.zoomChangedInGesture = true;
      }

      return {
        preventDefault: true,
        cancelLongPress: true,
        camera: nextCamera,
        cameraChanged: cameraDiffers(camera, nextCamera),
        zoomChanged,
      };
    }

    if (touches.length === 1) {
      const rem = touches[0]!;
      if (this.isPinching) {
        this.anchorSinglePan(rem, true);
        return {
          preventDefault: canPan,
          cancelLongPress: true,
          camera,
          cameraChanged: false,
          zoomChanged: false,
        };
      }

      const t = this.panTouchId !== null ? this.activeTouches.get(this.panTouchId) : undefined;
      if (!t) {
        this.anchorSinglePan(rem, this.wasMultiTouch);
        return {
          preventDefault: canPan && this.wasMultiTouch,
          cancelLongPress: true,
          camera,
          cameraChanged: false,
          zoomChanged: false,
        };
      }

      const stepX = t.clientX - this.prevX;
      const stepY = t.clientY - this.prevY;
      this.prevX = t.clientX;
      this.prevY = t.clientY;

      if (!this.hasDragged && isTouchDrag(t.clientX - this.startX, t.clientY - this.startY)) {
        this.hasDragged = true;
      }

      if ((this.hasDragged || this.wasMultiTouch) && canPan) {
        const nextCamera = panCamera(camera, stepX, stepY, bounds);
        return {
          preventDefault: true,
          cancelLongPress: true,
          camera: nextCamera,
          cameraChanged: cameraDiffers(camera, nextCamera),
          zoomChanged: false,
        };
      }

      return {
        preventDefault: false,
        cancelLongPress: this.hasDragged,
        camera,
        cameraChanged: false,
        zoomChanged: false,
      };
    }

    return {
      preventDefault: false,
      cancelLongPress: false,
      camera,
      cameraChanged: false,
      zoomChanged: false,
    };
  }

  onTouchEndOrCancel(
    touches: readonly TouchSample[],
    changedTouches: readonly TouchSample[],
    camera: CameraState,
    vpRect: ViewportRect,
    isCancel: boolean,
  ): TouchEndResult {
    this.syncActiveTouches(touches);

    if (touches.length >= 2) {
      const hasBoth =
        this.pinchIds !== null &&
        this.activeTouches.has(this.pinchIds[0]) &&
        this.activeTouches.has(this.pinchIds[1]);
      if (!hasBoth) {
        this.beginPinch(touches[0]!, touches[1]!, camera, vpRect);
      }
      return {
        cancelLongPress: true,
        shouldTap: false,
        tapClientX: 0,
        tapClientY: 0,
        needsPostPinchRender: false,
      };
    }

    if (touches.length === 1) {
      const rem = touches[0]!;
      if (this.isPinching || this.wasMultiTouch || this.panTouchId !== rem.id) {
        this.anchorSinglePan(rem, true);
      }
      return {
        cancelLongPress: true,
        shouldTap: false,
        tapClientX: 0,
        tapClientY: 0,
        needsPostPinchRender: false,
      };
    }

    const eligible =
      !isCancel &&
      !this.wasMultiTouch &&
      !this.hasDragged &&
      !this.longPressFired &&
      this.panTouchId !== null;
    const ended = eligible ? changedTouches.find((t) => t.id === this.panTouchId) : undefined;
    const shouldTap = Boolean(
      ended && !isTouchDrag(ended.clientX - this.startX, ended.clientY - this.startY),
    );
    const tapClientX = shouldTap && ended ? ended.clientX : 0;
    const tapClientY = shouldTap && ended ? ended.clientY : 0;
    const needsPostPinchRender = this.zoomChangedInGesture || this.isPinching;

    this.reset();
    return {
      cancelLongPress: true,
      shouldTap,
      tapClientX,
      tapClientY,
      needsPostPinchRender,
    };
  }
}
