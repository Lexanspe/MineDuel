import { afterEach, describe, expect, it, vi } from 'vitest';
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
