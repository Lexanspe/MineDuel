import { describe, expect, it, vi } from 'vitest';
import { createMemoryStorage, type ClientSnapshot, type GameClient } from '@minesweeper/client-sdk';
import { replayPlayerAtOffset } from '@minesweeper/core';
import type { SoloRunRecord } from '@minesweeper/protocol';
import { BoardRenderer } from '../../apps/web/src/canvas/boardRenderer';
import {
  clearPendingSettingsSync,
  loadLobbyMode,
  loadLobbyRanked,
  loadPendingSettingsSync,
  loadSoloSelectionPrefs,
  saveLobbyMode,
  saveLobbyRanked,
  savePendingSettingsSync,
  saveSoloSelectionPrefs,
} from '../../apps/web/src/settings/preferences';
import {
  formatSavedRunClock,
  SoloGameSession,
  soloRunToStoredReplay,
} from '../../apps/web/src/solo/soloEngine';
import {
  ACTIVE_SOLO_RUN_STORAGE_KEY,
  filterPersonalLeaderboard,
  SoloRunStore,
} from '../../apps/web/src/solo/soloStorage';
import {
  formatReplayOutcome,
  formatReplayStatFinal,
  ReplayViewController,
  resolveSeriesTabDot,
} from '../../apps/web/src/views/replayView';
import { SoloViewController } from '../../apps/web/src/views/soloView';

function makeSnap(): ClientSnapshot {
  return {
    connectionStatus: 'DISCONNECTED',
    user: null,
    token: null,
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };
}

function solveAllSafe(session: SoloGameSession, startMs = 1000): void {
  const { width, height, mines } = session.board;
  let t = startMs;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mines[y * width + x] === 0 && !session.isFinished()) {
        session.reveal(x, y, t);
        t += 120;
      }
    }
  }
}

describe('Client-side Singleplayer engine & storage', () => {
  it('starts Solo in tap-to-reveal state, generates seed & safe 3x3 on first click, starts timer, and replays seed deterministically', () => {
    const cfg = { width: 9, height: 9, mines: 10 };
    for (const mode of ['no_guess', 'classic'] as const) {
      const s = new SoloGameSession({ mode, boardConfig: cfg });
      expect(s.isAwaitingFirstClick()).toBe(true);
      expect(s.seed).toBe('');
      expect(s.mines).toEqual([]);
      expect(s.getElapsedMs(5000)).toBe(0);
      expect(s.getRenderData(false).cells.every((c) => c === 'hidden')).toBe(true);

      // Flagging/chording before first click is a safe no-op.
      expect(s.toggleFlag(2, 2, 1000).changed).toBe(false);
      expect(s.chord(2, 2, 1000).changed).toBe(false);
      expect(s.isAwaitingFirstClick()).toBe(true);

      // First click generates seed + mines with a guaranteed safe 3x3 centered on (2, 3) and starts timer.
      const firstClick = s.reveal(2, 3, 2000);
      expect(firstClick.changed).toBe(true);
      expect(firstClick.fatalMineHit).toBe(false);
      expect(s.isAwaitingFirstClick()).toBe(false);
      expect(s.seed.length).toBeGreaterThan(0);
      expect(s.board.startCell).toEqual({ x: 2, y: 3 });
      expect(s.getElapsedMs(2750)).toBe(750);

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = 2 + dx;
          const ny = 3 + dy;
          expect(s.board.mines[ny * cfg.width + nx]).toBe(0);
        }
      }

      // Replaying the generated seed + startCell reproduces the exact same mines, startCell, and 3BV.
      const replayed = new SoloGameSession({
        mode,
        boardConfig: cfg,
        seed: s.seed,
        startCell: s.board.startCell,
        isSeedReplay: true,
      });
      expect(replayed.isAwaitingFirstClick()).toBe(false);
      expect(replayed.mines).toEqual(s.mines);
      expect(replayed.board.startCell).toEqual(s.board.startCell);
      expect(replayed.threeBv).toBe(s.threeBv);
    }
  });

  it('deterministically reproduces exact mines, startCell, and 3BV from the same seed (Replay this Seed)', () => {
    const cfg = { width: 9, height: 9, mines: 10 };
    const s1 = new SoloGameSession({ mode: 'no_guess', boardConfig: cfg, seed: 'fixed-ng-seed-1' });
    const s2 = new SoloGameSession({ mode: 'no_guess', boardConfig: cfg, seed: 'fixed-ng-seed-1', isSeedReplay: true });
    expect(s1.mines).toEqual(s2.mines);
    expect(s1.board.startCell).toEqual(s2.board.startCell);
    expect(s1.threeBv).toBe(s2.threeBv);
    expect(s2.isSeedReplay).toBe(true);

    const c1 = new SoloGameSession({ mode: 'classic', boardConfig: cfg, seed: 'fixed-cl-seed-1' });
    const c2 = new SoloGameSession({ mode: 'classic', boardConfig: cfg, seed: 'fixed-cl-seed-1' });
    expect(c1.mines).toEqual(c2.mines);
    expect(c1.board.startCell).toEqual(c2.board.startCell);
    expect(c1.threeBv).toBe(c2.threeBv);
  });

  it('plays locally with Classic escalating lockouts, locked flags, winning replay reconstruction, and No-Guess sudden death', () => {
    // Classic win with 1 mine mistake (3s lockout, red X -> locked_flag after expiration, 0 additive penalty)
    const classic = new SoloGameSession({
      mode: 'classic',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'cl-win-1',
    });
    const firstMine = classic.mines[0]!;
    const mx = firstMine % 9;
    const my = Math.floor(firstMine / 9);
    classic.reveal(mx, my, 1000);
    expect(classic.isFinished()).toBe(false);
    expect(classic.getSnapshot(1500).mistakeCount).toBe(1);
    expect(classic.getSnapshot(1500).penaltyMs).toBe(0);
    expect(classic.getSnapshot(1500).lockoutRemainingMs).toBe(2500);
    expect(classic.getRenderData(false, 1500).cells[firstMine]).toBe('mine_hit');
    expect(classic.getRenderData(false, 1500).mode).toBe('classic');

    // Actions during lockout are rejected.
    expect(classic.toggleFlag(mx, my, 1500).changed).toBe(false);
    expect(classic.reveal(0, 0, 1500).changed).toBe(false);

    // After 3s lockout expires, mine becomes a permanent non-interactive locked flag.
    expect(classic.getSnapshot(4000).lockoutRemainingMs).toBe(0);
    expect(classic.getRenderData(false, 4000).cells[firstMine]).toBe('locked_flag');
    expect(classic.getSnapshot(4000).flagCount).toBe(1);
    expect(classic.getSnapshot(4000).remainingMinesEstimate).toBe(9);
    expect(classic.toggleFlag(mx, my, 4100).changed).toBe(false);

    solveAllSafe(classic, 4200);
    expect(classic.isFinished()).toBe(true);
    const run = classic.toRunRecord(50_000);
    expect(run.won).toBe(true);
    expect(run.penaltyMs).toBe(0);
    expect(run.finalTimeMs).toBe(run.elapsedMs);

    const replay = soloRunToStoredReplay(run, 'SoloTester');
    const midLockoutSnap = replayPlayerAtOffset(classic.board, replay, 'solo', 1500);
    expect(midLockoutSnap.state.explodedMines[firstMine]).toBe(1);
    expect(midLockoutSnap.state.lockedFlags[firstMine]).toBe(0);
    const finalReplaySnap = replayPlayerAtOffset(classic.board, replay, 'solo', run.finalTimeMs + 1000);
    expect(finalReplaySnap.state.status).toBe('FINISHED');
    expect(finalReplaySnap.state.penaltyMs).toBe(0);
    expect(finalReplaySnap.state.lockedFlags[firstMine]).toBe(1);

    // No-Guess sudden death loss
    const ng = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'ng-lose-1',
    });
    const ngMine = ng.mines[0]!;
    ng.reveal(ngMine % 9, Math.floor(ngMine / 9), 1000);
    expect(ng.isFinished()).toBe(true);
    expect(ng.toRunRecord(60_000).won).toBe(false);
    const ngLossData = ng.getRenderData(true, 1000);
    expect(ngLossData.autoFlagMines).toBeUndefined();
    expect(ngLossData.minesOverlay).toEqual(ng.mines);

    // On win/clear: auto-flags remaining mines, hides mine overlay, and zeroes remaining mine counter.
    const winRender = classic.getRenderData(true, 50_000);
    expect(winRender.autoFlagMines).toEqual(classic.mines);
    expect(winRender.minesOverlay).toBeUndefined();
    expect(classic.getSnapshot(50_000).remainingMinesEstimate).toBe(0);
  });

  it('pauses Solo timer cleanly when hidden/backgrounded and resumes without adding background time', () => {
    const s = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'pause-test-seed',
    });

    // Before first action, pausing/resuming keeps elapsed at 0.
    s.pauseTimer(500);
    s.resumeTimer(1500);
    expect(s.getElapsedMs(2000)).toBe(0);
    expect(s.isTimerPaused()).toBe(false);

    // Find a safe hidden cell to start the timer at t=1000.
    const { width, height, mines } = s.board;
    const initialCells = s.getRenderData(false).cells;
    let firstSafe: { x: number; y: number } | null = null;
    for (let y = 0; y < height && !firstSafe; y++) {
      for (let x = 0; x < width && !firstSafe; x++) {
        const idx = y * width + x;
        if (mines[idx] === 0 && initialCells[idx] === 'hidden') {
          firstSafe = { x, y };
        }
      }
    }
    expect(firstSafe).not.toBeNull();
    s.reveal(firstSafe!.x, firstSafe!.y, 1000);
    expect(s.getElapsedMs(2200)).toBe(1200);

    // Pause at t=2200 (idempotent duplicate pause ignored), stay backgrounded for 10s, resume at t=12200.
    s.pauseTimer(2200);
    s.pauseTimer(5000);
    expect(s.isTimerPaused()).toBe(true);
    expect(s.getElapsedMs(9000)).toBe(1200);

    s.resumeTimer(12200);
    s.resumeTimer(13000);
    expect(s.isTimerPaused()).toBe(false);
    expect(s.getElapsedMs(12700)).toBe(1700);

    // Solve the remaining board starting at t=12700; final time excludes the 10s paused gap.
    let t = 12700;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (mines[y * width + x] === 0 && !s.isFinished()) {
          const prevStatus = s.getSnapshot(t).status;
          s.reveal(x, y, t);
          if (prevStatus === 'PLAYING' && !s.isFinished()) {
            t += 100;
          }
        }
      }
    }
    expect(s.isFinished()).toBe(true);
    const run = s.toRunRecord(99_000);
    expect(run.won).toBe(true);
    expect(run.elapsedMs).toBeLessThan(10_000);
    expect(s.getElapsedMs(99_000)).toBe(run.elapsedMs);
  });

  it('persists offline runs, supports Discard, and syncs with cloud without reviving discarded runs', async () => {
    const store = new SoloRunStore(createMemoryStorage());
    const scope = 'u_offline_1';
    const session = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'sync-seed-1',
    });
    solveAllSafe(session, 1000);
    const run1 = session.toRunRecord(10_000);
    const run2: SoloRunRecord = { ...run1, id: 'solo_second_run', finalTimeMs: run1.finalTimeMs + 500, createdAtMs: 20_000 };

    store.saveLocalAndQueue(scope, run1);
    store.saveLocalAndQueue(scope, run2);
    expect(store.listRuns(scope).map((r) => r.id)).toEqual(['solo_second_run', run1.id]);

    // Discard run2 before syncing.
    store.discardLocalAndQueue(scope, 'solo_second_run');
    expect(store.listRuns(scope).map((r) => r.id)).toEqual([run1.id]);

    const cloud = new Map<string, SoloRunRecord>([['solo_second_run', run2]]);
    const deleted: string[] = [];
    const saved: string[] = [];

    const synced = await store.syncWithCloud(scope, {
      async fetchSoloRuns() {
        return { runs: Array.from(cloud.values()) };
      },
      async saveSoloRun(r) {
        saved.push(r.id);
        cloud.set(r.id, r);
        return r;
      },
      async deleteSoloRun(id) {
        deleted.push(id);
        cloud.delete(id);
      },
    });

    expect(deleted).toEqual(['solo_second_run']);
    expect(saved).toEqual([run1.id]);
    expect(synced.map((r) => r.id)).toEqual([run1.id]);
  });

  it('renders Personal Bests with strictly 3 columns (Date, Time, Replay) and Replay this Seed button', () => {
    const store = new SoloRunStore(createMemoryStorage());
    const session = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 16, height: 16, mines: 40 },
      seed: 'secret-seed-xyz',
    });
    solveAllSafe(session, 1000);
    const run = session.toRunRecord(Date.UTC(2026, 2, 10));
    store.saveLocalAndQueue('guest_local', run);

    const onBackToLobby = vi.fn();
    const soloCtrl = new SoloViewController(
      { getSnapshot: () => makeSnap() } as GameClient,
      store,
      onBackToLobby,
      () => {},
      () => {},
      () => true,
    );

    const menuHtml = soloCtrl.render(makeSnap());
    // Entry animation is controlled solely by main.ts navigation, never replayed on menu updates.
    expect(menuHtml).toContain('id="solo-menu-root"');
    expect(menuHtml).not.toContain('view-enter');
    expect(soloCtrl.getMountKey()).toBe('menu');

    // Top-left back bar appears before the Singleplayer header card and wires onBackToLobby.
    const backBarIdx = menuHtml.indexOf('class="submenu-top-bar"');
    const backBtnIdx = menuHtml.indexOf('id="btn-solo-back"');
    const headerIdx = menuHtml.indexOf('class="card profile-header"');
    expect(backBarIdx).toBeGreaterThan(-1);
    expect(backBtnIdx).toBeGreaterThan(backBarIdx);
    expect(headerIdx).toBeGreaterThan(backBtnIdx);

    let soloBackClick: (() => void) | null = null;
    soloCtrl.bind({
      querySelector: (sel: string) =>
        sel === '#btn-solo-back'
          ? {
              addEventListener: (ev: string, cb: () => void) => {
                if (ev === 'click') soloBackClick = cb;
              },
            }
          : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement);
    expect(soloBackClick).not.toBeNull();
    soloBackClick!();
    expect(onBackToLobby).toHaveBeenCalledTimes(1);

    const tableMatch = menuHtml.match(/<table class="table" id="solo-leaderboard-table">([\s\S]*?)<\/table>/);
    expect(tableMatch).not.toBeNull();
    const headers = Array.from(tableMatch![1]!.matchAll(/<th[^>]*>([^<]+)<\/th>/g), (m) => m[1]);
    expect(headers).toEqual(['Date', 'Time', 'Replay']);
    // Strictly no seed, clicks, mistakes, or Elo in personal leaderboard table.
    expect(tableMatch![1]).not.toContain('secret-seed-xyz');
    expect(tableMatch![1]).not.toContain('Elo');
    expect(tableMatch![1]).not.toContain('3BV');

    // Empty state on classic
    expect(filterPersonalLeaderboard([run], 'intermediate', 'classic')).toEqual([]);
    (soloCtrl as unknown as { mode: string }).mode = 'classic';
    expect(soloCtrl.getMountKey()).toBe('menu');
    const emptyMenuHtml = soloCtrl.render(makeSnap());
    expect(emptyMenuHtml).toContain('No solo runs saved yet.');

    // ReplayView shows full details (including seed) + Replay this Seed button.
    const replayCtrl = new ReplayViewController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
    );
    replayCtrl.loadLocalReplay(soloRunToStoredReplay(run, 'Solo'), {
      mode: run.mode,
      boardConfig: run.boardConfig,
      seed: run.seed,
    });
    const replayHtml = replayCtrl.render();
    // Seed is tucked inside collapsible Seed / Details drawer (hidden by default) with Copy button
    expect(replayHtml).toContain('id="btn-replay-toggle-details"');
    expect(replayHtml).toContain('Seed / Details');
    expect(replayHtml).toMatch(/id="replay-details-drawer"[^>]*hidden/);
    expect(replayHtml).toContain('secret-seed-xyz');
    expect(replayHtml).toContain('id="btn-replay-copy-seed"');
    expect(replayHtml).toContain('id="btn-replay-this-seed"');
    expect(replayHtml).toContain('Replay this Seed');
    expect(replayHtml).toContain('3BV');
    expect(replayHtml).toContain('L/R/Ch');
    // Single-game replay hides BO3/BO5 series navigation bar.
    expect(replayHtml).not.toContain('replay-series-bar');
  });

  it('exposes BO3/BO5 series round tabs and Prev/Next navigation in ReplayView while keeping single-game records clean', async () => {
    const s1 = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'bo3-r1' });
    solveAllSafe(s1, 1000);
    const s2 = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'bo3-r2' });
    solveAllSafe(s2, 1000);
    const s3 = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'bo3-r3' });
    solveAllSafe(s3, 1000);

    const r1 = { ...soloRunToStoredReplay(s1.toRunRecord(1000), 'Alice'), replayId: 'rep_1', roundNumber: 1 };
    const r2 = { ...soloRunToStoredReplay(s2.toRunRecord(2000), 'Bob'), replayId: 'rep_2', roundNumber: 2 };
    const r3 = { ...soloRunToStoredReplay(s3.toRunRecord(3000), 'Alice'), replayId: 'rep_3', roundNumber: 3 };
    const byId = new Map([
      ['rep_1', r1],
      ['rep_2', r2],
      ['rep_3', r3],
    ]);

    const fakeClient = {
      fetchReplay: async (id: string) => {
        const found = byId.get(id);
        if (!found) throw new Error('Not found');
        return found;
      },
    } as unknown as GameClient;

    const replayCtrl = new ReplayViewController(fakeClient, () => {}, () => {}, () => false);
    await replayCtrl.load('rep_2', ['rep_1', 'rep_2', 'rep_3']);
    const bo3Html = replayCtrl.render();
    expect(bo3Html).toContain('replay-series-bar');
    expect(bo3Html).toContain('Game 1');
    expect(bo3Html).toContain('Game 2');
    expect(bo3Html).toContain('Game 3');
    expect(bo3Html).toContain('Game 2 / 3');
    expect(bo3Html).toContain('id="btn-replay-prev-round"');
    expect(bo3Html).toContain('id="btn-replay-next-round"');
    expect(bo3Html).toMatch(/aria-selected="true"[^>]*data-replay-round-idx="1"/);
    // Tabs use fixed-width dot indicators rather than full winner usernames inside the active tab.
    expect(bo3Html).toContain('replay-tab-dot');
    const activeTabMatch = bo3Html.match(/<button[^>]*data-replay-round-idx="1"[^>]*>([\s\S]*?)<\/button>/);
    expect(activeTabMatch).not.toBeNull();
    expect(activeTabMatch![1]).not.toContain('Bob');
    expect(bo3Html).toContain('replay-outcome-banner');

    // Loading a single-game legacy replay hides the series switcher bar cleanly.
    await replayCtrl.load('rep_1');
    const singleHtml = replayCtrl.render();
    expect(singleHtml).not.toContain('replay-series-bar');
  });

  it('formats spectator-safe replay outcomes, Mine/DNF stats, and multi-player board focus switcher', () => {
    const s = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'outcome-seed' });
    solveAllSafe(s, 1000);
    const base = soloRunToStoredReplay(s.toRunRecord(1000), 'Alice');
    const mpReplay = {
      ...base,
      players: [
        { userId: 'u_a', username: 'Alice', isGuest: false, connected: true },
        { userId: 'u_b', username: 'Bob', isGuest: false, connected: true },
      ],
      winnerUserId: 'u_a',
      reason: 'OPPONENT_HIT_MINE' as const,
      stats: [
        { ...base.stats[0]!, userId: 'u_a', username: 'Alice', status: 'WON' as const, finalTimeMs: 24500 },
        { ...base.stats[0]!, userId: 'u_b', username: 'Bob', status: 'LOST_MINE' as const, finalTimeMs: 27950 },
      ],
    };

    expect(formatReplayOutcome(mpReplay)).toBe('Bob hit a mine');
    expect(formatReplayOutcome(mpReplay)).not.toContain('Opponent');
    expect(formatReplayStatFinal(mpReplay.stats[0]!)).toEqual({ label: '24.50s', isDnf: false });
    expect(formatReplayStatFinal(mpReplay.stats[1]!)).toEqual({ label: 'Mine', isDnf: true });
    expect(formatReplayStatFinal({ ...mpReplay.stats[1]!, status: 'FORFEITED' })).toEqual({ label: 'Forfeit', isDnf: true });
    expect(formatReplayStatFinal({ ...mpReplay.stats[1]!, status: 'ENDED', finalTimeMs: null })).toEqual({ label: 'DNF', isDnf: true });

    const replayCtrl = new ReplayViewController({} as GameClient, () => {}, () => {}, () => false);
    replayCtrl.loadLocalReplay(mpReplay);
    const mpHtml = replayCtrl.render();
    expect(mpHtml).toContain('Alice won');
    expect(mpHtml).toContain('Bob hit a mine');
    expect(mpHtml).toContain('data-replay-focus="both"');
    expect(mpHtml).toContain('data-replay-focus="0"');
    expect(mpHtml).toContain('data-replay-focus="1"');
    expect(mpHtml).toContain('replay-stats-desktop');
    expect(mpHtml).toContain('replay-stats-mobile');
    expect(mpHtml).toContain('>Mine</strong>');
  });

  it('persists active solo runs locally with pause/resume, clears on finish/new game, and drops corrupted storage safely', () => {
    const storage = createMemoryStorage();
    const store = new SoloRunStore(storage);

    // Unstarted (awaiting first click) session returns null snapshot.
    const blank = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
    });
    expect(blank.toActiveSnapshot(1000)).toBeNull();

    // Start a run via explicit seed, flag one mine cell at t=5200, pause at t=43500.
    const s = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'persist-seed-42',
    });
    const mineIdx = s.mines[0]!;
    const fx = mineIdx % 9;
    const fy = Math.floor(mineIdx / 9);
    expect(s.toggleFlag(fx, fy, 5200).changed).toBe(true);
    s.reveal(s.board.startCell.x, s.board.startCell.y, 1000);
    s.pauseTimer(43_500);

    const saved = s.toActiveSnapshot(99_000, 123_456);
    expect(saved).not.toBeNull();
    expect(saved!.elapsedMs).toBe(38_300);
    expect(saved!.timerStarted).toBe(true);
    expect(saved!.flagged).toContain(mineIdx);
    expect(formatSavedRunClock(42_500)).toBe('0:42');
    expect(formatSavedRunClock(125_000)).toBe('2:05');

    store.saveActiveRun(saved!);
    expect(storage.getItem(ACTIVE_SOLO_RUN_STORAGE_KEY)).not.toBeNull();

    const loaded = store.loadActiveRun();
    expect(loaded).toEqual(saved);

    // Restoring keeps timer paused at exact saved elapsedMs until resumed.
    const restored = SoloGameSession.fromActiveSnapshot(loaded!, 200_000);
    expect(restored.isTimerPaused()).toBe(true);
    expect(restored.getElapsedMs(250_000)).toBe(38_300);
    expect(restored.getRenderData(false, 250_000).cells[mineIdx]).toBe('flagged');

    restored.resumeTimer(260_000);
    expect(restored.isTimerPaused()).toBe(false);
    expect(restored.getElapsedMs(261_500)).toBe(39_800);

    // Finishing returns null snapshot.
    solveAllSafe(restored, 262_000);
    expect(restored.isFinished()).toBe(true);
    expect(restored.toActiveSnapshot(265_000)).toBeNull();

    // Corrupted JSON, outdated schema, and invalid indices are safely cleared.
    storage.setItem(ACTIVE_SOLO_RUN_STORAGE_KEY, '{not-json');
    expect(store.loadActiveRun()).toBeNull();
    expect(storage.getItem(ACTIVE_SOLO_RUN_STORAGE_KEY)).toBeNull();

    storage.setItem(ACTIVE_SOLO_RUN_STORAGE_KEY, JSON.stringify({ ...saved!, version: 99 }));
    expect(store.loadActiveRun()).toBeNull();
    expect(storage.getItem(ACTIVE_SOLO_RUN_STORAGE_KEY)).toBeNull();

    storage.setItem(ACTIVE_SOLO_RUN_STORAGE_KEY, JSON.stringify({ ...saved!, mines: [999] }));
    expect(store.loadActiveRun()).toBeNull();
    expect(storage.getItem(ACTIVE_SOLO_RUN_STORAGE_KEY)).toBeNull();

    // SoloViewController pauses & saves on destroy()/openMenu(), renders Resume + New Game, and clears on startRun().
    store.saveActiveRun(saved!);
    const soloCtrl = new SoloViewController(
      { getSnapshot: () => makeSnap() } as GameClient,
      store,
      () => {},
      () => {},
      () => {},
      () => false,
    );
    const menuHtml = soloCtrl.render(makeSnap());
    expect(menuHtml).toContain('id="btn-solo-resume"');
    expect(menuHtml).toContain('Resume · 0:38');
    expect(menuHtml).toContain('id="btn-solo-play"');
    expect(menuHtml).toContain('>New Game</button>');

    soloCtrl.resumeSavedRun();
    expect(soloCtrl.isPlaying()).toBe(true);
    soloCtrl.destroy();
    expect(store.loadActiveRun()?.runId).toBe(saved!.runId);

    soloCtrl.startRun({ mode: 'classic', boardConfig: { width: 9, height: 9, mines: 10 } });
    expect(store.loadActiveRun()).toBeNull();
  });

  it('renders Replay boards as strictly non-interactive fixed views inside .replay-board-stage', () => {
    const s = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'readonly-replay-seed',
    });
    solveAllSafe(s, 1000);
    const soloReplay = soloRunToStoredReplay(s.toRunRecord(1000), 'Alice');
    const replayCtrl = new ReplayViewController({} as GameClient, () => {}, () => {}, () => false);
    replayCtrl.loadLocalReplay(soloReplay);

    const soloHtml = replayCtrl.render();
    expect(soloHtml).toContain('class="replay-board-stage"');
    expect(soloHtml).not.toContain('class="board-stage"');
    expect(soloHtml).toContain('replay-boards is-single-focus');

    const mpReplay = {
      ...soloReplay,
      players: [
        { userId: 'u_a', username: 'Alice', isGuest: false, connected: true },
        { userId: 'u_b', username: 'Bob', isGuest: false, connected: true },
      ],
      stats: [
        { ...soloReplay.stats[0]!, userId: 'u_a', username: 'Alice' },
        { ...soloReplay.stats[0]!, userId: 'u_b', username: 'Bob' },
      ],
    };
    replayCtrl.loadLocalReplay(mpReplay);
    const mpHtml = replayCtrl.render();
    expect(mpHtml).toContain('class="replay-board-stage"');
    expect(mpHtml).not.toContain('class="board-stage"');
    expect(mpHtml).not.toContain('replay-boards is-single-focus');

    const noop = () => {};
    const addedClasses: string[] = [];
    let canvasListenerCalls = 0;
    let parentListenerCalls = 0;
    const style = {
      width: '300px',
      height: '300px',
      cursor: 'pointer',
      pointerEvents: '',
      touchAction: '',
    };
    const fakeCtx = new Proxy(
      {
        measureText: () => ({ width: 10 }),
        createLinearGradient: () => ({ addColorStop: noop }),
      },
      {
        get(target, prop) {
          if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
          return noop;
        },
        set() {
          return true;
        },
      },
    );
    const fakeParent = {
      clientWidth: 360,
      clientHeight: 360,
      addEventListener: () => {
        parentListenerCalls++;
      },
      removeEventListener: noop,
    };
    const fakeCanvas = {
      width: 300,
      height: 300,
      style,
      parentElement: fakeParent,
      classList: {
        add: (cls: string) => addedClasses.push(cls),
        remove: noop,
        toggle: () => false,
      },
      addEventListener: () => {
        canvasListenerCalls++;
      },
      removeEventListener: noop,
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement;

    const renderer = new BoardRenderer(fakeCanvas, {
      interactive: false,
      maxWidthPx: 540,
      maxHeightPx: 420,
      callbacks: { isAnimationsEnabled: () => false },
    });
    expect(addedClasses).toContain('board-canvas');
    expect(addedClasses).toContain('is-readonly');
    expect(style.cursor).toBe('default');
    expect(style.pointerEvents).toBe('none');
    expect(style.touchAction).toBe('pan-y');
    expect(canvasListenerCalls).toBe(0);
    expect(parentListenerCalls).toBe(0);

    renderer.setZoom(2);
    expect(renderer.getZoom()).toBe(1);
    renderer.destroy();
  });

  it('preloads all BO3/BO5 series rounds in parallel, populates winner dots immediately, and renders Inspect controls', async () => {
    const s1 = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'preload-r1' });
    solveAllSafe(s1, 1000);
    const s2 = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'preload-r2' });
    solveAllSafe(s2, 1000);
    const s3 = new SoloGameSession({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, seed: 'preload-r3' });
    solveAllSafe(s3, 1000);

    const makeRound = (base: ReturnType<typeof soloRunToStoredReplay>, id: string, roundNumber: number, winnerUserId: string | null) => ({
      ...base,
      replayId: id,
      roundNumber,
      players: [
        { userId: 'u_a', username: 'Alice', isGuest: false, connected: true },
        { userId: 'u_b', username: 'Bob', isGuest: false, connected: true },
      ],
      winnerUserId,
    });

    const r1 = makeRound(soloRunToStoredReplay(s1.toRunRecord(1000), 'Alice'), 'pre_1', 1, 'u_a');
    const r2 = makeRound(soloRunToStoredReplay(s2.toRunRecord(2000), 'Bob'), 'pre_2', 2, 'u_b');
    const r3 = makeRound(soloRunToStoredReplay(s3.toRunRecord(3000), 'Alice'), 'pre_3', 3, null);
    const byId = new Map([
      ['pre_1', r1],
      ['pre_2', r2],
      ['pre_3', r3],
    ]);

    const fetchCalls: string[] = [];
    const fakeClient = {
      fetchReplay: async (id: string) => {
        fetchCalls.push(id);
        await Promise.resolve();
        const found = byId.get(id);
        if (!found) throw new Error('Not found');
        return found;
      },
    } as unknown as GameClient;

    const replayCtrl = new ReplayViewController(fakeClient, () => {}, () => {}, () => false);
    await replayCtrl.load('pre_1', ['pre_1', 'pre_2', 'pre_3']);
    // Wait a microtask tick for parallel background round prefetches to settle into cache.
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchCalls.sort()).toEqual(['pre_1', 'pre_2', 'pre_3']);

    const html = replayCtrl.render();
    expect(html).not.toContain('replay-tab-dot is-unknown');
    expect(html).toContain('replay-tab-dot is-win');
    expect(html).toContain('replay-tab-dot is-loss');
    expect(html).toContain('replay-tab-dot is-draw');
    expect(html).toContain('data-replay-inspect="0"');
    expect(html).toContain('data-replay-inspect="1"');
    expect(html).toContain('id="replay-inspect-overlay"');
    expect(html).toContain('class="replay-board-stage"');

    expect(resolveSeriesTabDot(r1, 0, 'u_a').dotCls).toBe('is-win');
    expect(resolveSeriesTabDot(r2, 1, 'u_a').dotCls).toBe('is-loss');
    expect(resolveSeriesTabDot(r3, 2, 'u_a').dotCls).toBe('is-draw');
    expect(resolveSeriesTabDot(undefined, 2, 'u_a').dotCls).toBe('is-unknown');

    // Switching to cached rounds does not trigger extra fetches.
    const callsBeforeSwitch = fetchCalls.length;
    await replayCtrl.load('pre_2', ['pre_1', 'pre_2', 'pre_3']);
    await replayCtrl.load('pre_3', ['pre_1', 'pre_2', 'pre_3']);
    expect(fetchCalls.length).toBe(callsBeforeSwitch);
    replayCtrl.destroy();
  });

  it('supports camera-only inspect mode with grab cursor, zoom, and left-drag pan without cell actions', () => {
    const noop = () => {};
    const canvasListeners = new Map<string, Array<(ev: unknown) => void>>();
    const vpListeners = new Map<string, Array<(ev: unknown) => void>>();
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const addListener = (map: Map<string, Array<(ev: unknown) => void>>) => (name: string, fn: (ev: unknown) => void) => {
      const list = map.get(name) ?? [];
      list.push(fn);
      map.set(name, list);
    };
    const removeListener = (map: Map<string, Array<(ev: unknown) => void>>) => (name: string, fn: (ev: unknown) => void) => {
      const list = map.get(name);
      if (!list) return;
      map.set(name, list.filter((f) => f !== fn));
    };
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      devicePixelRatio: 1,
      innerWidth: 1024,
      innerHeight: 768,
      addEventListener: addListener(winListeners),
      removeEventListener: removeListener(winListeners),
    };

    try {
      const style = { width: '360px', height: '360px', cursor: '', transform: '', transformOrigin: '' };
      const vpStyle = { cursor: '', height: '' };
      const fakeCtx = new Proxy(
        {
          measureText: () => ({ width: 10 }),
          createLinearGradient: () => ({ addColorStop: noop }),
        },
        {
          get(target, prop) {
            if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
            return noop;
          },
          set() {
            return true;
          },
        },
      );
      const fakeViewport = {
        clientWidth: 320,
        clientHeight: 240,
        style: vpStyle,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 240 }),
        addEventListener: addListener(vpListeners),
        removeEventListener: removeListener(vpListeners),
      };
      const fakeCanvas = {
        width: 360,
        height: 360,
        style,
        parentElement: fakeViewport,
        classList: { add: noop, remove: noop, toggle: () => false },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 360 }),
        addEventListener: addListener(canvasListeners),
        removeEventListener: removeListener(canvasListeners),
        getContext: () => fakeCtx,
      } as unknown as HTMLCanvasElement;

      let actionCount = 0;
      const renderer = new BoardRenderer(fakeCanvas, {
        interactive: true,
        desktopCameraControls: true,
        panOnLeftDrag: true,
        maxWidthPx: 720,
        maxHeightPx: 480,
        callbacks: {
          isInputEnabled: () => false,
          isAnimationsEnabled: () => false,
          onReveal: () => { actionCount++; },
          onFlag: () => { actionCount++; },
          onChord: () => { actionCount++; },
        },
      });

      const cells = Array.from({ length: 16 * 16 }, () => 'hidden' as const);
      const values = new Int8Array(16 * 16).fill(-1);
      renderer.render({ boardKey: 'inspect:1', width: 16, height: 16, cells, values });
      expect(style.cursor).toBe('grab');

      renderer.setZoom(2);
      expect(renderer.getZoom()).toBe(2);
      const getCam = () => (renderer as unknown as { camera: { panX: number; panY: number } }).camera;
      const camBeforeDrag = { ...getCam() };

      for (const fn of canvasListeners.get('mousedown') ?? []) {
        fn({ button: 0, clientX: 100, clientY: 100, preventDefault: noop });
      }
      for (const fn of vpListeners.get('mousedown') ?? []) {
        fn({ button: 0, clientX: 100, clientY: 100, preventDefault: noop });
      }
      expect(style.cursor).toBe('grabbing');

      for (const fn of winListeners.get('mousemove') ?? []) {
        fn({ buttons: 1, clientX: 160, clientY: 140 });
      }
      expect(style.transform).toBe('');
      expect(getCam().panX).not.toBe(camBeforeDrag.panX);
      expect(getCam().panY).not.toBe(camBeforeDrag.panY);

      for (const fn of winListeners.get('mouseup') ?? []) {
        fn({ button: 0, clientX: 160, clientY: 140 });
      }
      expect(style.cursor).toBe('grab');
      expect(actionCount).toBe(0);

      renderer.destroy();
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('toggles inline discard confirmation on New Game with a saved Solo run and starts directly when none exists', () => {
    const storage = createMemoryStorage();
    const store = new SoloRunStore(storage);
    const savedRun = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'discard-confirm-seed',
    });
    savedRun.reveal(savedRun.board.startCell.x, savedRun.board.startCell.y, 1000);
    savedRun.pauseTimer(8000);
    const snapshot = savedRun.toActiveSnapshot(9000, 10000);
    expect(snapshot).not.toBeNull();
    store.saveActiveRun(snapshot!);

    const makeFakeRoot = () => {
      const listeners = new Map<string, Array<(ev: unknown) => void>>();
      const confirmEl = { hidden: true };
      const elements = new Map<string, unknown>([
        ['#solo-discard-confirm', confirmEl],
      ]);
      const makeBtn = (id: string, dataset: Record<string, string> = {}) => {
        const el = {
          dataset,
          classList: { toggle: () => {} },
          addEventListener: (name: string, fn: (ev: unknown) => void) => {
            const key = `${id}:${name}`;
            const list = listeners.get(key) ?? [];
            list.push(fn);
            listeners.set(key, list);
          },
        };
        elements.set(id, el);
        return el;
      };
      const classicBtn = makeBtn('[data-solo-mode=classic]', { soloMode: 'classic' });
      const expertBtn = makeBtn('[data-solo-preset=expert]', { soloPreset: 'expert' });
      makeBtn('#btn-solo-resume');
      makeBtn('#btn-solo-play');
      makeBtn('#btn-solo-cancel-discard');
      makeBtn('#btn-solo-confirm-new');

      const root = {
        querySelector: (sel: string) => elements.get(sel) ?? null,
        querySelectorAll: (sel: string) => {
          if (sel === '[data-solo-preset]') return [expertBtn];
          if (sel === '[data-solo-mode]') return [classicBtn];
          return [];
        },
      } as unknown as HTMLElement;

      const click = (id: string) => {
        for (const fn of listeners.get(`${id}:click`) ?? []) {
          fn({});
        }
      };

      return { root, confirmEl, click };
    };

    const soloWithSaved = new SoloViewController(
      { getSnapshot: () => makeSnap() } as GameClient,
      store,
      () => {},
      () => {},
      () => {},
      () => false,
    );
    const htmlWithSaved = soloWithSaved.render(makeSnap());
    expect(htmlWithSaved).toContain('id="solo-discard-confirm" hidden');
    expect(htmlWithSaved).toContain('id="btn-solo-cancel-discard"');
    expect(htmlWithSaved).toContain('id="btn-solo-confirm-new"');

    const r1 = makeFakeRoot();
    soloWithSaved.bind(r1.root);
    // Pick Expert + Classic before discarding.
    r1.click('[data-solo-preset=expert]');
    r1.click('[data-solo-mode=classic]');
    // Clicking New Game shows inline discard confirmation without starting yet.
    r1.click('#btn-solo-play');
    expect(r1.confirmEl.hidden).toBe(false);
    expect(soloWithSaved.isPlaying()).toBe(false);
    expect(store.loadActiveRun()?.runId).toBe(snapshot!.runId);

    // Clicking Cancel hides confirmation and keeps saved run intact.
    r1.click('#btn-solo-cancel-discard');
    expect(r1.confirmEl.hidden).toBe(true);
    expect(store.loadActiveRun()?.runId).toBe(snapshot!.runId);

    // Clicking New Game -> Discard & Start clears saved run and starts fresh with selected mode/preset.
    r1.click('#btn-solo-play');
    expect(r1.confirmEl.hidden).toBe(false);
    r1.click('#btn-solo-confirm-new');
    expect(soloWithSaved.isPlaying()).toBe(true);
    expect(store.loadActiveRun()).toBeNull();
    const started = (soloWithSaved as unknown as { session: SoloGameSession }).session;
    expect(started.mode).toBe('classic');
    expect(started.boardConfig).toEqual({ width: 30, height: 16, mines: 99 });

    // Without a saved run, clicking New Game starts immediately.
    const emptyStore = new SoloRunStore(createMemoryStorage());
    const soloFresh = new SoloViewController(
      { getSnapshot: () => makeSnap() } as GameClient,
      emptyStore,
      () => {},
      () => {},
      () => {},
      () => false,
    );
    const freshHtml = soloFresh.render(makeSnap());
    expect(freshHtml).not.toContain('id="solo-discard-confirm"');
    const r2 = makeFakeRoot();
    soloFresh.bind(r2.root);
    r2.click('#btn-solo-play');
    expect(soloFresh.isPlaying()).toBe(true);
  });

  it('omits Mistakes from Replay meta text in No-Guess mode and includes it in Classic mode', () => {
    const ngSession = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'ng-meta-seed',
    });
    solveAllSafe(ngSession, 1000);
    const ngReplay = soloRunToStoredReplay(ngSession.toRunRecord(1000), 'Alice');

    const clSession = new SoloGameSession({
      mode: 'classic',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'cl-meta-seed',
    });
    solveAllSafe(clSession, 1000);
    const clReplay = soloRunToStoredReplay(clSession.toRunRecord(1000), 'Alice');

    const ctrl = new ReplayViewController({} as GameClient, () => {}, () => {}, () => false);
    const buildFrame = (ctrl as unknown as {
      buildPlayerFrame: (userId: string) => { metaText: string };
    }).buildPlayerFrame.bind(ctrl);

    ctrl.loadLocalReplay(ngReplay);
    const ngMeta = buildFrame(ngReplay.players[0]!.userId).metaText;
    expect(ngMeta).not.toContain('Mistakes');

    ctrl.loadLocalReplay(clReplay);
    const clMeta = buildFrame(clReplay.players[0]!.userId).metaText;
    expect(clMeta).toContain('Mistakes');
  });

  it('persists last-used lobby and solo selections (including custom dimensions) in localStorage and pending sync', () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mem = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mem.set(k, v);
        },
        removeItem: (k: string) => {
          mem.delete(k);
        },
      },
    };
    try {
      expect(loadLobbyMode()).toBe('no_guess');
      expect(loadLobbyRanked()).toBeNull();
      saveLobbyMode('classic');
      saveLobbyRanked(false);
      expect(loadLobbyMode()).toBe('classic');
      expect(loadLobbyRanked()).toBe(false);

      expect(loadSoloSelectionPrefs()).toEqual({
        mode: 'no_guess',
        preset: 'intermediate',
        customWidth: 16,
        customHeight: 16,
        customMines: 40,
      });
      saveSoloSelectionPrefs({
        mode: 'classic',
        preset: 'custom',
        customWidth: 25,
        customHeight: 15,
        customMines: 66,
      });
      expect(loadSoloSelectionPrefs()).toEqual({
        mode: 'classic',
        preset: 'custom',
        customWidth: 25,
        customHeight: 15,
        customMines: 66,
      });

      // Hydrating a fresh SoloViewController reads saved selections immediately on mount.
      const fakeClient = { getSnapshot: makeSnap } as unknown as GameClient;
      const solo = new SoloViewController(
        fakeClient,
        new SoloRunStore(createMemoryStorage()),
        () => {},
        () => {},
        () => {},
        () => false,
      );
      const html = solo.render(makeSnap());
      expect(html).toContain('value="25"');
      expect(html).toContain('value="15"');
      expect(html).toContain('value="66"');
      solo.destroy();

      // Pending offline sync retains valid selection fields and strips invalid ones.
      savePendingSettingsSync({
        lastLobbyMode: 'classic',
        lastLobbyRanked: true,
        lastSoloMode: 'classic',
        lastSoloPreset: 'custom',
        lastSoloCustomWidth: 25,
        lastSoloCustomHeight: 15,
        lastSoloCustomMines: 66,
      });
      expect(loadPendingSettingsSync()).toEqual({
        lastLobbyMode: 'classic',
        lastLobbyRanked: true,
        lastSoloMode: 'classic',
        lastSoloPreset: 'custom',
        lastSoloCustomWidth: 25,
        lastSoloCustomHeight: 15,
        lastSoloCustomMines: 66,
      });
      clearPendingSettingsSync();
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });
});
