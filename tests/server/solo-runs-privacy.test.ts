import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AuthResponse,
  LeaderboardResponse,
  ProfileMatchesResponse,
  ProfileResponse,
  RecentMatchesResponse,
  SoloRunRecord,
  SoloRunsResponse,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { FileStorage } from '../../apps/server/src/storage/fileStorage';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';

function makeSampleSoloRun(id: string, createdAtMs = 10_000): SoloRunRecord {
  return {
    id,
    mode: 'no_guess',
    preset: 'beginner',
    boardConfig: { width: 9, height: 9, mines: 10 },
    seed: 'solo-private-seed',
    mines: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    startCell: { x: 4, y: 4 },
    threeBv: 12,
    noGuessFallback: false,
    won: true,
    elapsedMs: 14250,
    penaltyMs: 0,
    finalTimeMs: 14250,
    mistakeCount: 0,
    clicks: { left: 10, right: 2, chord: 3, wasted: 0 },
    flagCount: 2,
    threeBvPerSec: 0.842,
    efficiency: 80,
    moves: [{ userId: 'solo', offsetMs: 0, type: 'auto_start', x: 4, y: 4 }],
    createdAtMs,
  };
}

describe('Private Solo runs API & isolation', () => {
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

  async function register(baseUrl: string, username: string): Promise<AuthResponse> {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'password123' }),
    });
    expect(res.ok).toBe(true);
    return (await res.json()) as AuthResponse;
  }

  it('isolates solo runs to the authenticated owner and never leaks them to profile, leaderboard, or recent matches', async () => {
    const server = await startServer();
    const alice = await register(server.url, 'SoloAlice');
    const bob = await register(server.url, 'SoloBob');

    // Unauthenticated access rejected with 401.
    expect((await fetch(`${server.url}/api/solo/runs`)).status).toBe(401);
    expect(
      (
        await fetch(`${server.url}/api/solo/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(makeSampleSoloRun('solo_unauth_1')),
        })
      ).status,
    ).toBe(401);

    // Alice saves a solo run.
    const run = makeSampleSoloRun('solo_alice_1');
    const postRes = await fetch(`${server.url}/api/solo/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify(run),
    });
    expect(postRes.status).toBe(201);

    // Alice fetches her solo run; Bob sees zero runs.
    const aliceList = (await (
      await fetch(`${server.url}/api/solo/runs`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      })
    ).json()) as SoloRunsResponse;
    expect(aliceList.runs.map((r) => r.id)).toEqual(['solo_alice_1']);

    const bobList = (await (
      await fetch(`${server.url}/api/solo/runs`, {
        headers: { Authorization: `Bearer ${bob.token}` },
      })
    ).json()) as SoloRunsResponse;
    expect(bobList.runs).toEqual([]);

    // Bob cannot delete Alice's solo run.
    const bobDel = (await (
      await fetch(`${server.url}/api/solo/runs/solo_alice_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bob.token}` },
      })
    ).json()) as { deleted: boolean };
    expect(bobDel.deleted).toBe(false);

    // Strict privacy isolation: Alice's profile, match history, recent matches, and leaderboard are untouched.
    const profile = (await (
      await fetch(`${server.url}/api/profile/${encodeURIComponent(alice.user.username)}?scope=both`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      })
    ).json()) as ProfileResponse;
    expect(profile.stats!.no_guess.matchesPlayed).toBe(0);
    expect(profile.stats!.classic.matchesPlayed).toBe(0);
    expect(profile.stats!.no_guess.elo).toBe(1200);

    const profileMatches = (await (
      await fetch(`${server.url}/api/profile/${encodeURIComponent(alice.user.username)}/matches`)
    ).json()) as ProfileMatchesResponse;
    expect(profileMatches.total).toBe(0);

    const recent = (await (
      await fetch(`${server.url}/api/matches/recent`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      })
    ).json()) as RecentMatchesResponse;
    expect(recent.matches).toEqual([]);

    const lb = (await (await fetch(`${server.url}/api/leaderboard?mode=no_guess`)).json()) as LeaderboardResponse;
    expect(lb.entries.find((e) => e.username === 'SoloAlice')?.wins).toBe(0);

    // Owner Alice can discard/delete her run.
    const delRes = (await (
      await fetch(`${server.url}/api/solo/runs/solo_alice_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${alice.token}` },
      })
    ).json()) as { deleted: boolean };
    expect(delRes.deleted).toBe(true);

    const aliceAfter = (await (
      await fetch(`${server.url}/api/solo/runs`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      })
    ).json()) as SoloRunsResponse;
    expect(aliceAfter.runs).toEqual([]);
  });

  it('persists and deletes solo runs in isolated FileStorage files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ms-comp-solo-'));
    tempDirs.push(dir);
    const storage = new FileStorage(dir);

    const r1 = makeSampleSoloRun('solo_fs_1', 1000);
    const r2 = makeSampleSoloRun('solo_fs_2', 2000);
    await storage.saveSoloRun('u_1', r1);
    await storage.saveSoloRun('u_1', r2);

    expect((await storage.listSoloRuns('u_1')).map((r) => r.id)).toEqual(['solo_fs_2', 'solo_fs_1']);
    expect(await storage.listSoloRuns('u_2')).toEqual([]);

    expect(await storage.deleteSoloRun('u_1', 'solo_fs_2')).toBe(true);
    expect((await storage.listSoloRuns('u_1')).map((r) => r.id)).toEqual(['solo_fs_1']);
    expect(await storage.listRecentMatches(10, 'u_1')).toEqual([]);
  });
});
