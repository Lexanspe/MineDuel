import { describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getUtcDateString } from '@minesweeper/core';
import type {
  AuthResponse,
  DailyOverviewResponse,
  DailyShareResponse,
  DailyStartResponse,
  DailySubmitResponse,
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
  it('enforces single ranked attempt, leaderboard sorting, DNF + practice non-overwrite, and replay privacy toggle', async () => {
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
      expect(rawOverview.mines).toBeUndefined();
      expect(rawOverview.seed).toBeUndefined();

      // Alice solves in 25s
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
      expect(aliceSubmit.attempt.isReplayPublic).toBe(false);
      expect(aliceSubmit.timeMs).toBe(25_000);
      expect(aliceSubmit.streaks.boardStreak).toBe(1);
      expect(aliceSubmit.streaks.loginStreak).toBe(1);

      // Second (faster) attempt is practice-only and must NOT overwrite ranked score or streaks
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
      expect(alicePractice.attempt.timeMs).toBe(25_000);
      expect(alicePractice.streaks.boardStreak).toBe(1);
      expect(alicePractice.streaks.totalDailySolved).toBe(1);

      // Replay privacy: owner can view, Bob & anonymous are blocked (403)
      const ownerReplayRes = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      });
      expect(ownerReplayRes.status).toBe(200);
      const ownerReplay = (await ownerReplayRes.json()) as StoredReplay;
      expect(ownerReplay.isDaily).toBe(true);
      expect(ownerReplay.isPublic).toBe(false);

      const anonBlocked = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`);
      expect(anonBlocked.status).toBe(403);
      const bobBlocked = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`, {
        headers: { Authorization: `Bearer ${bob.token}` },
      });
      expect(bobBlocked.status).toBe(403);

      // Leaderboard hides private replayId from non-owners
      const bobOverviewBefore = (await (
        await fetch(`${server.url}/api/daily`, {
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).json()) as DailyOverviewResponse;
      expect(bobOverviewBefore.leaderboard[0]?.username).toBe('AliceDaily');
      expect(bobOverviewBefore.leaderboard[0]?.replayId).toBeNull();
      expect(bobOverviewBefore.leaderboard[0]?.isReplayPublic).toBe(false);

      // Non-owner cannot share Alice's replay
      const bobShareAttempt = await fetch(`${server.url}/api/daily/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bob.token}`,
        },
        body: JSON.stringify({ replayId: aliceSubmit.replayId }),
      });
      expect(bobShareAttempt.status).toBe(403);

      // Alice shares her replay -> marks it public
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

      const anonAfter = await fetch(`${server.url}/api/replays/${aliceSubmit.replayId}`);
      expect(anonAfter.status).toBe(200);
      const bobOverviewAfter = (await (
        await fetch(`${server.url}/api/daily`, {
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).json()) as DailyOverviewResponse;
      expect(bobOverviewAfter.leaderboard[0]?.replayId).toBe(aliceSubmit.replayId);
      expect(bobOverviewAfter.leaderboard[0]?.isReplayPublic).toBe(true);

      // Bob hits a mine -> DNF, login streak 1, board streak 0; practice solve does NOT overwrite DNF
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
      expect(bobPracticeSolve.attempt.status).toBe('DNF');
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
});
