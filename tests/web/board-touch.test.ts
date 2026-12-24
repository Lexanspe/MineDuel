import { describe, expect, it } from 'vitest';
import { centerCamera, type CameraState, type ViewportBounds } from '../../apps/web/src/canvas/boardCamera';
import { BOARD_MIN_ZOOM } from '../../apps/web/src/canvas/boardInput';
import { BoardTouchController, type TouchSample } from '../../apps/web/src/canvas/boardTouch';

const BOUNDS: ViewportBounds = {
  viewportWidth: 360,
  viewportHeight: 420,
  boardWidth: 320,
  boardHeight: 320,
};

const VP_RECT = { left: 0, top: 0 };

function pt(id: number, clientX: number, clientY: number): TouchSample {
  return { id, clientX, clientY };
}

describe('BoardTouchController', () => {
  it('hands off seamlessly from 2-finger pinch to 1-finger pan with zero jump and no accidental tap', () => {
    const touch = new BoardTouchController();
    let cam: CameraState = centerCamera(1, BOUNDS);

    const f0Start = pt(0, 130, 210);
    const f1Start = pt(1, 230, 210);
    const startRes = touch.onTouchStart([f0Start, f1Start], cam, VP_RECT, true, true);
    expect(startRes.preventDefault).toBe(true);
    expect(startRes.cancelLongPress).toBe(true);
    expect(startRes.startLongPress).toBe(false);

    // Spread from 100px to 150px (1.5x zoom) while shifting midpoint +10px right, -8px up.
    const f0Zoom = pt(0, 115, 202);
    const f1Zoom = pt(1, 265, 202);
    const movePinch = touch.onTouchMove([f0Zoom, f1Zoom], cam, BOUNDS, VP_RECT, true);
    expect(movePinch.zoomChanged).toBe(true);
    expect(movePinch.camera.zoom).toBeCloseTo(1.5, 2);
    cam = movePinch.camera;

    const camBeforeLift = { ...cam };

    // Lift finger 0; finger 1 remains at (265, 202).
    const liftOne = touch.onTouchEndOrCancel([f1Zoom], [f0Zoom], cam, VP_RECT, false);
    expect(liftOne.shouldTap).toBe(false);
    expect(liftOne.needsPostPinchRender).toBe(false);
    expect(touch.canFireLongPress()).toBe(false);
    expect(touch.isMultiTouchGesture()).toBe(true);

    // Move remaining finger 1 by (-24, +18): pans immediately with locked zoom and zero jump.
    const f1Pan = pt(1, 241, 220);
    const panMove = touch.onTouchMove([f1Pan], cam, BOUNDS, VP_RECT, true);
    expect(panMove.preventDefault).toBe(true);
    expect(panMove.zoomChanged).toBe(false);
    expect(panMove.camera.zoom).toBe(camBeforeLift.zoom);
    expect(panMove.camera.panX).toBeCloseTo(camBeforeLift.panX - 24, 2);
    expect(panMove.camera.panY).toBeCloseTo(camBeforeLift.panY + 18, 2);
    cam = panMove.camera;

    // Lift final finger: never triggers a tap, triggers post-pinch re-render.
    const liftLast = touch.onTouchEndOrCancel([], [f1Pan], cam, VP_RECT, false);
    expect(liftLast.shouldTap).toBe(false);
    expect(liftLast.needsPostPinchRender).toBe(true);
    expect(touch.isMultiTouchGesture()).toBe(false);
  });

  it('re-enters 2-finger pinch smoothly from single-finger pan and cancels pending long-press', () => {
    const touch = new BoardTouchController();
    let cam: CameraState = centerCamera(1, BOUNDS);

    const f0 = pt(0, 150, 200);
    const first = touch.onTouchStart([f0], cam, VP_RECT, true, true);
    expect(first.startLongPress).toBe(true);
    expect(touch.canFireLongPress()).toBe(true);

    // Second finger touches down mid-gesture: cancels long-press immediately without jumping.
    const f1 = pt(1, 250, 200);
    const reenter = touch.onTouchStart([f0, f1], cam, VP_RECT, true, true);
    expect(reenter.cancelLongPress).toBe(true);
    expect(reenter.startLongPress).toBe(false);
    expect(touch.canFireLongPress()).toBe(false);

    // Zoom out to 2.0x smoothly from the new midpoint (200, 200).
    const f0Spread = pt(0, 100, 200);
    const f1Spread = pt(1, 300, 200);
    const pinchMove = touch.onTouchMove([f0Spread, f1Spread], cam, BOUNDS, VP_RECT, true);
    expect(pinchMove.zoomChanged).toBe(true);
    expect(pinchMove.camera.zoom).toBeCloseTo(2.0, 2);
    cam = pinchMove.camera;

    // Drop to 1 finger and pan immediately.
    touch.onTouchEndOrCancel([f1Spread], [f0Spread], cam, VP_RECT, false);
    const f1Pan = pt(1, 280, 215);
    const singleMove = touch.onTouchMove([f1Pan], cam, BOUNDS, VP_RECT, true);
    expect(singleMove.camera.zoom).toBeCloseTo(2.0, 2);
    expect(singleMove.camera.panX).toBeCloseTo(cam.panX - 20, 2);
    expect(singleMove.camera.panY).toBeCloseTo(cam.panY + 15, 2);
    cam = singleMove.camera;

    // Put a new finger back down during continued single-finger pan (1 -> 2 re-entry).
    const f2 = pt(2, 180, 215);
    const rePinch = touch.onTouchStart([f1Pan, f2], cam, VP_RECT, true, true);
    expect(rePinch.cancelLongPress).toBe(true);
    expect(touch.canFireLongPress()).toBe(false);

    // Spread slightly from 100px to 125px (2.0 * 1.25 = 2.5x) without jumping.
    const f1Wide = pt(1, 292.5, 215);
    const f2Wide = pt(2, 167.5, 215);
    const rePinchMove = touch.onTouchMove([f1Wide, f2Wide], cam, BOUNDS, VP_RECT, true);
    expect(rePinchMove.camera.zoom).toBeCloseTo(2.5, 2);

    const endAll = touch.onTouchEndOrCancel([], [f1Wide, f2Wide], rePinchMove.camera, VP_RECT, false);
    expect(endAll.shouldTap).toBe(false);
    expect(endAll.needsPostPinchRender).toBe(true);
  });

  it('re-anchors cleanly when lifting an anchored finger from 3 -> 2 touches', () => {
    const touch = new BoardTouchController();
    let cam: CameraState = centerCamera(1, BOUNDS);

    const f0 = pt(0, 120, 200);
    const f1 = pt(1, 220, 200);
    const f2 = pt(2, 240, 260);
    touch.onTouchStart([f0, f1, f2], cam, VP_RECT, true, true);

    // Lift anchored finger 0; remaining pair [f1, f2] re-anchors without jumping.
    const lift = touch.onTouchEndOrCancel([f1, f2], [f0], cam, VP_RECT, false);
    expect(lift.shouldTap).toBe(false);

    const moveSame = touch.onTouchMove([f1, f2], cam, BOUNDS, VP_RECT, true);
    expect(moveSame.cameraChanged).toBe(false);
    expect(moveSame.camera.zoom).toBe(cam.zoom);
  });

  it('treats touchcancel on one of two fingers as a seamless handoff without tapping', () => {
    const touch = new BoardTouchController();
    let cam: CameraState = centerCamera(1.5, BOUNDS);

    const f0 = pt(0, 100, 200);
    const f1 = pt(1, 260, 200);
    touch.onTouchStart([f0, f1], cam, VP_RECT, true, true);

    const cancelled = touch.onTouchEndOrCancel([f1], [f0], cam, VP_RECT, true);
    expect(cancelled.shouldTap).toBe(false);
    expect(touch.canFireLongPress()).toBe(false);

    const f1Move = pt(1, 245, 190);
    const pan = touch.onTouchMove([f1Move], cam, BOUNDS, VP_RECT, true);
    expect(pan.camera.zoom).toBe(cam.zoom);
    expect(pan.camera.panX).toBeCloseTo(cam.panX - 15, 2);
    expect(pan.camera.panY).toBeCloseTo(cam.panY - 10, 2);

    const done = touch.onTouchEndOrCancel([], [f1Move], pan.camera, VP_RECT, false);
    expect(done.shouldTap).toBe(false);
  });

  it('preserves clean single-finger tap vs drag behavior', () => {
    const touch = new BoardTouchController();
    const cam: CameraState = centerCamera(1, BOUNDS);

    // Stationary tap fires.
    const f0 = pt(0, 180, 210);
    touch.onTouchStart([f0], cam, VP_RECT, true, true);
    const tap = touch.onTouchEndOrCancel([], [pt(0, 182, 211)], cam, VP_RECT, false);
    expect(tap.shouldTap).toBe(true);
    expect(tap.tapClientX).toBe(182);
    expect(tap.tapClientY).toBe(211);

    // Drag past threshold suppresses tap and pans.
    const d0 = pt(1, 180, 210);
    touch.onTouchStart([d0], cam, VP_RECT, true, true);
    const dMove = touch.onTouchMove([pt(1, 195, 210)], cam, BOUNDS, VP_RECT, true);
    expect(dMove.cameraChanged).toBe(true);
    expect(touch.canFireLongPress()).toBe(false);
    const dragEnd = touch.onTouchEndOrCancel([], [pt(1, 195, 210)], dMove.camera, VP_RECT, false);
    expect(dragEnd.shouldTap).toBe(false);
  });

  it('clamps pinch-in at 1.0x and still allows overscroll pan after lifting to 1 finger', () => {
    const touch = new BoardTouchController();
    let cam: CameraState = centerCamera(1, BOUNDS);

    const f0 = pt(0, 80, 200);
    const f1 = pt(1, 280, 200);
    touch.onTouchStart([f0, f1], cam, VP_RECT, true, true);

    // Pinch tightly inward (200px -> 40px): zoom stays strictly clamped at 1.0x.
    const f0In = pt(0, 160, 200);
    const f1In = pt(1, 200, 200);
    const pinchIn = touch.onTouchMove([f0In, f1In], cam, BOUNDS, VP_RECT, true);
    expect(pinchIn.camera.zoom).toBe(BOARD_MIN_ZOOM);
    cam = pinchIn.camera;

    // Lift finger 0 and pan with finger 1 into overscroll padding at 100% zoom.
    touch.onTouchEndOrCancel([f1In], [f0In], cam, VP_RECT, false);
    const pan = touch.onTouchMove([pt(1, 224, 216)], cam, BOUNDS, VP_RECT, true);
    expect(pan.camera.zoom).toBe(BOARD_MIN_ZOOM);
    expect(pan.camera.panX).toBeCloseTo(cam.panX + 24, 2);
    expect(pan.camera.panY).toBeCloseTo(cam.panY + 16, 2);
  });
});
