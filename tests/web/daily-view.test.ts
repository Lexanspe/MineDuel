import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type {
  DailyOverviewResponse,
  DailyShareResponse,
  DailyStartResponse,
  DailySubmitResponse,
} from '@minesweeper/protocol';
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

  it('triggers win finish animation, smooth zoom-out/fit, and hides board controls immediately on Daily solve', async () => {
    vi.useFakeTimers();
    const prevDocument = (globalThis as { document?: unknown }).document;

    const makeClassList = (initial: string[] = []) => {
      const set = new Set<string>(initial);
      return {
        add: (...names: string[]) => names.forEach((n) => set.add(n)),
        remove: (...names: string[]) => names.forEach((n) => set.delete(n)),
        toggle: (name: string, force?: boolean) => {
          const next = force ?? !set.has(name);
          if (next) set.add(name);
          else set.delete(name);
          return next;
        },
        contains: (name: string) => set.has(name),
      };
    };

    const appShell = { classList: makeClassList() };
    (globalThis as { document?: unknown }).document = {
      querySelector: (sel: string) => (sel === '.app-shell' ? appShell : null),
    };

    try {
      const startRes: DailyStartResponse = {
        date: '2026-12-29',
        nextResetAtMs: Date.now() + 3_600_000,
        mode: 'no_guess',
        boardConfig: { width: 3, height: 3, mines: 2 },
        seed: 'daily-test-seed',
        mines: [7, 8],
        startCell: { x: 0, y: 0 },
        threeBv: 2,
        streaks: {
          boardStreak: 0,
          maxBoardStreak: 0,
          lastBoardSolvedDate: null,
          loginStreak: 1,
          maxLoginStreak: 1,
          lastLoginDate: '2026-12-29',
          bestDailyTimeMs: null,
          totalDailySolved: 0,
        },
        isPractice: false,
      };
      const submitRes: DailySubmitResponse = {
        date: '2026-12-29',
        isPractice: false,
        status: 'SOLVED',
        timeMs: 1200,
        clicks: 1,
        threeBv: 1,
        threeBvPerSec: 0.83,
        replayId: 'daily_20261229_win',
        myRank: 1,
        attempt: {
          date: '2026-12-29',
          userId: 'u_alice',
          username: 'Alice',
          status: 'SOLVED',
          timeMs: 1200,
          clicks: 1,
          threeBv: 1,
          threeBvPerSec: 0.83,
          finishedAt: 1000,
          replayId: 'daily_20261229_win',
          isReplayPublic: false,
        },
        streaks: {
          boardStreak: 1,
          maxBoardStreak: 1,
          lastBoardSolvedDate: '2026-12-29',
          loginStreak: 1,
          maxLoginStreak: 1,
          lastLoginDate: '2026-12-29',
          bestDailyTimeMs: 1200,
          totalDailySolved: 1,
        },
      };

      const client = {
        getSnapshot: () => makeSnapshot(),
        getServerNowMs: () => Date.now(),
        startDaily: vi.fn(async () => startRes),
        submitDaily: vi.fn(async () => submitRes),
        fetchDaily: vi.fn(async () => ({
          date: '2026-12-29',
          nextResetAtMs: Date.now() + 3_600_000,
          mode: 'no_guess' as const,
          boardConfig: { width: 3, height: 3, mines: 1 },
          myAttempt: submitRes.attempt,
          myRank: 1,
          streaks: submitRes.streaks,
          leaderboard: [],
        })),
      } as unknown as GameClient;

      const ctrl = new DailyViewController(
        client,
        vi.fn(),
        vi.fn(),
        vi.fn(),
        vi.fn(),
        vi.fn(),
        () => true,
      );

      await ctrl.startPlay();

      const fakeRenderer = {
        clearInteractionState: vi.fn(),
        triggerRoundFinish: vi.fn(),
        setCameraInputLocked: vi.fn(),
        animateToCenter: vi.fn(),
        syncViewportLayout: vi.fn(),
        getBaseBoardSize: vi.fn(() => ({ width: 300, height: 300 })),
        render: vi.fn(),
        hasActiveAnimations: vi.fn(() => false),
        destroy: vi.fn(),
      };

      const controlsEl = {
        hidden: false,
        classList: makeClassList(),
        style: { transition: '', transform: '' },
        getBoundingClientRect: () => ({ top: 400, height: 48 }),
      };
      const viewportEl = {
        clientWidth: 360,
        clientHeight: 360,
        classList: makeClassList(['is-live']),
        getBoundingClientRect: () => ({ top: 60, height: 360 }),
      };
      const resultSlot = {
        innerHTML: '',
        querySelector: () => null,
      };
      const canvasEl = {};
      const fakeRoot = {
        closest: (sel: string) => (sel === '.app-shell' ? appShell : null),
        querySelector: (sel: string) =>
          sel === '.board-controls-bar'
            ? controlsEl
            : sel === '#daily-board-viewport' || sel === '.board-viewport'
              ? viewportEl
              : sel === '#daily-result-slot'
                ? resultSlot
                : sel === '#daily-board-canvas'
                  ? canvasEl
                  : null,
        querySelectorAll: () => [],
      } as unknown as HTMLElement;

      const internals = ctrl as unknown as {
        renderer: typeof fakeRenderer | null;
        boundCanvas: HTMLCanvasElement | null;
        boundRoot: HTMLElement | null;
        session: { reveal: (x: number, y: number) => { changed: boolean; won: boolean } } | null;
        afterAction: (root: HTMLElement) => void;
      };
      internals.renderer = fakeRenderer;
      internals.boundCanvas = canvasEl as HTMLCanvasElement;
      internals.boundRoot = fakeRoot;

      // Auto-start at (0, 0) reveals rows 0-1; revealing (0, 2) clears the final safe cell and solves it.
      const out = internals.session!.reveal(0, 2);
      expect(out.changed).toBe(true);
      expect(out.won).toBe(true);
      internals.afterAction(fakeRoot);

      // Controls hide immediately and finish animation + zoom-out start immediately.
      expect(controlsEl.hidden).toBe(true);
      expect(controlsEl.classList.contains('is-hidden-postgame')).toBe(true);
      expect(viewportEl.classList.contains('is-live')).toBe(false);
      expect(fakeRenderer.clearInteractionState).toHaveBeenCalledTimes(1);
      expect(fakeRenderer.triggerRoundFinish).toHaveBeenCalledWith('win', expect.any(Number));
      expect(fakeRenderer.setCameraInputLocked).toHaveBeenCalledWith(true);
      expect(fakeRenderer.animateToCenter).toHaveBeenCalledWith(
        1,
        expect.any(Number),
        expect.any(Function),
        { lockInput: false },
      );
      expect(appShell.classList.contains('has-result')).toBe(false);

      // renderPlay() also marks the controls bar hidden once finished.
      const finishedHtml = ctrl.render(makeSnapshot());
      expect(finishedHtml).toMatch(/class="board-controls-bar is-hidden-postgame" hidden/);

      // Advance past the win delay & flush submission microtasks.
      await vi.advanceTimersByTimeAsync(2500);
      expect(fakeRenderer.setCameraInputLocked).toHaveBeenCalledWith(false);
      expect(appShell.classList.contains('has-result')).toBe(true);
      expect(fakeRenderer.syncViewportLayout).toHaveBeenCalledWith(
        expect.objectContaining({ targetZoom: 1 }),
      );
      expect(resultSlot.innerHTML).toContain('DAILY SOLVED');
      expect(resultSlot.innerHTML).toContain('Watch Replay');
      expect(resultSlot.innerHTML).toContain('Share');

      // Leaving to overview clears has-result.
      ctrl.openOverview(false);
      expect(appShell.classList.contains('has-result')).toBe(false);
      ctrl.destroy();

      // CSS specificity guard: hidden post-game bar overrides .in-match.has-result rules.
      const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
      expect(css).toContain('.app-shell.in-match.has-result .board-controls-bar.is-hidden-postgame');
    } finally {
      (globalThis as { document?: unknown }).document = prevDocument;
      vi.useRealTimers();
    }
  });
});
