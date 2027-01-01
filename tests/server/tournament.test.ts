import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  ERROR_CODES,
  S2C_EVENTS,
  type ErrorPayload,
  type MatchEndedPayload,
  type MatchFoundPayload,
  type MatchStartedPayload,
  type ProfileMatchHistoryItem,
  type RoomClosedPayload,
  type StoredReplay,
  type TournamentsListResponse,
  type TournamentStatePayload,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createTestClient, type TestClient } from './testHelpers';

async function playAndForfeit(
  winner: TestClient,
  loser: TestClient,
  slotId: string,
): Promise<{ matchId: string; replayId: string }> {
  const wFoundIdx = winner.messages.length;
  const lFoundIdx = loser.messages.length;

  winner.send(C2S_EVENTS.TOURNAMENT_PLAY_MATCH, { slotId });
  loser.send(C2S_EVENTS.TOURNAMENT_PLAY_MATCH, { slotId });

  const wFound = await winner.waitFor<MatchFoundPayload>(
    S2C_EVENTS.MATCH_FOUND,
    (p) => p.tournament?.matchSlotId === slotId,
    5000,
    wFoundIdx,
  );
  await loser.waitFor<MatchFoundPayload>(
    S2C_EVENTS.MATCH_FOUND,
    (p) => p.matchId === wFound.matchId,
    5000,
    lFoundIdx,
  );

  await winner.waitFor<MatchStartedPayload>(
    S2C_EVENTS.MATCH_STARTED,
    (p) => p.matchId === wFound.matchId,
    5000,
    wFoundIdx,
  );

  const wEndedIdx = winner.messages.length;
  loser.send(C2S_EVENTS.GAME_FORFEIT, { matchId: wFound.matchId });

  const ended = await winner.waitFor<MatchEndedPayload>(
    S2C_EVENTS.MATCH_ENDED,
    (p) => p.matchId === wFound.matchId,
    5000,
    wEndedIdx,
  );
  expect(ended.winnerUserId).toBe(winner.user.userId);
  expect(ended.replayIds.length).toBeGreaterThanOrEqual(1);
  return { matchId: wFound.matchId, replayId: ended.replayIds[0]! };
}

describe('Tournament mode server lifecycle and replay privacy', () => {
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('strictly caps standard 1v1 custom rooms at 2 players and allows host to convert to a tournament', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
    const host = await createTestClient(server.url, server.wsUrl, 'Host');
    const guest = await createTestClient(server.url, server.wsUrl, 'Guest');
    const third = await createTestClient(server.url, server.wsUrl, 'Third');

    try {
      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'classic',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 3,
      });
      const r1 = await host.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);

      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode: r1.room.roomCode });
      await guest.waitFor(S2C_EVENTS.ROOM_STATE);
      await host.waitFor<{ room: { members: unknown[] } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2,
      );

      // Standard custom room must strictly reject a 3rd player.
      const errIdx = third.messages.length;
      third.send(C2S_EVENTS.ROOM_JOIN, { roomCode: r1.room.roomCode });
      const err = await third.waitFor<ErrorPayload>(S2C_EVENTS.ERROR, undefined, 5000, errIdx);
      expect(err.code).toBe(ERROR_CODES.ROOM_FULL);

      // Converting the room transfers host + guest and preserves config.
      const hCloseIdx = host.messages.length;
      const gCloseIdx = guest.messages.length;
      host.send(C2S_EVENTS.TOURNAMENT_CONVERT_ROOM, {
        name: 'Converted Cup',
        maxPlayers: 8,
        isPublic: false,
      });

      const hClosed = await host.waitFor<RoomClosedPayload>(
        S2C_EVENTS.ROOM_CLOSED,
        undefined,
        5000,
        hCloseIdx,
      );
      const gClosed = await guest.waitFor<RoomClosedPayload>(
        S2C_EVENTS.ROOM_CLOSED,
        undefined,
        5000,
        gCloseIdx,
      );
      expect(hClosed.reason).toBe('CONVERTED_TO_TOURNAMENT');
      expect(gClosed.reason).toBe('CONVERTED_TO_TOURNAMENT');

      const hTour = await host.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        undefined,
        5000,
        hCloseIdx,
      );
      const gTour = await guest.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        undefined,
        5000,
        gCloseIdx,
      );
      expect(hTour.tournament.config.name).toBe('Converted Cup');
      expect(hTour.tournament.config.mode).toBe('classic');
      expect(hTour.tournament.config.bestOf).toBe(3);
      expect(hTour.tournament.config.boardConfig).toEqual({ width: 9, height: 9, mines: 10 });
      expect(hTour.tournament.config.maxPlayers).toBe(8);
      expect(hTour.tournament.config.isPublic).toBe(false);
      expect(hTour.tournament.participants.map((p) => p.userId).sort()).toEqual(
        [host.user.userId, guest.user.userId].sort(),
      );
      expect(gTour.tournament.tournamentCode).toBe(hTour.tournament.tournamentCode);
    } finally {
      await host.close();
      await guest.close();
      await third.close();
    }
  });

  it('runs a 3-player private tournament with a bye, enforces private replay visibility, and records standings', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
    const p1 = await createTestClient(server.url, server.wsUrl, 'Alice');
    const p2 = await createTestClient(server.url, server.wsUrl, 'Bob');
    const p3 = await createTestClient(server.url, server.wsUrl, 'Carol');
    const outsider = await createTestClient(server.url, server.wsUrl, 'Outsider');

    try {
      p1.send(C2S_EVENTS.TOURNAMENT_CREATE, {
        name: 'Private Trio',
        mode: 'classic',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 1,
        maxPlayers: 4,
        isPublic: false,
      });

      const created = await p1.waitFor<TournamentStatePayload>(S2C_EVENTS.TOURNAMENT_STATE);
      const code = created.tournament.tournamentCode;

      // Join p2 directly via tournament.join and p3 via room.join fallback.
      p2.send(C2S_EVENTS.TOURNAMENT_JOIN, { tournamentCode: code });
      await p2.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.participants.length === 2,
      );

      p3.send(C2S_EVENTS.ROOM_JOIN, { roomCode: code });
      await p3.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.participants.length === 3,
      );

      // Private tournament must be hidden from outsiders in GET /api/tournaments.
      const listOutsiderRes = await fetch(`${server.url}/api/tournaments`, {
        headers: { Authorization: `Bearer ${outsider.token}` },
      });
      expect(listOutsiderRes.status).toBe(200);
      const listOutsider = (await listOutsiderRes.json()) as TournamentsListResponse;
      expect(listOutsider.tournaments.some((t) => t.tournamentCode === code)).toBe(false);

      // Start tournament -> 3 players in a 4-slot bracket gives seed #1 a BYE directly to Final.
      const startedIdx = p1.messages.length;
      p1.send(C2S_EVENTS.TOURNAMENT_START, {});
      const started = await p1.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.status === 'IN_PROGRESS',
        5000,
        startedIdx,
      );

      const byeSlot = started.tournament.matches.find((m) => m.status === 'BYE');
      const readySlot = started.tournament.matches.find((m) => m.status === 'READY');
      expect(byeSlot).toBeDefined();
      expect(readySlot).toBeDefined();
      expect(readySlot!.roundLabel).toBe('Semifinal');

      const clientById = new Map<string, TestClient>([
        [p1.user.userId, p1],
        [p2.user.userId, p2],
        [p3.user.userId, p3],
      ]);
      const semiA = clientById.get(readySlot!.playerA!.userId)!;
      const semiB = clientById.get(readySlot!.playerB!.userId)!;
      const byeWinnerId = byeSlot!.winnerUserId!;
      const byeWinner = clientById.get(byeWinnerId)!;

      // Play Semifinal: semiA beats semiB (semiB forfeits).
      const semiIdx = p1.messages.length;
      const semiRes = await playAndForfeit(semiA, semiB, readySlot!.slotId);

      // Wait for Final to become READY.
      const afterSemi = await p1.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.matches.some((m) => m.roundNumber === 2 && m.status === 'READY'),
        5000,
        semiIdx,
      );
      const finalSlot = afterSemi.tournament.matches.find((m) => m.roundNumber === 2)!;
      expect(finalSlot.roundLabel).toBe('Final');
      expect([finalSlot.playerA?.userId, finalSlot.playerB?.userId].sort()).toEqual(
        [byeWinnerId, semiA.user.userId].sort(),
      );

      // Play Final: semiA wins the tournament (byeWinner forfeits).
      const finalIdx = p1.messages.length;
      await playAndForfeit(semiA, byeWinner, finalSlot.slotId);

      const completed = await p1.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.status === 'COMPLETED',
        5000,
        finalIdx,
      );
      expect(completed.tournament.winnerUserId).toBe(semiA.user.userId);
      expect(completed.tournament.standings.length).toBe(3);
      expect(completed.tournament.standings[0]!.userId).toBe(semiA.user.userId);
      expect(completed.tournament.standings[0]!.placement).toBe(1);

      // Private replay: outsider gets 403 REPLAY_PRIVATE, tournament participant gets 200 with metadata.
      const outsiderReplayRes = await fetch(`${server.url}/api/replays/${semiRes.replayId}`, {
        headers: { Authorization: `Bearer ${outsider.token}` },
      });
      expect(outsiderReplayRes.status).toBe(403);
      const outsiderErr = (await outsiderReplayRes.json()) as { code: string };
      expect(outsiderErr.code).toBe('REPLAY_PRIVATE');

      const memberReplayRes = await fetch(`${server.url}/api/replays/${semiRes.replayId}`, {
        headers: { Authorization: `Bearer ${byeWinner.token}` },
      });
      expect(memberReplayRes.status).toBe(200);
      const replay = (await memberReplayRes.json()) as StoredReplay;
      expect(replay.isPublic).toBe(false);
      expect(replay.tournament).toMatchObject({
        tournamentId: completed.tournament.tournamentId,
        tournamentCode: code,
        tournamentName: 'Private Trio',
        roundLabel: 'Semifinal',
        isPublic: false,
      });
    } finally {
      await p1.close();
      await p2.close();
      await p3.close();
      await outsider.close();
    }
  });

  it('lists public tournaments, exposes public tournament replays, and includes tournament metadata in profile history', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
    const p1 = await createTestClient(server.url, server.wsUrl, 'PubHost');
    const p2 = await createTestClient(server.url, server.wsUrl, 'PubGuest');
    const outsider = await createTestClient(server.url, server.wsUrl, 'Viewer');

    try {
      p1.send(C2S_EVENTS.TOURNAMENT_CREATE, {
        name: 'Open Blitz Cup',
        mode: 'classic',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 1,
        maxPlayers: 4,
        isPublic: true,
      });
      const created = await p1.waitFor<TournamentStatePayload>(S2C_EVENTS.TOURNAMENT_STATE);
      const code = created.tournament.tournamentCode;

      p2.send(C2S_EVENTS.TOURNAMENT_JOIN, { tournamentCode: code });
      await p2.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.participants.length === 2,
      );

      // Public tournament is visible to outsiders in GET /api/tournaments.
      const listRes = await fetch(`${server.url}/api/tournaments`, {
        headers: { Authorization: `Bearer ${outsider.token}` },
      });
      expect(listRes.status).toBe(200);
      const list = (await listRes.json()) as TournamentsListResponse;
      expect(list.tournaments.some((t) => t.tournamentCode === code && t.name === 'Open Blitz Cup')).toBe(true);

      const startIdx = p1.messages.length;
      p1.send(C2S_EVENTS.TOURNAMENT_START, {});
      const started = await p1.waitFor<TournamentStatePayload>(
        S2C_EVENTS.TOURNAMENT_STATE,
        (x) => x.tournament.status === 'IN_PROGRESS',
        5000,
        startIdx,
      );

      const finalSlot = started.tournament.matches.find((m) => m.status === 'READY')!;
      const finalRes = await playAndForfeit(p1, p2, finalSlot.slotId);

      // Outsider can view public tournament replay.
      const replayRes = await fetch(`${server.url}/api/replays/${finalRes.replayId}`, {
        headers: { Authorization: `Bearer ${outsider.token}` },
      });
      expect(replayRes.status).toBe(200);
      const replay = (await replayRes.json()) as StoredReplay;
      expect(replay.isPublic).toBe(true);
      expect(replay.tournament?.tournamentName).toBe('Open Blitz Cup');
      expect(replay.tournament?.roundLabel).toBe('Final');

      // Profile match history includes tournament metadata and opponent info.
      const profileMatchesRes = await fetch(
        `${server.url}/api/profile/${encodeURIComponent(p1.user.username)}/matches`,
        { headers: { Authorization: `Bearer ${outsider.token}` } },
      );
      expect(profileMatchesRes.status).toBe(200);
      const profileMatches = (await profileMatchesRes.json()) as {
        matches: ProfileMatchHistoryItem[];
      };
      const entry = profileMatches.matches.find((m) => m.tournament?.tournamentCode === code);
      expect(entry).toBeDefined();
      expect(entry!.opponent.username).toBe(p2.user.username);
      expect(entry!.tournament?.tournamentName).toBe('Open Blitz Cup');
      expect(entry!.tournament?.roundLabel).toBe('Final');
    } finally {
      await p1.close();
      await p2.close();
      await outsider.close();
    }
  });
});
