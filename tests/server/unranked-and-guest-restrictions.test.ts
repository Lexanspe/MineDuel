import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  ERROR_CODES,
  RANKED_BOARD_CONFIG,
  S2C_EVENTS,
  type BoardSyncPayload,
  type ErrorPayload,
  type MatchCountdownPayload,
  type MatchEndedPayload,
  type MatchFoundPayload,
  type QueueStatusPayload,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createGuestTestClient, createTestClient } from './testHelpers';

describe('Unranked matchmaking & guest Ranked/Elo restrictions', () => {
  const servers: GameServerInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
  });

  async function startServer(clockFn?: () => number) {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage: new InMemoryStorage(),
      countdownMs: 40,
      queueTickMs: 50,
      ...(clockFn ? { clockNowMs: clockFn } : {}),
    });
    servers.push(server);
    return server;
  }

  it('forbids guest accounts from entering Ranked queues in both No-Guess and Classic', async () => {
    const server = await startServer();
    const guest = await createGuestTestClient(server.url, server.wsUrl, 'GuestTry');

    try {
      const idx1 = guest.messages.length;
      guest.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess', ranked: true });
      const err1 = await guest.waitFor<ErrorPayload>(S2C_EVENTS.ERROR, undefined, 4000, idx1);
      expect(err1.code).toBe(ERROR_CODES.GUEST_RANKED_FORBIDDEN);
      expect(server.managers.queueManager.getQueueState(guest.user.userId)).toBeNull();

      // Default ranked flag (omitted) is also treated as Ranked and blocked for guests.
      const idx2 = guest.messages.length;
      guest.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic' });
      const err2 = await guest.waitFor<ErrorPayload>(S2C_EVENTS.ERROR, undefined, 4000, idx2);
      expect(err2.code).toBe(ERROR_CODES.GUEST_RANKED_FORBIDDEN);
      expect(server.managers.queueManager.getQueueState(guest.user.userId)).toBeNull();
    } finally {
      await guest.close();
    }
  });

  it('lets guests and registered players play Unranked with zero exposed Elo or Elo changes', async () => {
    const server = await startServer();
    const guest = await createGuestTestClient(server.url, server.wsUrl, 'GuestPlay');
    const reg = await createTestClient(server.url, server.wsUrl, 'RegPlay');

    try {
      expect(guest.user.isGuest).toBe(true);
      expect('noGuessElo' in guest.user).toBe(false);
      expect('classicElo' in guest.user).toBe(false);

      guest.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess', ranked: false });
      const qs = await guest.waitFor<QueueStatusPayload>(S2C_EVENTS.QUEUE_STATUS, (q) => q.status === 'QUEUED');
      expect(qs.mode).toBe('no_guess');
      expect(qs.isRanked).toBe(false);
      expect(qs.boardConfig).toEqual(RANKED_BOARD_CONFIG);

      reg.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess', ranked: false });
      const found = await guest.waitFor<MatchFoundPayload>(S2C_EVENTS.MATCH_FOUND);
      expect(found.isRanked).toBe(false);
      for (const pl of found.players) {
        expect('elo' in pl).toBe(false);
      }

      const cd = await reg.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      expect(cd.isRanked).toBe(false);
      for (const pl of cd.players) {
        expect('elo' in pl).toBe(false);
      }

      // Reconnect sync must also omit elo.
      await reg.disconnect();
      await reg.reconnect();
      const sync = await reg.waitFor<BoardSyncPayload>(S2C_EVENTS.BOARD_SYNC);
      expect(sync.isRanked).toBe(false);
      for (const pl of sync.players) {
        expect('elo' in pl).toBe(false);
      }

      await guest.waitFor(S2C_EVENTS.MATCH_STARTED);
      guest.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd.matchId });
      const end = await reg.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED);
      expect(end.isRanked).toBe(false);
      expect(end.eloChanges).toEqual([]);

      // Neither player's internal Ranked Elo or W-L-D changed.
      const storedGuest = await server.storage.getUserById(guest.user.userId);
      const storedReg = await server.storage.getUserById(reg.user.userId);
      expect(storedGuest?.noGuessElo).toBe(1200);
      expect(storedGuest?.noGuessWins).toBe(0);
      expect(storedGuest?.noGuessLosses).toBe(0);
      expect(storedReg?.noGuessElo).toBe(1200);
      expect(storedReg?.noGuessWins).toBe(0);
      expect(storedReg?.noGuessLosses).toBe(0);

      // Saved match summary omits eloBefore / eloAfter.
      const recent = await server.storage.listRecentMatches(5, reg.user.userId);
      expect(recent).toHaveLength(1);
      expect(recent[0]!.isRanked).toBe(false);
      for (const p of recent[0]!.players) {
        expect('eloBefore' in p).toBe(false);
        expect('eloAfter' in p).toBe(false);
      }
    } finally {
      await guest.close();
      await reg.close();
    }
  });

  it('pairs Unranked players using hidden Elo and expands the window over wait time', async () => {
    let fakeNow = 100_000;
    const server = await startServer(() => fakeNow);

    const lowA = await createTestClient(server.url, server.wsUrl, 'LowA');
    const lowB = await createTestClient(server.url, server.wsUrl, 'LowB');
    const high = await createTestClient(server.url, server.wsUrl, 'High');

    try {
      const sA = (await server.storage.getUserById(lowA.user.userId))!;
      const sB = (await server.storage.getUserById(lowB.user.userId))!;
      const sH = (await server.storage.getUserById(high.user.userId))!;
      await server.storage.saveUser({ ...sA, classicElo: 1200 });
      await server.storage.saveUser({ ...sB, classicElo: 1240 });
      await server.storage.saveUser({ ...sH, classicElo: 1900 });

      // High queues first, then LowA (diff 700 > initial Unranked window 250) -> no match yet.
      high.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic', ranked: false });
      await high.waitFor<QueueStatusPayload>(S2C_EVENTS.QUEUE_STATUS, (q) => q.status === 'QUEUED');
      lowA.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic', ranked: false });
      await lowA.waitFor<QueueStatusPayload>(S2C_EVENTS.QUEUE_STATUS, (q) => q.status === 'QUEUED');
      expect(server.managers.matchManager.activeCount).toBe(0);

      // LowB (1240) joins -> immediately matches LowA (1200), NOT High (1900).
      lowB.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic', ranked: false });
      const foundA = await lowA.waitFor<MatchFoundPayload>(S2C_EVENTS.MATCH_FOUND);
      const foundB = await lowB.waitFor<MatchFoundPayload>(S2C_EVENTS.MATCH_FOUND);
      expect(foundA.matchId).toBe(foundB.matchId);
      expect(foundA.players.map((p) => p.userId).sort()).toEqual([lowA.user.userId, lowB.user.userId].sort());
      expect(foundA.isRanked).toBe(false);
      expect(server.managers.queueManager.getQueueState(high.user.userId)).toEqual({
        mode: 'classic',
        isRanked: false,
      });

      // Finish LowA vs LowB match, then re-queue LowA and advance clock so expanding window matches High (diff 700).
      lowA.send(C2S_EVENTS.GAME_FORFEIT, { matchId: foundA.matchId });
      await lowA.waitFor(S2C_EVENTS.MATCH_ENDED);
      await lowB.waitFor(S2C_EVENTS.MATCH_ENDED);

      const reQueueIdx = lowA.messages.length;
      const highWideIdx = high.messages.length;
      lowA.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic', ranked: false });
      await lowA.waitFor<QueueStatusPayload>(
        S2C_EVENTS.QUEUE_STATUS,
        (q) => q.status === 'QUEUED' && q.isRanked === false,
        4000,
        reQueueIdx,
      );
      expect(server.managers.queueManager.getQueueState(lowA.user.userId)).toEqual({
        mode: 'classic',
        isRanked: false,
      });

      // Advance clock by 16s -> window = 250 + 4 * 150 = 850 >= 700 -> High & LowA pair!
      fakeNow += 16_000;
      const foundWide = await high.waitFor<MatchFoundPayload>(S2C_EVENTS.MATCH_FOUND, undefined, 4000, highWideIdx);
      expect(foundWide.isRanked).toBe(false);
      expect(foundWide.players.map((p) => p.userId).sort()).toEqual([high.user.userId, lowA.user.userId].sort());
      for (const pl of foundWide.players) {
        expect('elo' in pl).toBe(false);
      }
    } finally {
      await lowA.close();
      await lowB.close();
      await high.close();
    }
  });
});
