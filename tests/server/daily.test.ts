import { describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getUtcDateString } from '@minesweeper/core';
import type {
  AuthResponse,
  DailyBulkVisibilityResponse,
  DailyDefaultVisibilityResponse,
  DailyHistoryResponse,
  DailyOverviewResponse,
  DailyShareResponse,
  DailyStartResponse,
  DailySubmitResponse,
  DailyVisibilityResponse,
  ProfileResponse,
  ReplayMove,
  StoredReplay,
} from '@minesweeper/protocol';
import { createGameServer } from '../../apps/server/src/server';
import { FileStorage } from '../../apps/server/src/storage/fileStorage';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';

function buildWinningMoves(started: DailyStartResponse, durationMs = 20_000): ReplayMove[] {
  const { width, height } = started.boardConfig;
  const mineSet = new Set(started.mines);
  const moves: ReplayMove[] = [];
  const totalSafe = width * height - started.mines.length;
  let step = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mineSet.has(idx)) continue;
      if (x === started.startCell.x && y === started.startCell.y) continue;
      step++;
      moves.push({
        userId: 'client',
        offsetMs: Math.max(1, Math.round((step / totalSafe) * durationMs)),
        type: 'reveal',
        x,
        y,
      });
    }
  }
  return moves;
}

function buildMineHitMove(started: DailyStartResponse, offsetMs = 3000): ReplayMove[] {
  const { width } = started.boardConfig;
  const firstMine = started.mines[0]!;
  return [
    {
      userId: 'client',
      offsetMs,
      type: 'reveal',
      x: firstMine % width,
      y: Math.floor(firstMine / width),
    },
  ];
}

async function registerUser(baseUrl: string, username: string, password = 'password123'): Promise<AuthResponse> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as AuthResponse;
}

describe('Daily server API, single attempt, privacy & streaks', () => {
  it('enforces single ranked attempt, public by default, leaderboard hiding when private, unlimited retries, and independent retry visibility', async () => {
    let nowMs = Date.UTC(2026, 11, 28, 10, 0, 0);
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage: new InMemoryStorage(),
      dailySeedSalt: 'test-daily-salt',
      clockNowMs: () => nowMs,
    });

    try {
      const alice = await registerUser(server.url, 'AliceDaily');
      const bob = await registerUser(server.url, 'BobDaily');
      const carol = await registerUser(server.url, 'CarolDaily');

      // Overview never leaks mines or seed
      const rawOverviewRes = await fetch(`${server.url}/api/daily`);
      expect(rawOverviewRes.status).toBe(200);
      const rawOverview = (await rawOverviewRes.json()) as Record<string, unknown>;
      expect(rawOverview.date).toBe('2026-12-28');
      expect(rawOverview.todayUtc).toBe('2026-12-28');
      expect(rawOverview.mines).toBeUndefined();
      expect(rawOverview.seed).toBeUndefined();

      // Alice solves in 25s (public by default)
      const aliceStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${alice.token}` },
        })
      ).json()) as DailyStartResponse;
      expect(aliceStart.isPractice).toBe(false);

      const aliceSubmit = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({
            date: aliceStart.date,
            moves: buildWinningMoves(aliceStart, 25_000),
            elapsedMs: 25_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(aliceSubmit.isPractice).toBe(false);
      expect(aliceSubmit.status).toBe('SOLVED');
      expect(aliceSubmit.isReplayPublic).toBe(true);
      expect(aliceSubmit.attempt.isReplayPublic).toBe(true);
      expect(aliceSubmit.timeMs).toBe(25_000);
      expect(aliceSubmit.myRank).toBe(1);
      expect(aliceSubmit.streaks.boardStreak).toBe(1);
      expect(aliceSubmit.streaks.loginStreak).toBe(1);

      // Default public replay is immediately viewable and listed on leaderboard
      const ownerReplayRes = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      });
      expect(ownerReplayRes.status).toBe(200);
      const ownerReplay = (await ownerReplayRes.json()) as StoredReplay;
      expect(ownerReplay.isDaily).toBe(true);
      expect(ownerReplay.isDailyRetry).toBeUndefined();
      expect(ownerReplay.isPublic).toBe(true);
      expect((await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`)).status).toBe(200);
      expect(
        (
          await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`, {
            headers: { Authorization: `Bearer ${bob.token}` },
          })
        ).status,
      ).toBe(200);

      // Second (faster) attempt is an unranked retry with its own shareable replay
      const alicePracticeStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${alice.token}` },
        })
      ).json()) as DailyStartResponse;
      expect(alicePracticeStart.isPractice).toBe(true);

      const alicePractice = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({
            date: alicePracticeStart.date,
            moves: buildWinningMoves(alicePracticeStart, 12_000),
            elapsedMs: 12_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(alicePractice.isPractice).toBe(true);
      expect(alicePractice.replayId).not.toBe(aliceSubmit.replayId);
      expect(alicePractice.attempt.timeMs).toBe(25_000);
      expect(alicePractice.attempt.retryReplayIds).toContain(alicePractice.replayId);
      expect(alicePractice.streaks.boardStreak).toBe(1);
      expect(alicePractice.streaks.totalDailySolved).toBe(1);

      const retryReplayRes = await fetch(`${server.url}/api/replays/${alicePractice.replayId}`);
      expect(retryReplayRes.status).toBe(200);
      const retryReplay = (await retryReplayRes.json()) as StoredReplay;
      expect(retryReplay.isDaily).toBe(true);
      expect(retryReplay.isDailyRetry).toBe(true);
      expect(retryReplay.isPublic).toBe(true);

      // Toggling retry replay visibility does NOT affect ranked first attempt or leaderboard
      const hideRetry = await fetch(`${server.url}/api/daily/visibility`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ replayId: alicePractice.replayId, isPublic: false }),
      });
      expect(hideRetry.status).toBe(200);
      expect(((await hideRetry.json()) as DailyVisibilityResponse).isReplayPublic).toBe(false);
      expect((await fetch(`${server.url}/api/replays/${alicePractice.replayId}`)).status).toBe(403);
      expect((await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`)).status).toBe(200);
      const ovAfterRetryHide = (await (
        await fetch(`${server.url}/api/daily`, {
          headers: { Authorization: `Bearer ${alice.token}` },
        })
      ).json()) as DailyOverviewResponse;
      expect(ovAfterRetryHide.myRank).toBe(1);
      expect(ovAfterRetryHide.myAttempt?.isReplayPublic).toBe(true);
      expect(ovAfterRetryHide.leaderboard.map((e) => e.username)).toEqual(['AliceDaily']);

      // Non-owner cannot change Alice's visibility or share her replay
      const bobVisAttempt = await fetch(`${server.url}/api/daily/visibility`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bob.token}`,
        },
        body: JSON.stringify({ replayId: aliceSubmit.replayId, isPublic: false }),
      });
      expect(bobVisAttempt.status).toBe(403);

      const bobShareAttempt = await fetch(`${server.url}/api/daily/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bob.token}`,
        },
        body: JSON.stringify({ replayId: aliceSubmit.replayId }),
      });
      expect(bobShareAttempt.status).toBe(403);

      // Alice sets her ranked play to Private -> hidden from leaderboard and 403 REPLAY_PRIVATE for non-owners
      const hideRes = await fetch(`${server.url}/api/daily/visibility`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ date: aliceStart.date, isPublic: false }),
      });
      expect(hideRes.status).toBe(200);
      expect(((await hideRes.json()) as DailyVisibilityResponse).isReplayPublic).toBe(false);

      const anonBlocked = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`);
      expect(anonBlocked.status).toBe(403);
      expect(((await anonBlocked.json()) as { code: string }).code).toBe('REPLAY_PRIVATE');
      const bobBlocked = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`, {
        headers: { Authorization: `Bearer ${bob.token}` },
      });
      expect(bobBlocked.status).toBe(403);
      expect(
        (
          await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`, {
            headers: { Authorization: `Bearer ${alice.token}` },
          })
        ).status,
      ).toBe(200);

      const alicePrivateOv = (await (
        await fetch(`${server.url}/api/daily`, {
          headers: { Authorization: `Bearer ${alice.token}` },
        })
      ).json()) as DailyOverviewResponse;
      expect(alicePrivateOv.myRank).toBeNull();
      expect(alicePrivateOv.leaderboard).toEqual([]);

      // Alice shares her replay -> marks it public and restores it to leaderboard
      const shareRes = (await (
        await fetch(`${server.url}/api/daily/share`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ date: aliceStart.date }),
        })
      ).json()) as DailyShareResponse;
      expect(shareRes.isReplayPublic).toBe(true);
      expect(shareRes.sharePath).toBe(`/replay/${aliceSubmit.replayId}`);

      expect((await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`)).status).toBe(200);
      const bobOverviewAfter = (await (
        await fetch(`${server.url}/api/daily`, {
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).json()) as DailyOverviewResponse;
      expect(bobOverviewAfter.leaderboard[0]?.username).toBe('AliceDaily');
      expect(bobOverviewAfter.leaderboard[0]?.replayId).toBe(aliceSubmit.replayId);
      expect(bobOverviewAfter.leaderboard[0]?.isReplayPublic).toBe(true);

      // Bob hits a mine -> DNF, login streak 1, board streak 0; retry solve sets retrySolved without overwriting DNF
      const bobStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).json()) as DailyStartResponse;
      const bobDnf = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bob.token}`,
          },
          body: JSON.stringify({
            date: bobStart.date,
            moves: buildMineHitMove(bobStart),
            elapsedMs: 3000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(bobDnf.status).toBe('DNF');
      expect(bobDnf.timeMs).toBeNull();
      expect(bobDnf.streaks.boardStreak).toBe(0);
      expect(bobDnf.streaks.loginStreak).toBe(1);

      const bobPracticeSolve = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bob.token}`,
          },
          body: JSON.stringify({
            date: bobStart.date,
            moves: buildWinningMoves(bobStart, 10_000),
            elapsedMs: 10_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(bobPracticeSolve.isPractice).toBe(true);
      expect(bobPracticeSolve.replayId).not.toBe(bobDnf.replayId);
      expect(bobPracticeSolve.attempt.status).toBe('DNF');
      expect(bobPracticeSolve.attempt.retrySolved).toBe(true);
      expect(bobPracticeSolve.streaks.boardStreak).toBe(0);

      // Carol solves faster (18s) -> ranks #1 ahead of Alice (25s); Bob DNF excluded
      const carolStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${carol.token}` },
        })
      ).json()) as DailyStartResponse;
      await fetch(`${server.url}/api/daily/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${carol.token}`,
        },
        body: JSON.stringify({
          date: carolStart.date,
          moves: buildWinningMoves(carolStart, 18_000),
          elapsedMs: 18_000,
        }),
      });

      const finalOverview = (await (await fetch(`${server.url}/api/daily`)).json()) as DailyOverviewResponse;
      expect(finalOverview.leaderboard.map((e) => e.username)).toEqual(['CarolDaily', 'AliceDaily']);
      expect(finalOverview.leaderboard.map((e) => e.rank)).toEqual([1, 2]);
    } finally {
      await server.close();
    }
  });

  it('tracks Daily Board Streak and Daily Login Streak independently across UTC days and exposes them on profile', async () => {
    let nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage: new InMemoryStorage(),
      dailySeedSalt: 'streak-salt',
      clockNowMs: () => nowMs,
    });

    try {
      const user = await registerUser(server.url, 'StreakHero');

      // Day 1: Solo activity only -> loginStreak 1, boardStreak 0
      const act1 = await fetch(`${server.url}/api/daily/activity`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}` },
      });
      expect(act1.status).toBe(200);
      const ov1 = (await (
        await fetch(`${server.url}/api/daily`, {
          headers: { Authorization: `Bearer ${user.token}` },
        })
      ).json()) as DailyOverviewResponse;
      expect(ov1.streaks?.loginStreak).toBe(1);
      expect(ov1.streaks?.boardStreak).toBe(0);

      // Day 2: Solve Daily -> loginStreak 2, boardStreak 1
      nowMs = Date.UTC(2026, 11, 21, 12, 0, 0);
      const s2 = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${user.token}` },
        })
      ).json()) as DailyStartResponse;
      const sub2 = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({
            date: s2.date,
            moves: buildWinningMoves(s2, 30_000),
            elapsedMs: 30_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(sub2.streaks.loginStreak).toBe(2);
      expect(sub2.streaks.boardStreak).toBe(1);

      // Day 3: Solve Daily -> loginStreak 3, boardStreak 2
      nowMs = Date.UTC(2026, 11, 22, 12, 0, 0);
      const s3 = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${user.token}` },
        })
      ).json()) as DailyStartResponse;
      const sub3 = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({
            date: s3.date,
            moves: buildWinningMoves(s3, 21_000),
            elapsedMs: 21_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(sub3.streaks.loginStreak).toBe(3);
      expect(sub3.streaks.boardStreak).toBe(2);
      expect(sub3.streaks.bestDailyTimeMs).toBe(21_000);
      expect(sub3.streaks.totalDailySolved).toBe(2);

      // Day 5 (missed Day 4): effective streaks decay to 0 while max streaks remain
      nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
      const profileRes = (await (
        await fetch(`${server.url}/api/profile/StreakHero`)
      ).json()) as ProfileResponse;
      expect(profileRes.dailyStreaks?.boardStreak).toBe(0);
      expect(profileRes.dailyStreaks?.loginStreak).toBe(0);
      expect(profileRes.dailyStreaks?.maxBoardStreak).toBe(2);
      expect(profileRes.dailyStreaks?.maxLoginStreak).toBe(3);
      expect(profileRes.dailyStreaks?.bestDailyTimeMs).toBe(21_000);
      expect(profileRes.dailyStreaks?.totalDailySolved).toBe(2);
      expect(getUtcDateString(nowMs)).toBe('2026-12-24');
    } finally {
      await server.close();
    }
  });

  it('persists daily attempts and replay visibility in FileStorage', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mineduel-daily-'));
    try {
      const storage = new FileStorage(tmpDir);
      await storage.saveDailyAttempt({
        date: '2026-12-28',
        userId: 'u1',
        username: 'Tester',
        status: 'SOLVED',
        timeMs: 15_000,
        clicks: 42,
        threeBv: 30,
        threeBvPerSec: 2,
        finishedAt: 1000,
        replayId: 'daily_test_1',
        isReplayPublic: false,
      });
      await storage.saveReplay({
        replayId: 'daily_test_1',
        matchId: 'daily_test_1',
        roundNumber: 1,
        mode: 'no_guess',
        isRanked: false,
        boardConfig: { width: 16, height: 16, mines: 40 },
        seed: 's',
        mines: [0],
        startCell: { x: 4, y: 4 },
        threeBv: 30,
        noGuessFallback: false,
        createdAtMs: 1000,
        players: [{ userId: 'u1', username: 'Tester', isGuest: false, connected: true }],
        winnerUserId: 'u1',
        reason: 'SOLVED_FIRST',
        stats: [],
        moves: [],
        isDaily: true,
        dailyDate: '2026-12-28',
        isPublic: false,
      });

      const reloaded = new FileStorage(tmpDir);
      const before = await reloaded.getDailyAttempt('2026-12-28', 'u1');
      expect(before?.isReplayPublic).toBe(false);
      await reloaded.updateDailyAttemptReplayPublic('2026-12-28', 'u1', true);
      await reloaded.updateReplayPublic('daily_test_1', true);

      const verify = new FileStorage(tmpDir);
      expect((await verify.getDailyAttempt('2026-12-28', 'u1'))?.isReplayPublic).toBe(true);
      expect((await verify.getReplay('daily_test_1'))?.isPublic).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports past archive dates, rejects future/pre-min dates, isolates active board streak, and returns history', async () => {
    const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage: new InMemoryStorage(),
      dailySeedSalt: 'archive-salt',
      clockNowMs: () => nowMs,
    });

    try {
      const user = await registerUser(server.url, 'ArchivePlayer');

      // Anonymous history returns empty entries
      const anonHist = (await (await fetch(`${server.url}/api/daily/history`)).json()) as DailyHistoryResponse;
      expect(anonHist.todayUtc).toBe('2026-12-28');
      expect(anonHist.entries).toEqual([]);
      expect(anonHist.streaks).toBeNull();

      // Reject future & pre-min dates
      for (const badDate of ['2026-12-29', '2023-12-31', 'invalid']) {
        const ovRes = await fetch(`${server.url}/api/daily?date=${badDate}`);
        expect(ovRes.status).toBe(400);
        expect(((await ovRes.json()) as { code: string }).code).toBe('INVALID_PAYLOAD');

        const startRes = await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ date: badDate }),
        });
        expect(startRes.status).toBe(400);
      }

      // Past archive date 2026-12-20 can be fetched, started, and solved without affecting today's boardStreak
      const archOv = (await (await fetch(`${server.url}/api/daily?date=2026-12-20`)).json()) as DailyOverviewResponse;
      expect(archOv.date).toBe('2026-12-20');
      expect(archOv.todayUtc).toBe('2026-12-28');

      const archStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ date: '2026-12-20' }),
        })
      ).json()) as DailyStartResponse;
      expect(archStart.date).toBe('2026-12-20');
      expect(archStart.isPractice).toBe(false);

      const archSub = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({
            date: '2026-12-20',
            moves: buildWinningMoves(archStart, 19_000),
            elapsedMs: 19_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(archSub.status).toBe('SOLVED');
      expect(archSub.streaks.boardStreak).toBe(0);
      expect(archSub.streaks.totalDailySolved).toBe(1);
      expect(archSub.streaks.bestDailyTimeMs).toBe(19_000);

      // DNF + retry win on another archive date 2026-12-21
      const arch2Start = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ date: '2026-12-21' }),
        })
      ).json()) as DailyStartResponse;
      await fetch(`${server.url}/api/daily/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          date: '2026-12-21',
          moves: buildMineHitMove(arch2Start),
          elapsedMs: 2000,
        }),
      });
      await fetch(`${server.url}/api/daily/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          date: '2026-12-21',
          moves: buildWinningMoves(arch2Start, 15_000),
          elapsedMs: 15_000,
        }),
      });

      // Solving today increments active boardStreak
      const todayStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({}),
        })
      ).json()) as DailyStartResponse;
      const todaySub = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({
            date: todayStart.date,
            moves: buildWinningMoves(todayStart, 22_000),
            elapsedMs: 22_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(todaySub.streaks.boardStreak).toBe(1);
      expect(todaySub.streaks.totalDailySolved).toBe(2);

      // History reflects all 3 days with solved, DNF+retrySolved, and today solved
      const hist = (await (
        await fetch(`${server.url}/api/daily/history`, {
          headers: { Authorization: `Bearer ${user.token}` },
        })
      ).json()) as DailyHistoryResponse;
      expect(hist.entries.map((e) => [e.date, e.status, Boolean(e.retrySolved)])).toEqual([
        ['2026-12-28', 'SOLVED', false],
        ['2026-12-21', 'DNF', true],
        ['2026-12-20', 'SOLVED', false],
      ]);
      expect(hist.streaks?.boardStreak).toBe(1);
    } finally {
      await server.close();
    }
  });

  it('supports default visibility for registered and guest users and bulk visibility updates across FileStorage reloads', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mineduel-daily-bulk-'));
    const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
    let server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage: new FileStorage(tmpDir),
      dailySeedSalt: 'bulk-salt',
      clockNowMs: () => nowMs,
    });

    try {
      const reg = await registerUser(server.url, 'BulkReg');
      const guestRes = await fetch(`${server.url}/api/auth/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'BulkGuest' }),
      });
      expect(guestRes.status).toBe(200);
      const guest = (await guestRes.json()) as AuthResponse;

      // Registered and guest users can set default visibility to Private
      for (const acct of [reg, guest]) {
        const defRes = await fetch(`${server.url}/api/daily/visibility/default`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${acct.token}`,
          },
          body: JSON.stringify({ isPublic: false }),
        });
        expect(defRes.status).toBe(200);
        const defData = (await defRes.json()) as DailyDefaultVisibilityResponse;
        expect(defData.dailyDefaultPublic).toBe(false);
        expect(defData.user.dailyDefaultPublic).toBe(false);
      }

      // Subsequent Daily play by guest saves as private and stays off the leaderboard
      const guestStart = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${guest.token}`,
          },
          body: JSON.stringify({ date: '2026-12-28' }),
        })
      ).json()) as DailyStartResponse;
      const guestSub = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${guest.token}`,
          },
          body: JSON.stringify({
            date: '2026-12-28',
            moves: buildWinningMoves(guestStart, 20_000),
            elapsedMs: 20_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      expect(guestSub.isReplayPublic).toBe(false);
      expect((await fetch(`${server.url}/api/replays/${guestSub.replayId}`)).status).toBe(403);
      const lbHiddenGuest = (await (await fetch(`${server.url}/api/daily?date=2026-12-28`)).json()) as DailyOverviewResponse;
      expect(lbHiddenGuest.leaderboard).toEqual([]);

      // Registered user sets default back to Public and plays two dates + a retry
      await fetch(`${server.url}/api/daily/visibility/default`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${reg.token}`,
        },
        body: JSON.stringify({ isPublic: true }),
      });
      const rDay1Start = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({ date: '2026-12-27' }),
        })
      ).json()) as DailyStartResponse;
      const rDay1Sub = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({
            date: '2026-12-27',
            moves: buildWinningMoves(rDay1Start, 18_000),
            elapsedMs: 18_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      const rDay1Retry = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({
            date: '2026-12-27',
            moves: buildWinningMoves(rDay1Start, 14_000),
            elapsedMs: 14_000,
          }),
        })
      ).json()) as DailySubmitResponse;
      const rDay2Start = (await (
        await fetch(`${server.url}/api/daily/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({ date: '2026-12-28' }),
        })
      ).json()) as DailyStartResponse;
      const rDay2Sub = (await (
        await fetch(`${server.url}/api/daily/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({
            date: '2026-12-28',
            moves: buildWinningMoves(rDay2Start, 16_000),
            elapsedMs: 16_000,
          }),
        })
      ).json()) as DailySubmitResponse;

      // Bulk Set All to Private removes all attempts + retry across dates
      const bulkPrivRes = (await (
        await fetch(`${server.url}/api/daily/visibility/bulk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({ isPublic: false }),
        })
      ).json()) as DailyBulkVisibilityResponse;
      expect(bulkPrivRes).toEqual({ isPublic: false, updatedDays: 2, updatedReplays: 3 });

      // Reload FileStorage in a fresh server instance and verify persistence
      await server.close();
      server = await createGameServer({
        port: 0,
        host: '127.0.0.1',
        storage: new FileStorage(tmpDir),
        dailySeedSalt: 'bulk-salt',
        clockNowMs: () => nowMs,
      });

      for (const rid of [rDay1Sub.replayId, rDay1Retry.replayId, rDay2Sub.replayId]) {
        expect((await fetch(`${server.url}/api/replays/${rid}`)).status).toBe(403);
      }
      expect(
        ((await (await fetch(`${server.url}/api/daily?date=2026-12-27`)).json()) as DailyOverviewResponse)
          .leaderboard,
      ).toEqual([]);
      expect(
        ((await (await fetch(`${server.url}/api/daily?date=2026-12-28`)).json()) as DailyOverviewResponse)
          .leaderboard,
      ).toEqual([]);

      // Bulk Set All to Public restores all replays and leaderboard entries
      const bulkPubRes = (await (
        await fetch(`${server.url}/api/daily/visibility/bulk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${reg.token}`,
          },
          body: JSON.stringify({ isPublic: true }),
        })
      ).json()) as DailyBulkVisibilityResponse;
      expect(bulkPubRes).toEqual({ isPublic: true, updatedDays: 2, updatedReplays: 3 });

      for (const rid of [rDay1Sub.replayId, rDay1Retry.replayId, rDay2Sub.replayId]) {
        expect((await fetch(`${server.url}/api/replays/${rid}`)).status).toBe(200);
      }
      expect(
        ((await (await fetch(`${server.url}/api/daily?date=2026-12-27`)).json()) as DailyOverviewResponse)
          .leaderboard.map((e) => e.username),
      ).toEqual(['BulkReg']);
      expect(
        ((await (await fetch(`${server.url}/api/daily?date=2026-12-28`)).json()) as DailyOverviewResponse)
          .leaderboard.map((e) => e.username),
      ).toEqual(['BulkReg']);
    } finally {
      await server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
