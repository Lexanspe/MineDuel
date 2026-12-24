import type { ClientSocket, KeyValueStorage, SocketHandlers } from '@minesweeper/client-sdk';

export function createBrowserSocket(url: string, handlers: SocketHandlers): ClientSocket {
  const ws = new WebSocket(url);

  ws.addEventListener('open', () => handlers.onOpen());
  ws.addEventListener('message', (ev) => {
    if (typeof ev.data === 'string') {
      handlers.onMessage(ev.data);
    }
  });
  ws.addEventListener('close', (ev) => {
    if (!ev.wasClean || ev.code !== 1000) {
      console.warn('[ws] closed', { code: ev.code, reason: ev.reason, wasClean: ev.wasClean });
    }
    handlers.onClose(ev.code, ev.reason, ev.wasClean);
  });
  ws.addEventListener('error', () => handlers.onError());

  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(data: string) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    },
    close(code?: number, reason?: string) {
      ws.close(code, reason);
    },
  };
}

export function createBrowserStorage(): KeyValueStorage {
  return {
    getItem(key) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // ignore storage quota errors
      }
    },
    removeItem(key) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // ignore
      }
    },
  };
}
