import { randomBytes } from 'node:crypto';
import {
  ERROR_CODES,
  INITIAL_ELO,
  RANKED_BOARD_CONFIG,
  S2C_EVENTS,
  getMineCountBounds,
  validateCustomBoardConfig,
  type ActiveRoomSummary,
  type BoardConfig,
  type GameMode,
  type RoomConfig,
  type RoomMemberInfo,
  type RoomSnapshot,
  type SeriesLength,
  type UserProfile,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { MatchManager } from '../game/matchManager';
import type { SendToUserFn } from '../game/matchSession';

interface RoomMember {
  userId: string;
  username: string;
  isGuest: boolean;
  noGuessElo: number;
  classicElo: number;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
}

interface RoomStateInternal {
  roomCode: string;
  config: RoomConfig;
  members: RoomMember[];
  bannedUsers: Map<string, string>;
  status: 'LOBBY' | 'IN_MATCH';
  activeMatchId: string | null;
  createdAtMs: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  const bytes = randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[bytes[i]! % CODE_CHARS.length];
  }
  return code;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomStateInternal>();
  private readonly userToRoom = new Map<string, string>();

  constructor(
    private readonly config: ServerConfig,
    private readonly authService: AuthService,
    private readonly matchManager: MatchManager,
    private readonly sendToUser: SendToUserFn,
    private readonly isUserQueued?: (userId: string) => boolean,
    private readonly onMembershipChanged?: (userId: string, activeRoom: ActiveRoomSummary | null) => void,
  ) {}

  get activeCount(): number {
    return this.rooms.size;
  }

  getRoomCodeForUser(userId: string): string | null {
    return this.userToRoom.get(userId) ?? null;
  }

  getRoomSnapshot(roomCode: string): RoomSnapshot | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    return room ? this.toSnapshot(room) : null;
  }

  private toSummary(room: RoomStateInternal, member: RoomMember): ActiveRoomSummary {
    return {
      roomCode: room.roomCode,
      role: member.isHost ? 'host' : 'guest',
      memberCount: room.members.length,
      maxMembers: 2,
      status: room.status,
    };
  }

  getActiveRoomSummaryForUser(userId: string): ActiveRoomSummary | null {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return null;
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    const member = room.members.find((m) => m.userId === userId);
    if (!member) return null;
    return this.toSummary(room, member);
  }

  private toSnapshot(room: RoomStateInternal, includeHostFields = false): RoomSnapshot {
    const members: RoomMemberInfo[] = room.members.map((m) => ({
      userId: m.userId,
      username: m.username,
      isGuest: m.isGuest,
      ...(m.isGuest ? {} : { noGuessElo: m.noGuessElo, classicElo: m.classicElo }),
      isHost: m.isHost,
      ready: m.ready,
      connected: m.connected,
    }));
    const bannedUsers = includeHostFields
      ? Array.from(room.bannedUsers.entries()).map(([userId, username]) => ({ userId, username }))
      : undefined;
    return {
      roomCode: room.roomCode,
      config: {
        mode: room.config.mode,
        boardConfig: { ...room.config.boardConfig },
        bestOf: room.config.bestOf,
      },
      members,
      ...(includeHostFields ? { bannedUsers } : {}),
      status: room.status,
      activeMatchId: room.activeMatchId,
      sharePath: `/?room=${room.roomCode}`,
      createdAtMs: room.createdAtMs,
    };
  }

  private broadcastRoom(room: RoomStateInternal): void {
    for (const m of room.members) {
      this.sendToUser(m.userId, S2C_EVENTS.ROOM_STATE, { room: this.toSnapshot(room, m.isHost) });
      this.onMembershipChanged?.(m.userId, this.toSummary(room, m));
    }
  }

  createRoom(
    host: UserProfile,
    opts: { mode?: GameMode; boardConfig?: BoardConfig; bestOf?: SeriesLength },
  ): { ok: true; room: RoomSnapshot } | { ok: false; code: string; message: string } {
    if (this.userToRoom.has(host.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_ROOM, message: "You're already in a private room." };
    }
    if (this.matchManager.isUserInMatch(host.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_MATCH, message: "You're already in an active match." };
    }
    if (this.isUserQueued?.(host.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ALREADY_IN_QUEUE,
        message: 'Leave the matchmaking queue before joining a room.',
      };
    }

    const nextMode: GameMode = opts.mode ?? 'no_guess';
    const nextBoard: BoardConfig = opts.boardConfig ? { ...opts.boardConfig } : { ...RANKED_BOARD_CONFIG };
    const boardRes = validateCustomBoardConfig(nextBoard, nextMode);
    if (!boardRes.ok) {
      return { ok: false, code: boardRes.code, message: boardRes.message };
    }

    let roomCode = generateRoomCode();
    while (this.rooms.has(roomCode)) {
      roomCode = generateRoomCode();
    }

    const room: RoomStateInternal = {
      roomCode,
      config: {
        mode: nextMode,
        boardConfig: boardRes.value,
        bestOf: opts.bestOf ?? 1,
      },
      members: [
        {
          userId: host.userId,
          username: host.username,
          isGuest: host.isGuest,
          noGuessElo: host.noGuessElo ?? INITIAL_ELO,
          classicElo: host.classicElo ?? INITIAL_ELO,
          isHost: true,
          ready: true,
          connected: true,
        },
      ],
      bannedUsers: new Map<string, string>(),
      status: 'LOBBY',
      activeMatchId: null,
      createdAtMs: this.config.clockNowMs(),
    };

    this.rooms.set(roomCode, room);
    this.userToRoom.set(host.userId, roomCode);
    this.broadcastRoom(room);
    return { ok: true, room: this.toSnapshot(room, true) };
  }

  joinRoom(
    user: UserProfile,
    rawCode: string,
  ): { ok: true; room: RoomSnapshot } | { ok: false; code: string; message: string } {
    const roomCode = rawCode.trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    }
    if (room.bannedUsers.has(user.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ROOM_BANNED,
        message: "You can't join this room because the host removed you.",
      };
    }

    const existing = room.members.find((m) => m.userId === user.userId);
    if (existing) {
      existing.connected = true;
      if (room.status === 'LOBBY' && !existing.isHost) {
        existing.ready = false;
      }
      this.broadcastRoom(room);
      return { ok: true, room: this.toSnapshot(room) };
    }

    if (this.userToRoom.has(user.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_ROOM, message: 'Leave your current room before joining another room.' };
    }
    if (this.matchManager.isUserInMatch(user.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_MATCH, message: "You're already in an active match." };
    }
    if (this.isUserQueued?.(user.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ALREADY_IN_QUEUE,
        message: 'Leave the matchmaking queue before joining a room.',
      };
    }
    if (room.members.length >= 2) {
      return { ok: false, code: ERROR_CODES.ROOM_FULL, message: 'Room is full (1v1 max)' };
    }

    room.members.push({
      userId: user.userId,
      username: user.username,
      isGuest: user.isGuest,
      noGuessElo: user.noGuessElo ?? INITIAL_ELO,
      classicElo: user.classicElo ?? INITIAL_ELO,
      isHost: false,
      ready: false,
      connected: true,
    });
    this.userToRoom.set(user.userId, roomCode);
    this.broadcastRoom(room);
    return { ok: true, room: this.toSnapshot(room) };
  }

  reclaimRoom(
    userId: string,
    requestedCode?: string,
    opts?: { resetReady?: boolean },
  ): { ok: true; room: RoomSnapshot } | { ok: false; code: string; message: string } {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    }
    if (requestedCode !== undefined && requestedCode.trim().toUpperCase() !== roomCode) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    }
    const room = this.rooms.get(roomCode);
    if (!room) {
      this.userToRoom.delete(userId);
      this.onMembershipChanged?.(userId, null);
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    }
    const member = room.members.find((m) => m.userId === userId);
    if (!member) {
      this.userToRoom.delete(userId);
      this.onMembershipChanged?.(userId, null);
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    }
    if ((opts?.resetReady || !member.connected) && room.status === 'LOBBY' && !member.isHost) {
      member.ready = false;
    }
    member.connected = true;
    this.broadcastRoom(room);
    return { ok: true, room: this.toSnapshot(room) };
  }

  leaveRoom(userId: string): void {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return;
    this.userToRoom.delete(userId);
    this.onMembershipChanged?.(userId, null);

    const room = this.rooms.get(roomCode);
    if (!room) return;

    room.members = room.members.filter((m) => m.userId !== userId);
    if (room.members.length === 0) {
      this.rooms.delete(roomCode);
      return;
    }

    if (!room.members.some((m) => m.isHost)) {
      room.members[0]!.isHost = true;
      room.members[0]!.ready = true;
    }
    this.broadcastRoom(room);
  }

  updateConfig(
    userId: string,
    opts: { mode?: GameMode; boardConfig?: BoardConfig; bestOf?: SeriesLength },
  ): { ok: true } | { ok: false; code: string; message: string } {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Not in a room' };
    const room = this.rooms.get(roomCode)!;
    const member = room.members.find((m) => m.userId === userId);
    if (!member?.isHost) {
      return { ok: false, code: ERROR_CODES.NOT_ROOM_HOST, message: 'Only the host can change room settings' };
    }
    if (room.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Cannot change settings during a match' };
    }
    const nextMode = opts.mode ?? room.config.mode;
    let nextBoard: BoardConfig = opts.boardConfig ? { ...opts.boardConfig } : { ...room.config.boardConfig };
    const nextBestOf = opts.bestOf ?? room.config.bestOf;
    if (opts.boardConfig) {
      const boardRes = validateCustomBoardConfig(nextBoard, nextMode);
      if (!boardRes.ok) {
        return { ok: false, code: boardRes.code, message: boardRes.message };
      }
      nextBoard = boardRes.value;
    } else if (opts.mode !== undefined) {
      const bounds = getMineCountBounds(nextBoard.width, nextBoard.height, nextMode);
      if (nextBoard.mines < bounds.minMines || nextBoard.mines > bounds.maxMines) {
        nextBoard = {
          ...nextBoard,
          mines: Math.max(bounds.minMines, Math.min(bounds.maxMines, nextBoard.mines)),
        };
      }
    }
    const changed =
      nextMode !== room.config.mode ||
      nextBestOf !== room.config.bestOf ||
      nextBoard.width !== room.config.boardConfig.width ||
      nextBoard.height !== room.config.boardConfig.height ||
      nextBoard.mines !== room.config.boardConfig.mines;
    room.config = {
      mode: nextMode,
      boardConfig: nextBoard,
      bestOf: nextBestOf,
    };
    if (changed) {
      for (const m of room.members) {
        m.ready = m.isHost;
      }
    }
    this.broadcastRoom(room);
    return { ok: true };
  }

  setReady(userId: string, ready: boolean): void {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const member = room.members.find((m) => m.userId === userId);
    if (!member) return;
    member.ready = ready;
    this.broadcastRoom(room);
  }

  kickMember(
    hostUserId: string,
    targetUserId: string,
  ): { ok: true } | { ok: false; code: string; message: string } {
    const roomCode = this.userToRoom.get(hostUserId);
    if (!roomCode) return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Not in a room' };
    const room = this.rooms.get(roomCode);
    if (!room) return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    const host = room.members.find((m) => m.userId === hostUserId);
    if (!host?.isHost) {
      return { ok: false, code: ERROR_CODES.NOT_ROOM_HOST, message: 'Only the host can kick players' };
    }
    if (room.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Cannot kick players during a match' };
    }
    if (targetUserId === hostUserId) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Host cannot kick themselves' };
    }
    const target = room.members.find((m) => m.userId === targetUserId);
    if (!target) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Player is not in this room' };
    }

    room.bannedUsers.set(target.userId, target.username);
    room.members = room.members.filter((m) => m.userId !== targetUserId);
    this.userToRoom.delete(targetUserId);
    this.sendToUser(targetUserId, S2C_EVENTS.ROOM_CLOSED, {
      roomCode: room.roomCode,
      reason: 'You were removed from the room by the host.',
    });
    this.onMembershipChanged?.(targetUserId, null);
    this.broadcastRoom(room);
    return { ok: true };
  }

  unbanMember(
    hostUserId: string,
    targetUserId: string,
  ): { ok: true } | { ok: false; code: string; message: string } {
    const roomCode = this.userToRoom.get(hostUserId);
    if (!roomCode) return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Not in a room' };
    const room = this.rooms.get(roomCode);
    if (!room) return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    const host = room.members.find((m) => m.userId === hostUserId);
    if (!host?.isHost) {
      return { ok: false, code: ERROR_CODES.NOT_ROOM_HOST, message: 'Only the host can unban players' };
    }
    if (!room.bannedUsers.delete(targetUserId)) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Player is not banned from this room' };
    }
    this.broadcastRoom(room);
    return { ok: true };
  }

  async startMatch(userId: string): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Not in a room' };
    const room = this.rooms.get(roomCode)!;
    const host = room.members.find((m) => m.userId === userId);
    if (!host?.isHost) {
      return { ok: false, code: ERROR_CODES.NOT_ROOM_HOST, message: 'Only the host can start the match' };
    }
    if (room.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Match already in progress' };
    }
    if (room.members.length < 2) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_READY, message: 'Waiting for a second player to join' };
    }
    if (!room.members.every((m) => m.ready || m.isHost)) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_READY, message: 'Both players must be ready' };
    }

    const boardRes = validateCustomBoardConfig(room.config.boardConfig, room.config.mode);
    if (!boardRes.ok) {
      return { ok: false, code: boardRes.code, message: boardRes.message };
    }

    const userA = await this.authService.getStoredUser(room.members[0]!.userId);
    const userB = await this.authService.getStoredUser(room.members[1]!.userId);
    if (!userA || !userB) {
      return { ok: false, code: ERROR_CODES.INTERNAL_ERROR, message: 'Failed to load player profiles' };
    }

    const session = this.matchManager.createMatch({
      mode: room.config.mode,
      isRanked: false,
      boardConfig: room.config.boardConfig,
      bestOf: room.config.bestOf,
      players: [userA, userB],
      roomCode: room.roomCode,
    });

    room.status = 'IN_MATCH';
    room.activeMatchId = session.matchId;
    this.broadcastRoom(room);
    return { ok: true };
  }

  onMatchEnded(roomCode: string | null): void {
    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    if (!room) return;
    room.status = 'LOBBY';
    room.activeMatchId = null;
    for (const m of room.members) {
      m.ready = m.isHost;
    }
    this.broadcastRoom(room);
  }

  setConnected(userId: string, connected: boolean): void {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const m = room.members.find((x) => x.userId === userId);
    if (!m) return;
    m.connected = connected;
    if (room.status === 'LOBBY' && !m.isHost) {
      m.ready = false;
    }
    this.broadcastRoom(room);
  }

  takeRoomForTournament(
    hostUserId: string,
  ):
    | {
        ok: true;
        roomCode: string;
        config: RoomConfig;
        members: readonly { userId: string; username: string; isGuest: boolean; isHost: boolean; connected: boolean }[];
      }
    | { ok: false; code: string; message: string } {
    const roomCode = this.userToRoom.get(hostUserId);
    if (!roomCode) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Not in a room' };
    }
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, code: ERROR_CODES.ROOM_NOT_FOUND, message: 'Room not found' };
    }
    const host = room.members.find((m) => m.userId === hostUserId);
    if (!host?.isHost) {
      return { ok: false, code: ERROR_CODES.NOT_ROOM_HOST, message: 'Only the host can switch to Tournament mode' };
    }
    if (room.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Cannot convert room during a match' };
    }

    const members = room.members.map((m) => ({
      userId: m.userId,
      username: m.username,
      isGuest: m.isGuest,
      isHost: m.isHost,
      connected: m.connected,
    }));
    const config: RoomConfig = {
      mode: room.config.mode,
      boardConfig: { ...room.config.boardConfig },
      bestOf: room.config.bestOf,
    };

    this.rooms.delete(roomCode);
    for (const m of members) {
      this.userToRoom.delete(m.userId);
      this.sendToUser(m.userId, S2C_EVENTS.ROOM_CLOSED, {
        roomCode,
        reason: 'CONVERTED_TO_TOURNAMENT',
      });
      this.onMembershipChanged?.(m.userId, null);
    }

    return { ok: true, roomCode, config, members };
  }

  sendRoomSync(userId: string): void {
    const roomCode = this.userToRoom.get(userId);
    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const member = room.members.find((m) => m.userId === userId);
    this.sendToUser(userId, S2C_EVENTS.ROOM_STATE, { room: this.toSnapshot(room, Boolean(member?.isHost)) });
  }
}
