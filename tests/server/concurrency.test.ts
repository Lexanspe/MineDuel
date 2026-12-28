import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  S2C_EVENTS,
  type BoardDeltaPayload,
  type MatchCountdownPayload,
  type RoundEndedPayload,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createTestClient } from './testHelpers';

describe('Concurrency & race conditions near match end', () => {
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('resolves simultaneous winning clicks in No-Guess mode to exactly one round.ended and one Elo update', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
    const p1 = await createTestClient(server.url, server.wsUrl, 'RaceA');
    const p2 = await createTestClient(server.url, server.wsUrl, 'RaceB');

    try {
      p1.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess' });
      p2.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess' });

      const cd = await p1.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      await p1.waitFor(S2C_EVENTS.MATCH_STARTED);
      await p2.waitFor(S2C_EVENTS.MATCH_STARTED);

      // Prepare both players with ONLY 1 unrevealed safe cell left, using internal test handle.
      const session = server.managers.matchManager.getMatchById(cd.matchId)!;
      const internal = session as unknown as {
        round: {
          board: { width: number; height: number; totalCells: number; mines: Uint8Array };
          players: Map<string, { state: { revealed: Uint8Array; revealedSafeCount: number } }>;
        };
      };
      const board = internal.round.board;
      let lastSafeIdx = -1;
      for (let i = 0; i < board.totalCells; i++) {
        if (board.mines[i] === 0 && internal.round.players.get(p1.user.userId)!.state.revealed[i] === 0) {
          lastSafeIdx = i;
          break;
        }
      }
      expect(lastSafeIdx).toBeGreaterThanOrEqual(0);

      for (const uid of [p1.user.userId, p2.user.userId]) {
        const st = internal.round.players.get(uid)!.state;
        let count = 0;
        for (let i = 0; i < board.totalCells; i++) {
          if (board.mines[i] === 0 && i !== lastSafeIdx) {
            st.revealed[i] = 1;
            count++;
          }
        }
        st.revealedSafeCount = count;
      }

      const lx = lastSafeIdx % board.width;
      const ly = Math.floor(lastSafeIdx / board.width);

      // Fire simultaneous finishing clicks from both clients.
      await Promise.all([
        Promise.resolve().then(() =>
          p1.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: lx, y: ly }),
        ),
        Promise.resolve().then(() =>
          p2.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: lx, y: ly }),
        ),
      ]);

      const end1 = await p1.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED);
      const end2 = await p2.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED);
      expect(end1.winnerUserId).toBe(end2.winnerUserId);
      expect(end1.replayId).toBe(end2.replayId);

      // Allow any duplicate events (if bugged) to arrive, then assert strictly ONE round.ended & ONE match.ended.
      await new Promise((r) => setTimeout(r, 120));
      expect(p1.messages.filter((m) => m.event === S2C_EVENTS.ROUND_ENDED).length).toBe(1);
      expect(p1.messages.filter((m) => m.event === S2C_EVENTS.MATCH_ENDED).length).toBe(1);
    } finally {
      await p1.close();
      await p2.close();
    }
  });

  it('prevents double penalty and locks the board on rapid duplicate clicks on the same Classic mine', async () => {
    let nowMs = 1_000_000;
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
      clockNowMs: () => nowMs,
    });
    const p1 = await createTestClient(server.url, server.wsUrl, 'DupMine');
    const p2 = await createTestClient(server.url, server.wsUrl, 'Other');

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

      const session = server.managers.matchManager.getMatchById(cd.matchId)!;
      const board = (session as unknown as { round: { board: { width: number; mines: Uint8Array } } }).round.board;
      const mineIdx = board.mines.indexOf(1);
      const mx = mineIdx % board.width;
      const my = Math.floor(mineIdx / board.width);

      // Fire 5 rapid clicks on the exact same mine. First triggers 3s lockout; next 4 are rejected!
      for (let i = 0; i < 5; i++) {
        p1.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my, seq: i + 1 });
      }
      const first = await p1.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA, (d) => d.ackSeq === 1);
      expect(first.mistakeCount).toBe(1);
      expect(first.penaltyMs).toBe(0);
      expect(first.lockoutEndsAtMs).toBe(nowMs + 3000);
      const err = await p1.waitFor<{ code: string; seq?: number }>(S2C_EVENTS.ERROR, (e) => e.seq === 2);
      expect(err.code).toBe('INVALID_ACTION');

      // Flagging during lockout is also rejected via FLAG_RECONCILE.
      p1.send(C2S_EVENTS.GAME_FLAG, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my, flagged: true, seq: 99 });
      const rec = await p1.waitFor<{ ackSeq?: number; reason: string; state: string }>(
        S2C_EVENTS.FLAG_RECONCILE,
        (f) => f.ackSeq === 99,
      );
      expect(rec.reason).toBe('LOCKED_OUT');
      expect(rec.state).toBe('mine_hit');
    } finally {
      await p1.close();
      await p2.close();
    }
  });

  it('enforces escalating Classic lockouts (3s->6s->9s->12s cap), converts red X to locked_flag, and resolves immediately on solve', async () => {
    let nowMs = 2_000_000;
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
      clockNowMs: () => nowMs,
    });
    const p1 = await createTestClient(server.url, server.wsUrl, 'Leader');
    const p2 = await createTestClient(server.url, server.wsUrl, 'Chaser');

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
      await p2.waitFor(S2C_EVENTS.MATCH_STARTED);

      const session = server.managers.matchManager.getMatchById(cd.matchId)!;
      const internal = session as unknown as {
        round: {
          board: { width: number; totalCells: number; mines: Uint8Array };
          players: Map<string, { state: { revealed: Uint8Array; revealedSafeCount: number } }>;
        };
      };
      const board = internal.round.board;
      const mineIndices: number[] = [];
      for (let i = 0; i < board.totalCells; i++) {
        if (board.mines[i] === 1) mineIndices.push(i);
      }

      // Hit 5 mines sequentially advancing clock past each escalating lockout: 3s, 6s, 9s, 12s, 12s.
      const expectedDurations = [3000, 6000, 9000, 12000, 12000];
      for (let i = 0; i < expectedDurations.length; i++) {
        const mIdx = mineIndices[i]!;
        const mx = mIdx % board.width;
        const my = Math.floor(mIdx / board.width);
        const hitAt = nowMs;
        const seq = 100 + i;
        p2.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my, seq });
        const delta = await p2.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA, (d) => d.ackSeq === seq);
        expect(delta.mistakeCount).toBe(i + 1);
        expect(delta.penaltyMs).toBe(0);
        expect(delta.deltas).toEqual([{ x: mx, y: my, state: 'mine_hit' }]);
        expect(delta.lockoutEndsAtMs).toBe(hitAt + expectedDurations[i]!);

        // Opponent receives lockoutEndsAtMs via progress update.
        const oppProg = await p1.waitFor<{ lockoutEndsAtMs?: number | null; mistakeCount: number }>(
          S2C_EVENTS.OPPONENT_PROGRESS,
          (o) => o.mistakeCount === i + 1,
        );
        expect(oppProg.lockoutEndsAtMs).toBe(hitAt + expectedDurations[i]!);

        // Advance clock to lockout expiration -> next action converts red X into locked_flag.
        nowMs = hitAt + expectedDurations[i]!;
        p2.send(C2S_EVENTS.GAME_FLAG, {
          matchId: cd.matchId,
          roundNumber: 1,
          x: mx,
          y: my,
          flagged: false,
          seq: 200 + i,
        });
        const lockDelta = await p2.waitFor<BoardDeltaPayload>(
          S2C_EVENTS.BOARD_DELTA,
          (d) => d.deltas.some((c) => c.x === mx && c.y === my && c.state === 'locked_flag'),
        );
        expect(lockDelta.lockoutEndsAtMs).toBeNull();
        expect(lockDelta.flagCount).toBe(i + 1);
        expect(lockDelta.remainingMinesEstimate).toBe(10 - (i + 1));

        const lockedRec = await p2.waitFor<{ ackSeq?: number; reason: string; state: string }>(
          S2C_EVENTS.FLAG_RECONCILE,
          (f) => f.ackSeq === 200 + i,
        );
        expect(lockedRec.reason).toBe('LOCKED_FLAG');
        expect(lockedRec.state).toBe('locked_flag');
      }

      // Leader solving first ends Classic round immediately with SOLVED_FIRST (no chase timer).
      const p1State = internal.round.players.get(p1.user.userId)!.state;
      let lastSafeIdx = -1;
      let cnt = 0;
      for (let i = 0; i < board.totalCells; i++) {
        if (board.mines[i] === 0 && p1State.revealed[i] === 0) {
          if (lastSafeIdx === -1) {
            lastSafeIdx = i;
          } else {
            p1State.revealed[i] = 1;
            cnt++;
          }
        } else if (p1State.revealed[i] === 1) {
          cnt++;
        }
      }
      p1State.revealedSafeCount = cnt;
      p1.send(C2S_EVENTS.GAME_REVEAL, {
        matchId: cd.matchId,
        roundNumber: 1,
        x: lastSafeIdx % board.width,
        y: Math.floor(lastSafeIdx / board.width),
      });

      const ended = await p1.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED);
      expect(ended.winnerUserId).toBe(p1.user.userId);
      expect(ended.reason).toBe('SOLVED_FIRST');
    } finally {
      await p1.close();
      await p2.close();
    }
  });
});
