import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  S2C_EVENTS,
  type BoardDeltaPayload,
  type FlagReconcilePayload,
  type MatchCountdownPayload,
  type MatchStartedPayload,
  type OpponentProgressPayload,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createTestClient } from './testHelpers';

describe('Server authority, secrecy, flag reconciliation, rate limits, & anomalies', () => {
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('never leaks mine locations or seed before round.ended and strips coordinates from opponent.progress', async () => {
    const storage = new InMemoryStorage();
    server = await createGameServer({
      port: 0,
      storage,
      countdownMs: 60,
      intermissionMs: 50,
    });
    const p1 = await createTestClient(server.url, server.wsUrl, 'Alice');
    const p2 = await createTestClient(server.url, server.wsUrl, 'Bob');

    try {
      p1.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess' });
      p2.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess' });

      const cd = await p1.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      expect('seed' in cd).toBe(false);
      expect('mines' in cd).toBe(false);

      const started = await p1.waitFor<MatchStartedPayload>(S2C_EVENTS.MATCH_STARTED);
      expect('seed' in started).toBe(false);
      expect('mines' in started).toBe(false);

      // Reveal an already-revealed cell? No, flag a revealed cell -> optimistic flag reconciliation!
      const revealedCell = started.initialDeltas[0]!;
      p1.send(C2S_EVENTS.GAME_FLAG, {
        matchId: cd.matchId,
        roundNumber: 1,
        x: revealedCell.x,
        y: revealedCell.y,
        flagged: true,
        seq: 77,
      });
      const rec = await p1.waitFor<FlagReconcilePayload>(S2C_EVENTS.FLAG_RECONCILE);
      expect(rec.ackSeq).toBe(77);
      expect(rec.state).toBe('revealed');
      expect(rec.reason).toBe('ALREADY_REVEALED');

      // Inspect opponent.progress sent to p2
      const oppProg = await p2.waitFor<OpponentProgressPayload>(S2C_EVENTS.OPPONENT_PROGRESS);
      expect(typeof oppProg.flagCount).toBe('number');
      expect(oppProg.clicks).toEqual(
        expect.objectContaining({
          left: expect.any(Number),
          right: expect.any(Number),
          chord: expect.any(Number),
          wasted: expect.any(Number),
        }),
      );
      expect('cells' in oppProg).toBe(false);
      expect('deltas' in oppProg).toBe(false);
      expect('x' in oppProg).toBe(false);
      expect('y' in oppProg).toBe(false);
      expect('mines' in oppProg).toBe(false);
      expect('seed' in oppProg).toBe(false);

      // Inspect all messages sent before round ends -> zero mine/seed keys.
      for (const m of [...p1.messages, ...p2.messages]) {
        const obj = m.payload as Record<string, unknown>;
        expect(obj).not.toHaveProperty('mines');
        expect(obj).not.toHaveProperty('seed');
      }

      // Now finish match by forfeit to verify seed/mines are revealed in round.ended.
      p2.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd.matchId });
      const end = await p1.waitFor<{ seed: string; mines: number[]; replayId: string }>(S2C_EVENTS.ROUND_ENDED);
      expect(typeof end.seed).toBe('string');
      expect(end.mines.length).toBe(40);

      // Verify replay endpoint serves persisted replay.
      const replayRes = await fetch(`${server.url}/api/replays/${end.replayId}`);
      expect(replayRes.status).toBe(200);
      const replay = (await replayRes.json()) as { mines: number[]; moves: unknown[] };
      expect(replay.mines.length).toBe(40);
      expect(replay.moves.length).toBeGreaterThanOrEqual(2);
    } finally {
      await p1.close();
      await p2.close();
    }
  });

  it('rate limits extreme action bursts and logs abnormal click rates and high 3BV/s', async () => {
    const storage = new InMemoryStorage();
    server = await createGameServer({
      port: 0,
      storage,
      countdownMs: 50,
      rateLimitMaxActionsPerSec: 15,
      anomalyClickRatePerSec: 5,
      anomalyMinIntervalMs: 50,
      anomalyMinIntervalStreak: 3,
      anomalyHigh3BvPerSec: 0.01,
      anomalyMin3BvForCheck: 1,
    });

    const p1 = await createTestClient(server.url, server.wsUrl, 'Spammer');
    const p2 = await createTestClient(server.url, server.wsUrl, 'Normal');

    try {
      p1.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'classic',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 1,
      });
      const r1 = await p1.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);
      p2.send(C2S_EVENTS.ROOM_JOIN, { roomCode: r1.room.roomCode });
      await p2.waitFor(S2C_EVENTS.ROOM_STATE);
      p2.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await p1.waitFor<{ room: { members: Array<{ ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2 && x.room.members.every((m) => m.ready),
      );
      p1.send(C2S_EVENTS.ROOM_START, {});
      const cd = await p1.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      await p1.waitFor(S2C_EVENTS.MATCH_STARTED);

      // Blast 25 actions instantaneously to trigger both anomaly logging and RATE_LIMITED.
      for (let i = 0; i < 25; i++) {
        p1.send(C2S_EVENTS.GAME_REVEAL, {
          matchId: cd.matchId,
          roundNumber: 1,
          x: cd.startCell.x,
          y: cd.startCell.y,
        });
      }

      const err = await p1.waitFor<{ code: string }>(S2C_EVENTS.ERROR, (e) => e.code === 'RATE_LIMITED');
      expect(err.code).toBe('RATE_LIMITED');

      const delta = await p1.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA);
      expect(delta.deltas).toEqual([]);

      // Also verify high 3BV/s anomaly logger directly via anomalyLogger.
      server.managers.anomalyLogger.recordRoundMetrics(p1.user.userId, p1.user.username, cd.matchId, 1, 50, 9.5, Date.now());
      await new Promise((r) => setTimeout(r, 20));
      const anomalies = await storage.listAnomalies(50);
      const types = new Set(anomalies.map((a) => a.type));
      expect(types.has('RATE_LIMITED')).toBe(true);
      expect(types.has('HIGH_CLICK_RATE')).toBe(true);
      expect(types.has('HIGH_3BV_PER_SEC')).toBe(true);
    } finally {
      await p1.close();
      await p2.close();
    }
  });
});
