import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  type AuthResponse,
  type MatchEndedPayload,
  type ProfileMatchesResponse,
  type ProfileResponse,
  type ProfileVisibilityResponse,
  S2C_EVENTS,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createGuestTestClient, createTestClient } from './testHelpers';

describe('Player Profile system', () => {
  const servers: GameServerInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
  });

  async function startServer() {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage: new InMemoryStorage(),
      countdownMs: 30,
      queueTickMs: 40,
    });
    servers.push(server);
    return server;
  }

  it('defaults registered profiles to public, enforces private visibility, and blocks guests', async () => {
    const server = await startServer();
    const alice = await createTestClient(server.url, server.wsUrl, 'AliceProf');
    const bob = await createTestClient(server.url, server.wsUrl, 'BobProf');
    const guest = await createGuestTestClient(server.url, server.wsUrl, 'GuestProf');

    try {
      expect(alice.user.isProfilePublic).toBe(true);

      // Guest does not have a public profile page and cannot update visibility.
      const guestProfRes = await fetch(`${server.url}/api/profile/${encodeURIComponent(guest.user.username)}`);
      expect(guestProfRes.status).toBe(404);
      const guestVisRes = await fetch(`${server.url}/api/profile/visibility`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guest.token}`,
        },
        body: JSON.stringify({ isProfilePublic: false }),
      });
      expect(guestVisRes.status).toBe(403);

      // Public profile readable by Bob (with online status true since Alice's WS is open).
      const pubRes = await fetch(`${server.url}/api/profile/${encodeURIComponent(alice.user.username)}`, {
        headers: { Authorization: `Bearer ${bob.token}` },
      });
      expect(pubRes.status).toBe(200);
      const pubProfile = (await pubRes.json()) as ProfileResponse;
      expect(pubProfile.isProfilePublic).toBe(true);
      expect(pubProfile.isPrivateRestricted).toBe(false);
      expect(pubProfile.isOwner).toBe(false);
      expect(pubProfile.isOnline).toBe(true);
      expect(pubProfile.stats).toBeDefined();

      // Alice switches her profile to Private.
      const toggleRes = await fetch(`${server.url}/api/profile/visibility`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ isProfilePublic: false }),
      });
      expect(toggleRes.status).toBe(200);
      const toggled = (await toggleRes.json()) as ProfileVisibilityResponse;
      expect(toggled.isProfilePublic).toBe(false);
      expect(toggled.user.isProfilePublic).toBe(false);

      // Bob now sees only minimal private identity (no stats, no eloHistory, no match history).
      const privBobRes = await fetch(`${server.url}/api/profile/${encodeURIComponent(alice.user.username)}`, {
        headers: { Authorization: `Bearer ${bob.token}` },
      });
      const privBob = (await privBobRes.json()) as ProfileResponse;
      expect(privBob.isPrivateRestricted).toBe(true);
      expect(privBob.isProfilePublic).toBe(false);
      expect(privBob.isOwner).toBe(false);
      expect(privBob.stats).toBeUndefined();
      expect(privBob.eloHistory).toBeUndefined();

      const privBobMatchesRes = await fetch(
        `${server.url}/api/profile/${encodeURIComponent(alice.user.username)}/matches?queue=all&mode=all`,
        { headers: { Authorization: `Bearer ${bob.token}` } },
      );
      const privBobMatches = (await privBobMatchesRes.json()) as ProfileMatchesResponse;
      expect(privBobMatches.isPrivateRestricted).toBe(true);
      expect(privBobMatches.matches).toEqual([]);

      // Owner Alice still sees her full profile.
      const ownerRes = await fetch(`${server.url}/api/profile/${encodeURIComponent(alice.user.username)}`, {
        headers: { Authorization: `Bearer ${alice.token}` },
      });
      const ownerProfile = (await ownerRes.json()) as ProfileResponse;
      expect(ownerProfile.isOwner).toBe(true);
      expect(ownerProfile.isPrivateRestricted).toBe(false);
      expect(ownerProfile.stats).toBeDefined();
      expect(ownerProfile.eloHistory).toBeDefined();
    } finally {
      await alice.close();
      await bob.close();
      await guest.close();
    }
  });

  it('tracks Ranked and Unranked stats separately, hides Unranked MMR, and combines Queue + Mode history filters', async () => {
    const server = await startServer();
    const p1 = await createTestClient(server.url, server.wsUrl, 'StatHero');
    const p2 = await createTestClient(server.url, server.wsUrl, 'StatRival');

    const playMatch = async (mode: 'no_guess' | 'classic', ranked: boolean, forfeiter: typeof p1) => {
      const idx1 = p1.messages.length;
      const idx2 = p2.messages.length;
      p1.send(C2S_EVENTS.QUEUE_JOIN, { mode, ranked });
      p2.send(C2S_EVENTS.QUEUE_JOIN, { mode, ranked });
      const cd = await p1.waitFor<{ matchId: string }>(S2C_EVENTS.MATCH_COUNTDOWN, undefined, 4000, idx1);
      await p1.waitFor(S2C_EVENTS.MATCH_STARTED, undefined, 4000, idx1);
      await p2.waitFor(S2C_EVENTS.MATCH_STARTED, undefined, 4000, idx2);
      forfeiter.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd.matchId });
      await p1.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED, undefined, 4000, idx1);
      await p2.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED, undefined, 4000, idx2);
    };

    try {
      // 1) Ranked No-Guess: p1 WINS
      await playMatch('no_guess', true, p2);
      // 2) Unranked No-Guess: p1 LOSES
      await playMatch('no_guess', false, p1);
      // 3) Unranked Classic: p1 WINS
      await playMatch('classic', false, p2);

      // scope=ranked
      const ranked = (await (
        await fetch(`${server.url}/api/profile/${encodeURIComponent(p1.user.username)}?scope=ranked`)
      ).json()) as ProfileResponse;
      expect(ranked.stats!.no_guess.matchesPlayed).toBe(1);
      expect(ranked.stats!.no_guess.wins).toBe(1);
      expect(ranked.stats!.no_guess.losses).toBe(0);
      expect(ranked.stats!.no_guess.elo).toBeGreaterThan(1200);
      expect(ranked.stats!.no_guess.peakElo).toBe(ranked.stats!.no_guess.elo);
      expect(ranked.stats!.no_guess.leaderboardRank).toBe(1);
      expect(ranked.stats!.classic.matchesPlayed).toBe(0);
      expect(ranked.eloHistory!.no_guess).toHaveLength(1);
      expect(ranked.eloHistory!.classic).toHaveLength(0);

      // scope=unranked: must strictly omit elo, peakElo, and leaderboardRank.
      const unranked = (await (
        await fetch(`${server.url}/api/profile/${encodeURIComponent(p1.user.username)}?scope=unranked`)
      ).json()) as ProfileResponse;
      expect(unranked.stats!.no_guess.matchesPlayed).toBe(1);
      expect(unranked.stats!.no_guess.wins).toBe(0);
      expect(unranked.stats!.no_guess.losses).toBe(1);
      expect('elo' in unranked.stats!.no_guess).toBe(false);
      expect('peakElo' in unranked.stats!.no_guess).toBe(false);
      expect('leaderboardRank' in unranked.stats!.no_guess).toBe(false);
      expect(unranked.stats!.classic.matchesPlayed).toBe(1);
      expect(unranked.stats!.classic.wins).toBe(1);
      expect('elo' in unranked.stats!.classic).toBe(false);

      // scope=both: combined counts + Ranked Elo exposed
      const both = (await (
        await fetch(`${server.url}/api/profile/${encodeURIComponent(p1.user.username)}?scope=both`)
      ).json()) as ProfileResponse;
      expect(both.stats!.no_guess.matchesPlayed).toBe(2);
      expect(both.stats!.no_guess.wins).toBe(1);
      expect(both.stats!.no_guess.losses).toBe(1);
      expect(both.stats!.no_guess.winRate).toBe(50);
      expect(both.stats!.no_guess.elo).toBe(ranked.stats!.no_guess.elo);
      expect(both.stats!.classic.matchesPlayed).toBe(1);
      expect(both.stats!.classic.wins).toBe(1);

      // Match history combined filters
      const allMatches = (await (
        await fetch(`${server.url}/api/profile/${encodeURIComponent(p1.user.username)}/matches?queue=all&mode=all`)
      ).json()) as ProfileMatchesResponse;
      expect(allMatches.total).toBe(3);

      const unrankedNg = (await (
        await fetch(
          `${server.url}/api/profile/${encodeURIComponent(p1.user.username)}/matches?queue=unranked&mode=no-guess`,
        )
      ).json()) as ProfileMatchesResponse;
      expect(unrankedNg.total).toBe(1);
      expect(unrankedNg.matches[0]!.isRanked).toBe(false);
      expect(unrankedNg.matches[0]!.mode).toBe('no_guess');
      expect(unrankedNg.matches[0]!.outcome).toBe('LOSS');
      expect(unrankedNg.matches[0]!.eloDelta).toBeNull();

      const rankedNg = (await (
        await fetch(
          `${server.url}/api/profile/${encodeURIComponent(p1.user.username)}/matches?queue=ranked&mode=no-guess`,
        )
      ).json()) as ProfileMatchesResponse;
      expect(rankedNg.total).toBe(1);
      expect(rankedNg.matches[0]!.isRanked).toBe(true);
      expect(rankedNg.matches[0]!.eloDelta).toBeGreaterThan(0);

      const rankedCl = (await (
        await fetch(
          `${server.url}/api/profile/${encodeURIComponent(p1.user.username)}/matches?queue=ranked&mode=classic`,
        )
      ).json()) as ProfileMatchesResponse;
      expect(rankedCl.total).toBe(0);
      expect(rankedCl.matches).toEqual([]);

      // Also verify /api/auth/me exposes isProfilePublic on registered user.
      const me = (await (
        await fetch(`${server.url}/api/auth/me`, {
          headers: { Authorization: `Bearer ${p1.token}` },
        })
      ).json()) as Pick<AuthResponse, 'user'>;
      expect(me.user.isProfilePublic).toBe(true);
    } finally {
      await p1.close();
      await p2.close();
    }
  });
});
