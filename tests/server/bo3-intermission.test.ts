import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  S2C_EVENTS,
  type MatchCountdownPayload,
  type MatchFoundPayload,
  type MatchStartedPayload,
  type RoundEndedPayload,
  type RoundReadyStatePayload,
} from '@minesweeper/protocol';
import { createDefaultConfig } from '../../apps/server/src/config';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createTestClient } from './testHelpers';

async function startBo3Room(server: GameServerInstance, hostName: string, guestName: string) {
  const host = await createTestClient(server.url, server.wsUrl, hostName);
  const guest = await createTestClient(server.url, server.wsUrl, guestName);

  host.send(C2S_EVENTS.ROOM_CREATE, {
    mode: 'no_guess',
    boardConfig: { width: 9, height: 9, mines: 10 },
    bestOf: 3,
  });
  const rs = await host.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);
  guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode: rs.room.roomCode });
  await guest.waitFor(S2C_EVENTS.ROOM_STATE);
  guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
  await host.waitFor<{ room: { members: Array<{ ready: boolean }> } }>(
    S2C_EVENTS.ROOM_STATE,
    (x) => x.room.members.length === 2 && x.room.members.every((m) => m.ready),
  );
  host.send(C2S_EVENTS.ROOM_START, {});

  const cd1 = await host.waitFor<MatchCountdownPayload>(
    S2C_EVENTS.MATCH_COUNTDOWN,
    (c) => c.roundNumber === 1,
  );
  await host.waitFor(
    S2C_EVENTS.MATCH_STARTED,
    (s: { roundNumber: number }) => s.roundNumber === 1,
  );

  // Trigger a Round 1 loss for guest to enter Bo3 intermission cleanly.
  const match = server.managers.matchManager.getMatchById(cd1.matchId)!;
  const board = (match as unknown as { round: { board: { width: number; mines: Uint8Array } } }).round
    .board;
  const mineIdx = Array.from(board.mines).findIndex((v) => v === 1);
  guest.send(C2S_EVENTS.GAME_REVEAL, {
    matchId: cd1.matchId,
    roundNumber: 1,
    x: mineIdx % board.width,
    y: Math.floor(mineIdx / board.width),
  });

  const r1End = await host.waitFor<RoundEndedPayload>(
    S2C_EVENTS.ROUND_ENDED,
    (r) => r.roundNumber === 1,
  );
  expect(r1End.seriesComplete).toBe(false);
  return { host, guest, cd1, r1End };
}

describe('Bo3 inter-round countdown and Ready sync', () => {
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('defaults server intermissionMs to 10 seconds and matchFoundDelayMs to 3 seconds', () => {
    const defaults = createDefaultConfig();
    expect(defaults.intermissionMs).toBe(10_000);
    expect(defaults.matchFoundDelayMs).toBe(3000);
  });

  it('keeps MATCH_FOUND join delay for queue matches and skips it for Private Room starts', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      matchFoundDelayMs: 200,
      countdownMs: 200,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'SepHost');
    const guest = await createTestClient(server.url, server.wsUrl, 'SepGuest');

    try {
      // 1. Private Room match: skips MATCH_FOUND join delay and starts MATCH_COUNTDOWN immediately.
      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'no_guess',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 1,
      });
      const rs = await host.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);
      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode: rs.room.roomCode });
      await guest.waitFor(S2C_EVENTS.ROOM_STATE);
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await host.waitFor<{ room: { members: Array<{ ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2 && x.room.members.every((m) => m.ready),
      );
      host.send(C2S_EVENTS.ROOM_START, {});

      const roomFound = await host.waitFor<MatchFoundPayload>(S2C_EVENTS.MATCH_FOUND);
      expect(roomFound.roomCode).toBe(rs.room.roomCode);
      expect(roomFound.joinAtMs).toBe(roomFound.serverNowMs);

      const roomCd = await host.waitFor<MatchCountdownPayload>(
        S2C_EVENTS.MATCH_COUNTDOWN,
        (c) => c.matchId === roomFound.matchId && c.roundNumber === 1,
        150,
      );
      expect(roomCd.playStartMs - roomCd.countdownStartMs).toBe(200);

      const roomStarted = await host.waitFor<MatchStartedPayload>(
        S2C_EVENTS.MATCH_STARTED,
        (s) => s.matchId === roomFound.matchId && s.roundNumber === 1,
        1000,
      );
      expect(roomStarted.playStartMs).toBe(roomStarted.serverNowMs);

      host.send(C2S_EVENTS.GAME_FORFEIT, { matchId: roomFound.matchId });
      await host.waitFor(S2C_EVENTS.MATCH_ENDED, (e: { matchId: string }) => e.matchId === roomFound.matchId);
      host.send(C2S_EVENTS.ROOM_LEAVE, {});
      guest.send(C2S_EVENTS.ROOM_LEAVE, {});
      await new Promise((r) => setTimeout(r, 40));

      // 2. Matchmaking queue match: keeps MATCH_FOUND join delay before MATCH_COUNTDOWN.
      host.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess', ranked: false });
      guest.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess', ranked: false });

      const qFound = await host.waitFor<MatchFoundPayload>(
        S2C_EVENTS.MATCH_FOUND,
        (f) => f.matchId !== roomFound.matchId,
      );
      expect(qFound.roomCode).toBeNull();
      expect(typeof qFound.joinAtMs).toBe('number');
      expect(typeof qFound.serverNowMs).toBe('number');
      expect(qFound.joinAtMs! - qFound.serverNowMs!).toBe(200);

      await expect(
        host.waitFor<MatchCountdownPayload>(
          S2C_EVENTS.MATCH_COUNTDOWN,
          (c) => c.matchId === qFound.matchId && c.roundNumber === 1,
          100,
        ),
      ).rejects.toThrow();

      const qCd = await host.waitFor<MatchCountdownPayload>(
        S2C_EVENTS.MATCH_COUNTDOWN,
        (c) => c.matchId === qFound.matchId && c.roundNumber === 1,
        1000,
      );
      expect(qCd.playStartMs - qCd.countdownStartMs).toBe(200);

      const qStarted = await host.waitFor<MatchStartedPayload>(
        S2C_EVENTS.MATCH_STARTED,
        (s) => s.matchId === qFound.matchId && s.roundNumber === 1,
        1000,
      );
      expect(qStarted.playStartMs).toBe(qStarted.serverNowMs);
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('broadcasts live ready state for single-player Ready, ignores duplicates, and advances immediately when both Ready', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
      intermissionMs: 5000,
    });
    const { host, guest, cd1, r1End } = await startBo3Room(server, 'ReadyHost', 'ReadyGuest');

    try {
      expect(r1End.nextRoundStartsAtMs).not.toBeNull();
      const startedAt = Date.now();

      // Host marks Ready first — both players receive ROUND_READY_STATE with only host ID.
      host.send(C2S_EVENTS.ROUND_NEXT, { matchId: cd1.matchId, roundNumber: 1 });
      const hostState1 = await host.waitFor<RoundReadyStatePayload>(
        S2C_EVENTS.ROUND_READY_STATE,
        (p) => p.roundNumber === 1 && p.readyUserIds.length === 1,
      );
      const guestState1 = await guest.waitFor<RoundReadyStatePayload>(
        S2C_EVENTS.ROUND_READY_STATE,
        (p) => p.roundNumber === 1 && p.readyUserIds.length === 1,
      );
      expect(hostState1.readyUserIds).toEqual([host.user.userId]);
      expect(guestState1.readyUserIds).toEqual([host.user.userId]);
      expect(hostState1.nextRoundStartsAtMs).toBe(r1End.nextRoundStartsAtMs);

      // Duplicate Ready from host is ignored and Round 2 does not start prematurely.
      host.send(C2S_EVENTS.ROUND_NEXT, { matchId: cd1.matchId, roundNumber: 1 });
      await expect(
        host.waitFor<MatchCountdownPayload>(
          S2C_EVENTS.MATCH_COUNTDOWN,
          (c) => c.roundNumber === 2,
          180,
        ),
      ).rejects.toThrow();

      // Guest marks Ready — both IDs broadcast and Round 2 starts immediately well before 5s.
      guest.send(C2S_EVENTS.ROUND_NEXT, { matchId: cd1.matchId, roundNumber: 1 });
      const hostState2 = await host.waitFor<RoundReadyStatePayload>(
        S2C_EVENTS.ROUND_READY_STATE,
        (p) => p.roundNumber === 1 && p.readyUserIds.length === 2,
      );
      expect(hostState2.readyUserIds).toContain(host.user.userId);
      expect(hostState2.readyUserIds).toContain(guest.user.userId);

      const cd2 = await host.waitFor<MatchCountdownPayload>(
        S2C_EVENTS.MATCH_COUNTDOWN,
        (c) => c.roundNumber === 2,
        1000,
      );
      expect(cd2.roundNumber).toBe(2);
      expect(Date.now() - startedAt).toBeLessThan(2000);
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('auto-advances to Round 2 when the intermission countdown expires', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
      intermissionMs: 180,
    });
    const { host, guest } = await startBo3Room(server, 'AutoHost', 'AutoGuest');

    try {
      const cd2 = await host.waitFor<MatchCountdownPayload>(
        S2C_EVENTS.MATCH_COUNTDOWN,
        (c) => c.roundNumber === 2,
        1200,
      );
      expect(cd2.roundNumber).toBe(2);
    } finally {
      await host.close();
      await guest.close();
    }
  });
});
