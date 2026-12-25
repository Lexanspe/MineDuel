import { describe, expect, it } from 'vitest';
import { createMemoryStorage, type ClientSnapshot, type GameClient } from '@minesweeper/client-sdk';
import { replayPlayerAtOffset } from '@minesweeper/core';
import type { SoloRunRecord } from '@minesweeper/protocol';
import { SoloGameSession, soloRunToStoredReplay } from '../../apps/web/src/solo/soloEngine';
import { filterPersonalLeaderboard, SoloRunStore } from '../../apps/web/src/solo/soloStorage';
import { ReplayViewController } from '../../apps/web/src/views/replayView';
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

  it('plays locally with Classic linear penalties, winning replay reconstruction, and No-Guess sudden death', () => {
    // Classic win with 1 mine mistake (+5s penalty)
    const classic = new SoloGameSession({
      mode: 'classic',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'cl-win-1',
    });
    const firstMine = classic.mines[0]!;
    classic.reveal(firstMine % 9, Math.floor(firstMine / 9), 1000);
    expect(classic.isFinished()).toBe(false);
    expect(classic.getSnapshot(1500).mistakeCount).toBe(1);
    expect(classic.getSnapshot(1500).penaltyMs).toBe(5000);

    solveAllSafe(classic, 1500);
    expect(classic.isFinished()).toBe(true);
    const run = classic.toRunRecord(50_000);
    expect(run.won).toBe(true);
    expect(run.penaltyMs).toBe(5000);
    expect(run.finalTimeMs).toBe(run.elapsedMs + 5000);

    const replay = soloRunToStoredReplay(run, 'SoloTester');
    const finalReplaySnap = replayPlayerAtOffset(classic.board, replay, 'solo', run.finalTimeMs + 1000);
    expect(finalReplaySnap.state.status).toBe('FINISHED');
    expect(finalReplaySnap.state.penaltyMs).toBe(5000);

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

    const soloCtrl = new SoloViewController(
      { getSnapshot: () => makeSnap() } as GameClient,
      store,
      () => {},
      () => {},
      () => {},
      () => true,
    );

    const menuHtml = soloCtrl.render(makeSnap());
    // Entry animation is controlled solely by main.ts navigation, never replayed on menu updates.
    expect(menuHtml).toContain('id="solo-menu-root"');
    expect(menuHtml).not.toContain('view-enter');
    expect(soloCtrl.getMountKey()).toBe('menu');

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
    expect(replayHtml).toContain('Seed: secret-seed-xyz');
    expect(replayHtml).toContain('id="btn-replay-this-seed"');
    expect(replayHtml).toContain('Replay this Seed');
    expect(replayHtml).toContain('3BV');
    expect(replayHtml).toContain('L/R/Ch');
  });
});
