import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { C2S_EVENTS, PROTOCOL_VERSION, S2C_EVENTS, type S2CEventName, type UserProfile } from '@minesweeper/protocol';

export interface TestClient {
  readonly user: UserProfile;
  readonly token: string;
  readonly messages: Array<{ event: string; payload: unknown }>;
  send(event: string, payload: unknown): void;
  waitFor<T = Record<string, unknown>>(
    event: S2CEventName,
    predicate?: (payload: T) => boolean,
    timeoutMs?: number,
    fromIndex?: number,
  ): Promise<T>;
  reconnect(): Promise<void>;
  disconnect(): Promise<void>;
  close(): Promise<void>;
}

async function connectTestClient(
  wsUrl: string,
  token: string,
  user: UserProfile,
): Promise<TestClient> {

  const messages: Array<{ event: string; payload: unknown }> = [];
  let ws!: WebSocket;
  const listeners = new Set<(msg: { event: string; payload: unknown }) => void>();

  const attachSocket = async (): Promise<void> => {
    ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString('utf8')) as { event: string; payload: unknown };
      messages.push(parsed);
      for (const l of listeners) l(parsed);
    });
    const idx = messages.length;
    ws.send(JSON.stringify({ event: C2S_EVENTS.AUTH_HELLO, payload: { token, protocolVersion: PROTOCOL_VERSION } }));
    await waitFor(S2C_EVENTS.AUTH_OK, undefined, 5000, idx);
  };

  const waitFor = <T = Record<string, unknown>>(
    event: S2CEventName,
    predicate?: (payload: T) => boolean,
    timeoutMs = 5000,
    fromIndex = 0,
  ): Promise<T> => {
    for (let i = fromIndex; i < messages.length; i++) {
      const m = messages[i]!;
      if (m.event === event && (!predicate || predicate(m.payload as T))) {
        return Promise.resolve(m.payload as T);
      }
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(onMsg);
        reject(new Error(`Timed out waiting for ${event} after ${timeoutMs}ms`));
      }, timeoutMs);
      const onMsg = (m: { event: string; payload: unknown }) => {
        if (m.event === event && (!predicate || predicate(m.payload as T))) {
          clearTimeout(timer);
          listeners.delete(onMsg);
          resolve(m.payload as T);
        }
      };
      listeners.add(onMsg);
    });
  };

  await attachSocket();

  return {
    user,
    token,
    messages,
    send(event, payload) {
      ws.send(JSON.stringify({ event, payload }));
    },
    waitFor,
    async reconnect() {
      await attachSocket();
    },
    async disconnect() {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        await new Promise<void>((resolve) => {
          ws.once('close', () => resolve());
          ws.close();
        });
      }
    },
    async close() {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        await new Promise<void>((resolve) => {
          ws.once('close', () => resolve());
          ws.close();
        });
      }
    },
  };
}

export async function createTestClient(
  httpUrl: string,
  wsUrl: string,
  displayName?: string,
): Promise<TestClient> {
  const base = (displayName ?? 'Player').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14) || 'Player';
  const username = `${base}-${randomBytes(3).toString('hex').toUpperCase()}`;
  const res = await fetch(`${httpUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'test-password-123' }),
  });
  if (!res.ok) throw new Error(`Register failed: ${res.status}`);
  const { token, user } = (await res.json()) as { token: string; user: UserProfile };
  return connectTestClient(wsUrl, token, user);
}

export async function createGuestTestClient(
  httpUrl: string,
  wsUrl: string,
  displayName?: string,
): Promise<TestClient> {
  const res = await fetch(`${httpUrl}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(displayName ? { displayName } : {}),
  });
  if (!res.ok) throw new Error(`Guest login failed: ${res.status}`);
  const { token, user } = (await res.json()) as { token: string; user: UserProfile };
  return connectTestClient(wsUrl, token, user);
}
