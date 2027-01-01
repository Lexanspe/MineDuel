import { WebSocket, type WebSocketServer } from 'ws';
import {
  C2S_EVENTS,
  ERROR_CODES,
  parseRawWSMessage,
  PROTOCOL_VERSION,
  RANKED_BOARD_CONFIG,
  S2C_EVENTS,
  validateC2SPayload,
  type ActiveRoomSummary,
  type ActiveTournamentSummary,
  type BoardConfig,
  type C2SEventName,
  type GameMode,
  type S2CEventName,
  type S2CPayloadMap,
  type SeriesLength,
  type TournamentSize,
  type TournamentSnapshot,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { MatchManager } from '../game/matchManager';
import type { QueueManager } from '../matchmaking/queueManager';
import type { RoomManager } from '../rooms/roomManager';
import type { AnomalyLogger } from '../telemetry/anomalyLogger';
import type { ActionRateLimiter } from '../telemetry/rateLimiter';
import type { TournamentManager } from '../tournaments/tournamentManager';

interface SocketState {
  ws: WebSocket;
  userId: string | null;
  username: string | null;
}

export class WsHub {
  private readonly userSockets = new Map<string, Set<SocketState>>();
  private readonly queueSockets = new Map<string, SocketState>();
  private readonly roomSockets = new Map<string, SocketState>();
  private readonly matchSockets = new Map<string, SocketState>();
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
      tournamentManager?: TournamentManager;
    },
  ) {
    this.wss.on('connection', (ws) => this.onConnection(ws));
  }

  private getAnyOpenSocket(userId: string): SocketState | null {
    const set = this.userSockets.get(userId);
    if (!set) return null;
    for (const st of set) {
      if (st.ws.readyState === WebSocket.OPEN) return st;
    }
    return null;
  }

  private isOtherOpenSocket(current: SocketState | undefined, self: SocketState): boolean {
    return Boolean(current && current !== self && current.ws.readyState === WebSocket.OPEN);
  }

  sendToUser = <E extends S2CEventName>(userId: string, event: E, payload: S2CPayloadMap[E]): void => {
    const set = this.userSockets.get(userId);
    if (!set || set.size === 0) return;
    const serialized = JSON.stringify({ event, payload });
    for (const st of set) {
      if (st.ws.readyState === WebSocket.OPEN) {
        st.ws.send(serialized);
      }
    }
  };

  sendToQueueUser = <E extends S2CEventName>(userId: string, event: E, payload: S2CPayloadMap[E]): void => {
    // Broadcast IDLE queue transitions to every open socket for this account so all tabs/devices stay in sync.
    if (event === S2C_EVENTS.QUEUE_STATUS && (payload as { status?: string }).status === 'IDLE') {
      this.sendToUser(userId, event, payload);
      return;
    }
    const st = this.queueSockets.get(userId);
    if (!st || st.ws.readyState !== WebSocket.OPEN) return;
    st.ws.send(JSON.stringify({ event, payload }));
  };

  sendToRoomUser = <E extends S2CEventName>(userId: string, event: E, payload: S2CPayloadMap[E]): void => {
    const st = this.roomSockets.get(userId);
    if (!st || st.ws.readyState !== WebSocket.OPEN) return;
    st.ws.send(JSON.stringify({ event, payload }));
  };

  broadcastRoomMembership = (userId: string, activeRoom: ActiveRoomSummary | null): void => {
    this.sendToUser(userId, S2C_EVENTS.ROOM_MEMBERSHIP, { activeRoom });
  };

  broadcastTournament = (snapshot: TournamentSnapshot, userIds: readonly string[]): void => {
    for (const uid of userIds) {
      this.sendToUser(uid, S2C_EVENTS.TOURNAMENT_STATE, { tournament: snapshot });
    }
  };

  broadcastTournamentClosed = (
    tournamentCode: string,
    userIds: readonly string[],
    reason: string,
  ): void => {
    for (const uid of userIds) {
      this.sendToUser(uid, S2C_EVENTS.TOURNAMENT_CLOSED, { tournamentCode, reason });
    }
  };

  broadcastTournamentMembership = (
    userId: string,
    activeTournament: ActiveTournamentSummary | null,
  ): void => {
    this.sendToUser(userId, S2C_EVENTS.TOURNAMENT_MEMBERSHIP, { activeTournament });
  };

  private handoffRoomController(userId: string, nextSocket: SocketState, roomCode: string): void {
    const prev = this.roomSockets.get(userId);
    this.roomSockets.set(userId, nextSocket);
    if (prev && prev !== nextSocket && prev.ws.readyState === WebSocket.OPEN) {
      this.sendRaw(prev.ws, S2C_EVENTS.ROOM_REPLACED, {
        roomCode,
        reason: 'Room opened on another device.',
      });
    }
  }

  sendToMatchUser = <E extends S2CEventName>(userId: string, event: E, payload: S2CPayloadMap[E]): void => {
    const st = this.matchSockets.get(userId);
    if (!st || st.ws.readyState !== WebSocket.OPEN) return;
    st.ws.send(JSON.stringify({ event, payload }));
  };

  bindMatchSockets = (userIds: readonly string[], roomCode: string | null): void => {
    for (const uid of userIds) {
      let chosen: SocketState | null = null;
      if (roomCode !== null) {
        const roomSock = this.roomSockets.get(uid);
        chosen = roomSock && roomSock.ws.readyState === WebSocket.OPEN ? roomSock : this.getAnyOpenSocket(uid);
      } else {
        const queueSock = this.queueSockets.get(uid);
        this.queueSockets.delete(uid);
        chosen =
          queueSock && queueSock.ws.readyState === WebSocket.OPEN ? queueSock : this.getAnyOpenSocket(uid);
      }
      if (chosen) {
        this.matchSockets.set(uid, chosen);
      }
    }
  };

  clearMatchSockets = (userIds: readonly string[]): void => {
    for (const uid of userIds) {
      this.matchSockets.delete(uid);
    }
  };

  isUserOnline = (userId: string): boolean => {
    return this.getAnyOpenSocket(userId) !== null;
  };

  getOnlineCount = (): number => {
    const uniqueUsers = new Set<string>();
    let anonymousCount = 0;
    for (const st of this.allSockets) {
      if (st.ws.readyState !== WebSocket.OPEN) continue;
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
        if (st.ws.readyState === WebSocket.OPEN) {
          st.ws.send(serialized);
        }
      }
      return;
    }
    if (forceTarget && forceTarget.readyState === WebSocket.OPEN) {
      this.sendRaw(forceTarget, S2C_EVENTS.PRESENCE_COUNT, { onlineCount });
    }
  }

  private detachSocketFromUser(state: SocketState, prevUserId: string): void {
    const set = this.userSockets.get(prevUserId);
    if (set) {
      set.delete(state);
      if (set.size === 0) {
        this.userSockets.delete(prevUserId);
      }
    }
    const { matchManager, queueManager, roomManager, tournamentManager } = this.getManagers();
    if (!set || set.size === 0) {
      tournamentManager?.handleDisconnect(prevUserId);
    }
    if (this.queueSockets.get(prevUserId) === state) {
      this.queueSockets.delete(prevUserId);
      queueManager.dequeue(prevUserId, false);
    }
    if (this.roomSockets.get(prevUserId) === state) {
      this.roomSockets.delete(prevUserId);
      roomManager.setConnected(prevUserId, false);
    }
    if (this.matchSockets.get(prevUserId) === state) {
      this.matchSockets.delete(prevUserId);
      matchManager.handleDisconnect(prevUserId);
    }
  }

  private sendRaw<E extends S2CEventName>(ws: WebSocket, event: E, payload: S2CPayloadMap[E]): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ event, payload }));
  }

  private onConnection(ws: WebSocket): void {
    const state: SocketState = { ws, userId: null, username: null };
    this.allSockets.add(state);
    this.broadcastOnlineCount(ws);

    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      void this.handleMessage(state, raw);
    });

    ws.on('close', () => {
      this.allSockets.delete(state);
      if (state.userId) {
        this.detachSocketFromUser(state, state.userId);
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

      if (state.userId && state.userId !== user.userId) {
        this.detachSocketFromUser(state, state.userId);
      }

      const { matchManager, queueManager, roomManager, tournamentManager } = this.getManagers();
      state.userId = user.userId;
      state.username = user.username;
      let userSet = this.userSockets.get(user.userId);
      if (!userSet) {
        userSet = new Set<SocketState>();
        this.userSockets.set(user.userId, userSet);
      }
      userSet.add(state);
      this.broadcastOnlineCount();

      const activeMatch = matchManager.getMatchForUser(user.userId);
      const activeRoomCode = roomManager.getRoomCodeForUser(user.userId);
      const activeRoom = roomManager.getActiveRoomSummaryForUser(user.userId);
      const activeTournamentCode = tournamentManager?.getTournamentCodeForUser(user.userId) ?? null;
      const activeTournament = tournamentManager?.getActiveTournamentSummaryForUser(user.userId) ?? null;
      const queueState = queueManager.getQueueState(user.userId);

      const matchOwnedElsewhere = this.isOtherOpenSocket(this.matchSockets.get(user.userId), state);
      const roomOwnedElsewhere = this.isOtherOpenSocket(this.roomSockets.get(user.userId), state);
      const queueOwnedElsewhere = this.isOtherOpenSocket(this.queueSockets.get(user.userId), state);

      const resumedMatch = activeMatch && !matchOwnedElsewhere ? activeMatch : null;
      const resumedRoomCode = activeRoomCode && !roomOwnedElsewhere ? activeRoomCode : null;
      const resumedQueue = queueState && !queueOwnedElsewhere ? queueState : null;

      if (resumedMatch) {
        this.matchSockets.set(user.userId, state);
      }
      if (resumedRoomCode) {
        this.roomSockets.set(user.userId, state);
      }
      if (resumedQueue) {
        this.queueSockets.set(user.userId, state);
      }

      this.sendRaw(state.ws, S2C_EVENTS.AUTH_OK, {
        user,
        protocolVersion: PROTOCOL_VERSION,
        serverNowMs: this.config.clockNowMs(),
        activeRoomCode: resumedRoomCode,
        activeRoom,
        activeTournamentCode,
        activeTournament,
        activeMatchId: resumedMatch?.matchId ?? null,
        queueMode: resumedQueue?.mode ?? null,
        queueRanked: resumedQueue?.isRanked ?? null,
        onlineCount: this.getOnlineCount(),
      });

      if (resumedRoomCode) {
        roomManager.setConnected(user.userId, true);
        roomManager.sendRoomSync(user.userId);
      }
      if (activeTournamentCode && tournamentManager) {
        tournamentManager.handleReconnect(user.userId);
        tournamentManager.sendTournamentSync(user.userId);
      }
      if (resumedMatch) {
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

    await this.dispatchAuthenticated(state, event, validated.value);
  }

  private async dispatchAuthenticated(state: SocketState, event: C2SEventName, payload: unknown): Promise<void> {
    const userId = state.userId!;
    const { matchManager, queueManager, roomManager, tournamentManager } = this.getManagers();

    switch (event) {
      case C2S_EVENTS.QUEUE_JOIN: {
        const p = payload as { mode: 'no_guess' | 'classic'; ranked?: boolean };
        const isRanked = p.ranked ?? true;
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        if (matchManager.isUserInMatch(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match.",
            event,
          });
          return;
        }
        if (roomManager.getRoomCodeForUser(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_ROOM,
            message: 'Leave your current room before joining matchmaking.',
            event,
          });
          return;
        }
        const existingQueueSock = this.queueSockets.get(userId);
        if (queueManager.getQueueState(userId) && this.isOtherOpenSocket(existingQueueSock, state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_QUEUE,
            message: "You're already in the matchmaking queue on another device.",
            event,
          });
          return;
        }
        this.queueSockets.set(userId, state);
        const res = queueManager.enqueue(user, p.mode, isRanked);
        if (!res.ok) {
          if (existingQueueSock) {
            this.queueSockets.set(userId, existingQueueSock);
          } else {
            this.queueSockets.delete(userId);
          }
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.QUEUE_LEAVE: {
        // Allow cancelling matchmaking by userId from any open socket for the account,
        // and always broadcast IDLE back to every open socket so no tab/device stays stuck.
        if (queueManager.getQueueState(userId)) {
          queueManager.dequeue(userId, false);
        }
        this.queueSockets.delete(userId);
        this.sendToUser(userId, S2C_EVENTS.QUEUE_STATUS, {
          status: 'IDLE',
          mode: null,
          isRanked: null,
          joinedAtMs: null,
          queueSize: 0,
          estimatedWaitMs: null,
          boardConfig: RANKED_BOARD_CONFIG,
        });
        return;
      }

      case C2S_EVENTS.ROOM_CREATE: {
        if (matchManager.isUserInMatch(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match.",
            event,
          });
          return;
        }
        if (queueManager.getQueueState(userId)) {
          const qSock = this.queueSockets.get(userId);
          if (this.isOtherOpenSocket(qSock, state)) {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
              code: ERROR_CODES.ALREADY_IN_QUEUE,
              message: "You're already in the matchmaking queue on another device.",
              event,
            });
            return;
          }
          if (qSock === state) {
            queueManager.dequeue(userId, true);
            this.queueSockets.delete(userId);
          } else {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
              code: ERROR_CODES.ALREADY_IN_QUEUE,
              message: 'Leave the matchmaking queue before joining a room.',
              event,
            });
            return;
          }
        }
        const prevRoomSock = this.roomSockets.get(userId);
        if (roomManager.getRoomCodeForUser(userId) && this.isOtherOpenSocket(prevRoomSock, state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_ROOM,
            message: "You're already in a private room on another device.",
            event,
          });
          return;
        }
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        const p = payload as { mode?: 'no_guess' | 'classic'; boardConfig?: { width: number; height: number; mines: number }; bestOf?: 1 | 3 | 5 };
        this.roomSockets.set(userId, state);
        const res = roomManager.createRoom(user, p);
        if (!res.ok) {
          if (prevRoomSock) {
            this.roomSockets.set(userId, prevRoomSock);
          } else {
            this.roomSockets.delete(userId);
          }
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_JOIN: {
        if (matchManager.isUserInMatch(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match.",
            event,
          });
          return;
        }
        const p = payload as { roomCode: string };
        const targetCode = p.roomCode.trim().toUpperCase();
        const currentRoomCode = roomManager.getRoomCodeForUser(userId);
        if (currentRoomCode === targetCode) {
          this.handoffRoomController(userId, state, targetCode);
          const res = roomManager.reclaimRoom(userId, targetCode, { resetReady: true });
          if (!res.ok) {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
              code: res.code as typeof ERROR_CODES.INVALID_ACTION,
              message: res.message,
              event,
            });
          }
          return;
        }
        if (currentRoomCode !== null) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_ROOM,
            message: 'Leave your current room before joining another room.',
            event,
          });
          return;
        }
        if (queueManager.getQueueState(userId)) {
          const qSock = this.queueSockets.get(userId);
          if (this.isOtherOpenSocket(qSock, state)) {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
              code: ERROR_CODES.ALREADY_IN_QUEUE,
              message: "You're already in the matchmaking queue on another device.",
              event,
            });
            return;
          }
          if (qSock === state) {
            queueManager.dequeue(userId, true);
            this.queueSockets.delete(userId);
          } else {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
              code: ERROR_CODES.ALREADY_IN_QUEUE,
              message: 'Leave the matchmaking queue before joining a room.',
              event,
            });
            return;
          }
        }
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        const prevRoomSock = this.roomSockets.get(userId);
        this.roomSockets.set(userId, state);
        const res = roomManager.joinRoom(user, targetCode);
        if (!res.ok) {
          if (prevRoomSock) {
            this.roomSockets.set(userId, prevRoomSock);
          } else {
            this.roomSockets.delete(userId);
          }
          if (res.code === ERROR_CODES.ROOM_NOT_FOUND && tournamentManager?.hasTournamentCode(targetCode)) {
            const tRes = tournamentManager.joinTournament(user, targetCode);
            if (!tRes.ok) {
              this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
                code: tRes.code as typeof ERROR_CODES.INVALID_ACTION,
                message: tRes.message,
                event,
              });
            }
            return;
          }
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_RECLAIM: {
        const p = payload as { roomCode?: string };
        const activeCode = roomManager.getRoomCodeForUser(userId);
        const requested = p.roomCode?.trim().toUpperCase();
        if (!activeCode || (requested !== undefined && requested !== activeCode)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ROOM_NOT_FOUND,
            message: 'Room not found',
            event,
          });
          this.broadcastRoomMembership(
            userId,
            activeCode ? roomManager.getActiveRoomSummaryForUser(userId) : null,
          );
          return;
        }
        this.handoffRoomController(userId, state, activeCode);
        const res = roomManager.reclaimRoom(userId, requested);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_LEAVE: {
        const activeCode = roomManager.getRoomCodeForUser(userId);
        const prevCtrl = this.roomSockets.get(userId);
        this.roomSockets.delete(userId);
        if (activeCode && prevCtrl && prevCtrl !== state && prevCtrl.ws.readyState === WebSocket.OPEN) {
          this.sendRaw(prevCtrl.ws, S2C_EVENTS.ROOM_CLOSED, {
            roomCode: activeCode,
            reason: '',
          });
        }
        roomManager.leaveRoom(userId);
        return;
      }

      case C2S_EVENTS.ROOM_UPDATE_CONFIG: {
        if (this.roomSockets.get(userId) !== state) {
          return;
        }
        const p = payload as { mode?: 'no_guess' | 'classic'; boardConfig?: { width: number; height: number; mines: number }; bestOf?: 1 | 3 | 5 };
        const res = roomManager.updateConfig(userId, p);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_READY: {
        if (this.roomSockets.get(userId) !== state) {
          return;
        }
        const p = payload as { ready: boolean };
        roomManager.setReady(userId, p.ready);
        return;
      }

      case C2S_EVENTS.ROOM_KICK: {
        if (this.roomSockets.get(userId) !== state) {
          return;
        }
        const p = payload as { targetUserId: string };
        const res = roomManager.kickMember(userId, p.targetUserId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
          return;
        }
        this.roomSockets.delete(p.targetUserId);
        return;
      }

      case C2S_EVENTS.ROOM_UNBAN: {
        if (this.roomSockets.get(userId) !== state) {
          return;
        }
        const p = payload as { targetUserId: string };
        const res = roomManager.unbanMember(userId, p.targetUserId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.ROOM_START:
      case C2S_EVENTS.ROOM_REMATCH: {
        if (this.roomSockets.get(userId) !== state) {
          return;
        }
        const res = await roomManager.startMatch(userId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_CREATE: {
        if (!tournamentManager) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.INTERNAL_ERROR,
            message: 'Tournaments unavailable',
            event,
          });
          return;
        }
        if (matchManager.isUserInMatch(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match.",
            event,
          });
          return;
        }
        if (queueManager.getQueueState(userId)) {
          queueManager.dequeue(userId, true);
          this.queueSockets.delete(userId);
        }
        if (roomManager.getRoomCodeForUser(userId)) {
          roomManager.leaveRoom(userId);
          this.roomSockets.delete(userId);
        }
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        const p = payload as {
          name?: string;
          mode?: GameMode;
          boardConfig?: BoardConfig;
          bestOf?: SeriesLength;
          maxPlayers?: TournamentSize;
          isPublic?: boolean;
        };
        const res = tournamentManager.createTournament(user, p);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_CONVERT_ROOM: {
        if (!tournamentManager) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.INTERNAL_ERROR,
            message: 'Tournaments unavailable',
            event,
          });
          return;
        }
        if (matchManager.isUserInMatch(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match.",
            event,
          });
          return;
        }
        const taken = roomManager.takeRoomForTournament(userId);
        if (!taken.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: taken.code as typeof ERROR_CODES.INVALID_ACTION,
            message: taken.message,
            event,
          });
          return;
        }
        for (const m of taken.members) {
          this.roomSockets.delete(m.userId);
        }
        const p = payload as { name?: string; maxPlayers?: TournamentSize; isPublic?: boolean };
        const res = tournamentManager.createTournamentFromRoom(userId, taken.members, taken.config, p);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_JOIN: {
        if (!tournamentManager) return;
        if (matchManager.isUserInMatch(userId)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match.",
            event,
          });
          return;
        }
        if (queueManager.getQueueState(userId)) {
          queueManager.dequeue(userId, true);
          this.queueSockets.delete(userId);
        }
        const user = await this.authService.getStoredUser(userId);
        if (!user) return;
        const p = payload as { tournamentCode: string };
        const res = tournamentManager.joinTournament(user, p.tournamentCode);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_LEAVE: {
        const p = payload as { tournamentCode?: string };
        tournamentManager?.leaveTournament(userId, p.tournamentCode);
        return;
      }

      case C2S_EVENTS.TOURNAMENT_UPDATE_CONFIG: {
        if (!tournamentManager) return;
        const p = payload as {
          name?: string;
          mode?: GameMode;
          boardConfig?: BoardConfig;
          bestOf?: SeriesLength;
          maxPlayers?: TournamentSize;
          isPublic?: boolean;
        };
        const res = tournamentManager.updateConfig(userId, p);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_READY: {
        const p = payload as { ready: boolean };
        tournamentManager?.setReady(userId, p.ready);
        return;
      }

      case C2S_EVENTS.TOURNAMENT_KICK: {
        if (!tournamentManager) return;
        const p = payload as { targetUserId: string };
        const res = tournamentManager.kickPlayer(userId, p.targetUserId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_UNBAN: {
        if (!tournamentManager) return;
        const p = payload as { targetUserId: string };
        const res = tournamentManager.unbanPlayer(userId, p.targetUserId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_START: {
        if (!tournamentManager) return;
        const res = tournamentManager.startTournament(userId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_PLAY_MATCH: {
        if (!tournamentManager) return;
        const p = payload as { slotId: string };
        const res = await tournamentManager.playMatch(userId, p.slotId);
        if (!res.ok) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: res.code as typeof ERROR_CODES.INVALID_ACTION,
            message: res.message,
            event,
          });
        }
        return;
      }

      case C2S_EVENTS.TOURNAMENT_CANCEL_PLAY_MATCH: {
        const p = payload as { slotId: string };
        tournamentManager?.cancelPlayMatch(userId, p.slotId);
        return;
      }

      case C2S_EVENTS.GAME_REVEAL: {
        if (this.isOtherOpenSocket(this.matchSockets.get(userId), state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match on another device.",
            event,
          });
          return;
        }
        const p = payload as { matchId: string; roundNumber: number; x: number; y: number; seq?: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_ALREADY_ENDED, message: 'Round is no longer active', event, seq: p.seq });
            return;
          }
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event, seq: p.seq });
          return;
        }
        match.handleReveal(userId, p.roundNumber, p.x, p.y, p.seq);
        return;
      }

      case C2S_EVENTS.GAME_FLAG: {
        if (this.isOtherOpenSocket(this.matchSockets.get(userId), state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match on another device.",
            event,
          });
          return;
        }
        const p = payload as { matchId: string; roundNumber: number; x: number; y: number; flagged: boolean; seq?: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) return;
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event, seq: p.seq });
          return;
        }
        match.handleFlag(userId, p.roundNumber, p.x, p.y, p.flagged, p.seq);
        return;
      }

      case C2S_EVENTS.GAME_CHORD: {
        if (this.isOtherOpenSocket(this.matchSockets.get(userId), state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match on another device.",
            event,
          });
          return;
        }
        const p = payload as { matchId: string; roundNumber: number; x: number; y: number; seq?: number };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) {
            this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_ALREADY_ENDED, message: 'Round is no longer active', event, seq: p.seq });
            return;
          }
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event, seq: p.seq });
          return;
        }
        match.handleChord(userId, p.roundNumber, p.x, p.y, p.seq);
        return;
      }

      case C2S_EVENTS.GAME_FORFEIT: {
        if (this.isOtherOpenSocket(this.matchSockets.get(userId), state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match on another device.",
            event,
          });
          return;
        }
        const p = payload as { matchId: string };
        const match = matchManager.getMatchById(p.matchId);
        if (!match) {
          if (matchManager.isRecentlyEnded(p.matchId)) return;
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, { code: ERROR_CODES.MATCH_NOT_FOUND, message: 'Match not found', event });
          return;
        }
        match.handleForfeit(userId);
        return;
      }

      case C2S_EVENTS.ROUND_NEXT: {
        if (this.isOtherOpenSocket(this.matchSockets.get(userId), state)) {
          this.sendRaw(state.ws, S2C_EVENTS.ERROR, {
            code: ERROR_CODES.ALREADY_IN_MATCH,
            message: "You're already in an active match on another device.",
            event,
          });
          return;
        }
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
    for (const set of this.userSockets.values()) {
      for (const st of set) {
        st.ws.terminate();
      }
    }
    this.allSockets.clear();
    this.userSockets.clear();
    this.queueSockets.clear();
    this.roomSockets.clear();
    this.matchSockets.clear();
    this.lastBroadcastCount = -1;
  }
}
