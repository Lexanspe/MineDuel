import { WebSocket, type WebSocketServer } from 'ws';
import {
  C2S_EVENTS,
  ERROR_CODES,
  parseRawWSMessage,
  PROTOCOL_VERSION,
  S2C_EVENTS,
  validateC2SPayload,
  type C2SEventName,
  type S2CEventName,
  type S2CPayloadMap,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { MatchManager } from '../game/matchManager';
import type { QueueManager } from '../matchmaking/queueManager';
import type { RoomManager } from '../rooms/roomManager';
import type { AnomalyLogger } from '../telemetry/anomalyLogger';
import type { ActionRateLimiter } from '../telemetry/rateLimiter';

interface SocketState {
  ws: WebSocket;
  userId: string | null;
  username: string | null;
  replaced: boolean;
}

export class WsHub {
  private readonly userSockets = new Map<string, SocketState>();
  private readonly allSockets = new Set<SocketState>();
  private lastBroadcastCount = -1;

  constructor(
    private readonly wss: WebSocketServer,
    private readonly config: ServerConfig,
    private readonly authService: AuthService,
    private readonly rateLimiter: ActionRateLimiter,
    private readonly anomalyLogger: AnomalyLogger,
    private readonly getManagers: () => {
      matchManager: MatchManager;
      queueManager: QueueManager;
      roomManager: RoomManager;
    },
  ) {
    this.wss.on('connection', (ws) => this.onConnection(ws));
  }

  sendToUser = <E extends S2CEventName>(userId: string, event: E, payload: S2CPayloadMap[E]): void => {
    const st = this.userSockets.get(userId);
    if (!st || st.ws.readyState !== WebSocket.OPEN) return;
    st.ws.send(JSON.stringify({ event, payload }));
  };

  isUserOnline = (userId: string): boolean => {
    const st = this.userSockets.get(userId);
    return Boolean(st && st.ws.readyState === WebSocket.OPEN);
  };

  getOnlineCount = (): number => {
    const uniqueUsers = new Set<string>();
    let anonymousCount = 0;
    for (const st of this.allSockets) {
      if (st.replaced || st.ws.readyState !== WebSocket.OPEN) continue;
      if (st.userId) {
        uniqueUsers.add(st.userId);
      } else {
        anonymousCount += 1;
      }
    }
    return uniqueUsers.size + anonymousCount;
  };

  private broadcastOnlineCount(forceTarget?: WebSocket): void {
    const onlineCount = this.getOnlineCount();
    if (onlineCount !== this.lastBroadcastCount) {
      this.lastBroadcastCount = onlineCount;
      const serialized = JSON.stringify({
        event: S2C_EVENTS.PRESENCE_COUNT,
        payload: { onlineCount },
      });
      for (const st of this.allSockets) {
        if (!st.replaced && st.ws.readyState === WebSocket.OPEN) {
          st.ws.send(serialized);
        }
      }
      return;
    }
    if (forceTarget && forceTarget.readyState === WebSocket.OPEN) {
      this.sendRaw(forceTarget, S2C_EVENTS.PRESENCE_COUNT, { onlineCount });
    }
  }

  private sendRaw<E extends S2CEventName>(ws: WebSocket, event: E, payload: S2CPayloadMap[E]): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ event, payload }));
  }

  private onConnection(ws: WebSocket): void {
    const state: SocketState = { ws, userId: null, username: null, replaced: false };
    this.allSockets.add(state);
    this.broadcastOnlineCount(ws);

    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      void this.handleMessage(state, raw);
    });

    ws.on('close', () => {
      this.allSockets.delete(state);
      if (state.userId) {
        const current = this.userSockets.get(state.userId);
        if (current === state) {
          this.userSockets.delete(state.userId);

          const { matchManager, queueManager, roomManager } = this.getManagers();
          queueManager.dequeue(state.userId, false);
          roomManager.setConnected(state.userId, false);
          matchManager.handleDisconnect(state.userId);
        }
      }
      this.broadcastOnlineCount();
    });

    ws.on('error', () => {
      // Handled by close event
    });
  }

  private async handleMessage(state: SocketState, raw: string): Promise<void> {
    const parsed = parseRawWSMessage(raw);
    if (!parsed.ok) {
      this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: parsed.code, message: parsed.message });
      return;
    }

    const { event, payload: rawPayload } = parsed.value;
    const validated = validateC2SPayload(event, rawPayload);
    if (!validated.ok) {
      this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: validated.code, message: validated.message, event });
      return;
    }

    // AUTH_HELLO is the only unauthenticated event allowed (besides PING).
    if (event === C2S_EVENTS.PING) {
      const p = validated.value as { clientTimeMs: number };
      this.sendRaw(state.ws, S2C_EVENTS.PONG, {
        clientTimeMs: p.clientTimeMs,
        serverNowMs: this.config.clockNowMs(),
      });
      return;
    }

    if (event === C2S_EVENTS.AUTH_HELLO) {
      const p = validated.value as { token: string; protocolVersion: number };
      if (p.protocolVersion !== PROTOCOL_VERSION) {
        this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
          code: ERROR_CODES.INVALID_PAYLOAD,
          message: `Protocol version mismatch (expected ${PROTOCOL_VERSION})`,
          event,
        });
        return;
      }
      const user = await this.authService.resolveToken(p.token);
      if (!user) {
        this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Invalid or expired session token',
          event,
        });
        return;
      }
      if (state.ws.readyState !== WebSocket.OPEN || !this.allSockets.has(state)) {
        return;
      }

      if (state.userId && state.userId !== user.userId && this.userSockets.get(state.userId) === state) {
        this.userSockets.delete(state.userId);
      }

      const { matchManager, queueManager, roomManager } = this.getManagers();
      const existing = this.userSockets.get(user.userId);
      state.userId = user.userId;
      state.username = user.username;
      state.replaced = false;
      this.userSockets.set(user.userId, state);
      if (existing && existing !== state) {
        existing.replaced = true;
        queueManager.dequeue(user.userId, false);
        if (existing.ws.readyState === WebSocket.OPEN || existing.ws.readyState === WebSocket.CONNECTING) {
          existing.ws.close(4001, 'Replaced by new connection');
        }
      }
      this.broadcastOnlineCount();

      const activeMatch = matchManager.getMatchForUser(user.userId);
      const activeRoomCode = roomManager.getRoomCodeForUser(user.userId);
      const queueState = queueManager.getQueueState(user.userId);

      this.sendRaw(state.ws, S2C_EVENTS.AUTH_OK, {
        user,
        protocolVersion: PROTOCOL_VERSION,
        serverNowMs: this.config.clockNowMs(),
        activeRoomCode,
        activeMatchId: activeMatch?.matchId ?? null,
        queueMode: queueState?.mode ?? null,
        queueRanked: queueState?.isRanked ?? null,
        onlineCount: this.getOnlineCount(),
      });

      if (activeRoomCode) {
        roomManager.setConnected(user.userId, true);
        roomManager.sendRoomSync(user.userId);
      }
      if (activeMatch) {
        matchManager.handleReconnect(user.userId);
      }
      return;
    }

    if (!state.userId || !state.username) {
      this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
        code: ERROR_CODES.AUTH_REQUIRED,
        message: 'Authenticate with auth.hello first',
        event,
      });
      return;
    }

    const nowMs = this.config.clockNowMs();
    const rate = this.rateLimiter.allow(state.userId, nowMs);
    if (!rate.allowed) {
      this.anomalyLogger.recordRateLimited(state.userId, state.username, rate.countInWindow, nowMs);
      this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
        code: ERROR_CODES.RATE_LIMITED,
        message: 'Action rate limit exceeded',
        event,
      });
      return;
    }

    await this.dispatchAuthenticated(state.userId, event, validated.value);
  }

  private async dispatchAuthenticated(userId: string, event: C2SEventName, payload: unknown): Promise<void> {
    const { matchManager, queueManager, roomManager } = this.getManagers();

    switch (event) {
      case C2S_EVENTS.QUEUE_JOIN: {
        const p = payload as { mode: 'no_guess' | 'classic'; ranked?: boolean };
        const isRanked = p.ranked ?? true;
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        if (roomManager.getRoomCodeForUser(userId)) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_ROOM,
            message: 'Leave your private room before joining matchmaking queue',
            event,
          });
          return;
        }
        const res = queueManager.enqueue(user, p.mode, isRanked);
        if (!res.ok) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: res.code,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.QUEUE_LEAVE: {
        queueManager.dequeue(userId, true);
        return;
      }

      case C2S_EVENTS.ROOM_CREATE: {
        queueManager.dequeue(userId, true);
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        const p = payload as { mode?: 'no_guess' | 'classic'; boardConfig?: { width: number; height: number; mines: number }; bestOf?: 1 | 3 | 5 };
        const res = roomManager.createRoom(user, p);
        if (!res.ok) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_JOIN: {
        queueManager.dequeue(userId, true);
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        const p = payload as { roomCode: string };
        const res = roomManager.joinRoom(user, p.roomCode);
        if (!res.ok) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_LEAVE: {
        roomManager.leaveRoom(userId);
        return;
      }

      case C2S_EVENTS.ROOM_UPDATE_CONFIG: {
        const p = payload as { mode?: 'no_guess' | 'classic'; boardConfig?: { width: number; height: number; mines: number }; bestOf?: 1 | 3 | 5 };
        const res = roomManager.updateConfig(userId, p);
        if (!res.ok) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_READY: {
        const p = payload as { ready: boolean };
        roomManager.setReady(userId, p.ready);
        return;
      }

      case C2S_EVENTS.ROOM_KICK: {
        const p = payload as { targetUserId: string };
        const res = roomManager.kickMember(userId, p.targetUserId);
        if (!res.ok) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_START:
      case C2S_EVENTS.ROOM_REMATCH: {
        const res = await roomManager.startMatch(userId);
        if (!res.ok) {
          this.sendToUser(userId, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.GAME_REVEAL: {
        const p = payload as { matchId: string; roundNumber: number; x: number; y: number; seq?: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) {
            this.sendToUser(userId, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_ALREADY_ENDED, message: 'Round is no longer active', event, seq: p.seq });
            return;
          }
          this.sendToUser(userId, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event, seq: p.seq });
          return;
        }
        match.handleReveal(userId, p.roundNumber, p.x, p.y, p.seq);
        return;
      }

      case C2S_EVENTS.GAME_FLAG: {
        const p = payload as { matchId: string; roundNumber: number; x: number; y: number; flagged: boolean; seq?: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) return;
          this.sendToUser(userId, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event, seq: p.seq });
          return;
        }
        match.handleFlag(userId, p.roundNumber, p.x, p.y, p.flagged, p.seq);
        return;
      }

      case C2S_EVENTS.GAME_CHORD: {
        const p = payload as { matchId: string; roundNumber: number; x: number; y: number; seq?: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) {
            this.sendToUser(userId, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_ALREADY_ENDED, message: 'Round is no longer active', event, seq: p.seq });
            return;
          }
          this.sendToUser(userId, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event, seq: p.seq });
          return;
        }
        match.handleChord(userId, p.roundNumber, p.x, p.y, p.seq);
        return;
      }

      case C2S_EVENTS.GAME_FORFEIT: {
        const p = payload as { matchId: string };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) return;
          this.sendToUser(userId, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event });
          return;
        }
        match.handleForfeit(userId);
        return;
      }

      case C2S_EVENTS.ROUND_NEXT: {
        const p = payload as { matchId: string; roundNumber: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) return;
        match.handleRoundNext(userId, p.roundNumber);
        return;
      }

      default:
        return;
    }
  }

  closeAll(): void {
    for (const st of this.allSockets) {
      st.ws.terminate();
    }
    for (const st of this.userSockets.values()) {
      st.ws.terminate();
    }
    this.allSockets.clear();
    this.userSockets.clear();
    this.lastBroadcastCount = -1;
  }
}
