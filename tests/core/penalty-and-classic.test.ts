import { describe, expect, it } from 'vitest';
import {
  applyFlag,
  applyReveal,
  buildBoardFromMines,
  cellIndex,
  CLASSIC_LOCKOUT_MAX_MS,
  convertExplodedMinesToLockedFlags,
  createInitialPlayerState,
  effectiveTimeMs,
  evaluateRoundResolution,
  lockoutDurationForMistakeMs,
} from '@minesweeper/core';

describe('Classic escalating board lockout math', () => {
  it('escalates 3s -> 6s -> 9s -> 12s and caps at 12s', () => {
    expect(lockoutDurationForMistakeMs(0)).toBe(0);
    expect(lockoutDurationForMistakeMs(-1)).toBe(0);
    expect(lockoutDurationForMistakeMs(1)).toBe(3000);
    expect(lockoutDurationForMistakeMs(2)).toBe(6000);
    expect(lockoutDurationForMistakeMs(3)).toBe(9000);
    expect(lockoutDurationForMistakeMs(4)).toBe(12000);
    expect(lockoutDurationForMistakeMs(5)).toBe(CLASSIC_LOCKOUT_MAX_MS);
    expect(lockoutDurationForMistakeMs(99)).toBe(CLASSIC_LOCKOUT_MAX_MS);
    expect(effectiveTimeMs(12345, 3)).toBe(12345);
  });

  it('converts hit mines to permanent non-interactive locked flags with accurate flag count', () => {
    const board = buildBoardFromMines(
      { width: 5, height: 5, mines: 2 },
      'lock-flag-test',
      [cellIndex(5, 0, 0), cellIndex(5, 1, 0)],
      { x: 4, y: 4 },
    );
    const st = createInitialPlayerState(board);
    const hit = applyReveal(board, st, 0, 0, 'classic', 1000);
    expect(hit.hitMine).toBe(true);
    expect(st.mistakeCount).toBe(1);
    expect(st.penaltyMs).toBe(0);
    expect(st.explodedMines[cellIndex(5, 0, 0)]).toBe(1);
    expect(st.flagCount).toBe(0);

    const deltas = convertExplodedMinesToLockedFlags(board, st);
    expect(deltas).toEqual([{ x: 0, y: 0, state: 'locked_flag' }]);
    expect(st.explodedMines[cellIndex(5, 0, 0)]).toBe(0);
    expect(st.lockedFlags[cellIndex(5, 0, 0)]).toBe(1);
    expect(st.flagCount).toBe(1);
    expect(st.lockedFlagCount).toBe(1);

    // Locked flag cannot be unflagged or revealed.
    expect(applyFlag(board, st, 0, 0, false).reason).toBe('LOCKED_FLAG');
    expect(applyFlag(board, st, 0, 0, true).reason).toBe('LOCKED_FLAG');
    expect(applyReveal(board, st, 0, 0, 'classic', 5000).reason).toBe('LOCKED_FLAG');
    expect(st.flagCount).toBe(1);
  });
});

describe('Classic mode end-condition resolution (real-time lockout)', () => {
  const start = 100_000;

  it('resolves immediately when first player finishes in Classic mode (no chase timer)', () => {
    const res = evaluateRoundResolution(
      'classic',
      start,
      start + 20_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 20_000 },
      { userId: 'B', status: 'PLAYING', mistakeCount: 1, finishedAtMs: null, finalTimeMs: null },
    );
    expect(res.resolved).toBe(true);
    expect(res.winnerUserId).toBe('A');
    expect(res.reason).toBe('SOLVED_FIRST');
    expect(res.chase).toBeNull();
  });

  it('awards win to lower finish time when both finish simultaneously', () => {
    const res = evaluateRoundResolution(
      'classic',
      start,
      start + 28_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 28_000, finalTimeMs: 28_000 },
      { userId: 'B', status: 'FINISHED', mistakeCount: 1, finishedAtMs: 27_500, finalTimeMs: 27_500 },
    );
    expect(res.resolved).toBe(true);
    expect(res.winnerUserId).toBe('B');
    expect(res.reason).toBe('SOLVED_FIRST');
  });

  it('handles exact tie as DRAW and preserves No-Guess immediate mine loss', () => {
    const draw = evaluateRoundResolution(
      'classic',
      start,
      start + 35_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 0, finishedAtMs: 35_000, finalTimeMs: 35_000 },
      { userId: 'B', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 35_000, finalTimeMs: 35_000 },
    );
    expect(draw.resolved).toBe(true);
    expect(draw.winnerUserId).toBeNull();
    expect(draw.reason).toBe('DRAW');

    const ng = evaluateRoundResolution(
      'no_guess',
      start,
      start + 5_000,
      { userId: 'A', status: 'LOST_MINE', mistakeCount: 1, finishedAtMs: 5_000, finalTimeMs: null },
      { userId: 'B', status: 'PLAYING', mistakeCount: 0, finishedAtMs: null, finalTimeMs: null },
    );
    expect(ng.resolved).toBe(true);
    expect(ng.winnerUserId).toBe('B');
    expect(ng.reason).toBe('OPPONENT_HIT_MINE');
  });
});
