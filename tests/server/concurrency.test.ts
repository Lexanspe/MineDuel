import { afterEach, describe, expect, it } from 'vitest';
import {
  C2S_EVENTS,
  S2C_EVENTS,
  type BoardDeltaPayload,
  type ClassicChasePayload,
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

  it('prevents double penalty on rapid duplicate clicks on the same Classic mine', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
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

      // Fire 5 simultaneous clicks on the exact same mine.
      for (let i = 0; i < 5; i++) {
        p1.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my, seq: i + 1 });
      }
      const last = await p1.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA, (d) => d.ackSeq === 5);
      expect(last.mistakeCount).toBe(1);
      expect(last.penaltyMs).toBe(5000);
    } finally {
      await p1.close();
      await p2.close();
    }
  });

  it('resolves Classic chase deadline cleanly when trailing player exceeds leader final time via mine hit', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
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
      const p1State = internal.round.players.get(p1.user.userId)!.state;
      let lastSafeIdx = -1;
      for (let i = 0; i < board.totalCells; i++) {
        if (board.mines[i] === 0 && p1State.revealed[i] === 0) {
          lastSafeIdx = i;
          break;
        }
      }
      let cnt = 0;
      for (let i = 0; i < board.totalCells; i++) {
        if (board.mines[i] === 0 && i !== lastSafeIdx) {
          p1State.revealed[i] = 1;
          cnt++;
        }
      }
      p1State.revealedSafeCount = cnt;

      // Leader finishes fast (<1s). Match MUST stay active for chaser (until elapsed > leaderFinalTime).
      // Wait 5ms? Even if leader finishes at 50ms, chaser's elapsed is ~50ms <= 50ms or slightly > 50ms.
      // Give chaser room by shifting playStartMs back? Better: hit 1 mine on leader FIRST so leader's final time is >= 5000ms!
      const mineIdx = board.mines.indexOf(1);
      const mx = mineIdx % board.width;
      const my = Math.floor(mineIdx / board.width);
      p1.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my });
      await p1.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA, (d) => d.mistakeCount === 1);

      p1.send(C2S_EVENTS.GAME_REVEAL, {
        matchId: cd.matchId,
        roundNumber: 1,
        x: lastSafeIdx % board.width,
        y: Math.floor(lastSafeIdx / board.width),
      });

      const chase = await p2.waitFor<ClassicChasePayload>(S2C_EVENTS.CLASSIC_CHASE);
      expect(chase.leaderUserId).toBe(p1.user.userId);
      expect(chase.chasingUserId).toBe(p2.user.userId);
      expect(chase.leaderFinalTimeMs).toBeGreaterThanOrEqual(5000);

      // Chaser hits 2 mines (+15s penalty) -> immediately exceeds leader's ~5s final time -> Leader wins immediately!
      const mineIdx2 = board.mines.indexOf(1, mineIdx + 1);
      p2.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my });
      p2.send(C2S_EVENTS.GAME_REVEAL, {
        matchId: cd.matchId,
        roundNumber: 1,
        x: mineIdx2 % board.width,
        y: Math.floor(mineIdx2 / board.width),
      });

      const ended = await p1.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED);
      expect(ended.winnerUserId).toBe(p1.user.userId);
      expect(ended.reason).toBe('OPPONENT_EXCEEDED_TIME');

      await new Promise((r) => setTimeout(r, 100));
      expect(p1.messages.filter((m) => m.event === S2C_EVENTS.ROUND_ENDED).length).toBe(1);
    } finally {
      await p1.close();
      await p2.close();
    }
  });
});
