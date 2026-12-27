import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  createMemoryStorage,
  GameClient,
  type ClientSocket,
  type ConnectionStatus,
  type SocketHandlers,
} from '@minesweeper/client-sdk';
import { S2C_EVENTS, type UserProfile } from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';

function createNodeSocket(url: string, handlers: SocketHandlers): ClientSocket {
  const ws = new WebSocket(url);
  ws.on('open', () => handlers.onOpen());
  ws.on('message', (data) => handlers.onMessage(typeof data === 'string' ? data : data.toString('utf8')));
  ws.on('close', (code, reason) => handlers.onClose(code, reason.toString('utf8'), code === 1000));
  ws.on('error', () => handlers.onError());
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(data: string) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    },
    close(code?: number, reason?: string) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(code, reason);
      }
    },
  };
}

async function waitForStatus(client: GameClient, status: ConnectionStatus, timeoutMs = 4000): Promise<void> {
  if (client.getSnapshot().connectionStatus === status) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(new Error(`Timed out waiting for status ${status} (current: ${client.getSnapshot().connectionStatus})`));
    }, timeoutMs);
    const unsub = client.subscribe((snap) => {
      if (snap.connectionStatus === status) {
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
  });
}

const FAKE_USER: UserProfile = {
  userId: 'u_fake',
  username: 'Tester',
  isGuest: true,
  noGuessElo: 1200,
  classicElo: 1200,
  noGuessWins: 0,
  noGuessLosses: 0,
  noGuessDraws: 0,
  classicWins: 0,
  classicLosses: 0,
  classicDraws: 0,
  createdAtMs: 0,
};

interface MockSocketEntry {
  handlers: SocketHandlers;
  closedCodes: Array<number | undefined>;
  isOpen: boolean;
}

describe('WebSocket lifecycle & reconnect protection', () => {
  let server: GameServerInstance | null = null;
  const activeClients: GameClient[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    while (activeClients.length > 0) {
      activeClients.pop()!.disconnect();
    }
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('ignores stale onClose events when replacing a socket in the same tab', async () => {
    const created: MockSocketEntry[] = [];
    const statuses: ConnectionStatus[] = [];

    const client = new GameClient({
      apiBaseUrl: 'http://example.test',
      wsBaseUrl: 'ws://example.test/ws',
      storage: createMemoryStorage(),
      fetchImpl: (async () =>
        new Response(JSON.stringify({ token: 'tok_1', user: FAKE_USER }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
      socketFactory: (_url, handlers) => {
        const entry: MockSocketEntry = { handlers, closedCodes: [], isOpen: false };
        created.push(entry);
        return {
          get isOpen() {
            return entry.isOpen;
          },
          send() {},
          close(code?: number) {
            entry.closedCodes.push(code);
            entry.isOpen = false;
          },
        };
      },
    });
    activeClients.push(client);
    client.subscribe((snap) => statuses.push(snap.connectionStatus));

    await client.loginAsGuest('Tester');
    expect(created).toHaveLength(1);
    const sock1 = created[0]!;
    sock1.isOpen = true;
    sock1.handlers.onOpen();
    sock1.handlers.onMessage(
      JSON.stringify({
        event: S2C_EVENTS.AUTH_OK,
        payload: {
          user: FAKE_USER,
          protocolVersion: 1,
          serverNowMs: Date.now(),
          activeRoomCode: null,
          activeMatchId: null,
          queueMode: null,
        },
      }),
    );
    expect(client.getSnapshot().connectionStatus).toBe('CONNECTED');

    // Replace the socket within the same tab.
    client.connectSocket();
    expect(created).toHaveLength(2);
    expect(sock1.closedCodes).toEqual([1000]);

    const sock2 = created[1]!;
    sock2.isOpen = true;
    sock2.handlers.onOpen();
    sock2.handlers.onMessage(
      JSON.stringify({
        event: S2C_EVENTS.AUTH_OK,
        payload: {
          user: FAKE_USER,
          protocolVersion: 1,
          serverNowMs: Date.now(),
          activeRoomCode: null,
          activeMatchId: null,
          queueMode: null,
        },
      }),
    );
    expect(client.getSnapshot().connectionStatus).toBe('CONNECTED');

    // Simulate async stale close arriving from sock1 after sock2 is already live.
    const statusCountBefore = statuses.length;
    sock1.handlers.onClose(1000, 'Superseded by new connection', true);
    await new Promise((r) => setTimeout(r, 50));

    expect(created).toHaveLength(2);
    expect(client.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(statuses.slice(statusCountBefore)).not.toContain('RECONNECTING');
  });

  it('keeps concurrent sockets for the same account connected without kicking either device', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage() });

    const sharedStorage = createMemoryStorage();
    const tabA = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    const tabB = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    activeClients.push(tabA, tabB);

    const user = await tabA.loginAsGuest('DualTabUser');
    await waitForStatus(tabA, 'CONNECTED');

    // Second device restores the exact same session token -> both stay CONNECTED simultaneously.
    const restored = await tabB.restoreSession();
    expect(restored).toBe(true);
    await waitForStatus(tabB, 'CONNECTED');

    await new Promise((r) => setTimeout(r, 150));
    expect(tabA.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(tabB.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(tabA.getSnapshot().lastError).toBeNull();
    expect(tabB.getSnapshot().lastError).toBeNull();
    expect(tabA.getSnapshot().onlineCount).toBe(1);
    expect(tabB.getSnapshot().onlineCount).toBe(1);

    // Closing idle device B keeps device A connected and user online.
    tabB.disconnect();
    await waitForStatus(tabB, 'DISCONNECTED');
    await new Promise((r) => setTimeout(r, 100));
    expect(tabA.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(tabA.getSnapshot().onlineCount).toBe(1);
    expect(server.managers.queueManager.getQueueState(user.userId)).toBeNull();
  });

  it('enforces single-queue rule across concurrent sockets and keeps queue alive if idle socket closes', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage() });

    const sharedStorage = createMemoryStorage();
    const tabA = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    const tabB = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    activeClients.push(tabA, tabB);

    const user = await tabA.loginAsGuest('QueuedDualTab');
    await waitForStatus(tabA, 'CONNECTED');
    await tabB.restoreSession();
    await waitForStatus(tabB, 'CONNECTED');

    tabA.joinQueue('no_guess', false);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for queue join')), 3000);
      const unsub = tabA.subscribe((snap) => {
        if (snap.queueMode === 'no_guess') {
          clearTimeout(timer);
          unsub();
          resolve();
        }
      });
    });
    expect(server.managers.queueManager.getQueueState(user.userId)).toEqual({
      mode: 'no_guess',
      isRanked: false,
    });

    // Queueing from device B while device A is queued is rejected cleanly.
    tabB.joinQueue('classic', false);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for queue rejection on tabB')), 3000);
      const unsub = tabB.subscribe((snap) => {
        if (snap.lastError?.code === 'ALREADY_IN_QUEUE') {
          clearTimeout(timer);
          unsub();
          resolve();
        }
      });
    });
    expect(tabB.getSnapshot().lastError?.message).toBe(
      "You're already in the matchmaking queue on another device.",
    );
    expect(tabA.getSnapshot().lastError).toBeNull();
    expect(tabA.getSnapshot().queueMode).toBe('no_guess');

    // Creating a room from device B while device A is queued is also rejected cleanly.
    tabB.clearError();
    tabB.createRoom({ mode: 'no_guess', bestOf: 1 });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for room rejection on tabB')), 3000);
      const unsub = tabB.subscribe((snap) => {
        if (snap.lastError?.code === 'ALREADY_IN_QUEUE') {
          clearTimeout(timer);
          unsub();
          resolve();
        }
      });
    });

    // Closing idle device B does not dequeue device A.
    tabB.disconnect();
    await waitForStatus(tabB, 'DISCONNECTED');
    await new Promise((r) => setTimeout(r, 100));
    expect(server.managers.queueManager.getQueueState(user.userId)).toEqual({
      mode: 'no_guess',
      isRanked: false,
    });
    expect(tabA.getSnapshot().queueMode).toBe('no_guess');

    // Switching queue from device A (the owning socket) still works atomically.
    tabA.joinQueue('classic', false);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for queue switch')), 3000);
      const unsub = tabA.subscribe((snap) => {
        if (snap.queueMode === 'classic') {
          clearTimeout(timer);
          unsub();
          resolve();
        }
      });
    });

    // Closing device A (the owning socket) dequeues cleanly.
    tabA.disconnect();
    await waitForStatus(tabA, 'DISCONNECTED');
    await new Promise((r) => setTimeout(r, 100));
    expect(server.managers.queueManager.getQueueState(user.userId)).toBeNull();
  });

  it('isolates an active match to the owning socket and ignores closing an idle second device', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage(), countdownMs: 40 });

    const sharedStorage = createMemoryStorage();
    const tabA = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    const tabB = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    const opponent = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: createMemoryStorage(),
    });
    activeClients.push(tabA, tabB, opponent);

    await tabA.loginAsGuest('MatchedDual');
    await waitForStatus(tabA, 'CONNECTED');
    await tabB.restoreSession();
    await waitForStatus(tabB, 'CONNECTED');
    await opponent.loginAsGuest('MatchedOpp');
    await waitForStatus(opponent, 'CONNECTED');

    tabA.joinQueue('no_guess', false);
    opponent.joinQueue('no_guess', false);

    await Promise.all([
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for tabA match')), 4000);
        const unsub = tabA.subscribe((snap) => {
          if (snap.match?.phase === 'ACTIVE') {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        });
      }),
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for opponent match')), 4000);
        const unsub = opponent.subscribe((snap) => {
          if (snap.match?.phase === 'ACTIVE') {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        });
      }),
    ]);

    // Idle device B stays connected in the lobby without entering the match.
    expect(tabB.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(tabB.getSnapshot().match).toBeNull();
    expect(tabB.getSnapshot().lastError).toBeNull();

    // Device B trying to queue or create a room while device A is in a match is rejected.
    tabB.joinQueue('classic', false);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for ALREADY_IN_MATCH queue error')), 3000);
      const unsub = tabB.subscribe((snap) => {
        if (snap.lastError?.code === 'ALREADY_IN_MATCH') {
          clearTimeout(timer);
          unsub();
          resolve();
        }
      });
    });
    expect(tabB.getSnapshot().lastError?.message).toBe("You're already in an active match.");

    tabB.clearError();
    tabB.createRoom({ mode: 'no_guess', bestOf: 1 });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for ALREADY_IN_MATCH room error')), 3000);
      const unsub = tabB.subscribe((snap) => {
        if (snap.lastError?.code === 'ALREADY_IN_MATCH') {
          clearTimeout(timer);
          unsub();
          resolve();
        }
      });
    });

    // Closing idle device B must NOT mark tabA disconnected or end the active match.
    tabB.disconnect();
    await waitForStatus(tabB, 'DISCONNECTED');
    await new Promise((r) => setTimeout(r, 150));

    expect(tabA.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(tabA.getSnapshot().match?.phase).toBe('ACTIVE');
    expect(opponent.getSnapshot().match?.opponent?.connected).toBe(true);
  });

  it('allows leaving matchmaking queue by userId from either the owning socket or a second device', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage() });

    const sharedStorage = createMemoryStorage();
    const tabA = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    const tabB = new GameClient({
      apiBaseUrl: server.url,
      wsBaseUrl: server.wsUrl,
      socketFactory: createNodeSocket,
      storage: sharedStorage,
    });
    activeClients.push(tabA, tabB);

    const user = await tabA.loginAsGuest('UnqueueUser');
    await waitForStatus(tabA, 'CONNECTED');
    await tabB.restoreSession();
    await waitForStatus(tabB, 'CONNECTED');

    const waitForQueueMode = (client: GameClient, expected: string | null, label: string) =>
      new Promise<void>((resolve, reject) => {
        if (client.getSnapshot().queueMode === expected) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          unsub();
          reject(
            new Error(
              `Timed out waiting for ${label} (current: ${String(client.getSnapshot().queueMode)})`,
            ),
          );
        }, 3000);
        const unsub = client.subscribe((snap) => {
          if (snap.queueMode === expected) {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        });
      });

    // 1. Queue and cleanly unqueue on the same socket A.
    tabA.joinQueue('no_guess', false);
    await waitForQueueMode(tabA, 'no_guess', 'tabA joined no_guess');
    expect(server.managers.queueManager.getQueueState(user.userId)).toEqual({
      mode: 'no_guess',
      isRanked: false,
    });

    tabA.leaveQueue();
    await waitForQueueMode(tabA, null, 'tabA left no_guess');
    expect(server.managers.queueManager.getQueueState(user.userId)).toBeNull();

    // 2. Re-queue on socket A, then cancel from socket B -> both receive IDLE and can re-queue cleanly.
    tabA.joinQueue('classic', false);
    await waitForQueueMode(tabA, 'classic', 'tabA re-queued classic');
    expect(server.managers.queueManager.getQueueState(user.userId)).toEqual({
      mode: 'classic',
      isRanked: false,
    });

    tabB.leaveQueue();
    await Promise.all([
      waitForQueueMode(tabA, null, 'tabA cleared by tabB cancel'),
      waitForQueueMode(tabB, null, 'tabB cleared by own cancel'),
    ]);
    expect(server.managers.queueManager.getQueueState(user.userId)).toBeNull();

    // Socket B can now immediately queue cleanly without stale lock or error.
    tabB.clearError();
    tabB.joinQueue('no_guess', false);
    await waitForQueueMode(tabB, 'no_guess', 'tabB queued after cross-device cancel');
    expect(tabB.getSnapshot().lastError).toBeNull();
    expect(server.managers.queueManager.getQueueState(user.userId)).toEqual({
      mode: 'no_guess',
      isRanked: false,
    });
  });

  it('grows reconnect backoff exponentially on rapid open/close and resets only after staying stable', async () => {
    vi.useFakeTimers();
    const created: MockSocketEntry[] = [];

    const client = new GameClient({
      apiBaseUrl: 'http://example.test',
      wsBaseUrl: 'ws://example.test/ws',
      storage: createMemoryStorage(),
      reconnectBaseDelayMs: 400,
      reconnectMaxDelayMs: 8000,
      stableConnectionMs: 3000,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ token: 'tok_backoff', user: FAKE_USER }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
      socketFactory: (_url, handlers) => {
        const entry: MockSocketEntry = { handlers, closedCodes: [], isOpen: false };
        created.push(entry);
        return {
          get isOpen() {
            return entry.isOpen;
          },
          send() {},
          close(code?: number) {
            entry.closedCodes.push(code);
            entry.isOpen = false;
          },
        };
      },
    });
    activeClients.push(client);

    await client.loginAsGuest('Flaky');
    expect(created).toHaveLength(1);

    // First rapid open -> abnormal close => 400ms delay.
    created[0]!.isOpen = true;
    created[0]!.handlers.onOpen();
    created[0]!.handlers.onClose(1006, '', false);
    expect(client.getSnapshot().connectionStatus).toBe('RECONNECTING');

    await vi.advanceTimersByTimeAsync(399);
    expect(created).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(created).toHaveLength(2);

    // Second rapid open -> abnormal close => 680ms delay (400 * 1.7^1).
    created[1]!.isOpen = true;
    created[1]!.handlers.onOpen();
    created[1]!.handlers.onClose(1006, '', false);

    await vi.advanceTimersByTimeAsync(679);
    expect(created).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(created).toHaveLength(3);

    // Third connection completes AUTH_OK and stays stable past stableConnectionMs => resets backoff.
    created[2]!.isOpen = true;
    created[2]!.handlers.onOpen();
    created[2]!.handlers.onMessage(
      JSON.stringify({
        event: S2C_EVENTS.AUTH_OK,
        payload: {
          user: FAKE_USER,
          protocolVersion: 1,
          serverNowMs: Date.now(),
          activeRoomCode: null,
          activeMatchId: null,
          queueMode: null,
        },
      }),
    );
    expect(client.getSnapshot().connectionStatus).toBe('CONNECTED');

    await vi.advanceTimersByTimeAsync(3000);
    // After stability reset, the next abnormal drop returns to the base 400ms delay.
    created[2]!.handlers.onClose(1006, '', false);
    await vi.advanceTimersByTimeAsync(399);
    expect(created).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(created).toHaveLength(4);
  });
});
