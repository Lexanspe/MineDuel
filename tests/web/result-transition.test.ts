import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeWipeTimings,
  MatchWipeTransitionController,
  registerCoreWipeTransition,
  runWipeTransition,
  WIPE_ENTER_MS,
  WIPE_EXIT_MS,
  WIPE_HOLD_MS,
  WIPE_REDUCED_COVER_MS,
  WIPE_REDUCED_EXIT_MS,
} from '../../apps/web/src/views/matchWipeTransition';
import {
  formatIntermissionCountdownText,
  resolveIntermissionReadyState,
} from '../../apps/web/src/views/matchView';
import {
  computePostGameFitScale,
  easeOutResultCurve,
  shouldAnimateResultTransition,
} from '../../apps/web/src/views/resultTransition';

describe('resultTransition helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes post-game fit scale accurately and clamps at minScale', () => {
    expect(computePostGameFitScale(0, 400, 400, 300)).toBe(1);
    expect(computePostGameFitScale(400, 300, 0, 300)).toBe(1);

    // Fits comfortably (or within 1% slack) -> 1.
    expect(computePostGameFitScale(300, 260, 400, 320)).toBe(1);
    expect(computePostGameFitScale(300, 290, 400, 304)).toBe(1);

    // Taller than available height -> shrinks smoothly proportionally.
    const scaled = computePostGameFitScale(360, 480, 400, 372);
    expect(scaled).toBeCloseTo(0.75, 4);

    // Extremely tall board -> clamps at minScale (0.62 default).
    expect(computePostGameFitScale(360, 1200, 400, 300)).toBe(0.62);
    expect(computePostGameFitScale(360, 1200, 400, 300, 0.5)).toBe(0.5);
  });

  it('evaluates easeOutResultCurve monotonically with ease-out shape', () => {
    expect(easeOutResultCurve(-0.5)).toBe(0);
    expect(easeOutResultCurve(0)).toBe(0);
    expect(easeOutResultCurve(1)).toBe(1);
    expect(easeOutResultCurve(1.5)).toBe(1);

    expect(easeOutResultCurve(0.25)).toBeGreaterThan(0.25);
    expect(easeOutResultCurve(0.5)).toBeGreaterThan(0.75);

    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const val = easeOutResultCurve(i / 20);
      expect(val).toBeGreaterThanOrEqual(prev);
      prev = val;
    }
  });

  it('respects both animationsEnabled toggle and prefers-reduced-motion media query', () => {
    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({ matches: q.includes('reduce') ? false : false }),
    });
    expect(shouldAnimateResultTransition(false)).toBe(false);
    expect(shouldAnimateResultTransition(true)).toBe(true);

    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({ matches: q.includes('reduce') }),
    });
    expect(shouldAnimateResultTransition(false)).toBe(false);
    expect(shouldAnimateResultTransition(true)).toBe(false);
  });
});

describe('MatchWipeTransitionController', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function createFakeContainer(): HTMLElement {
    return {
      className: 'match-wipe-root',
      innerHTML: '',
      offsetWidth: 0,
    } as unknown as HTMLElement;
  }

  it('runs animated enter -> hold (covered) -> exit (unblocked) -> idle lifecycle', () => {
    vi.useFakeTimers();
    const container = createFakeContainer();
    const controller = new MatchWipeTransitionController(container);
    const onCovered = vi.fn();
    const onComplete = vi.fn();

    controller.play({
      animate: true,
      subtitle: 'ROUND 2',
      onCovered,
      onComplete,
    });

    expect(controller.isActive()).toBe(true);
    expect(controller.getPhase()).toBe('entering');
    expect(container.className).toContain('is-blocking');
    expect(container.className).toContain('phase-enter');
    expect(container.innerHTML).toContain('MineDuel');
    expect(container.innerHTML).toContain('ROUND 2');
    expect(onCovered).not.toHaveBeenCalled();

    vi.advanceTimersByTime(WIPE_ENTER_MS);
    expect(controller.getPhase()).toBe('holding');
    expect(container.className).toContain('phase-hold');
    expect(container.className).toContain('is-blocking');
    expect(onCovered).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(WIPE_HOLD_MS);
    expect(controller.getPhase()).toBe('exiting');
    expect(container.className).toContain('phase-exit');
    expect(container.className).toContain('is-blocking');
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(WIPE_EXIT_MS);
    expect(controller.isActive()).toBe(false);
    expect(controller.getPhase()).toBe('idle');
    expect(container.className).toBe('match-wipe-root');
    expect(container.innerHTML).toBe('');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('uses reduced crossfade when animations are disabled', () => {
    vi.useFakeTimers();
    const container = createFakeContainer();
    const controller = new MatchWipeTransitionController(container);
    const onCovered = vi.fn();
    const onComplete = vi.fn();

    controller.play({ animate: false, onCovered, onComplete });
    expect(container.className).toContain('is-reduced');
    expect(container.className).toContain('is-blocking');

    vi.advanceTimersByTime(WIPE_REDUCED_COVER_MS);
    expect(onCovered).toHaveBeenCalledTimes(1);
    expect(controller.getPhase()).toBe('exiting');
    expect(container.className).toContain('is-blocking');

    vi.advanceTimersByTime(WIPE_REDUCED_EXIT_MS);
    expect(controller.isActive()).toBe(false);
    expect(container.className).not.toContain('is-blocking');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe('');
  });

  it('cancels pending callbacks and clears DOM when interrupted mid-flight', () => {
    vi.useFakeTimers();
    const container = createFakeContainer();
    const controller = new MatchWipeTransitionController(container);
    const onCovered = vi.fn();
    const onComplete = vi.fn();

    controller.play({ animate: true, onCovered, onComplete });
    vi.advanceTimersByTime(100);
    controller.cancel();

    expect(controller.isActive()).toBe(false);
    expect(container.className).toBe('match-wipe-root');
    expect(container.innerHTML).toBe('');

    vi.advanceTimersByTime(WIPE_ENTER_MS + WIPE_HOLD_MS + WIPE_EXIT_MS);
    expect(onCovered).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('scales wipe phase timings with speed multiplier and clamps safely', () => {
    const base = computeWipeTimings(1.0);
    const fast = computeWipeTimings(2.0);
    const slow = computeWipeTimings(0.5);
    expect(fast.enterMs).toBeLessThan(base.enterMs);
    expect(fast.holdMs).toBeLessThan(base.holdMs);
    expect(slow.enterMs).toBeGreaterThan(base.enterMs);
    expect(slow.holdMs).toBeGreaterThan(base.holdMs);
    expect(computeWipeTimings(10)).toEqual(fast);
    expect(computeWipeTimings(0.1)).toEqual(slow);

    vi.useFakeTimers();
    const container = createFakeContainer();
    const onCovered = vi.fn();
    const onComplete = vi.fn();
    const controller = new MatchWipeTransitionController(container, () => 2.0);
    controller.play({ animate: true, onCovered, onComplete });

    vi.advanceTimersByTime(fast.enterMs);
    expect(onCovered).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(fast.holdMs + fast.exitMs);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('guards against overlapping transitions via run() / runWipeTransition() and supports force override', () => {
    vi.useFakeTimers();
    const container = createFakeContainer();
    const controller = new MatchWipeTransitionController(container);
    registerCoreWipeTransition(controller);

    const firstCovered = vi.fn();
    const secondCovered = vi.fn();
    const forcedCovered = vi.fn();

    try {
      expect(runWipeTransition({ animate: true, onCovered: firstCovered })).toBe(true);
      expect(runWipeTransition({ animate: true, onCovered: secondCovered })).toBe(false);

      vi.advanceTimersByTime(WIPE_ENTER_MS);
      expect(firstCovered).toHaveBeenCalledTimes(1);
      expect(secondCovered).not.toHaveBeenCalled();

      expect(runWipeTransition({ animate: true, force: true, onCovered: forcedCovered })).toBe(true);
      vi.advanceTimersByTime(WIPE_ENTER_MS);
      expect(forcedCovered).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(WIPE_HOLD_MS + WIPE_EXIT_MS);
      expect(controller.isActive()).toBe(false);
    } finally {
      registerCoreWipeTransition(null);
    }
  });
});

describe('Bo3/Bo5 intermission UI helpers', () => {
  it('formats countdown text cleanly', () => {
    expect(formatIntermissionCountdownText(null, 1000)).toBe('Starting next round...');
    expect(formatIntermissionCountdownText(1000, 1500)).toBe('Starting next round...');
    expect(formatIntermissionCountdownText(11_000, 1000)).toBe('Next round in 10s');
    expect(formatIntermissionCountdownText(11_000, 10_200)).toBe('Next round in 1s');
  });

  it('resolves Ready button and opponent-ready status states', () => {
    expect(resolveIntermissionReadyState([], 'me', 'opp')).toEqual({
      selfReady: false,
      opponentReady: false,
      buttonLabel: 'Ready',
      buttonDisabled: false,
      statusText: '',
    });

    expect(resolveIntermissionReadyState(['opp'], 'me', 'opp')).toEqual({
      selfReady: false,
      opponentReady: true,
      buttonLabel: 'Ready',
      buttonDisabled: false,
      statusText: 'Opponent is ready',
    });

    expect(resolveIntermissionReadyState(['me'], 'me', 'opp')).toEqual({
      selfReady: true,
      opponentReady: false,
      buttonLabel: 'Ready — waiting for opponent...',
      buttonDisabled: true,
      statusText: '',
    });

    expect(resolveIntermissionReadyState(['me', 'opp'], 'me', 'opp')).toEqual({
      selfReady: true,
      opponentReady: true,
      buttonLabel: 'Starting next round...',
      buttonDisabled: true,
      statusText: '',
    });
  });
});
