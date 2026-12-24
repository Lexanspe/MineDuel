import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AuthResponse,
  LeaderboardResponse,
  MatchSummaryRecord,
  RecentMatchesResponse,
  StoredReplay,
  UserProfile,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { FileStorage } from '../../apps/server/src/storage/fileStorage';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';

function makeMatch(
  matchId: string,
  p0: { userId: string; username: string },
  p1: { userId: string; username: string },
  createdAtMs: number,
  replayId?: string,
): MatchSummaryRecord {
  return {
    matchId,
    mode: 'no_guess',
    isRanked: true,
    boardConfig: { width: 16, height: 16, mines: 40 },
    bestOf: 1,
    players: [
      { userId: p0.userId, username: p0.username, eloBefore: 1200, eloAfter: 1216 },
      { userId: p1.userId, username: p1.username, eloBefore: 1200, eloAfter: 1184 },
    ],
    winnerUserId: p0.userId,
    finalScores: { [p0.userId]: 1, [p1.userId]: 0 },
    replayIds: replayId ? [replayId] : [],
    createdAtMs,
    endedAtMs: createdAtMs + 30_000,
  };
}

describe('Leaderboard guest exclusion & user-scoped recent matches', () => {
  const servers: GameServerInstance[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      await rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  async function startServer() {
    const server = await createGameServer({ port: 0, host: '127.0.0.1', storage: new InMemoryStorage() });
    servers.push(server);
    return server;
  }

  async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.ok).toBe(true);
    return (await res.json()) as T;
  }

  it('excludes guest accounts from No-Guess and Classic leaderboards while preserving guest stats', async () => {
    const server = await startServer();

    const guest1 = await postJson<AuthResponse>(`${server.url}/api/auth/guest`, {});
    const guest2 = await postJson<AuthResponse>(`${server.url}/api/auth/guest`, {});

    // Boost guest Elo and W-L-D above any registered account.
    const storedG1 = await server.storage.getUserById(guest1.user.userId);
    expect(storedG1).not.toBeNull();
    await server.storage.saveUser({
      ...storedG1!,
      noGuessElo: 2100,
      noGuessWins: 12,
      noGuessLosses: 2,
      classicElo: 2050,
      classicWins: 9,
      classicLosses: 3,
    });

    // Only guests exist: both leaderboards must be empty.
    const emptyNg = (await (await fetch(`${server.url}/api/leaderboard?mode=no_guess`)).json()) as LeaderboardResponse;
    const emptyCl = (await (await fetch(`${server.url}/api/leaderboard?mode=classic`)).json()) as LeaderboardResponse;
    expect(emptyNg.entries).toEqual([]);
    expect(emptyCl.entries).toEqual([]);

    // Register two non-guest accounts with distinct rankings per pool.
    const alice = await postJson<AuthResponse>(`${server.url}/api/auth/register`, {
      username: 'AlicePro',
      password: 'password123',
    });
    const bob = await postJson<AuthResponse>(`${server.url}/api/auth/register`, {
      username: 'BobPro',
      password: 'password123',
    });

    const storedAlice = await server.storage.getUserById(alice.user.userId);
    const storedBob = await server.storage.getUserById(bob.user.userId);
    await server.storage.saveUser({ ...storedAlice!, noGuessElo: 1450, classicElo: 1180 });
    await server.storage.saveUser({ ...storedBob!, noGuessElo: 1320, classicElo: 1510 });

    const ngLb = (await (await fetch(`${server.url}/api/leaderboard?mode=no_guess`)).json()) as LeaderboardResponse;
    const clLb = (await (await fetch(`${server.url}/api/leaderboard?mode=classic`)).json()) as LeaderboardResponse;

    expect(ngLb.entries.map((e) => ({ rank: e.rank, username: e.username, elo: e.elo, isGuest: e.isGuest }))).toEqual([
      { rank: 1, username: 'AlicePro', elo: 1450, isGuest: false },
      { rank: 2, username: 'BobPro', elo: 1320, isGuest: false },
    ]);
    expect(clLb.entries.map((e) => ({ rank: e.rank, username: e.username, elo: e.elo, isGuest: e.isGuest }))).toEqual([
      { rank: 1, username: 'BobPro', elo: 1510, isGuest: false },
      { rank: 2, username: 'AlicePro', elo: 1180, isGuest: false },
    ]);

    // Ensure no guest entry appears anywhere.
    expect(ngLb.entries.some((e) => e.isGuest || e.username.startsWith('Guest-') || e.userId === guest2.user.userId)).toBe(
      false,
    );
    expect(clLb.entries.some((e) => e.isGuest || e.username.startsWith('Guest-') || e.userId === guest2.user.userId)).toBe(
      false,
    );

    // Guest public profile hides Ranked Elo and W-L-D fields, while internal storage retains them.
    const meRes = await fetch(`${server.url}/api/auth/me`, {
      headers: { Authorization: `Bearer ${guest1.token}` },
    });
    expect(meRes.ok).toBe(true);
    const { user: guestProfile } = (await meRes.json()) as { user: UserProfile };
    expect(guestProfile.isGuest).toBe(true);
    expect(guestProfile.noGuessElo).toBeUndefined();
    expect(guestProfile.classicElo).toBeUndefined();
    expect(guestProfile.noGuessWins).toBeUndefined();
    expect(guestProfile.noGuessLosses).toBeUndefined();
    expect(guestProfile.classicWins).toBeUndefined();
    expect(guestProfile.classicLosses).toBeUndefined();
    expect('noGuessElo' in guestProfile).toBe(false);
    expect('classicElo' in guestProfile).toBe(false);

    const internalG1 = await server.storage.getUserById(guest1.user.userId);
    expect(internalG1?.noGuessElo).toBe(2100);
    expect(internalG1?.noGuessWins).toBe(12);
    expect(internalG1?.classicElo).toBe(2050);
  });

  it('scopes /api/matches/recent to the authenticated user before applying limit and preserves direct replay access', async () => {
    const server = await startServer();

    const userA = await postJson<AuthResponse>(`${server.url}/api/auth/register`, {
      username: 'PlayerAlpha',
      password: 'password123',
    });
    const guestB = await postJson<AuthResponse>(`${server.url}/api/auth/guest`, {});
    const userC = await postJson<AuthResponse>(`${server.url}/api/auth/register`, {
      username: 'PlayerGamma',
      password: 'password123',
    });
    const guestD = await postJson<AuthResponse>(`${server.url}/api/auth/guest`, {});
    const userE = await postJson<AuthResponse>(`${server.url}/api/auth/register`, {
      username: 'PlayerEmpty',
      password: 'password123',
    });

    const replayId = 'rep_ab_1';
    const replay: StoredReplay = {
      replayId,
      matchId: 'm_ab_1',
      roundNumber: 1,
      mode: 'no_guess',
      isRanked: true,
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'seed-123',
      mines: [0, 1],
      startCell: { x: 4, y: 4 },
      threeBv: 10,
      noGuessFallback: false,
      createdAtMs: 1000,
      players: [
        { userId: userA.user.userId, username: userA.user.username, isGuest: false, elo: 1200, connected: true },
        { userId: guestB.user.userId, username: guestB.user.username, isGuest: true, elo: 1200, connected: true },
      ],
      winnerUserId: userA.user.userId,
      reason: 'SOLVED_FIRST',
      stats: [],
      moves: [],
    };
    await server.storage.saveReplay(replay);

    // Save A vs B first, then 5 newer matches for C vs D.
    await server.storage.saveMatch(makeMatch('m_ab_1', userA.user, guestB.user, 1000, replayId));
    for (let i = 1; i <= 5; i++) {
      await server.storage.saveMatch(makeMatch(`m_cd_${i}`, userC.user, guestD.user, 1000 + i * 1000));
    }

    // Unauthenticated and invalid tokens return empty list.
    const anon = (await (await fetch(`${server.url}/api/matches/recent?limit=10`)).json()) as RecentMatchesResponse;
    expect(anon.matches).toEqual([]);
    const bad = (await (
      await fetch(`${server.url}/api/matches/recent?limit=10`, {
        headers: { Authorization: 'Bearer not-a-valid-token' },
      })
    ).json()) as RecentMatchesResponse;
    expect(bad.matches).toEqual([]);

    // User A still gets m_ab_1 even with limit=2 behind 5 newer C/D matches.
    const recA = (await (
      await fetch(`${server.url}/api/matches/recent?limit=2`, {
        headers: { Authorization: `Bearer ${userA.token}` },
      })
    ).json()) as RecentMatchesResponse;
    expect(recA.matches.map((m) => m.matchId)).toEqual(['m_ab_1']);

    // Guest B also sees m_ab_1.
    const recB = (await (
      await fetch(`${server.url}/api/matches/recent?limit=10`, {
        headers: { Authorization: `Bearer ${guestB.token}` },
      })
    ).json()) as RecentMatchesResponse;
    expect(recB.matches.map((m) => m.matchId)).toEqual(['m_ab_1']);

    // User C only sees C/D matches (newest first).
    const recC = (await (
      await fetch(`${server.url}/api/matches/recent?limit=10`, {
        headers: { Authorization: `Bearer ${userC.token}` },
      })
    ).json()) as RecentMatchesResponse;
    expect(recC.matches.map((m) => m.matchId)).toEqual(['m_cd_5', 'm_cd_4', 'm_cd_3', 'm_cd_2', 'm_cd_1']);

    // New user E sees empty list.
    const recE = (await (
      await fetch(`${server.url}/api/matches/recent?limit=10`, {
        headers: { Authorization: `Bearer ${userE.token}` },
      })
    ).json()) as RecentMatchesResponse;
    expect(recE.matches).toEqual([]);

    // Direct replay endpoint remains accessible by replay ID.
    const replayRes = await fetch(`${server.url}/api/replays/${replayId}`);
    expect(replayRes.ok).toBe(true);
    const fetchedReplay = (await replayRes.json()) as StoredReplay;
    expect(fetchedReplay.replayId).toBe(replayId);
  });

  it('filters FileStorage.listRecentMatches by userId before slicing limit', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ms-comp-recent-'));
    tempDirs.push(dir);
    const storage = new FileStorage(dir);

    const a = { userId: 'u_a', username: 'A' };
    const b = { userId: 'u_b', username: 'B' };
    const c = { userId: 'u_c', username: 'C' };

    await storage.saveMatch(makeMatch('m_older_a', a, b, 1000));
    await storage.saveMatch(makeMatch('m_other_1', b, c, 2000));
    await storage.saveMatch(makeMatch('m_other_2', b, c, 3000));
    await storage.saveMatch(makeMatch('m_other_3', b, c, 4000));

    const onlyA = await storage.listRecentMatches(1, a.userId);
    expect(onlyA.map((m) => m.matchId)).toEqual(['m_older_a']);

    const onlyB = await storage.listRecentMatches(2, b.userId);
    expect(onlyB.map((m) => m.matchId)).toEqual(['m_other_3', 'm_other_2']);

    const nobody = await storage.listRecentMatches(5, 'u_none');
    expect(nobody).toEqual([]);
  });
});
