import { describe, expect, it } from 'vitest';
import { BoardAnimationController } from '../../apps/web/src/canvas/boardAnimations';
import {
  BoardRenderer,
  isRevealedNumberCell,
} from '../../apps/web/src/canvas/boardRenderer';
import {
  BOARD_MAX_ZOOM,
  BOARD_MIN_ZOOM,
  clampZoom,
  computePinchZoom,
  computeWheelZoom,
  isTouchDrag,
  resolvePrimaryAction,
  resolveSecondaryAction,
} from '../../apps/web/src/canvas/boardInput';

describe('boardInput Reveal/Flag swap and touch helpers', () => {
  it('maps primary and secondary actions in Reveal mode (default)', () => {
    expect(resolvePrimaryAction('hidden', -1, 'reveal', true)).toBe('reveal');
    expect(resolvePrimaryAction('flagged', -1, 'reveal', true)).toBe('none');
    expect(resolvePrimaryAction('revealed', 2, 'reveal', true)).toBe('chord');
    expect(resolvePrimaryAction('revealed', 2, 'reveal', false)).toBe('none');
    expect(resolvePrimaryAction('revealed', 0, 'reveal', true)).toBe('none');
    expect(resolvePrimaryAction('mine_hit', -1, 'reveal', true)).toBe('none');
    expect(resolvePrimaryAction('locked_flag', -1, 'reveal', true)).toBe('none');
    expect(resolvePrimaryAction('locked_flag', -1, 'flag', true)).toBe('none');

    expect(resolveSecondaryAction('hidden', -1, 'reveal', true)).toBe('flag');
    expect(resolveSecondaryAction('flagged', -1, 'reveal', true)).toBe('flag');
    expect(resolveSecondaryAction('revealed', 2, 'reveal', true)).toBe('none');
    expect(resolveSecondaryAction('mine_hit', -1, 'reveal', true)).toBe('none');
    expect(resolveSecondaryAction('locked_flag', -1, 'reveal', true)).toBe('none');
    expect(resolveSecondaryAction('locked_flag', -1, 'flag', true)).toBe('none');
  });

  it('swaps primary and secondary actions in Flag mode while keeping L-Click Chord', () => {
    expect(resolvePrimaryAction('hidden', -1, 'flag', true)).toBe('flag');
    expect(resolvePrimaryAction('flagged', -1, 'flag', true)).toBe('flag');
    expect(resolvePrimaryAction('revealed', 3, 'flag', true)).toBe('chord');
    expect(resolvePrimaryAction('revealed', 3, 'flag', false)).toBe('none');
    expect(resolvePrimaryAction('revealed', 0, 'flag', true)).toBe('none');

    expect(resolveSecondaryAction('hidden', -1, 'flag', true)).toBe('reveal');
    expect(resolveSecondaryAction('flagged', -1, 'flag', true)).toBe('none');
    expect(resolveSecondaryAction('revealed', 1, 'flag', true)).toBe('chord');
    expect(resolveSecondaryAction('revealed', 1, 'flag', false)).toBe('none');
  });

  it('distinguishes drag/pan from tap using threshold distance', () => {
    expect(isTouchDrag(0, 0)).toBe(false);
    expect(isTouchDrag(6, 7)).toBe(false); // sqrt(85) < 10
    expect(isTouchDrag(10, 0)).toBe(true);
    expect(isTouchDrag(6, 8)).toBe(true); // exactly 10
    expect(isTouchDrag(-12, 3)).toBe(true);
  });

  it('clamps zoom strictly to [100%, 800%] and computes proportional pinch zoom safely', () => {
    expect(BOARD_MIN_ZOOM).toBe(1);
    expect(BOARD_MAX_ZOOM).toBe(8);
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(0.75)).toBe(1);
    expect(clampZoom(9)).toBe(BOARD_MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(computePinchZoom(1, 100, 150)).toBe(1.5);
    expect(computePinchZoom(4, 100, 300)).toBe(BOARD_MAX_ZOOM);
    expect(computePinchZoom(1, 100, 20)).toBe(1);
    expect(computePinchZoom(1.5, 100, 50)).toBe(1);
    expect(computePinchZoom(1.25, 0, 100)).toBe(1.25);
  });

  it('computes smooth clamped wheel zoom with deltaMode normalization', () => {
    expect(computeWheelZoom(1, -100)).toBeGreaterThan(1);
    expect(computeWheelZoom(1, -100)).toBeLessThan(BOARD_MAX_ZOOM);
    expect(computeWheelZoom(2, 100)).toBeLessThan(2);
    expect(computeWheelZoom(2, 100)).toBeGreaterThanOrEqual(BOARD_MIN_ZOOM);

    // Line mode (deltaMode=1) and page mode (deltaMode=2) normalize properly.
    const lineZoom = computeWheelZoom(1, -3, 1);
    expect(lineZoom).toBeGreaterThan(1);
    const pageZoom = computeWheelZoom(1, -1, 2);
    expect(pageZoom).toBeGreaterThan(lineZoom);

    // Clamp strictly to [1, 8] and ignore 0 / non-finite deltas.
    expect(computeWheelZoom(BOARD_MAX_ZOOM, -500)).toBe(BOARD_MAX_ZOOM);
    expect(computeWheelZoom(BOARD_MIN_ZOOM, 500)).toBe(BOARD_MIN_ZOOM);
    expect(computeWheelZoom(1.5, 0)).toBe(1.5);
    expect(computeWheelZoom(1.5, Number.NaN)).toBe(1.5);
  });

  it('tracks long-press ring cue progress, expiry, and disable suppression', () => {
    const anim = new BoardAnimationController();
    anim.triggerLongPressCue(14, 'flag', 1000);
    expect(anim.hasActive(1000)).toBe(true);
    const early = anim.getLongPressCue(1055);
    expect(early?.cellIndex).toBe(14);
    expect(early?.action).toBe('flag');
    expect(early!.progress).toBeGreaterThan(0);
    expect(early!.progress).toBeLessThan(1);

    expect(anim.getLongPressCue(1220)).toBeNull();
    expect(anim.hasActive(1220)).toBe(false);

    anim.triggerLongPressCue(3, 'reveal', 2000);
    anim.setEnabled(false);
    expect(anim.getLongPressCue(2010)).toBeNull();
    expect(anim.hasActive(2010)).toBe(false);
  });

  it('restricts chord preview strictly to revealed number cells and omits outer ring arc on mine_hit', () => {
    const data = {
      width: 3,
      height: 1,
      cells: ['revealed', 'revealed', 'hidden'] as const,
      values: new Int8Array([2, 0, -1]),
    };
    expect(isRevealedNumberCell(data, { x: 0, y: 0 })).toBe(true);
    expect(isRevealedNumberCell(data, { x: 1, y: 0 })).toBe(false); // zero/blank
    expect(isRevealedNumberCell(data, { x: 2, y: 0 })).toBe(false); // unrevealed
    expect(isRevealedNumberCell(data, { x: -1, y: 0 })).toBe(false); // outside board
    expect(isRevealedNumberCell(data, { x: 3, y: 0 })).toBe(false); // outside board
    expect(isRevealedNumberCell(data, null)).toBe(false);

    // Classic & Clean mine_hit render exactly 1 arc (the inner mine body disc) with zero extra outer ring.
    for (const uiTheme of ['classic', 'clean'] as const) {
      const arcRadii: number[] = [];
      const noop = () => {};
      const fakeCtx = {
        save: noop,
        restore: noop,
        scale: noop,
        translate: noop,
        setTransform: noop,
        clearRect: noop,
        fillRect: noop,
        strokeRect: noop,
        beginPath: noop,
        closePath: noop,
        moveTo: noop,
        lineTo: noop,
        quadraticCurveTo: noop,
        arcTo: noop,
        arc: (_x: number, _y: number, r: number) => arcRadii.push(r),
        fill: noop,
        stroke: noop,
        clip: noop,
        fillText: noop,
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineCap: 'butt',
        lineJoin: 'miter',
        globalAlpha: 1,
        font: '',
        textAlign: 'center',
        textBaseline: 'middle',
      };
      const fakeViewport = {
        style: {} as Record<string, string>,
        clientWidth: 200,
        clientHeight: 200,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
        addEventListener: noop,
        removeEventListener: noop,
        classList: { add: noop, remove: noop, toggle: () => false },
      };
      const fakeCanvas = {
        width: 0,
        height: 0,
        style: {} as Record<string, string>,
        parentElement: fakeViewport,
        getContext: () => fakeCtx,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
        addEventListener: noop,
        removeEventListener: noop,
        classList: { add: noop, remove: noop, toggle: () => false },
      } as unknown as HTMLCanvasElement;

      const renderer = new BoardRenderer(fakeCanvas, {
        interactive: false,
        callbacks: { getUiTheme: () => uiTheme, isAnimationsEnabled: () => false },
      });
      renderer.render({
        boardKey: `mine_ring_${uiTheme}`,
        width: 1,
        height: 1,
        cells: ['mine_hit'],
        values: new Int8Array([-1]),
      });
      // Exactly 1 arc (the mine disc itself), no outer 0.39*s ring stroke.
      expect(arcRadii).toHaveLength(1);
      renderer.destroy();
    }
  });
});
