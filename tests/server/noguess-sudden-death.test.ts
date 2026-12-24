import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createMemoryStorage, GameClient, type ClientSocket, type SocketHandlers } from '@minesweeper/client-sdk';
import {
  C2S_EVENTS,
  PROTOCOL_VERSION,
  S2C_EVENTS,
  type RoundEndedPayload,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';

function createNodeSocket(url: string, handlers: SocketHandlers): ClientSocket {
  const ws = new WebSocket(url);
  ws.on('open', () => handlers.onOpen());
  ws.on('message', (data) => handlers.onMessage(data.toString('utf8')));
  ws.on('close', (code, reason) => handlers.onClose(code, reason.toString('utf8')));
  ws.on('error', () => handlers.onError());
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(data: string) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    },
    close(code?: number, reason?: string) {
      ws.close(code, reason);
    },
  };
}

function waitForSnapshot(client: GameClient, predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  if (predicate()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(new Error(`Timed out waiting for GameClient state after ${timeoutMs}ms`));
    }, timeoutMs);
    const unsub = client.subscribe(() => {
      if (predicate()) {
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
  });
}

describe('No-Guess sudden death timer freeze & terminal statuses', () => {
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('freezes both players at identical server timestamp, sets terminal statuses, populates metrics, and locks winner client', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 50,
      intermissionMs: 5000,
    });

    const clientA = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: createMemoryStorage(),
    });
    const clientB = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: createMemoryStorage(),
    });

    let rawProbe: WebSocket | null = null;

    try {
      const userA = await clientA.register('WinnerPro', 'test-password-123');
      const userB = await clientB.register('LoserPro', 'test-password-123');
      await waitForSnapshot(clientA, () => clientA.getSnapshot().connectionStatus === 'CONNECTED');
      await waitForSnapshot(clientB, () => clientB.getSnapshot().connectionStatus === 'CONNECTED');

      clientA.joinQueue('no_guess');
      clientB.joinQueue('no_guess');

      await waitForSnapshot(clientA, () => clientA.getSnapshot().match?.phase === 'ACTIVE');
      await waitForSnapshot(clientB, () => clientB.getSnapshot().match?.phase === 'ACTIVE');

      const matchId = clientA.getSnapshot().match!.matchId;
      const session = server.managers.matchManager.getMatchById(matchId)!;
      const internal = session as unknown as {
        round: {
          board: { width: number; totalCells: number; mines: Uint8Array };
          players: Map<string, { state: { revealed: Uint8Array } }>;
        };
      };
      const board = internal.round.board;
      const revA = internal.round.players.get(userA.userId)!.state.revealed;

      // Pick a safe hidden cell for A and a mine for B.
      let safeIdx = -1;
      let mineIdx = -1;
      for (let i = 0; i < board.totalCells; i++) {
        if (safeIdx === -1 && board.mines[i] === 0 && revA[i] === 0) safeIdx = i;
        if (mineIdx === -1 && board.mines[i] === 1) mineIdx = i;
      }
      expect(safeIdx).toBeGreaterThanOrEqual(0);
      expect(mineIdx).toBeGreaterThanOrEqual(0);

      // Winner makes a legal reveal and flags the mine.
      clientA.revealCell(safeIdx % board.width, Math.floor(safeIdx / board.width));
      clientA.toggleFlag(mineIdx % board.width, Math.floor(mineIdx / board.width));
      await waitForSnapshot(
        clientA,
        () => (clientA.getSnapshot().match?.clicks.left ?? 0) >= 1 && (clientA.getSnapshot().match?.flagCount ?? 0) === 1,
      );

      // Wait so elapsed time is measurably > 0.
      await new Promise((r) => setTimeout(r, 80));

      // Loser hits a mine in No-Guess mode -> sudden death!
      clientB.revealCell(mineIdx % board.width, Math.floor(mineIdx / board.width));

      await waitForSnapshot(clientA, () => clientA.getSnapshot().match?.lastRoundEnded !== null);
      await waitForSnapshot(clientB, () => clientB.getSnapshot().match?.lastRoundEnded !== null);
      await waitForSnapshot(clientA, () => clientA.getSnapshot().match?.matchEnded !== null);
      await waitForSnapshot(clientB, () => clientB.getSnapshot().match?.matchEnded !== null);

      // Verify immediate client-side Elo sync on match.ended without waiting for refresh/reload.
      const endA = clientA.getSnapshot().match!.matchEnded!;
      const eloChangeA = endA.eloChanges.find((ec) => ec.userId === userA.userId)!;
      const eloChangeB = endA.eloChanges.find((ec) => ec.userId === userB.userId)!;
      expect(clientA.getSnapshot().user!.noGuessElo).toBe(eloChangeA.after);
      expect(clientB.getSnapshot().user!.noGuessElo).toBe(eloChangeB.after);
      expect(clientA.getSnapshot().user!.classicElo).toBe(1200);
      expect(clientB.getSnapshot().user!.classicElo).toBe(1200);
      expect(clientA.getSnapshot().match!.players.find((pl) => pl.userId === userA.userId)!.elo).toBe(eloChangeA.after);
      expect(clientA.getSnapshot().match!.players.find((pl) => pl.userId === userB.userId)!.elo).toBe(eloChangeB.after);

      const roundEnded: RoundEndedPayload = clientA.getSnapshot().match!.lastRoundEnded!;
      expect(roundEnded.winnerUserId).toBe(userA.userId);
      expect(roundEnded.reason).toBe('OPPONENT_HIT_MINE');
      expect(roundEnded.endedAtMs).toBe(roundEnded.serverNowMs);

      const statsA = roundEnded.stats.find((s) => s.userId === userA.userId)!;
      const statsB = roundEnded.stats.find((s) => s.userId === userB.userId)!;

      // Neither player remains PLAYING; both share the exact frozen elapsedMs and populated finalTimeMs.
      expect(statsA.status).toBe('WON');
      expect(statsB.status).toBe('LOST_MINE');
      expect(statsA.status).not.toBe('PLAYING');
      expect(statsB.status).not.toBe('PLAYING');
      expect(statsA.elapsedMs).toBeGreaterThan(0);
      expect(statsA.elapsedMs).toBe(statsB.elapsedMs);
      expect(statsA.finalTimeMs).toBe(statsA.elapsedMs + statsA.penaltyMs);
      expect(statsB.finalTimeMs).toBe(statsB.elapsedMs + statsB.penaltyMs);
      expect(statsA.threeBvPerSec).toBeGreaterThan(0);
      expect(statsA.efficiency).toBeGreaterThan(0);

      // Verify winner's GameClient transitioned to WON, locked elapsed timer, and updated opponent stats.
      const matchA = clientA.getSnapshot().match!;
      const matchB = clientB.getSnapshot().match!;
      expect(matchA.status).toBe('WON');
      expect(matchB.status).toBe('LOST_MINE');
      expect(matchA.opponent?.status).toBe('LOST_MINE');
      expect(matchB.opponent?.status).toBe('WON');
      expect(matchA.opponent?.flagCount).toBe(statsB.flagCount);
      expect(matchA.opponent?.clicks).toEqual(statsB.clicks);
      expect(matchA.finishedAtMs).toBe(statsA.elapsedMs);
      expect(clientA.getSelfElapsedMs()).toBe(statsA.elapsedMs);

      // Wait 120ms and verify winner's timer has NOT advanced.
      await new Promise((r) => setTimeout(r, 120));
      expect(clientA.getSelfElapsedMs()).toBe(statsA.elapsedMs);

      // Winner cannot place flags, reveal, or chord after round ended (local guard).
      const prevFlags = clientA.getSnapshot().match!.flagCount;
      const prevClicks = { ...clientA.getSnapshot().match!.clicks };
      let anotherHidden = -1;
      for (let i = 0; i < board.totalCells; i++) {
        if (clientA.getSnapshot().match!.cells[i] === 'hidden') {
          anotherHidden = i;
          break;
        }
      }
      if (anotherHidden >= 0) {
        clientA.toggleFlag(anotherHidden % board.width, Math.floor(anotherHidden / board.width));
        clientA.revealCell(anotherHidden % board.width, Math.floor(anotherHidden / board.width));
        clientA.chordCell(anotherHidden % board.width, Math.floor(anotherHidden / board.width));
      }
      expect(clientA.getSnapshot().match!.flagCount).toBe(prevFlags);
      expect(clientA.getSnapshot().match!.clicks).toEqual(prevClicks);

      // Server returns MATCH_ALREADY_ENDED (never MATCH_NOT_FOUND) for recently ended matches.
      rawProbe = new WebSocket(server.wsUrl);
      await new Promise<void>((resolve, reject) => {
        rawProbe!.once('open', () => resolve());
        rawProbe!.once('error', reject);
      });
      const probeErr = new Promise<{ code: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for rejection error')), 3000);
        rawProbe!.on('message', (data) => {
          const msg = JSON.parse(data.toString('utf8')) as { event: string; payload: { code: string } };
          if (msg.event === S2C_EVENTS.AUTH_OK) {
            rawProbe!.send(
              JSON.stringify({
                event: C2S_EVENTS.GAME_REVEAL,
                payload: { matchId, roundNumber: 1, x: 0, y: 0 },
              }),
            );
          } else if (msg.event === S2C_EVENTS.ERROR) {
            clearTimeout(timer);
            resolve(msg.payload);
          }
        });
      });
      rawProbe.send(
        JSON.stringify({
          event: C2S_EVENTS.AUTH_HELLO,
          payload: { token: clientA.getSnapshot().token!, protocolVersion: PROTOCOL_VERSION },
        }),
      );
      const errPayload = await probeErr;
      expect(errPayload.code).toBe('MATCH_ALREADY_ENDED');
    } finally {
      if (rawProbe && (rawProbe.readyState === WebSocket.OPEN || rawProbe.readyState === WebSocket.CONNECTING)) {
        rawProbe.close();
      }
      clientA.disconnect();
      clientB.disconnect();
    }
  });

  it('ignores trailing Bo1 custom room actions cleanly without emitting MATCH_NOT_FOUND while keeping genuine MATCH_NOT_FOUND', async () => {
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      countdownMs: 40,
      intermissionMs: 5000,
    });

    const host = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: createMemoryStorage(),
    });
    const guest = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: createMemoryStorage(),
    });

    let probe: WebSocket | null = null;

    try {
      await host.loginAsGuest('CustomHost');
      await guest.loginAsGuest('CustomGuest');
      await waitForSnapshot(host, () => host.getSnapshot().connectionStatus === 'CONNECTED');
      await waitForSnapshot(guest, () => guest.getSnapshot().connectionStatus === 'CONNECTED');

      host.createRoom({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 }, bestOf: 1 });
      await waitForSnapshot(host, () => host.getSnapshot().room !== null);
      const roomCode = host.getSnapshot().room!.roomCode;
      guest.joinRoom(roomCode);
      await waitForSnapshot(guest, () => guest.getSnapshot().room !== null);
      guest.setRoomReady(true);
      await waitForSnapshot(
        host,
        () => Boolean(host.getSnapshot().room?.members.length === 2 && host.getSnapshot().room?.members.every((m) => m.ready)),
      );
      host.startRoomMatch();
      await waitForSnapshot(host, () => host.getSnapshot().match?.phase === 'ACTIVE');
      await waitForSnapshot(guest, () => guest.getSnapshot().match?.phase === 'ACTIVE');

      const matchId = host.getSnapshot().match!.matchId;
      guest.forfeitMatch();
      await waitForSnapshot(host, () => host.getSnapshot().match?.matchEnded !== null);
      await waitForSnapshot(guest, () => guest.getSnapshot().match?.matchEnded !== null);
      expect(host.getSnapshot().lastError).toBeNull();
      const hostToken = host.getSnapshot().token!;
      host.disconnect();

      // Connect a raw WS probe for host to send trailing actions + reconnect auth.hello.
      const errors: Array<{ code: string; event?: string }> = [];
      probe = new WebSocket(server.wsUrl);
      await new Promise<void>((resolve, reject) => {
        probe!.once('open', () => resolve());
        probe!.once('error', reject);
      });
      const authOkPromise = new Promise<void>((resolve) => {
        probe!.on('message', (data) => {
          const msg = JSON.parse(data.toString('utf8')) as { event: string; payload: { code: string; event?: string } };
          if (msg.event === S2C_EVENTS.AUTH_OK) {
            resolve();
          } else if (msg.event === S2C_EVENTS.ERROR) {
            errors.push(msg.payload);
          }
        });
      });

      probe.send(
        JSON.stringify({
          event: C2S_EVENTS.AUTH_HELLO,
          payload: { token: hostToken, protocolVersion: PROTOCOL_VERSION },
        }),
      );
      await authOkPromise;

      // Trailing actions for the just-ended Bo1 custom match.
      probe.send(JSON.stringify({ event: C2S_EVENTS.GAME_REVEAL, payload: { matchId, roundNumber: 1, x: 0, y: 0 } }));
      probe.send(JSON.stringify({ event: C2S_EVENTS.GAME_FLAG, payload: { matchId, roundNumber: 1, x: 0, y: 0, flagged: true } }));
      probe.send(JSON.stringify({ event: C2S_EVENTS.GAME_CHORD, payload: { matchId, roundNumber: 1, x: 0, y: 0 } }));
      probe.send(JSON.stringify({ event: C2S_EVENTS.GAME_FORFEIT, payload: { matchId } }));
      probe.send(JSON.stringify({ event: C2S_EVENTS.ROUND_NEXT, payload: { matchId, roundNumber: 1 } }));

      await new Promise((r) => setTimeout(r, 80));

      // Zero MATCH_NOT_FOUND errors for the recently ended match; reveal/chord yield MATCH_ALREADY_ENDED.
      expect(errors.some((e) => e.code === 'MATCH_NOT_FOUND')).toBe(false);
      expect(errors.map((e) => e.code)).toEqual(['MATCH_ALREADY_ENDED', 'MATCH_ALREADY_ENDED']);
      expect(host.getSnapshot().lastError).toBeNull();
      expect(guest.getSnapshot().lastError).toBeNull();

      // Genuine nonexistent matchId MUST still emit MATCH_NOT_FOUND.
      probe.send(
        JSON.stringify({
          event: C2S_EVENTS.GAME_REVEAL,
          payload: { matchId: 'm_nonexistent_test', roundNumber: 1, x: 0, y: 0 },
        }),
      );
      await new Promise((r) => setTimeout(r, 60));
      expect(errors.some((e) => e.code === 'MATCH_NOT_FOUND')).toBe(true);
    } finally {
      if (probe && (probe.readyState === WebSocket.OPEN || probe.readyState === WebSocket.CONNECTING)) {
        probe.close();
      }
      host.disconnect();
      guest.disconnect();
    }
  });
});
