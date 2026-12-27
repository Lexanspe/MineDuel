import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  createMemoryStorage,
  GameClient,
  type ClientSocket,
  type SocketHandlers,
} from '@minesweeper/client-sdk';
import type { HealthResponse } from '@minesweeper/protocol';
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

function waitForSnapshot(
  client: GameClient,
  predicate: (snap: ReturnType<GameClient['getSnapshot']>) => boolean,
  label: string,
  timeoutMs = 5000,
): Promise<void> {
  if (predicate(client.getSnapshot())) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(
        new Error(
          `Timed out waiting for ${label} (status=${client.getSnapshot().connectionStatus}, onlineCount=${String(client.getSnapshot().onlineCount)})`,
        ),
      );
    }, timeoutMs);
    const unsub = client.subscribe((snap) => {
      if (predicate(snap)) {
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
  });
}

async function fetchHealthOnlinePlayers(url: string): Promise<number | undefined> {
  const res = await fetch(`${url}/api/health`);
  expect(res.ok).toBe(true);
  const body = (await res.json()) as HealthResponse;
  return body.onlinePlayers;
}

describe('Online players live presence counter', () => {
  let server: GameServerInstance | null = null;
  const activeClients: GameClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      activeClients.pop()!.disconnect();
    }
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('tracks unique authenticated and anonymous sockets, upgrades in-place, deduplicates tabs, and broadcasts connects/disconnects', async () => {
    server = await createGameServer({ port: 0, storage: new InMemoryStorage() });

    const makeClient = (storage = createMemoryStorage()) => {
      const client = new GameClient({
        apiBaseUrl: server!.url,
        wsBaseUrl: server!.wsUrl,
        socketFactory: createNodeSocket,
        storage,
      });
      activeClients.push(client);
      return client;
    };

    const sharedStorage = createMemoryStorage();
    const clientA = makeClient(sharedStorage);
    const clientB = makeClient();
    const anonClient = makeClient();

    // 1. First authenticated client connects -> onlineCount = 1, /api/health onlinePlayers = 1.
    await clientA.loginAsGuest('PlayerOne');
    await waitForSnapshot(
      clientA,
      (s) => s.connectionStatus === 'CONNECTED' && s.onlineCount === 1,
      'clientA connected with 1 online',
    );
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(1);

    // 2. Second authenticated client connects -> both receive live broadcast 2.
    await clientB.loginAsGuest('PlayerTwo');
    await Promise.all([
      waitForSnapshot(clientA, (s) => s.onlineCount === 2, 'clientA sees 2 online'),
      waitForSnapshot(
        clientB,
        (s) => s.connectionStatus === 'CONNECTED' && s.onlineCount === 2,
        'clientB connected with 2 online',
      ),
    ]);
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(2);

    // 3. Signed-out visitor opens anonymous presence socket -> all see 3, status stays DISCONNECTED.
    anonClient.connectPresence();
    await Promise.all([
      waitForSnapshot(clientA, (s) => s.onlineCount === 3, 'clientA sees 3 online'),
      waitForSnapshot(clientB, (s) => s.onlineCount === 3, 'clientB sees 3 online'),
      waitForSnapshot(anonClient, (s) => s.onlineCount === 3, 'anonClient sees 3 online'),
    ]);
    expect(anonClient.getSnapshot().connectionStatus).toBe('DISCONNECTED');
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(3);

    // 4. Signed-out visitor upgrades in-place to guest -> unique count stays 3 (no double count).
    await anonClient.loginAsGuest('PlayerThree');
    await waitForSnapshot(
      anonClient,
      (s) => s.connectionStatus === 'CONNECTED' && s.onlineCount === 3,
      'anonClient upgraded to CONNECTED with 3 online',
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(clientA.getSnapshot().onlineCount).toBe(3);
    expect(clientB.getSnapshot().onlineCount).toBe(3);
    expect(anonClient.getSnapshot().onlineCount).toBe(3);
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(3);

    // 5. Duplicate tab restores clientA session -> BOTH stay connected simultaneously, unique count stays 3.
    const dupTab = makeClient(sharedStorage);
    const restored = await dupTab.restoreSession();
    expect(restored).toBe(true);
    await waitForSnapshot(
      dupTab,
      (s) => s.connectionStatus === 'CONNECTED' && s.onlineCount === 3,
      'dupTab connected with 3 online',
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(clientA.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(clientA.getSnapshot().lastError).toBeNull();
    expect(dupTab.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(clientB.getSnapshot().onlineCount).toBe(3);
    expect(anonClient.getSnapshot().onlineCount).toBe(3);
    expect(dupTab.getSnapshot().onlineCount).toBe(3);
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(3);

    // 6. Closing one of clientA's two concurrent sockets keeps clientA online and count at 3.
    clientA.disconnect();
    await new Promise((r) => setTimeout(r, 80));
    expect(dupTab.getSnapshot().connectionStatus).toBe('CONNECTED');
    expect(dupTab.getSnapshot().onlineCount).toBe(3);
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(3);

    // 7. Remaining clients disconnect one by one -> live decrements down to 0.
    anonClient.disconnect();
    await Promise.all([
      waitForSnapshot(dupTab, (s) => s.onlineCount === 2, 'dupTab sees 2 online'),
      waitForSnapshot(clientB, (s) => s.onlineCount === 2, 'clientB sees 2 online'),
    ]);
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(2);

    clientB.disconnect();
    await waitForSnapshot(dupTab, (s) => s.onlineCount === 1, 'dupTab sees 1 online');
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(1);

    dupTab.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(await fetchHealthOnlinePlayers(server.url)).toBe(0);
  });
});
