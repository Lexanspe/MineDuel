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
    expect(lbCount.textContent).toBe('2 public');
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

  it('renders archive calendar states, selects past dates, ignores future dates, and toggles play visibility', async () => {
    const todayUtc = '2026-12-28';
    const baseOverview = (date: string, myAttempt: DailyOverviewResponse['myAttempt']): DailyOverviewResponse => ({
      date,
      todayUtc,
      nextResetAtMs: Date.UTC(2026, 11, 29, 0, 0, 0),
      mode: 'no_guess',
      boardConfig: { width: 16, height: 16, mines: 40 },
      myAttempt,
      myRank: myAttempt && myAttempt.status === 'SOLVED' && myAttempt.isReplayPublic ? 1 : null,
      streaks: {
        boardStreak: 4,
        maxBoardStreak: 6,
        lastBoardSolvedDate: todayUtc,
        loginStreak: 5,
        maxLoginStreak: 7,
        lastLoginDate: todayUtc,
        bestDailyTimeMs: 21_000,
        totalDailySolved: 9,
      },
      leaderboard:
        myAttempt && myAttempt.status === 'SOLVED' && myAttempt.isReplayPublic
          ? [
              {
                rank: 1,
                userId: myAttempt.userId,
                username: myAttempt.username,
                timeMs: myAttempt.timeMs!,
                clicks: myAttempt.clicks,
                threeBv: myAttempt.threeBv,
                threeBvPerSec: myAttempt.threeBvPerSec,
                finishedAt: myAttempt.finishedAt,
                replayId: myAttempt.replayId,
                isReplayPublic: true,
              },
            ]
          : [],
    });

    const todayAttempt: NonNullable<DailyOverviewResponse['myAttempt']> = {
      date: todayUtc,
      userId: 'u_alice',
      username: 'Alice',
      status: 'SOLVED',
      timeMs: 21_000,
      clicks: 44,
      threeBv: 38,
      threeBvPerSec: 1.81,
      finishedAt: 1000,
      replayId: 'daily_20261228_pub',
      isReplayPublic: true,
    };

    const fetchDaily = vi.fn(async (date?: string) =>
      baseOverview(date ?? todayUtc, !date || date === todayUtc ? todayAttempt : null),
    );
    const fetchDailyHistory = vi.fn(async () => ({
      todayUtc,
      minDate: '2024-01-01',
      entries: [
        { date: '2026-12-28', status: 'SOLVED' as const, timeMs: 21_000, isReplayPublic: true },
        { date: '2026-12-27', status: 'DNF' as const, retrySolved: true, timeMs: null, isReplayPublic: true },
        { date: '2026-12-26', status: 'DNF' as const, timeMs: null, isReplayPublic: true },
      ],
      streaks: null,
    }));
    const setDailyVisibility = vi.fn(async (opts: { date?: string; replayId?: string; isPublic: boolean }) => ({
      date: opts.date ?? todayUtc,
      replayId: opts.replayId ?? todayAttempt.replayId,
      isReplayPublic: opts.isPublic,
      sharePath: `/replay/${opts.replayId ?? todayAttempt.replayId}`,
    }));

    const client = {
      getSnapshot: () => makeSnapshot(),
      getServerNowMs: () => Date.UTC(2026, 11, 28, 12, 0, 0),
      fetchDaily,
      fetchDailyHistory,
      setDailyVisibility,
    } as unknown as GameClient;

    const ctrl = new DailyViewController(
      client,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      () => false,
    );

    await ctrl.loadOverview();
    const html = ctrl.render(makeSnapshot());
    expect(html).toContain('class="daily-cal-weekdays"');
    expect(html).toContain('id="daily-calendar-scroll"');
    expect(html).toContain('id="daily-cal-streak"');
    expect(html).toContain('Daily Board Streak: 4 days');
    expect(html).toMatch(/class="daily-cal-day mono is-solved is-today is-selected" data-daily-date="2026-12-28"/);
    expect(html).toMatch(/class="daily-cal-day mono is-solved-retry" data-daily-date="2026-12-27"/);
    expect(html).toMatch(/class="daily-cal-day mono is-dnf" data-daily-date="2026-12-26"/);
    expect(html).toMatch(/class="daily-cal-day mono is-unplayed" data-daily-date="2026-12-25"/);
    expect(html).toMatch(/class="daily-cal-day mono is-future" data-daily-date="2026-12-29"[^>]*disabled/);
    expect(html).toContain('Make Private');
    expect(html).toContain('Retry (Unranked)');

    // Toggling visibility to Private hides from leaderboard and updates button label
    const ok = await ctrl.setPlayVisibility(todayUtc, todayAttempt.replayId, false);
    expect(ok).toBe(true);
    expect(setDailyVisibility).toHaveBeenCalledWith({
      date: todayUtc,
      replayId: todayAttempt.replayId,
      isPublic: false,
    });
    const privHtml = ctrl.render(makeSnapshot());
    expect(privHtml).toContain('Private · Hidden from leaderboard');
    expect(privHtml).toContain('Make Public');

    // Future date selection is ignored; past date fetches archive overview
    ctrl.selectDate('2026-12-29');
    expect(fetchDaily).not.toHaveBeenCalledWith('2026-12-29');

    ctrl.selectDate('2026-12-25');
    await new Promise((resolveTick) => setTimeout(resolveTick, 0));
    expect(fetchDaily).toHaveBeenCalledWith('2026-12-25');
    const archiveHtml = ctrl.render(makeSnapshot());
    expect(archiveHtml).toContain('Archive · Dec 25, 2026');
    expect(archiveHtml).toContain('Play Archive Board');

    ctrl.destroy();
  });

  it('shows RETRY SOLVED, Unranked retry, and replay visibility actions on retry result cards', async () => {
    const startRes: DailyStartResponse = {
      date: '2026-12-28',
      nextResetAtMs: Date.UTC(2026, 11, 29, 0, 0, 0),
      mode: 'no_guess',
      boardConfig: { width: 3, height: 3, mines: 2 },
      seed: 'retry-seed',
      mines: [7, 8],
      startCell: { x: 0, y: 0 },
      threeBv: 2,
      streaks: {
        boardStreak: 0,
        maxBoardStreak: 0,
        lastBoardSolvedDate: null,
        loginStreak: 1,
        maxLoginStreak: 1,
        lastLoginDate: '2026-12-28',
        bestDailyTimeMs: null,
        totalDailySolved: 0,
      },
      isPractice: true,
    };
    const submitRes: DailySubmitResponse = {
      date: '2026-12-28',
      isPractice: true,
      status: 'SOLVED',
      timeMs: 900,
      clicks: 1,
      threeBv: 2,
      threeBvPerSec: 2.22,
      replayId: 'daily_20261228_r_retry1',
      isReplayPublic: true,
      myRank: null,
      attempt: {
        date: '2026-12-28',
        userId: 'u_alice',
        username: 'Alice',
        status: 'DNF',
        retrySolved: true,
        retryReplayIds: ['daily_20261228_r_retry1'],
        timeMs: null,
        clicks: 2,
        threeBv: 2,
        threeBvPerSec: 0,
        finishedAt: 1000,
        replayId: 'daily_20261228_first',
        isReplayPublic: true,
      },
      streaks: startRes.streaks,
    };

    const client = {
      getSnapshot: () => makeSnapshot(),
      getServerNowMs: () => Date.UTC(2026, 11, 28, 12, 0, 0),
      startDaily: vi.fn(async () => startRes),
      submitDaily: vi.fn(async () => submitRes),
    } as unknown as GameClient;

    const ctrl = new DailyViewController(
      client,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      () => false,
    );

    await ctrl.startPlay('2026-12-28');
    const resultSlot = { innerHTML: '', querySelector: () => null };
    const fakeRoot = {
      closest: () => null,
      querySelector: (sel: string) => (sel === '#daily-result-slot' ? resultSlot : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const internals = ctrl as unknown as {
      boundRoot: HTMLElement | null;
      session: { reveal: (x: number, y: number) => { changed: boolean; won: boolean } } | null;
      afterAction: (root: HTMLElement) => void;
    };
    internals.boundRoot = fakeRoot;
    expect(internals.session!.reveal(0, 2).won).toBe(true);
    internals.afterAction(fakeRoot);
    await Promise.resolve();
    await Promise.resolve();

    expect(resultSlot.innerHTML).toContain('RETRY SOLVED');
    expect(resultSlot.innerHTML).toContain('Unranked retry');
    expect(resultSlot.innerHTML).toContain('id="btn-daily-result-share"');
    expect(resultSlot.innerHTML).toContain('id="btn-daily-result-toggle-vis"');
    expect(resultSlot.innerHTML).toContain('Make Private');
    expect(resultSlot.innerHTML).toContain('Watch Replay');
    ctrl.destroy();
  });

  it('orders archive calendar months oldest-to-newest, opens scrolled to bottom, smoothly scrolls Today, and anchors Load Earlier Months', async () => {
    const todayUtc = '2026-12-30';
    const overview: DailyOverviewResponse = {
      date: todayUtc,
      todayUtc,
      nextResetAtMs: Date.UTC(2026, 11, 31, 0, 0, 0),
      mode: 'no_guess',
      boardConfig: { width: 16, height: 16, mines: 40 },
      myAttempt: null,
      myRank: null,
      streaks: {
        boardStreak: 0,
        maxBoardStreak: 0,
        lastBoardSolvedDate: null,
        loginStreak: 1,
        maxLoginStreak: 1,
        lastLoginDate: todayUtc,
        bestDailyTimeMs: null,
        totalDailySolved: 0,
      },
      leaderboard: [],
    };

    const client = {
      getSnapshot: () => makeSnapshot(),
      getServerNowMs: () => Date.UTC(2026, 11, 30, 12, 0, 0),
      fetchDaily: vi.fn(async () => overview),
      fetchDailyHistory: vi.fn(async () => ({
        todayUtc,
        minDate: '2024-01-01',
        entries: [],
        streaks: overview.streaks,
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

    await ctrl.loadOverview();
    const html = ctrl.render(makeSnapshot());
    const loadMoreIdx = html.indexOf('id="btn-daily-load-more-months"');
    const julyIdx = html.indexOf('data-daily-month="2026-07"');
    const novIdx = html.indexOf('data-daily-month="2026-11"');
    const decIdx = html.indexOf('data-daily-month="2026-12"');
    expect(loadMoreIdx).toBeGreaterThan(-1);
    expect(julyIdx).toBeGreaterThan(loadMoreIdx);
    expect(novIdx).toBeGreaterThan(julyIdx);
    expect(decIdx).toBeGreaterThan(novIdx);

    const scrollHandlers = new Map<string, () => void>();
    const jumpHandlers = new Map<string, () => void>();
    const loadMoreHandlers: Array<() => void> = [];
    const loadMoreBtn = {
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === 'click') loadMoreHandlers.push(fn);
      },
    };
    const scrollToSpy = vi.fn();
    let currentScrollHeight = 1200;
    const scrollEl = {
      id: 'daily-calendar-scroll',
      clientHeight: 330,
      scrollTop: 0,
      innerHTML: '',
      get scrollHeight() {
        return currentScrollHeight;
      },
      scrollTo: scrollToSpy,
      addEventListener: (ev: string, fn: () => void) => {
        scrollHandlers.set(ev, fn);
      },
      querySelector: (sel: string) => (sel === '#btn-daily-load-more-months' ? loadMoreBtn : null),
      querySelectorAll: () => [],
    };
    const jumpBtn = {
      hidden: true,
      disabled: true,
      addEventListener: (ev: string, fn: () => void) => {
        jumpHandlers.set(ev, fn);
      },
    };
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#daily-calendar-scroll'
          ? scrollEl
          : sel === '#btn-daily-jump-today'
            ? jumpBtn
            : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    ctrl.bind(fakeRoot);
    // Default open scrolls straight to the bottom (current month).
    expect(scrollEl.scrollTop).toBe(1200 - 330);
    expect(jumpBtn.hidden).toBe(true);
    expect(jumpBtn.disabled).toBe(true);

    // Scrolling up into older months reveals the Today button even when today is selected.
    scrollEl.scrollTop = 200;
    scrollHandlers.get('scroll')?.();
    expect(jumpBtn.hidden).toBe(false);
    expect(jumpBtn.disabled).toBe(false);

    // Clicking Today scrolls smoothly back down to the bottom.
    jumpHandlers.get('click')?.();
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1200, behavior: 'smooth' });

    // Loading earlier months prepends older content and preserves viewport scroll position.
    let htmlValue = '';
    Object.defineProperty(scrollEl, 'innerHTML', {
      get: () => htmlValue,
      set: (val: string) => {
        htmlValue = val;
        currentScrollHeight = 2000;
      },
      configurable: true,
    });
    scrollEl.scrollTop = 100;
    currentScrollHeight = 1200;
    expect(loadMoreHandlers.length).toBeGreaterThan(0);
    loadMoreHandlers[0]!();
    expect(htmlValue.indexOf('data-daily-month="2026-01"')).toBeLessThan(
      htmlValue.indexOf('data-daily-month="2026-12"'),
    );
    expect(scrollEl.scrollTop).toBe(100 + (2000 - 1200));

    ctrl.destroy();
  });

  it('starts partial puzzles via startFromPayload, preserves initial flags/reveals, and frames focusRegion on first bind', () => {
    const startRes: DailyStartResponse = {
      date: '2026-12-30',
      nextResetAtMs: Date.UTC(2026, 11, 31, 0, 0, 0),
      mode: 'no_guess',
      boardConfig: { width: 4, height: 4, mines: 2 },
      seed: 'puzzle-start-seed',
      mines: [14, 15],
      startCell: { x: 0, y: 0 },
      initialRevealed: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      initialFlagged: [14],
      remainingMines: 1,
      remainingCells: 3,
      focusRegion: { minX: 0, minY: 2, maxX: 3, maxY: 3 },
      technique: 'minecount',
      puzzleVersion: 2,
      threeBv: 1,
      streaks: {
        boardStreak: 0,
        maxBoardStreak: 0,
        lastBoardSolvedDate: null,
        loginStreak: 1,
        maxLoginStreak: 1,
        lastLoginDate: '2026-12-30',
        bestDailyTimeMs: null,
        totalDailySolved: 0,
      },
      isPractice: false,
    };

    const client = {
      getSnapshot: () => makeSnapshot(),
      getServerNowMs: () => Date.UTC(2026, 11, 30, 12, 0, 0),
    } as unknown as GameClient;

    const onEnterPlay = vi.fn();
    const ctrl = new DailyViewController(
      client,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      () => false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      onEnterPlay,
    );

    ctrl.startFromPayload(startRes);
    expect(onEnterPlay).toHaveBeenCalledTimes(1);
    expect(ctrl.isPlaying()).toBe(true);

    const fakeRenderer = {
      focusCellRegion: vi.fn(),
      render: vi.fn(),
      hasActiveAnimations: vi.fn(() => false),
      destroy: vi.fn(),
    };
    const canvasEl = {};
    const minesEl = { textContent: '' };
    const fakeRoot = {
      closest: () => null,
      querySelector: (sel: string) =>
        sel === '#daily-board-canvas'
          ? canvasEl
          : sel === '#daily-clean-mines'
            ? minesEl
            : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const internals = ctrl as unknown as {
      renderer: typeof fakeRenderer | null;
      boundCanvas: HTMLCanvasElement | null;
    };
    internals.renderer = fakeRenderer;
    internals.boundCanvas = canvasEl as HTMLCanvasElement;

    ctrl.bind(fakeRoot);
    expect(minesEl.textContent).toBe('1');
    expect(fakeRenderer.focusCellRegion).toHaveBeenCalledWith(startRes.focusRegion);

    // Second bind should NOT re-force initial focus.
    ctrl.bind(fakeRoot);
    expect(fakeRenderer.focusCellRegion).toHaveBeenCalledTimes(1);
    ctrl.destroy();
  });

  it('starts the Daily timer immediately on Play, freezes on solve/fail, and resets on retry', () => {
    let nowMs = 10_000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    try {
      const startRes: DailyStartResponse = {
        date: '2026-12-30',
        nextResetAtMs: Date.UTC(2026, 11, 31, 0, 0, 0),
        mode: 'no_guess',
        boardConfig: { width: 3, height: 3, mines: 1 },
        seed: 'timer-seed',
        mines: [8],
        startCell: { x: 0, y: 0 },
        initialRevealed: [0, 1, 2, 3, 4, 5, 6],
        initialFlagged: [],
        remainingMines: 1,
        remainingCells: 2,
        focusRegion: { minX: 0, minY: 1, maxX: 2, maxY: 2 },
        technique: 'subset',
        puzzleVersion: 2,
        threeBv: 1,
        streaks: {
          boardStreak: 0,
          maxBoardStreak: 0,
          lastBoardSolvedDate: null,
          loginStreak: 1,
          maxLoginStreak: 1,
          lastLoginDate: '2026-12-30',
          bestDailyTimeMs: null,
          totalDailySolved: 0,
        },
        isPractice: false,
      };
      const client = {
        getSnapshot: () => makeSnapshot(),
        getServerNowMs: () => Date.UTC(2026, 11, 30, 12, 0, 0),
      } as unknown as GameClient;
      const ctrl = new DailyViewController(
        client,
        vi.fn(),
        vi.fn(),
        vi.fn(),
        vi.fn(),
        vi.fn(),
        () => false,
      );

      ctrl.startFromPayload(startRes);
      const internals = ctrl as unknown as {
        session: {
          getSnapshot: () => { elapsedMs: number; status: string };
          reveal: (x: number, y: number) => { changed: boolean; won: boolean };
        } | null;
      };

      // Timer runs immediately before any board click.
      nowMs += 1500;
      expect(internals.session!.getSnapshot().elapsedMs).toBe(1500);

      // Solving freezes elapsed time.
      const solved = internals.session!.reveal(1, 2);
      expect(solved.won).toBe(true);
      const frozenSolveMs = internals.session!.getSnapshot().elapsedMs;
      expect(frozenSolveMs).toBe(1500);
      nowMs += 2000;
      expect(internals.session!.getSnapshot().elapsedMs).toBe(frozenSolveMs);

      // Retry resets timer back to 0 and immediately ticks again.
      ctrl.startFromPayload({ ...startRes, isPractice: true });
      expect(internals.session!.getSnapshot().elapsedMs).toBe(0);
      nowMs += 800;
      expect(internals.session!.getSnapshot().elapsedMs).toBe(800);

      // Failing (mine hit) also freezes elapsed time.
      const hit = internals.session!.reveal(2, 2);
      expect(hit.changed).toBe(true);
      expect(internals.session!.getSnapshot().status).toBe('LOST_MINE');
      const frozenFailMs = internals.session!.getSnapshot().elapsedMs;
      expect(frozenFailMs).toBe(800);
      nowMs += 2000;
      expect(internals.session!.getSnapshot().elapsedMs).toBe(frozenFailMs);

      ctrl.destroy();
    } finally {
      perfSpy.mockRestore();
    }
  });
});
