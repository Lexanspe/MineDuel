import { describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { DailyOverviewResponse, DailyShareResponse } from '@minesweeper/protocol';
import { DailyViewController, formatUtcCountdown } from '../../apps/web/src/views/dailyView';

function makeSnapshot(userId = 'u_alice', username = 'Alice'): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    user: {
      userId,
      username,
      isGuest: false,
      createdAtMs: 1,
    },
    token: 'tok',
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: 1,
  };
}

describe('DailyViewController', () => {
  it('formats UTC reset countdown cleanly', () => {
    const now = Date.UTC(2026, 11, 28, 22, 15, 30);
    const reset = Date.UTC(2026, 11, 29, 0, 0, 0);
    expect(formatUtcCountdown(reset, now)).toBe('01:44:30');
    expect(formatUtcCountdown(now - 5000, now)).toBe('00:00:00');
  });

  it('renders streaks, hides private replay IDs, and marks replay public when Share is clicked', async () => {
    const overview: DailyOverviewResponse = {
      date: '2026-12-28',
      nextResetAtMs: Date.now() + 3_600_000,
      mode: 'no_guess',
      boardConfig: { width: 16, height: 16, mines: 40 },
      myAttempt: {
        date: '2026-12-28',
        userId: 'u_alice',
        username: 'Alice',
        status: 'SOLVED',
        timeMs: 32_450,
        clicks: 54,
        threeBv: 41,
        threeBvPerSec: 1.26,
        finishedAt: 1000,
        replayId: 'daily_20261228_abc',
        isReplayPublic: false,
      },
      myRank: 1,
      streaks: {
        boardStreak: 3,
        maxBoardStreak: 5,
        lastBoardSolvedDate: '2026-12-28',
        loginStreak: 7,
        maxLoginStreak: 9,
        lastLoginDate: '2026-12-28',
        bestDailyTimeMs: 28_100,
        totalDailySolved: 12,
      },
      leaderboard: [
        {
          rank: 1,
          userId: 'u_alice',
          username: 'Alice',
          timeMs: 32_450,
          clicks: 54,
          threeBv: 41,
          threeBvPerSec: 1.26,
          finishedAt: 1000,
          replayId: 'daily_20261228_abc',
          isReplayPublic: false,
        },
        {
          rank: 2,
          userId: 'u_bob',
          username: 'Bob',
          timeMs: 41_000,
          clicks: 62,
          threeBv: 41,
          threeBvPerSec: 1.0,
          finishedAt: 2000,
          replayId: null,
          isReplayPublic: false,
        },
      ],
    };

    const shareDaily = vi.fn(async (): Promise<DailyShareResponse> => ({
      date: '2026-12-28',
      replayId: 'daily_20261228_abc',
      isReplayPublic: true,
      sharePath: '/replay/daily_20261228_abc',
    }));

    const client = {
      getSnapshot: () => makeSnapshot(),
      getServerNowMs: () => Date.now(),
      fetchDaily: vi.fn(async () => overview),
      shareDaily,
    } as unknown as GameClient;

    const onRerender = vi.fn();
    const ctrl = new DailyViewController(
      client,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      onRerender,
      () => false,
    );

    await ctrl.loadOverview();
    const rendersAfterFirstLoad = onRerender.mock.calls.length;
    await ctrl.loadOverview();
    expect(onRerender.mock.calls.length).toBe(rendersAfterFirstLoad);
    const html = ctrl.render(makeSnapshot());
    expect(html).toContain('Daily Board Streak');
    expect(html).toContain('3 days');
    expect(html).toContain('Best 5');
    expect(html).toContain('Best Daily Time');
    expect(html).toContain('12');
    expect(html).not.toContain('Daily Login Streak');
    expect(html).toContain('Replay Private');
    expect(html).toContain('Private');
    expect(html).toContain('id="btn-daily-share"');

    const ok = await ctrl.shareDailyReplay('2026-12-28', 'daily_20261228_abc');
    expect(ok).toBe(true);
    expect(shareDaily).toHaveBeenCalledWith({
      date: '2026-12-28',
      replayId: 'daily_20261228_abc',
    });

    const afterHtml = ctrl.render(makeSnapshot());
    expect(afterHtml).toContain('Replay Public');

    // Verify patchOverview updates slots in place without touching the wrapper root
    const makeSlot = () => ({
      innerHTML: '',
      textContent: '',
      hidden: false,
      disabled: false,
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    const statusSlot = makeSlot();
    const streaksSlot = makeSlot();
    const lbTbody = makeSlot();
    const lbCount = makeSlot();
    const datePill = makeSlot();
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#daily-status-slot'
          ? statusSlot
          : sel === '#daily-streaks-slot'
            ? streaksSlot
            : sel === '#daily-leaderboard-tbody'
              ? lbTbody
              : sel === '#daily-lb-count'
                ? lbCount
                : sel === '#daily-date-pill'
                  ? datePill
                  : null,
    } as unknown as HTMLElement;
    ctrl.patchOverview(fakeRoot, makeSnapshot());
    expect(statusSlot.innerHTML).toContain('Replay Public');
    expect(streaksSlot.innerHTML).toContain('Daily Board Streak');
    expect(lbTbody.innerHTML).toContain('Alice');
    expect(lbCount.textContent).toBe('2 solved');
    expect(datePill.textContent).toBe('2026-12-28 UTC');

    ctrl.destroy();
  });
});
