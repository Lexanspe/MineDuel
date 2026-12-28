import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  C2S_EVENTS,
  ERROR_CODES,
  PROTOCOL_VERSION,
  RANKED_BOARD_CONFIG,
  S2C_EVENTS,
  type BoardDeltaPayload,
  type BoardSyncPayload,
  type MatchCountdownPayload,
  type MatchEndedPayload,
  type MatchStartedPayload,
  type RoundEndedPayload,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { createTestClient } from './testHelpers';

describe('Disconnect/Reconnect, dual Elo pools, and custom Bo3 rooms', () => {
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('keeps match running during disconnect and restores full state via board.sync on reconnect', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 60 });
    const p1 = await createTestClient(server.url, server.wsUrl, 'Reconnector');
    const p2 = await createTestClient(server.url, server.wsUrl, 'Stayer');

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
      await p1.waitFor<MatchStartedPayload>(S2C_EVENTS.MATCH_STARTED);

      // Access internal board in test ONLY to click a real mine & flag a known cell.
      const session = server.managers.matchManager.getMatchById(cd.matchId)!;
      const board = (session as unknown as { round: { board: { width: number; height: number; mines: Uint8Array } } }).round.board;
      const mineIdx = board.mines.indexOf(1);
      const mx = mineIdx % board.width;
      const my = Math.floor(mineIdx / board.width);
      const mineIdx2 = board.mines.indexOf(1, mineIdx + 1);
      const fx = mineIdx2 % board.width;
      const fy = Math.floor(mineIdx2 / board.width);

      // Flag mine 2 and hit mine 1 (+5s penalty)
      p1.send(C2S_EVENTS.GAME_FLAG, { matchId: cd.matchId, roundNumber: 1, x: fx, y: fy, flagged: true });
      await p1.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA, (d) => d.flagCount === 1);
      p1.send(C2S_EVENTS.GAME_REVEAL, { matchId: cd.matchId, roundNumber: 1, x: mx, y: my });
      await p1.waitFor<BoardDeltaPayload>(S2C_EVENTS.BOARD_DELTA, (d) => d.mistakeCount === 1);

      // Disconnect p1; wait 120ms while match keeps running normally.
      await p1.disconnect();
      const oppDc = await p2.waitFor<{ connected: boolean }>(S2C_EVENTS.OPPONENT_CONNECTION, (e) => e.connected === false);
      expect(oppDc.connected).toBe(false);
      await new Promise((r) => setTimeout(r, 120));

      // Reconnect p1 and verify board.sync restores revealed cells, flag, exploded mine, penalty, and elapsed > 100ms.
      await p1.reconnect();
      const sync = await p1.waitFor<BoardSyncPayload>(S2C_EVENTS.BOARD_SYNC);
      expect('seed' in sync).toBe(false);
      expect('mines' in sync).toBe(false);
      expect(sync.self.mistakeCount).toBe(1);
      expect(sync.self.penaltyMs).toBe(0);
      expect(sync.self.lockoutEndsAtMs).toBeGreaterThan(sync.serverNowMs);
      expect(sync.self.flagCount).toBe(1);
      expect(sync.self.elapsedMs).toBeGreaterThanOrEqual(100);
      expect(sync.self.cells.some((c) => c.x === mx && c.y === my && c.state === 'mine_hit')).toBe(true);
      expect(sync.self.cells.some((c) => c.x === fx && c.y === fy && c.state === 'flagged')).toBe(true);

      const oppBack = await p2.waitFor<{ connected: boolean }>(S2C_EVENTS.OPPONENT_CONNECTION, (e) => e.connected === true);
      expect(oppBack.connected).toBe(true);
    } finally {
      await p1.close();
      await p2.close();
    }
  });

  it('uses fixed 16x16/40 for Ranked and separates No-Guess Elo from Classic Elo', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });
    const p1 = await createTestClient(server.url, server.wsUrl, 'LadderA');
    const p2 = await createTestClient(server.url, server.wsUrl, 'LadderB');

    try {
      // Ranked No-Guess match
      p1.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess' });
      p2.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'no_guess' });
      const cd1 = await p1.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      expect(cd1.boardConfig).toEqual(RANKED_BOARD_CONFIG);
      await p1.waitFor(S2C_EVENTS.MATCH_STARTED);
      p2.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd1.matchId });
      const end1 = await p1.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED);
      expect(end1.winnerUserId).toBe(p1.user.userId);
      expect(end1.eloChanges[0]?.pool).toBe('no_guess');

      const u1AfterNG = await server.managers.authService.getStoredUser(p1.user.userId);
      const u2AfterNG = await server.managers.authService.getStoredUser(p2.user.userId);
      expect(u1AfterNG!.noGuessElo).toBeGreaterThan(1200);
      expect(u2AfterNG!.noGuessElo).toBeLessThan(1200);
      // Classic Elo MUST remain untouched!
      expect(u1AfterNG!.classicElo).toBe(1200);
      expect(u2AfterNG!.classicElo).toBe(1200);

      // Ranked Classic match
      const idx2 = p1.messages.length;
      p1.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic' });
      p2.send(C2S_EVENTS.QUEUE_JOIN, { mode: 'classic' });
      const cd2 = await p1.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN, undefined, 5000, idx2);
      expect(cd2.boardConfig).toEqual(RANKED_BOARD_CONFIG);
      await p1.waitFor(S2C_EVENTS.MATCH_STARTED, undefined, 5000, idx2);
      p1.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd2.matchId });
      const end2 = await p1.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED, undefined, 5000, idx2);
      expect(end2.winnerUserId).toBe(p2.user.userId);

      const u1AfterCL = await server.managers.authService.getStoredUser(p1.user.userId);
      const u2AfterCL = await server.managers.authService.getStoredUser(p2.user.userId);
      // No-Guess Elo MUST remain unchanged from Classic match!
      expect(u1AfterCL!.noGuessElo).toBe(u1AfterNG!.noGuessElo);
      expect(u2AfterCL!.noGuessElo).toBe(u2AfterNG!.noGuessElo);
      expect(u1AfterCL!.classicElo).toBeLessThan(1200);
      expect(u2AfterCL!.classicElo).toBeGreaterThan(1200);
    } finally {
      await p1.close();
      await p2.close();
    }
  });

  it('supports Custom Bo3 series with configurable board size and zero Elo impact', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
      intermissionMs: 5000,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'Host');
    const guest = await createTestClient(server.url, server.wsUrl, 'Guest');

    try {
      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'no_guess',
        boardConfig: { width: 12, height: 10, mines: 15 },
        bestOf: 3,
      });
      const rs = await host.waitFor<{ room: { roomCode: string; sharePath: string } }>(S2C_EVENTS.ROOM_STATE);
      expect(rs.room.sharePath).toBe(`/?room=${rs.room.roomCode}`);

      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode: rs.room.roomCode });
      await guest.waitFor(S2C_EVENTS.ROOM_STATE);
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await host.waitFor<{ room: { members: Array<{ ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2 && x.room.members.every((m) => m.ready),
      );
      host.send(C2S_EVENTS.ROOM_START, {});

      // Round 1 -> Guest hits a mine (Host leads 1-0, series NOT complete)
      const cd1 = await host.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN, (c) => c.roundNumber === 1);
      expect(cd1.boardConfig).toEqual({ width: 12, height: 10, mines: 15 });
      await host.waitFor(S2C_EVENTS.MATCH_STARTED, (s: { roundNumber: number }) => s.roundNumber === 1);
      const match1 = server.managers.matchManager.getMatchById(cd1.matchId)!;
      const r1Board = (match1 as unknown as { round: { board: { width: number; mines: Uint8Array } } }).round.board;
      const r1MineIdx = Array.from(r1Board.mines).findIndex((v) => v === 1);
      guest.send(C2S_EVENTS.GAME_REVEAL, {
        matchId: cd1.matchId,
        roundNumber: 1,
        x: r1MineIdx % r1Board.width,
        y: Math.floor(r1MineIdx / r1Board.width),
      });
      const r1End = await host.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED, (r) => r.roundNumber === 1);
      expect(r1End.seriesComplete).toBe(false);
      expect(r1End.scores[host.user.userId]).toBe(1);

      // Both players advance to Round 2 immediately via round.next
      host.send(C2S_EVENTS.ROUND_NEXT, { matchId: cd1.matchId, roundNumber: 1 });
      guest.send(C2S_EVENTS.ROUND_NEXT, { matchId: cd1.matchId, roundNumber: 1 });

      await host.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN, (c) => c.roundNumber === 2);
      await host.waitFor(S2C_EVENTS.MATCH_STARTED, (s: { roundNumber: number }) => s.roundNumber === 2);
      guest.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd1.matchId });
      const matchEnd = await host.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED);
      expect(matchEnd.winnerUserId).toBe(host.user.userId);
      expect(matchEnd.eloChanges).toEqual([]);
      expect(matchEnd.replayIds.length).toBe(2);

      const hAfter = await server.managers.authService.getStoredUser(host.user.userId);
      const gAfter = await server.managers.authService.getStoredUser(guest.user.userId);
      expect(hAfter!.noGuessElo).toBe(1200);
      expect(gAfter!.noGuessElo).toBe(1200);
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('forfeits the entire BO3 series immediately (including during intermission) without starting a next round', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 30,
      intermissionMs: 120,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'FfHost');
    const guest = await createTestClient(server.url, server.wsUrl, 'FfGuest');

    try {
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

      const cd1 = await host.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN, (c) => c.roundNumber === 1);
      await host.waitFor(S2C_EVENTS.MATCH_STARTED, (s: { roundNumber: number }) => s.roundNumber === 1);

      let sawRound2 = false;
      const trackRound2 = (m: MatchCountdownPayload) => {
        if (m.roundNumber === 2) sawRound2 = true;
        return false;
      };
      guest.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd1.matchId });
      const r1End = await host.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED, (r) => r.roundNumber === 1);
      expect(r1End.seriesComplete).toBe(true);
      expect(r1End.reason).toBe('FORFEIT');
      expect(r1End.winnerUserId).toBe(host.user.userId);
      const matchEnd = await host.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED);
      expect(matchEnd.winnerUserId).toBe(host.user.userId);
      expect(server.managers.matchManager.getMatchForUser(guest.user.userId)).toBeNull();
      expect(server.managers.matchManager.getMatchForUser(host.user.userId)).toBeNull();

      // Wait past intermissionMs to confirm no Round 2 countdown fires.
      await expect(
        guest.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN, trackRound2, 220),
      ).rejects.toThrow();
      expect(sawRound2).toBe(false);

      // Verify intermission forfeit also terminates a BO3 series before Round 2 starts.
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await host.waitFor<{ room: { members: Array<{ ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.every((m) => m.ready),
      );
      host.send(C2S_EVENTS.ROOM_START, {});
      const cd2 = await host.waitFor<MatchCountdownPayload>(
        S2C_EVENTS.MATCH_COUNTDOWN,
        (c) => c.matchId !== cd1.matchId && c.roundNumber === 1,
      );
      await host.waitFor(
        S2C_EVENTS.MATCH_STARTED,
        (s: { matchId: string; roundNumber: number }) => s.matchId === cd2.matchId && s.roundNumber === 1,
      );
      const m2 = server.managers.matchManager.getMatchById(cd2.matchId)!;
      const b2 = (m2 as unknown as { round: { board: { width: number; mines: Uint8Array } } }).round.board;
      const m2Mine = Array.from(b2.mines).findIndex((v) => v === 1);
      guest.send(C2S_EVENTS.GAME_REVEAL, {
        matchId: cd2.matchId,
        roundNumber: 1,
        x: m2Mine % b2.width,
        y: Math.floor(m2Mine / b2.width),
      });
      const interEnd = await host.waitFor<RoundEndedPayload>(
        S2C_EVENTS.ROUND_ENDED,
        (r) => r.matchId === cd2.matchId && r.roundNumber === 1,
      );
      expect(interEnd.seriesComplete).toBe(false);
      guest.send(C2S_EVENTS.GAME_FORFEIT, { matchId: cd2.matchId });
      const m2End = await host.waitFor<MatchEndedPayload>(
        S2C_EVENTS.MATCH_ENDED,
        (e) => e.matchId === cd2.matchId,
      );
      expect(m2End.winnerUserId).toBe(host.user.userId);
      expect(server.managers.matchManager.getMatchForUser(guest.user.userId)).toBeNull();
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('ends a tied Bo1 match cleanly as a DRAW without auto-replaying', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 30,
      intermissionMs: 100,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'DrawA');
    const guest = await createTestClient(server.url, server.wsUrl, 'DrawB');

    try {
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

      const cd = await host.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      await host.waitFor(S2C_EVENTS.MATCH_STARTED);
      const session = server.managers.matchManager.getMatchById(cd.matchId)!;
      // Trigger an exact draw resolution via internal finalizeRound to verify no auto-replay occurs.
      (
        session as unknown as {
          finalizeRound: (winner: string | null, reason: string, nowMs: number) => void;
        }
      ).finalizeRound(null, 'DRAW', Date.now());

      const rEnd = await host.waitFor<RoundEndedPayload>(S2C_EVENTS.ROUND_ENDED);
      expect(rEnd.winnerUserId).toBeNull();
      expect(rEnd.reason).toBe('DRAW');
      expect(rEnd.seriesComplete).toBe(true);
      expect(rEnd.nextRoundStartsAtMs).toBeNull();

      const mEnd = await host.waitFor<MatchEndedPayload>(S2C_EVENTS.MATCH_ENDED);
      expect(mEnd.winnerUserId).toBeNull();
      await expect(
        host.waitFor<MatchCountdownPayload>(
          S2C_EVENTS.MATCH_COUNTDOWN,
          (c) => c.matchId === cd.matchId && c.roundNumber === 2,
          200,
        ),
      ).rejects.toThrow();
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('rejects degenerate mine counts (like 40x30/1191) and clamps mines when switching mode', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 30 });
    const host = await createTestClient(server.url, server.wsUrl, 'BoundsHost');

    try {
      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'classic',
        boardConfig: { width: 40, height: 30, mines: 1191 },
        bestOf: 1,
      });
      const err1 = await host.waitFor<{ code: string; message: string }>(S2C_EVENTS.ERROR);
      expect(err1.code).toBe(ERROR_CODES.INVALID_BOARD_CONFIG);

      // Valid high-density Classic board (50% = 600 mines on 40x30).
      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'classic',
        boardConfig: { width: 40, height: 30, mines: 600 },
        bestOf: 1,
      });
      const created = await host.waitFor<{ room: { config: { mode: string; boardConfig: { mines: number } } } }>(
        S2C_EVENTS.ROOM_STATE,
      );
      expect(created.room.config.boardConfig.mines).toBe(600);

      // Switching from Classic -> No-Guess clamps 600 down to No-Guess max (floor(1200 * 0.28) = 336).
      host.send(C2S_EVENTS.ROOM_UPDATE_CONFIG, { mode: 'no_guess' });
      const clamped = await host.waitFor<{ room: { config: { mode: string; boardConfig: { mines: number } } } }>(
        S2C_EVENTS.ROOM_STATE,
        (r) => r.room.config.mode === 'no_guess',
      );
      expect(clamped.room.config.boardConfig.mines).toBe(336);

      // Explicitly requesting 400 mines in No-Guess mode is rejected by RoomManager.
      const errFromIdx = host.messages.length;
      host.send(C2S_EVENTS.ROOM_UPDATE_CONFIG, {
        boardConfig: { width: 40, height: 30, mines: 400 },
      });
      const err2 = await host.waitFor<{ code: string; message: string }>(
        S2C_EVENTS.ERROR,
        (e) => e.code === ERROR_CODES.INVALID_BOARD_CONFIG,
        5000,
        errFromIdx,
      );
      expect(err2.message).toContain('No-Guess');
    } finally {
      await host.close();
    }
  });

  it('enforces host authority on room.update_config, syncs live to non-host, and resets ready status on change', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'CfgHost');
    const guest = await createTestClient(server.url, server.wsUrl, 'CfgGuest');

    try {
      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'no_guess',
        boardConfig: { width: 16, height: 16, mines: 40 },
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

      // Non-host attempting to change settings must be rejected.
      const gErrIdx = guest.messages.length;
      guest.send(C2S_EVENTS.ROOM_UPDATE_CONFIG, { mode: 'classic' });
      const err = await guest.waitFor<{ code: string }>(S2C_EVENTS.ERROR, undefined, 4000, gErrIdx);
      expect(err.code).toBe('NOT_ROOM_HOST');

      // Host changing settings updates both players and resets non-host ready state.
      const hIdx = host.messages.length;
      const gIdx = guest.messages.length;
      host.send(C2S_EVENTS.ROOM_UPDATE_CONFIG, {
        mode: 'classic',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 5,
      });
      const guestUpdate = await guest.waitFor<{
        room: {
          config: { mode: string; boardConfig: { width: number; height: number; mines: number }; bestOf: number };
          members: Array<{ userId: string; isHost: boolean; ready: boolean }>;
        };
      }>(S2C_EVENTS.ROOM_STATE, undefined, 4000, gIdx);
      expect(guestUpdate.room.config).toEqual({
        mode: 'classic',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 5,
      });
      const guestMember = guestUpdate.room.members.find((m) => m.userId === guest.user.userId)!;
      const hostMember = guestUpdate.room.members.find((m) => m.userId === host.user.userId)!;
      expect(hostMember.ready).toBe(true);
      expect(guestMember.ready).toBe(false);

      // Starting before the non-host re-readies must fail with ROOM_NOT_READY.
      const hErrIdx = host.messages.length;
      host.send(C2S_EVENTS.ROOM_START, {});
      const startErr = await host.waitFor<{ code: string }>(S2C_EVENTS.ERROR, undefined, 4000, hErrIdx);
      expect(startErr.code).toBe('ROOM_NOT_READY');

      // Once guest readies again, host can start with the updated rules.
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await host.waitFor<{ room: { members: Array<{ ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2 && x.room.members.every((m) => m.ready),
        4000,
        hIdx,
      );
      host.send(C2S_EVENTS.ROOM_START, {});
      const cd = await host.waitFor<MatchCountdownPayload>(S2C_EVENTS.MATCH_COUNTDOWN);
      expect(cd.mode).toBe('classic');
      expect(cd.bestOf).toBe(5);
      expect(cd.boardConfig).toEqual({ width: 9, height: 9, mines: 10 });
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('resets guest ready status on disconnect/reconnect and lets the host kick a guest', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'KickHost');
    const guest = await createTestClient(server.url, server.wsUrl, 'KickGuest');
    try {
      host.send(C2S_EVENTS.ROOM_CREATE, { mode: 'no_guess', bestOf: 1 });
      const created = await host.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);
      const roomCode = created.room.roomCode;

      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode });
      await host.waitFor<{ room: { members: Array<{ userId: string }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2,
      );

      // Guest readies up.
      let hIdx = host.messages.length;
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await host.waitFor<{ room: { members: Array<{ userId: string; ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.find((m) => m.userId === guest.user.userId)?.ready === true,
        4000,
        hIdx,
      );

      // Simulate guest disconnect -> ready resets to false immediately.
      hIdx = host.messages.length;
      server.managers.roomManager.setConnected(guest.user.userId, false);
      const afterDisconnect = await host.waitFor<{
        room: { members: Array<{ userId: string; connected: boolean; ready: boolean }> };
      }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.find((m) => m.userId === guest.user.userId)?.connected === false,
        4000,
        hIdx,
      );
      expect(afterDisconnect.room.members.find((m) => m.userId === guest.user.userId)?.ready).toBe(false);

      // Reconnecting via setConnected / room.join must keep guest unready (never auto-ready).
      hIdx = host.messages.length;
      server.managers.roomManager.setConnected(guest.user.userId, true);
      const afterReconnect = await host.waitFor<{
        room: { members: Array<{ userId: string; connected: boolean; ready: boolean }> };
      }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.find((m) => m.userId === guest.user.userId)?.connected === true,
        4000,
        hIdx,
      );
      expect(afterReconnect.room.members.find((m) => m.userId === guest.user.userId)?.ready).toBe(false);

      // Re-ready and test re-join path directly resets ready to false too.
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      hIdx = host.messages.length;
      await host.waitFor<{ room: { members: Array<{ userId: string; ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.find((m) => m.userId === guest.user.userId)?.ready === true,
        4000,
        hIdx,
      );
      hIdx = host.messages.length;
      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode });
      const afterRejoin = await host.waitFor<{
        room: { members: Array<{ userId: string; ready: boolean }> };
      }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.find((m) => m.userId === guest.user.userId)?.ready === false,
        4000,
        hIdx,
      );
      expect(afterRejoin.room.members.find((m) => m.userId === guest.user.userId)?.ready).toBe(false);

      // Guest attempting to kick host is rejected with NOT_ROOM_HOST.
      const gErrIdx = guest.messages.length;
      guest.send(C2S_EVENTS.ROOM_KICK, { targetUserId: host.user.userId });
      const kickErr = await guest.waitFor<{ code: string }>(
        S2C_EVENTS.ERROR,
        (x) => x.code === 'NOT_ROOM_HOST',
        4000,
        gErrIdx,
      );
      expect(kickErr.code).toBe('NOT_ROOM_HOST');

      // Host kicking guest removes guest, sends ROOM_CLOSED reason, and frees host slot.
      hIdx = host.messages.length;
      host.send(C2S_EVENTS.ROOM_KICK, { targetUserId: guest.user.userId });
      const closed = await guest.waitFor<{ roomCode: string; reason: string }>(S2C_EVENTS.ROOM_CLOSED);
      expect(closed.roomCode).toBe(roomCode);
      expect(closed.reason).toBe('You were removed from the room by the host.');

      const afterKick = await host.waitFor<{
        room: { members: Array<{ userId: string }>; bannedUsers?: Array<{ userId: string; username: string }> };
      }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 1,
        4000,
        hIdx,
      );
      expect(afterKick.room.members[0]?.userId).toBe(host.user.userId);
      expect(afterKick.room.bannedUsers).toEqual([
        { userId: guest.user.userId, username: guest.user.username },
      ]);
      expect(server.managers.roomManager.getRoomCodeForUser(guest.user.userId)).toBeNull();

      // Kicked guest is auto-banned and blocked from rejoining with ROOM_BANNED.
      const gBanIdx = guest.messages.length;
      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode });
      const banErr = await guest.waitFor<{ code: string; message: string }>(
        S2C_EVENTS.ERROR,
        (x) => x.code === ERROR_CODES.ROOM_BANNED,
        4000,
        gBanIdx,
      );
      expect(banErr.message).toBe("You can't join this room because the host removed you.");

      // Host unbans guest -> bannedUsers clears and guest can rejoin cleanly without seeing bannedUsers.
      hIdx = host.messages.length;
      host.send(C2S_EVENTS.ROOM_UNBAN, { targetUserId: guest.user.userId });
      const afterUnban = await host.waitFor<{
        room: { bannedUsers?: Array<{ userId: string; username: string }> };
      }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => Array.isArray(x.room.bannedUsers) && x.room.bannedUsers.length === 0,
        4000,
        hIdx,
      );
      expect(afterUnban.room.bannedUsers).toEqual([]);

      const gJoinIdx = guest.messages.length;
      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode });
      const rejoined = await guest.waitFor<{
        room: { roomCode: string; bannedUsers?: unknown };
      }>(S2C_EVENTS.ROOM_STATE, (x) => x.room.roomCode === roomCode, 4000, gJoinIdx);
      expect(rejoined.room.bannedUsers).toBeUndefined();
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('guards private rooms across concurrent sockets without disrupting ready status or host connection', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'RoomDualHost');
    const guest = await createTestClient(server.url, server.wsUrl, 'RoomDualGuest');
    const guestSecondWs = new WebSocket(server.wsUrl);
    const secondMessages: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const waitSecond = (
      event: string,
      predicate?: (payload: Record<string, unknown>) => boolean,
      fromIndex = 0,
    ): Promise<Record<string, unknown>> => {
      for (let i = fromIndex; i < secondMessages.length; i++) {
        const m = secondMessages[i]!;
        if (m.event === event && (!predicate || predicate(m.payload))) {
          return Promise.resolve(m.payload);
        }
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 4000);
        const onMsg = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(raw.toString('utf8')) as { event: string; payload: Record<string, unknown> };
          if (parsed.event === event && (!predicate || predicate(parsed.payload))) {
            clearTimeout(timer);
            guestSecondWs.off('message', onMsg);
            resolve(parsed.payload);
          }
        };
        guestSecondWs.on('message', onMsg);
      });
    };
    try {
      await new Promise<void>((resolve, reject) => {
        guestSecondWs.once('open', () => resolve());
        guestSecondWs.once('error', reject);
      });
      guestSecondWs.on('message', (data) => {
        secondMessages.push(JSON.parse(data.toString('utf8')) as { event: string; payload: Record<string, unknown> });
      });

      host.send(C2S_EVENTS.ROOM_CREATE, { mode: 'no_guess', bestOf: 1 });
      const created = await host.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);
      const roomCode = created.room.roomCode;

      guest.send(C2S_EVENTS.ROOM_JOIN, { roomCode });
      await host.waitFor<{ room: { members: Array<{ userId: string }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.length === 2,
      );
      let hIdx = host.messages.length;
      guest.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await host.waitFor<{ room: { members: Array<{ userId: string; ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.find((m) => m.userId === guest.user.userId)?.ready === true,
        4000,
        hIdx,
      );

      // Second socket for the guest authenticates -> stays in lobby without resetting guest's ready status.
      const authIdx = secondMessages.length;
      guestSecondWs.send(
        JSON.stringify({
          event: C2S_EVENTS.AUTH_HELLO,
          payload: { token: guest.token, protocolVersion: PROTOCOL_VERSION },
        }),
      );
      const authOk = await waitSecond(S2C_EVENTS.AUTH_OK, undefined, authIdx);
      expect(authOk.activeRoomCode).toBeNull();
      const snap = server.managers.roomManager.getRoomSnapshot(roomCode);
      expect(snap?.members.find((m) => m.userId === guest.user.userId)?.ready).toBe(true);
      expect(snap?.members.find((m) => m.userId === guest.user.userId)?.connected).toBe(true);

      // Attempting queue.join or room.create from second socket is rejected with ALREADY_IN_ROOM.
      let sIdx = secondMessages.length;
      guestSecondWs.send(
        JSON.stringify({ event: C2S_EVENTS.QUEUE_JOIN, payload: { mode: 'no_guess', ranked: false } }),
      );
      const qErr = await waitSecond(S2C_EVENTS.ERROR, (p) => p.code === ERROR_CODES.ALREADY_IN_ROOM, sIdx);
      expect(qErr.message).toBe('Leave your current room before joining matchmaking.');

      sIdx = secondMessages.length;
      guestSecondWs.send(
        JSON.stringify({ event: C2S_EVENTS.ROOM_CREATE, payload: { mode: 'no_guess', bestOf: 1 } }),
      );
      const rErr = await waitSecond(S2C_EVENTS.ERROR, (p) => p.code === ERROR_CODES.ALREADY_IN_ROOM, sIdx);
      expect(rErr.message).toBe("You're already in a private room on another device.");

      // Closing the idle second socket does not disconnect or unready the guest in the room.
      await new Promise<void>((resolve) => {
        guestSecondWs.once('close', () => resolve());
        guestSecondWs.close();
      });
      await new Promise((r) => setTimeout(r, 100));
      const snapAfter = server.managers.roomManager.getRoomSnapshot(roomCode);
      expect(snapAfter?.members.find((m) => m.userId === guest.user.userId)?.connected).toBe(true);
      expect(snapAfter?.members.find((m) => m.userId === guest.user.userId)?.ready).toBe(true);
    } finally {
      if (guestSecondWs.readyState === WebSocket.OPEN || guestSecondWs.readyState === WebSocket.CONNECTING) {
        guestSecondWs.close();
      }
      await host.close();
      await guest.close();
    }
  });

  it('exposes activeRoom membership across devices and hands off room control via room.reclaim without kicking global session', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
    });
    const host = await createTestClient(server.url, server.wsUrl, 'HandoffHost');
    const guestA = await createTestClient(server.url, server.wsUrl, 'HandoffGuest');
    const guestBWs = new WebSocket(server.wsUrl);
    const guestBMessages: Array<{ event: string; payload: unknown }> = [];
    const waitB = <T = Record<string, unknown>>(
      event: string,
      pred?: (p: T) => boolean,
      timeoutMs = 3000,
      fromIndex = 0,
    ) =>
      new Promise<T>((resolve, reject) => {
        const check = (startIdx: number) => {
          for (let i = startIdx; i < guestBMessages.length; i++) {
            const m = guestBMessages[i]!;
            if (m.event === event && (!pred || pred(m.payload as T))) {
              clearTimeout(timer);
              guestBWs.off('message', onMsg);
              resolve(m.payload as T);
              return true;
            }
          }
          return false;
        };
        const timer = setTimeout(() => {
          guestBWs.off('message', onMsg);
          reject(new Error(`Timed out waiting for ${event} on guestB`));
        }, timeoutMs);
        const onMsg = () => {
          check(fromIndex);
        };
        guestBWs.on('message', onMsg);
        check(fromIndex);
      });

    try {
      await new Promise<void>((resolve, reject) => {
        guestBWs.once('open', () => resolve());
        guestBWs.once('error', reject);
      });
      guestBWs.on('message', (data) => {
        guestBMessages.push(JSON.parse(data.toString('utf8')));
      });

      host.send(C2S_EVENTS.ROOM_CREATE, {
        mode: 'no_guess',
        boardConfig: { width: 9, height: 9, mines: 10 },
        bestOf: 3,
      });
      const r1 = await host.waitFor<{ room: { roomCode: string } }>(S2C_EVENTS.ROOM_STATE);
      const roomCode = r1.room.roomCode;

      guestA.send(C2S_EVENTS.ROOM_JOIN, { roomCode });
      await guestA.waitFor(S2C_EVENTS.ROOM_STATE);
      guestA.send(C2S_EVENTS.ROOM_READY, { ready: true });
      await guestA.waitFor<{ room: { members: Array<{ userId: string; ready: boolean }> } }>(
        S2C_EVENTS.ROOM_STATE,
        (x) => x.room.members.some((m) => m.userId === guestA.user.userId && m.ready),
      );

      // Device B authenticates -> receives activeRoom summary on AUTH_OK without stealing control.
      const authIdx = guestBMessages.length;
      guestBWs.send(
        JSON.stringify({
          event: C2S_EVENTS.AUTH_HELLO,
          payload: { token: guestA.token, protocolVersion: PROTOCOL_VERSION },
        }),
      );
      const authOk = await waitB<{
        activeRoomCode: string | null;
        activeRoom: { roomCode: string; role: string; memberCount: number; maxMembers: number; status: string } | null;
      }>(S2C_EVENTS.AUTH_OK, undefined, 3000, authIdx);
      expect(authOk.activeRoomCode).toBeNull();
      expect(authOk.activeRoom).toEqual({
        roomCode,
        role: 'guest',
        memberCount: 2,
        maxMembers: 2,
        status: 'LOBBY',
      });

      // Non-controlling Device B sending ROOM_READY is ignored.
      guestBWs.send(JSON.stringify({ event: C2S_EVENTS.ROOM_READY, payload: { ready: false } }));
      await new Promise((r) => setTimeout(r, 80));
      expect(
        server.managers.roomManager
          .getRoomSnapshot(roomCode)
          ?.members.find((m) => m.userId === guestA.user.userId)?.ready,
      ).toBe(true);

      // Device B reclaims control -> Device B receives ROOM_STATE, Device A receives ROOM_REPLACED and stays connected.
      const bStateIdx = guestBMessages.length;
      guestBWs.send(JSON.stringify({ event: C2S_EVENTS.ROOM_RECLAIM, payload: { roomCode } }));

      const bState = await waitB<{ room: { roomCode: string } }>(
        S2C_EVENTS.ROOM_STATE,
        (p) => p.room.roomCode === roomCode,
        3000,
        bStateIdx,
      );
      expect(bState.room.roomCode).toBe(roomCode);

      const replaced = await guestA.waitFor<{ roomCode: string; reason: string }>(
        S2C_EVENTS.ROOM_REPLACED,
      );
      expect(replaced.roomCode).toBe(roomCode);
      expect(replaced.reason).toBe('Room opened on another device.');

      // Device A's global account session remains open and can ping normally.
      guestA.send(C2S_EVENTS.PING, { clientTimeMs: 1234 });
      const pong = await guestA.waitFor<{ clientTimeMs: number }>(S2C_EVENTS.PONG);
      expect(pong.clientTimeMs).toBe(1234);

      // Non-controlling Device A sending ROOM_READY is now ignored.
      guestA.send(C2S_EVENTS.ROOM_READY, { ready: false });
      await new Promise((r) => setTimeout(r, 80));
      expect(
        server.managers.roomManager
          .getRoomSnapshot(roomCode)
          ?.members.find((m) => m.userId === guestA.user.userId)?.ready,
      ).toBe(true);

      // Closing non-controlling Device A leaves Device B in control of the room.
      await guestA.close();
      await new Promise((r) => setTimeout(r, 80));
      expect(
        server.managers.roomManager
          .getRoomSnapshot(roomCode)
          ?.members.find((m) => m.userId === guestA.user.userId)?.connected,
      ).toBe(true);

      // Explicit ROOM_LEAVE from Device B removes membership and broadcasts ROOM_MEMBERSHIP: null.
      const mIdx = guestBMessages.length;
      guestBWs.send(JSON.stringify({ event: C2S_EVENTS.ROOM_LEAVE, payload: {} }));
      const cleared = await waitB<{ activeRoom: null }>(
        S2C_EVENTS.ROOM_MEMBERSHIP,
        (p) => p.activeRoom === null,
        3000,
        mIdx,
      );
      expect(cleared.activeRoom).toBeNull();
      expect(server.managers.roomManager.getRoomCodeForUser(guestA.user.userId)).toBeNull();
    } finally {
      if (guestBWs.readyState === WebSocket.OPEN || guestBWs.readyState === WebSocket.CONNECTING) {
        guestBWs.close();
      }
      await host.close();
      await guestA.close();
    }
  });
});
