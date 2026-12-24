import { describe, expect, it } from 'vitest';
import {
  computeClassicChaseDeadlineMs,
  effectiveTimeMs,
  evaluateRoundResolution,
  penaltyForMistakeMs,
  totalPenaltyMs,
} from '@minesweeper/core';

describe('Classic linear penalty math', () => {
  it('adds +5s, +10s, +15s, +20s, +25s per mistake', () => {
    expect(penaltyForMistakeMs(0)).toBe(0);
    expect(penaltyForMistakeMs(1)).toBe(5000);
    expect(penaltyForMistakeMs(2)).toBe(10000);
    expect(penaltyForMistakeMs(3)).toBe(15000);
    expect(penaltyForMistakeMs(4)).toBe(20000);
    expect(penaltyForMistakeMs(5)).toBe(25000);
  });

  it('accumulates 5 * k * (k + 1) / 2 seconds total penalty', () => {
    const expected = [0, 5000, 15000, 30000, 50000, 75000, 105000];
    for (let k = 0; k < expected.length; k++) {
      expect(totalPenaltyMs(k)).toBe(expected[k]);
      expect(totalPenaltyMs(k)).toBe(((5000 * k * (k + 1)) / 2));
    }
    expect(effectiveTimeMs(12345, 3)).toBe(42345);
    expect(computeClassicChaseDeadlineMs(1000, 40000, 2)).toBe(1000 + 40000 - 15000);
  });
});

describe('Classic mode end-condition resolution', () => {
  const start = 100_000;

  it('keeps match active when Player A finishes but Player B effective time < Player A final time', () => {
    const res = evaluateRoundResolution(
      'classic',
      start,
      start + 20_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 35_000 }, // 20 + 15 = 35s
      { userId: 'B', status: 'PLAYING', mistakeCount: 1, finishedAtMs: null, finalTimeMs: null }, // 20 + 5 = 25s
    );
    expect(res.resolved).toBe(false);
    expect(res.chase).not.toBeNull();
    expect(res.chase!.leaderUserId).toBe('A');
    expect(res.chase!.leaderFinalTimeMs).toBe(35_000);
    expect(res.chase!.chasingUserId).toBe('B');
    // B hits 35s effective time at elapsed = 30s (30 + 5 = 35)
    expect(res.chase!.deadlineMs).toBe(start + 30_000);
  });

  it('keeps match active when Player B effective time EQUALS Player A final time', () => {
    const res = evaluateRoundResolution(
      'classic',
      start,
      start + 30_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 35_000 },
      { userId: 'B', status: 'PLAYING', mistakeCount: 1, finishedAtMs: null, finalTimeMs: null }, // 30 + 5 = 35s
    );
    expect(res.resolved).toBe(false);
  });

  it('awards Player B win when Player B finishes later in wall time but with lower Final Time', () => {
    const res = evaluateRoundResolution(
      'classic',
      start,
      start + 28_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 35_000 }, // 35s
      { userId: 'B', status: 'FINISHED', mistakeCount: 1, finishedAtMs: 28_000, finalTimeMs: 33_000 }, // 33s
    );
    expect(res.resolved).toBe(true);
    expect(res.winnerUserId).toBe('B');
    expect(res.reason).toBe('LOWER_FINAL_TIME');
  });

  it('awards Player A immediate win once Player B elapsed + penalty exceeds Player A final time', () => {
    // By elapsed time alone (30.001 + 5 = 35.001 > 35)
    const byTime = evaluateRoundResolution(
      'classic',
      start,
      start + 30_001,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 35_000 },
      { userId: 'B', status: 'PLAYING', mistakeCount: 1, finishedAtMs: null, finalTimeMs: null },
    );
    expect(byTime.resolved).toBe(true);
    expect(byTime.winnerUserId).toBe('A');
    expect(byTime.reason).toBe('OPPONENT_EXCEEDED_TIME');

    // By hitting a 2nd mine (22 + 15 = 37 > 35)
    const byMistake = evaluateRoundResolution(
      'classic',
      start,
      start + 22_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 35_000 },
      { userId: 'B', status: 'PLAYING', mistakeCount: 2, finishedAtMs: null, finalTimeMs: null },
    );
    expect(byMistake.resolved).toBe(true);
    expect(byMistake.winnerUserId).toBe('A');
    expect(byMistake.reason).toBe('OPPONENT_EXCEEDED_TIME');
  });

  it('handles exact Final Time tie as DRAW', () => {
    const res = evaluateRoundResolution(
      'classic',
      start,
      start + 35_000,
      { userId: 'A', status: 'FINISHED', mistakeCount: 0, finishedAtMs: 35_000, finalTimeMs: 35_000 },
      { userId: 'B', status: 'FINISHED', mistakeCount: 2, finishedAtMs: 20_000, finalTimeMs: 35_000 },
    );
    expect(res.resolved).toBe(true);
    expect(res.winnerUserId).toBeNull();
    expect(res.reason).toBe('DRAW');
  });
});
