import { randomUUID } from 'node:crypto';
import type {
  BoardConfig,
  GameMode,
  SeriesLength,
  TournamentMatchMeta,
  UserProfile,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { StorageRepository } from '../storage/repository';
import type { AnomalyLogger } from '../telemetry/anomalyLogger';
import { MatchSession, type SendToUserFn } from './matchSession';

export interface CreateMatchInput {
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly players: readonly [UserProfile, UserProfile];
  readonly roomCode: string | null;
  readonly tournament?: TournamentMatchMeta;
}

const ENDED_MATCH_GRACE_MS = 60_000;
const MAX_RECENTLY_ENDED = 1000;

export class MatchManager {
  private readonly sessions = new Map<string, MatchSession>();
  private readonly userToMatchId = new Map<string, string>();
  private readonly recentlyEnded = new Map<string, number>();
  private onBeforeMatchCreateHook?: (userIds: readonly string[], roomCode: string | null) => void;
  private onMatchEndedHook?: (session: MatchSession, winnerUserId: string | null) => void;

  constructor(
    private readonly config: ServerConfig,
    private readonly storage: StorageRepository,
    private readonly authService: AuthService,
    private readonly anomalyLogger: AnomalyLogger,
    private readonly sendToUser: SendToUserFn,
  ) {}

  setOnBeforeMatchCreateHook(hook: (userIds: readonly string[], roomCode: string | null) => void): void {
    this.onBeforeMatchCreateHook = hook;
  }

  setOnMatchEndedHook(hook: (session: MatchSession, winnerUserId: string | null) => void): void {
    this.onMatchEndedHook = hook;
  }

  get activeCount(): number {
    return this.sessions.size;
  }

  getMatchById(matchId: string): MatchSession | null {
    return this.sessions.get(matchId) ?? null;
  }

  private pruneRecentlyEnded(nowMs: number): void {
    for (const [id, endedAtMs] of this.recentlyEnded.entries()) {
      if (nowMs - endedAtMs > ENDED_MATCH_GRACE_MS) {
        this.recentlyEnded.delete(id);
      }
    }
  }

  private recordRecentlyEnded(matchId: string): void {
    const nowMs = this.config.clockNowMs();
    this.pruneRecentlyEnded(nowMs);
    this.recentlyEnded.delete(matchId);
    this.recentlyEnded.set(matchId, nowMs);
    while (this.recentlyEnded.size > MAX_RECENTLY_ENDED) {
      const oldest = this.recentlyEnded.keys().next().value;
      if (oldest === undefined) break;
      this.recentlyEnded.delete(oldest);
    }
  }

  isRecentlyEnded(matchId: string): boolean {
    const endedAtMs = this.recentlyEnded.get(matchId);
    if (endedAtMs === undefined) return false;
    if (this.config.clockNowMs() - endedAtMs > ENDED_MATCH_GRACE_MS) {
      this.recentlyEnded.delete(matchId);
      return false;
    }
    return true;
  }

  getMatchForUser(userId: string): MatchSession | null {
    const id = this.userToMatchId.get(userId);
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session || session.isEnded) {
      this.userToMatchId.delete(userId);
      return null;
    }
    return session;
  }

  isUserInMatch(userId: string): boolean {
    return this.getMatchForUser(userId) !== null;
  }

  createMatch(input: CreateMatchInput): MatchSession {
    const matchId = `m_${randomUUID()}`;
    const session = new MatchSession({
      matchId,
      mode: input.mode,
      isRanked: input.isRanked,
      boardConfig: input.boardConfig,
      bestOf: input.bestOf,
      players: input.players,
      roomCode: input.roomCode,
      ...(input.tournament ? { tournament: input.tournament } : {}),
      config: this.config,
      storage: this.storage,
      authService: this.authService,
      anomalyLogger: this.anomalyLogger,
      sendToUser: this.sendToUser,
      onMatchEnded: (ended, winnerUserId) => {
        // Record before removing from active sessions so trailing packets never see MATCH_NOT_FOUND.
        this.recordRecentlyEnded(ended.matchId);
        for (const uid of ended.getParticipantIds()) {
          if (this.userToMatchId.get(uid) === ended.matchId) {
            this.userToMatchId.delete(uid);
          }
        }
        this.sessions.delete(ended.matchId);
        this.onMatchEndedHook?.(ended, winnerUserId);
      },
    });

    this.sessions.set(matchId, session);
    for (const p of input.players) {
      this.userToMatchId.set(p.userId, matchId);
    }
    this.onBeforeMatchCreateHook?.(
      input.players.map((p) => p.userId),
      input.roomCode,
    );
    session.start();
    return session;
  }

  handleDisconnect(userId: string): void {
    const session = this.getMatchForUser(userId);
    if (session) {
      session.setPlayerConnected(userId, false);
    }
  }

  handleReconnect(userId: string): void {
    const session = this.getMatchForUser(userId);
    if (session) {
      session.setPlayerConnected(userId, true);
      session.sendBoardSync(userId);
    }
  }

  disposeAll(): void {
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
    this.userToMatchId.clear();
    this.recentlyEnded.clear();
  }
}
