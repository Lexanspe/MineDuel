import { randomBytes, randomUUID } from 'node:crypto';
import {
  advanceBracketWinner,
  computeTournamentStandings,
  generateSingleEliminationBracket,
} from '@minesweeper/core';
import {
  ERROR_CODES,
  getMineCountBounds,
  RANKED_BOARD_CONFIG,
  validateCustomBoardConfig,
  type ActiveTournamentSummary,
  type BoardConfig,
  type GameMode,
  type RoomConfig,
  type SeriesLength,
  type TournamentConfig,
  type TournamentMatchSlot,
  type TournamentParticipant,
  type TournamentSize,
  type TournamentSnapshot,
  type TournamentStanding,
  type TournamentStatus,
  type TournamentSummary,
  type UserProfile,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { MatchManager } from '../game/matchManager';
import type { MatchSession } from '../game/matchSession';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_FINISHED_TOURNAMENTS = 50;

interface InternalParticipant extends TournamentParticipant {
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  seed: number | null;
}

interface InternalTournament {
  tournamentId: string;
  tournamentCode: string;
  hostUserId: string;
  status: TournamentStatus;
  config: TournamentConfig;
  participants: InternalParticipant[];
  bannedUsers: Map<string, string>;
  withdrawnUserIds: Set<string>;
  bracketSize: number;
  totalRounds: number;
  matches: TournamentMatchSlot[];
  standings: TournamentStanding[];
  winnerUserId: string | null;
  createdAtMs: number;
  startedAtMs: number | null;
  endedAtMs: number | null;
}

export interface TournamentManagerHooks {
  readonly onBroadcastTournament: (snapshot: TournamentSnapshot, userIds: readonly string[]) => void;
  readonly onTournamentClosed: (tournamentCode: string, userIds: readonly string[], reason: string) => void;
  readonly onTournamentMembership: (userId: string, summary: ActiveTournamentSummary | null) => void;
  readonly isUserInQueue?: (userId: string) => boolean;
  readonly isRoomCodeTaken?: (code: string) => boolean;
}

type ManagerError = { readonly ok: false; readonly code: string; readonly message: string };

export class TournamentManager {
  private readonly byCode = new Map<string, InternalTournament>();
  private readonly byId = new Map<string, InternalTournament>();
  private readonly userTournament = new Map<string, string>();
  private readonly matchToTournament = new Map<string, { tournamentCode: string; slotId: string }>();

  constructor(
    private readonly config: ServerConfig,
    private readonly authService: AuthService,
    private readonly matchManager: MatchManager,
    private readonly hooks: TournamentManagerHooks,
  ) {}

  private generateCode(): string {
    for (let attempt = 0; attempt < 40; attempt++) {
      const bytes = randomBytes(6);
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
      }
      if (!this.byCode.has(code) && !this.hooks.isRoomCodeTaken?.(code)) {
        return code;
      }
    }
    return `T${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private defaultName(hostUsername: string): string {
    const base = `${hostUsername}'s Tournament`;
    return base.length <= 48 ? base : `${hostUsername.slice(0, 35)}'s Tournament`;
  }

  private pruneFinished(): void {
    const finished = [...this.byCode.values()]
      .filter((t) => t.status === 'COMPLETED' || t.status === 'CANCELLED')
      .sort((a, b) => (a.endedAtMs ?? a.createdAtMs) - (b.endedAtMs ?? b.createdAtMs));
    while (finished.length > MAX_FINISHED_TOURNAMENTS) {
      const oldest = finished.shift()!;
      this.byCode.delete(oldest.tournamentCode);
      this.byId.delete(oldest.tournamentId);
    }
  }

  private toSnapshot(t: InternalTournament, includeBanned = false): TournamentSnapshot {
    return {
      tournamentId: t.tournamentId,
      tournamentCode: t.tournamentCode,
      sharePath: `/?tournament=${t.tournamentCode}`,
      hostUserId: t.hostUserId,
      status: t.status,
      config: {
        ...t.config,
        boardConfig: { ...t.config.boardConfig },
      },
      participants: t.participants.map((p) => ({ ...p })),
      ...(includeBanned
        ? {
            bannedUsers: [...t.bannedUsers.entries()].map(([userId, username]) => ({
              userId,
              username,
            })),
          }
        : {}),
      bracketSize: t.bracketSize,
      totalRounds: t.totalRounds,
      matches: t.matches.map((m) => ({
        ...m,
        scores: { ...m.scores },
        readyUserIds: [...m.readyUserIds],
        replayIds: [...m.replayIds],
        ...(m.playerA ? { playerA: { ...m.playerA } } : {}),
        ...(m.playerB ? { playerB: { ...m.playerB } } : {}),
      })),
      standings: t.standings.map((s) => ({ ...s })),
      winnerUserId: t.winnerUserId,
      createdAtMs: t.createdAtMs,
      startedAtMs: t.startedAtMs,
      endedAtMs: t.endedAtMs,
    };
  }

  private toSummary(t: InternalTournament): TournamentSummary {
    const host = t.participants.find((p) => p.userId === t.hostUserId) ?? t.participants[0];
    const winner = t.winnerUserId
      ? t.participants.find((p) => p.userId === t.winnerUserId)
      : null;
    return {
      tournamentId: t.tournamentId,
      tournamentCode: t.tournamentCode,
      name: t.config.name,
      hostUsername: host?.username ?? 'Host',
      status: t.status,
      mode: t.config.mode,
      boardConfig: { ...t.config.boardConfig },
      bestOf: t.config.bestOf,
      participantCount: t.participants.length,
      maxPlayers: t.config.maxPlayers,
      isPublic: t.config.isPublic,
      createdAtMs: t.createdAtMs,
      winnerUsername: winner?.username ?? null,
    };
  }

  private buildMembership(t: InternalTournament, userId: string): ActiveTournamentSummary | null {
    if (t.status === 'COMPLETED' || t.status === 'CANCELLED') return null;
    const participant = t.participants.find((p) => p.userId === userId);
    if (!participant) return null;
    const hasReadyMatch = t.matches.some(
      (m) =>
        m.status === 'READY' &&
        (m.playerA?.userId === userId || m.playerB?.userId === userId),
    );
    return {
      tournamentId: t.tournamentId,
      tournamentCode: t.tournamentCode,
      name: t.config.name,
      role: participant.isHost ? 'host' : 'player',
      status: t.status,
      participantCount: t.participants.length,
      maxPlayers: t.config.maxPlayers,
      hasReadyMatch,
    };
  }

  private broadcast(t: InternalTournament): void {
    const baseSnapshot = this.toSnapshot(t, false);
    const hostSnapshot = this.toSnapshot(t, true);
    const memberIds = t.participants.map((p) => p.userId);
    const nonHostIds = memberIds.filter((id) => id !== t.hostUserId);
    if (nonHostIds.length > 0) {
      this.hooks.onBroadcastTournament(baseSnapshot, nonHostIds);
    }
    if (memberIds.includes(t.hostUserId)) {
      this.hooks.onBroadcastTournament(hostSnapshot, [t.hostUserId]);
    }
    for (const p of t.participants) {
      if (this.userTournament.get(p.userId) === t.tournamentCode) {
        this.hooks.onTournamentMembership(p.userId, this.buildMembership(t, p.userId));
      }
    }
  }

  hasTournamentCode(code: string): boolean {
    return this.byCode.has(code.trim().toUpperCase());
  }

  getTournamentCodeForUser(userId: string): string | null {
    return this.userTournament.get(userId) ?? null;
  }

  getActiveTournamentSummaryForUser(userId: string): ActiveTournamentSummary | null {
    const code = this.userTournament.get(userId);
    if (!code) return null;
    const t = this.byCode.get(code);
    if (!t) {
      this.userTournament.delete(userId);
      return null;
    }
    return this.buildMembership(t, userId);
  }

  getSnapshot(codeOrId: string, viewerUserId: string | null): TournamentSnapshot | null {
    const trimmed = codeOrId.trim();
    const t = this.byCode.get(trimmed.toUpperCase()) ?? this.byId.get(trimmed);
    if (!t) return null;
    const includeBanned = Boolean(viewerUserId && viewerUserId === t.hostUserId);
    return this.toSnapshot(t, includeBanned);
  }

  canUserViewPrivateReplay(tournamentId: string, userId: string | null): boolean {
    if (!userId) return false;
    const t = this.byId.get(tournamentId);
    if (!t) return false;
    if (t.config.isPublic) return true;
    return t.hostUserId === userId || t.participants.some((p) => p.userId === userId);
  }

  listVisibleTournaments(viewerUserId: string | null): TournamentSummary[] {
    const list: TournamentSummary[] = [];
    for (const t of this.byCode.values()) {
      const isMember = Boolean(viewerUserId && t.participants.some((p) => p.userId === viewerUserId));
      if (t.config.isPublic || isMember) {
        list.push(this.toSummary(t));
      }
    }
    const statusOrder: Record<TournamentStatus, number> = {
      LOBBY: 0,
      IN_PROGRESS: 1,
      COMPLETED: 2,
      CANCELLED: 3,
    };
    list.sort((a, b) => {
      if (statusOrder[a.status] !== statusOrder[b.status]) {
        return statusOrder[a.status] - statusOrder[b.status];
      }
      return b.createdAtMs - a.createdAtMs;
    });
    return list;
  }

  sendTournamentSync(userId: string): void {
    const code = this.userTournament.get(userId);
    if (!code) return;
    const t = this.byCode.get(code);
    if (!t) return;
    this.hooks.onBroadcastTournament(this.toSnapshot(t, userId === t.hostUserId), [userId]);
  }

  createTournament(
    host: UserProfile,
    opts?: {
      name?: string;
      mode?: GameMode;
      boardConfig?: BoardConfig;
      bestOf?: SeriesLength;
      maxPlayers?: TournamentSize;
      isPublic?: boolean;
    },
  ): { ok: true; tournament: TournamentSnapshot } | ManagerError {
    if (this.matchManager.isUserInMatch(host.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_MATCH, message: "You're already in an active match." };
    }
    if (this.hooks.isUserInQueue?.(host.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_QUEUE, message: 'Leave matchmaking before creating a tournament.' };
    }

    const mode: GameMode = opts?.mode ?? 'no_guess';
    let boardConfig: BoardConfig = opts?.boardConfig ? { ...opts.boardConfig } : { ...RANKED_BOARD_CONFIG };
    const boardRes = validateCustomBoardConfig(boardConfig, mode);
    if (!boardRes.ok) {
      return { ok: false, code: boardRes.code, message: boardRes.message };
    }
    boardConfig = boardRes.value;

    const existingCode = this.userTournament.get(host.userId);
    if (existingCode) {
      this.leaveTournament(host.userId);
    }

    const nowMs = this.config.clockNowMs();
    const tournamentCode = this.generateCode();
    const tournamentId = `t_${randomUUID()}`;
    const name = opts?.name?.trim() ? opts.name.trim().slice(0, 48) : this.defaultName(host.username);
    const config: TournamentConfig = {
      name,
      mode,
      boardConfig,
      bestOf: opts?.bestOf ?? 1,
      maxPlayers: opts?.maxPlayers ?? 8,
      isPublic: opts?.isPublic ?? true,
    };

    const t: InternalTournament = {
      tournamentId,
      tournamentCode,
      hostUserId: host.userId,
      status: 'LOBBY',
      config,
      participants: [
        {
          userId: host.userId,
          username: host.username,
          isGuest: host.isGuest,
          isHost: true,
          ready: true,
          connected: true,
          seed: null,
          joinedAtMs: nowMs,
        },
      ],
      bannedUsers: new Map(),
      withdrawnUserIds: new Set(),
      bracketSize: 0,
      totalRounds: 0,
      matches: [],
      standings: [],
      winnerUserId: null,
      createdAtMs: nowMs,
      startedAtMs: null,
      endedAtMs: null,
    };

    this.byCode.set(tournamentCode, t);
    this.byId.set(tournamentId, t);
    this.userTournament.set(host.userId, tournamentCode);
    this.broadcast(t);
    return { ok: true, tournament: this.toSnapshot(t, true) };
  }

  createTournamentFromRoom(
    hostUserId: string,
    members: readonly { userId: string; username: string; isGuest: boolean; isHost: boolean; connected: boolean }[],
    roomConfig: RoomConfig,
    opts?: { name?: string; maxPlayers?: TournamentSize; isPublic?: boolean },
  ): { ok: true; tournament: TournamentSnapshot } | ManagerError {
    const host = members.find((m) => m.userId === hostUserId) ?? members[0];
    if (!host) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'No room members to transfer.' };
    }
    const nowMs = this.config.clockNowMs();
    const tournamentCode = this.generateCode();
    const tournamentId = `t_${randomUUID()}`;
    const name = opts?.name?.trim() ? opts.name.trim().slice(0, 48) : this.defaultName(host.username);
    const config: TournamentConfig = {
      name,
      mode: roomConfig.mode,
      boardConfig: { ...roomConfig.boardConfig },
      bestOf: roomConfig.bestOf,
      maxPlayers: opts?.maxPlayers ?? 8,
      isPublic: opts?.isPublic ?? false,
    };

    const participants: InternalParticipant[] = members.map((m, idx) => {
      const prevCode = this.userTournament.get(m.userId);
      if (prevCode) this.leaveTournament(m.userId);
      return {
        userId: m.userId,
        username: m.username,
        isGuest: m.isGuest,
        isHost: m.userId === host.userId,
        ready: m.userId === host.userId,
        connected: m.connected,
        seed: null,
        joinedAtMs: nowMs + idx,
      };
    });

    const t: InternalTournament = {
      tournamentId,
      tournamentCode,
      hostUserId: host.userId,
      status: 'LOBBY',
      config,
      participants,
      bannedUsers: new Map(),
      withdrawnUserIds: new Set(),
      bracketSize: 0,
      totalRounds: 0,
      matches: [],
      standings: [],
      winnerUserId: null,
      createdAtMs: nowMs,
      startedAtMs: null,
      endedAtMs: null,
    };

    this.byCode.set(tournamentCode, t);
    this.byId.set(tournamentId, t);
    for (const p of participants) {
      this.userTournament.set(p.userId, tournamentCode);
    }
    this.broadcast(t);
    return { ok: true, tournament: this.toSnapshot(t, true) };
  }

  joinTournament(
    user: UserProfile,
    codeRaw: string,
  ): { ok: true; tournament: TournamentSnapshot } | ManagerError {
    if (this.matchManager.isUserInMatch(user.userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_MATCH, message: "You're already in an active match." };
    }
    const code = codeRaw.trim().toUpperCase();
    const t = this.byCode.get(code);
    if (!t) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Tournament not found' };
    }

    const existing = t.participants.find((p) => p.userId === user.userId);
    if (existing) {
      existing.connected = true;
      t.withdrawnUserIds.delete(user.userId);
      if (t.status === 'LOBBY' || t.status === 'IN_PROGRESS') {
        this.userTournament.set(user.userId, t.tournamentCode);
      }
      this.broadcast(t);
      return { ok: true, tournament: this.toSnapshot(t, user.userId === t.hostUserId) };
    }

    if (t.bannedUsers.has(user.userId)) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_BANNED, message: 'You were removed from this tournament.' };
    }
    if (t.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_ALREADY_STARTED, message: 'Tournament has already started.' };
    }
    if (t.participants.length >= t.config.maxPlayers) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_FULL, message: 'Tournament is full.' };
    }

    const prevCode = this.userTournament.get(user.userId);
    if (prevCode && prevCode !== code) {
      this.leaveTournament(user.userId);
    }

    t.participants.push({
      userId: user.userId,
      username: user.username,
      isGuest: user.isGuest,
      isHost: false,
      ready: false,
      connected: true,
      seed: null,
      joinedAtMs: this.config.clockNowMs(),
    });
    this.userTournament.set(user.userId, t.tournamentCode);
    this.broadcast(t);
    return { ok: true, tournament: this.toSnapshot(t, false) };
  }

  leaveTournament(userId: string, explicitCode?: string): void {
    const code = explicitCode ? explicitCode.trim().toUpperCase() : this.userTournament.get(userId);
    if (!code) return;
    if (this.userTournament.get(userId) === code) {
      this.userTournament.delete(userId);
      this.hooks.onTournamentMembership(userId, null);
    }

    const t = this.byCode.get(code);
    if (!t) return;

    if (t.status === 'COMPLETED' || t.status === 'CANCELLED') {
      return;
    }

    if (t.status === 'LOBBY') {
      t.participants = t.participants.filter((p) => p.userId !== userId);
      if (t.participants.length === 0) {
        this.byCode.delete(code);
        this.byId.delete(t.tournamentId);
        this.hooks.onTournamentClosed(code, [userId], 'Tournament closed.');
        return;
      }
      if (t.hostUserId === userId) {
        const nextHost = t.participants[0]!;
        nextHost.isHost = true;
        nextHost.ready = true;
        t.hostUserId = nextHost.userId;
      }
      this.broadcast(t);
      return;
    }

    // IN_PROGRESS: mark withdrawn + disconnected and walkover any READY/IN_PROGRESS match containing this player.
    t.withdrawnUserIds.add(userId);
    const participant = t.participants.find((p) => p.userId === userId);
    if (participant) {
      participant.connected = false;
    }
    this.resolveWalkoverForDepartedPlayer(t, userId);
    this.resolvePendingWalkovers(t);
    this.broadcast(t);
  }

  private resolvePendingWalkovers(t: InternalTournament): void {
    while (t.status === 'IN_PROGRESS') {
      const slot = t.matches.find((m) => {
        if (m.status !== 'READY' || !m.playerA || !m.playerB) return false;
        const aOut = t.withdrawnUserIds.has(m.playerA.userId);
        const bOut = t.withdrawnUserIds.has(m.playerB.userId);
        return aOut !== bOut;
      });
      if (!slot || !slot.playerA || !slot.playerB) break;
      const aOut = t.withdrawnUserIds.has(slot.playerA.userId);
      const winnerId = aOut ? slot.playerB.userId : slot.playerA.userId;
      const loserId = aOut ? slot.playerA.userId : slot.playerB.userId;
      const res = advanceBracketWinner(
        t.matches,
        slot.slotId,
        winnerId,
        { [winnerId]: 1, [loserId]: 0 },
        [],
        'Walkover',
      );
      t.matches = [...res.matches];
      if (res.tournamentWinnerUserId) {
        this.completeTournament(t, res.tournamentWinnerUserId);
      }
    }
  }

  private resolveWalkoverForDepartedPlayer(t: InternalTournament, departedUserId: string): void {
    const readySlot = t.matches.find(
      (m) =>
        m.status === 'READY' &&
        (m.playerA?.userId === departedUserId || m.playerB?.userId === departedUserId),
    );
    if (readySlot && readySlot.playerA && readySlot.playerB) {
      const winnerId =
        readySlot.playerA.userId === departedUserId
          ? readySlot.playerB.userId
          : readySlot.playerA.userId;
      const res = advanceBracketWinner(
        t.matches,
        readySlot.slotId,
        winnerId,
        { [winnerId]: 1, [departedUserId]: 0 },
        [],
        'Walkover',
      );
      t.matches = [...res.matches];
      if (res.tournamentWinnerUserId) {
        this.completeTournament(t, res.tournamentWinnerUserId);
      }
      return;
    }

    const activeSlot = t.matches.find(
      (m) =>
        m.status === 'IN_PROGRESS' &&
        m.matchId !== null &&
        (m.playerA?.userId === departedUserId || m.playerB?.userId === departedUserId),
    );
    if (activeSlot && activeSlot.matchId) {
      const session = this.matchManager.getMatchById(activeSlot.matchId);
      if (session) {
        session.handleForfeit(departedUserId);
      }
    }
  }

  private completeTournament(t: InternalTournament, winnerUserId: string): void {
    t.status = 'COMPLETED';
    t.winnerUserId = winnerUserId;
    t.endedAtMs = this.config.clockNowMs();
    t.standings = computeTournamentStandings(t.participants, t.matches, t.totalRounds, winnerUserId);
    for (const p of t.participants) {
      if (this.userTournament.get(p.userId) === t.tournamentCode) {
        this.userTournament.delete(p.userId);
        this.hooks.onTournamentMembership(p.userId, null);
      }
    }
    this.pruneFinished();
  }

  updateConfig(
    userId: string,
    patch: {
      name?: string;
      mode?: GameMode;
      boardConfig?: BoardConfig;
      bestOf?: SeriesLength;
      maxPlayers?: TournamentSize;
      isPublic?: boolean;
    },
  ): { ok: true } | ManagerError {
    const code = this.userTournament.get(userId);
    if (!code) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Not in a tournament' };
    const t = this.byCode.get(code);
    if (!t) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Tournament not found' };
    if (t.hostUserId !== userId) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_HOST, message: 'Only the host can change tournament settings' };
    }
    if (t.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_INVALID_STATE, message: 'Cannot change settings after start' };
    }

    const nextMode = patch.mode ?? t.config.mode;
    let nextBoard: BoardConfig = patch.boardConfig ? { ...patch.boardConfig } : { ...t.config.boardConfig };
    const nextBestOf = patch.bestOf ?? t.config.bestOf;
    const nextMaxPlayers = patch.maxPlayers ?? t.config.maxPlayers;
    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 48) : t.config.name;
    const nextPublic = patch.isPublic ?? t.config.isPublic;

    if (!nextName) {
      return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Tournament name cannot be empty' };
    }
    if (nextMaxPlayers < t.participants.length) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_ACTION,
        message: `Bracket size cannot be smaller than current player count (${t.participants.length})`,
      };
    }

    if (patch.boardConfig) {
      const res = validateCustomBoardConfig(nextBoard, nextMode);
      if (!res.ok) return { ok: false, code: res.code, message: res.message };
      nextBoard = res.value;
    } else if (patch.mode !== undefined) {
      const bounds = getMineCountBounds(nextBoard.width, nextBoard.height, nextMode);
      if (nextBoard.mines < bounds.minMines || nextBoard.mines > bounds.maxMines) {
        nextBoard = {
          ...nextBoard,
          mines: Math.max(bounds.minMines, Math.min(bounds.maxMines, nextBoard.mines)),
        };
      }
    }

    const gameplayChanged =
      nextMode !== t.config.mode ||
      nextBestOf !== t.config.bestOf ||
      nextBoard.width !== t.config.boardConfig.width ||
      nextBoard.height !== t.config.boardConfig.height ||
      nextBoard.mines !== t.config.boardConfig.mines;

    t.config = {
      name: nextName,
      mode: nextMode,
      boardConfig: nextBoard,
      bestOf: nextBestOf,
      maxPlayers: nextMaxPlayers,
      isPublic: nextPublic,
    };

    if (gameplayChanged) {
      for (const p of t.participants) {
        p.ready = p.isHost;
      }
    }
    this.broadcast(t);
    return { ok: true };
  }

  setReady(userId: string, ready: boolean): void {
    const code = this.userTournament.get(userId);
    if (!code) return;
    const t = this.byCode.get(code);
    if (!t || t.status !== 'LOBBY') return;
    const p = t.participants.find((x) => x.userId === userId);
    if (!p || p.isHost) return;
    p.ready = ready;
    this.broadcast(t);
  }

  kickPlayer(hostUserId: string, targetUserId: string): { ok: true } | ManagerError {
    const code = this.userTournament.get(hostUserId);
    if (!code) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Not in a tournament' };
    const t = this.byCode.get(code);
    if (!t) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Tournament not found' };
    if (t.hostUserId !== hostUserId) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_HOST, message: 'Only the host can kick players' };
    }
    if (t.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_INVALID_STATE, message: 'Cannot kick players after start' };
    }
    if (targetUserId === hostUserId) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Host cannot kick themselves' };
    }
    const target = t.participants.find((p) => p.userId === targetUserId);
    if (!target) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Player is not in this tournament' };
    }
    t.bannedUsers.set(target.userId, target.username);
    t.participants = t.participants.filter((p) => p.userId !== targetUserId);
    if (this.userTournament.get(targetUserId) === code) {
      this.userTournament.delete(targetUserId);
    }
    this.hooks.onTournamentMembership(targetUserId, null);
    this.hooks.onTournamentClosed(code, [targetUserId], 'You were removed from the tournament by the host.');
    this.broadcast(t);
    return { ok: true };
  }

  unbanPlayer(hostUserId: string, targetUserId: string): { ok: true } | ManagerError {
    const code = this.userTournament.get(hostUserId);
    if (!code) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Not in a tournament' };
    const t = this.byCode.get(code);
    if (!t) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Tournament not found' };
    if (t.hostUserId !== hostUserId) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_HOST, message: 'Only the host can unban players' };
    }
    if (!t.bannedUsers.delete(targetUserId)) {
      return { ok: false, code: ERROR_CODES.INVALID_ACTION, message: 'Player is not banned' };
    }
    this.broadcast(t);
    return { ok: true };
  }

  startTournament(hostUserId: string): { ok: true } | ManagerError {
    const code = this.userTournament.get(hostUserId);
    if (!code) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Not in a tournament' };
    const t = this.byCode.get(code);
    if (!t) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Tournament not found' };
    if (t.hostUserId !== hostUserId) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_HOST, message: 'Only the host can start the tournament' };
    }
    if (t.status !== 'LOBBY') {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_ALREADY_STARTED, message: 'Tournament already started' };
    }
    if (t.participants.length < 2) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_INVALID_STATE, message: 'Need at least 2 players to start' };
    }

    const bracket = generateSingleEliminationBracket(t.participants);
    const seedById = new Map(bracket.seededPlayers.map((sp) => [sp.userId, sp.seed]));
    for (const p of t.participants) {
      p.seed = seedById.get(p.userId) ?? null;
    }

    t.status = 'IN_PROGRESS';
    t.bracketSize = bracket.bracketSize;
    t.totalRounds = bracket.totalRounds;
    t.matches = [...bracket.matches];
    t.startedAtMs = this.config.clockNowMs();
    this.broadcast(t);
    return { ok: true };
  }

  async playMatch(userId: string, slotId: string): Promise<{ ok: true } | ManagerError> {
    const code = this.userTournament.get(userId);
    if (!code) return { ok: false, code: ERROR_CODES.TOURNAMENT_NOT_FOUND, message: 'Not in a tournament' };
    const t = this.byCode.get(code);
    if (!t || t.status !== 'IN_PROGRESS') {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_INVALID_STATE, message: 'Tournament is not in progress' };
    }
    const idx = t.matches.findIndex((m) => m.slotId === slotId);
    if (idx < 0) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_MATCH_NOT_READY, message: 'Match slot not found' };
    }
    const slot = t.matches[idx]!;
    if (slot.status !== 'READY' || !slot.playerA || !slot.playerB) {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_MATCH_NOT_READY, message: 'This match is not ready to start' };
    }
    if (slot.playerA.userId !== userId && slot.playerB.userId !== userId) {
      return { ok: false, code: ERROR_CODES.NOT_MATCH_PARTICIPANT, message: 'You are not a player in this match' };
    }
    if (this.matchManager.isUserInMatch(userId)) {
      return { ok: false, code: ERROR_CODES.ALREADY_IN_MATCH, message: 'Finish your current match first' };
    }

    const readySet = new Set(slot.readyUserIds);
    readySet.add(userId);

    const bothReady = readySet.has(slot.playerA.userId) && readySet.has(slot.playerB.userId);
    if (!bothReady) {
      t.matches[idx] = { ...slot, readyUserIds: [...readySet] };
      this.broadcast(t);
      return { ok: true };
    }

    if (
      this.matchManager.isUserInMatch(slot.playerA.userId) ||
      this.matchManager.isUserInMatch(slot.playerB.userId)
    ) {
      t.matches[idx] = { ...slot, readyUserIds: [...readySet] };
      this.broadcast(t);
      return { ok: false, code: ERROR_CODES.ALREADY_IN_MATCH, message: 'Opponent is currently in another match' };
    }

    const [userA, userB] = await Promise.all([
      this.authService.getStoredUser(slot.playerA.userId),
      this.authService.getStoredUser(slot.playerB.userId),
    ]);
    if (!userA || !userB) {
      return { ok: false, code: ERROR_CODES.INTERNAL_ERROR, message: 'Failed to load match players' };
    }

    // Re-check slot status after async lookup.
    const latestSlot = t.matches[idx];
    if (!latestSlot || latestSlot.status !== 'READY' || t.status !== 'IN_PROGRESS') {
      return { ok: false, code: ERROR_CODES.TOURNAMENT_MATCH_NOT_READY, message: 'Match is no longer ready' };
    }

    const session = this.matchManager.createMatch({
      mode: t.config.mode,
      isRanked: false,
      boardConfig: { ...t.config.boardConfig },
      bestOf: t.config.bestOf,
      players: [userA, userB],
      roomCode: null,
      tournament: {
        tournamentId: t.tournamentId,
        tournamentCode: t.tournamentCode,
        tournamentName: t.config.name,
        roundNumber: latestSlot.roundNumber,
        roundLabel: latestSlot.roundLabel,
        matchSlotId: latestSlot.slotId,
        isPublic: t.config.isPublic,
      },
    });

    this.matchToTournament.set(session.matchId, {
      tournamentCode: t.tournamentCode,
      slotId: latestSlot.slotId,
    });
    t.matches[idx] = {
      ...latestSlot,
      status: 'IN_PROGRESS',
      matchId: session.matchId,
      readyUserIds: [slot.playerA.userId, slot.playerB.userId],
    };
    this.broadcast(t);
    return { ok: true };
  }

  cancelPlayMatch(userId: string, slotId: string): void {
    const code = this.userTournament.get(userId);
    if (!code) return;
    const t = this.byCode.get(code);
    if (!t || t.status !== 'IN_PROGRESS') return;
    const idx = t.matches.findIndex((m) => m.slotId === slotId);
    if (idx < 0) return;
    const slot = t.matches[idx]!;
    if (slot.status !== 'READY') return;
    const nextReady = slot.readyUserIds.filter((id) => id !== userId);
    if (nextReady.length !== slot.readyUserIds.length) {
      t.matches[idx] = { ...slot, readyUserIds: nextReady };
      this.broadcast(t);
    }
  }

  onMatchEnded(session: MatchSession, winnerUserId: string | null): void {
    const link = this.matchToTournament.get(session.matchId);
    if (!link) return;
    this.matchToTournament.delete(session.matchId);

    const t = this.byCode.get(link.tournamentCode);
    if (!t || t.status !== 'IN_PROGRESS') return;

    const idx = t.matches.findIndex((m) => m.slotId === link.slotId);
    if (idx < 0) return;
    const slot = t.matches[idx]!;

    if (winnerUserId === null) {
      // Single-elimination cannot stall on a draw: re-open slot for a rematch.
      t.matches[idx] = {
        ...slot,
        status: 'READY',
        matchId: null,
        readyUserIds: [],
        scores: session.getFinalScores(),
        replayIds: [...session.getReplayIds()],
        note: 'Draw — rematch ready',
      };
      this.broadcast(t);
      return;
    }

    const res = advanceBracketWinner(
      t.matches,
      slot.slotId,
      winnerUserId,
      session.getFinalScores(),
      session.getReplayIds(),
    );
    t.matches = [...res.matches];
    if (res.tournamentWinnerUserId) {
      this.completeTournament(t, res.tournamentWinnerUserId);
    } else {
      this.resolvePendingWalkovers(t);
    }
    this.broadcast(t);
  }

  handleDisconnect(userId: string): void {
    const code = this.userTournament.get(userId);
    if (!code) return;
    const t = this.byCode.get(code);
    if (!t) return;
    const p = t.participants.find((x) => x.userId === userId);
    if (!p || !p.connected) return;
    p.connected = false;
    this.broadcast(t);
  }

  handleReconnect(userId: string): void {
    const code = this.userTournament.get(userId);
    if (!code) return;
    const t = this.byCode.get(code);
    if (!t) return;
    const p = t.participants.find((x) => x.userId === userId);
    if (!p) return;
    if (!p.connected) {
      p.connected = true;
      this.broadcast(t);
    }
  }

  get activeCount(): number {
    let count = 0;
    for (const t of this.byCode.values()) {
      if (t.status === 'LOBBY' || t.status === 'IN_PROGRESS') count++;
    }
    return count;
  }
}
