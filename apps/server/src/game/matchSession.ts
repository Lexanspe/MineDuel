import { randomBytes, randomUUID } from 'node:crypto';
import {
  applyChord,
  applyFlag,
  applyReveal,
  calculate3BV,
  calculateElo,
  calculatePlayerMetrics,
  calculateSolved3BV,
  convertExplodedMinesToLockedFlags,
  createInitialPlayerState,
  evaluateRoundResolution,
  generateClassicBoard,
  generateNoGuessBoard,
  getMineIndices,
  lockoutDurationForMistakeMs,
  type ClassicChaseSnapshot,
  type CoreRoundEndReason,
  type MineBoard,
  type PlayerBoardState,
} from '@minesweeper/core';
import {
  ERROR_CODES,
  INITIAL_ELO,
  S2C_EVENTS,
  type BoardConfig,
  type BoardSyncPayload,
  type CellDelta,
  type EloDelta,
  type EloHistoryPoint,
  type GameMode,
  type MatchPhase,
  type MatchPlayerInfo,
  type MatchSummaryPlayer,
  type MatchSummaryRecord,
  type OpponentProgress,
  type PlayerRoundStats,
  type PublicCellState,
  type ReplayMove,
  type S2CEventName,
  type S2CPayloadMap,
  type SeriesLength,
  type StoredReplay,
  type SyncCell,
  type TournamentMatchMeta,
  type UserProfile,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import {
  createEmptyModeStats,
  type StorageRepository,
  type StoredModeStats,
  type StoredUser,
} from '../storage/repository';
import type { AnomalyLogger } from '../telemetry/anomalyLogger';

interface PlayerMatchPerf {
  bestClearTimeMs: number | null;
  totalClearTimeMs: number;
  clearCount: number;
  totalMistakes: number;
  totalPenaltyMs: number;
  roundsPlayed: number;
}

function mergeModeStats(
  prev: StoredModeStats | undefined,
  outcome: 'WIN' | 'LOSS' | 'DRAW',
  perf: PlayerMatchPerf,
  nextElo?: number,
): StoredModeStats {
  const base = prev ?? createEmptyModeStats(nextElo);
  let bestClearTimeMs = base.bestClearTimeMs;
  if (perf.bestClearTimeMs !== null) {
    bestClearTimeMs =
      bestClearTimeMs === null ? perf.bestClearTimeMs : Math.min(bestClearTimeMs, perf.bestClearTimeMs);
  }
  const peakElo =
    nextElo !== undefined ? Math.max(base.peakElo ?? INITIAL_ELO, nextElo) : base.peakElo;
  return {
    matchesPlayed: base.matchesPlayed + 1,
    wins: base.wins + (outcome === 'WIN' ? 1 : 0),
    losses: base.losses + (outcome === 'LOSS' ? 1 : 0),
    draws: base.draws + (outcome === 'DRAW' ? 1 : 0),
    bestClearTimeMs,
    totalClearTimeMs: base.totalClearTimeMs + perf.totalClearTimeMs,
    clearCount: base.clearCount + perf.clearCount,
    totalMistakes: base.totalMistakes + perf.totalMistakes,
    totalPenaltyMs: base.totalPenaltyMs + perf.totalPenaltyMs,
    roundsPlayed: base.roundsPlayed + perf.roundsPlayed,
    ...(peakElo !== undefined ? { peakElo } : {}),
  };
}

function appendEloPoint(
  history: readonly EloHistoryPoint[] | undefined,
  point: EloHistoryPoint,
): EloHistoryPoint[] {
  const next = [...(history ?? []), point];
  return next.length > 200 ? next.slice(-200) : next;
}

export type SendToUserFn = <E extends S2CEventName>(
  userId: string,
  event: E,
  payload: S2CPayloadMap[E],
) => void;

export interface MatchSessionOptions {
  readonly matchId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly players: readonly UserProfile[];
  readonly roomCode: string | null;
  readonly tournament?: TournamentMatchMeta;
  readonly config: ServerConfig;
  readonly storage: StorageRepository;
  readonly authService: AuthService;
  readonly anomalyLogger: AnomalyLogger;
  readonly sendToUser: SendToUserFn;
  readonly onMatchEnded: (session: MatchSession, winnerUserId: string | null) => void;
}

interface PlayerRuntime {
  info: MatchPlayerInfo;
  state: PlayerBoardState;
  activeExplodedCount: number;
  lockoutEndsAtMs: number | null;
  lockoutTimer: NodeJS.Timeout | null;
  readyForNext: boolean;
}

interface RoundRuntime {
  roundNumber: number;
  board: MineBoard;
  seed: string;
  threeBv: number;
  noGuessFallback: boolean;
  phase: MatchPhase;
  countdownStartMs: number;
  playStartMs: number;
  players: Map<string, PlayerRuntime>;
  moves: ReplayMove[];
  chase: ClassicChaseSnapshot | null;
  nextRoundStartsAtMs: number | null;
  roundFinalized: boolean;
  replayId: string;
}

export class MatchSession {
  readonly matchId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly roomCode: string | null;
  readonly tournament: TournamentMatchMeta | null;
  readonly createdAtMs: number;

  private readonly winsNeeded: number;
  private readonly playerOrder: string[];
  private readonly playerInfos = new Map<string, MatchPlayerInfo>();
  private readonly scores: Record<string, number> = {};
  private readonly replayIds: string[] = [];
  private readonly playerMatchPerf = new Map<string, PlayerMatchPerf>();

  private round!: RoundRuntime;
  private matchEnded = false;
  private disposed = false;
  private matchFoundJoinAtMs: number | null = null;

  private matchFoundTimer: NodeJS.Timeout | null = null;
  private countdownTimer: NodeJS.Timeout | null = null;
  private classicDeadlineTimer: NodeJS.Timeout | null = null;
  private nextRoundTimer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: MatchSessionOptions) {
    this.matchId = opts.matchId;
    this.mode = opts.mode;
    this.isRanked = opts.isRanked;
    this.boardConfig = { ...opts.boardConfig };
    this.bestOf = opts.bestOf;
    this.roomCode = opts.roomCode;
    this.tournament = opts.tournament ? { ...opts.tournament } : null;
    this.createdAtMs = opts.config.clockNowMs();
    this.winsNeeded = Math.ceil(opts.bestOf / 2);
    this.playerOrder = opts.players.map((p) => p.userId);

    for (const p of opts.players) {
      this.scores[p.userId] = 0;
      this.playerMatchPerf.set(p.userId, {
        bestClearTimeMs: null,
        totalClearTimeMs: 0,
        clearCount: 0,
        totalMistakes: 0,
        totalPenaltyMs: 0,
        roundsPlayed: 0,
      });
      this.playerInfos.set(p.userId, {
        userId: p.userId,
        username: p.username,
        isGuest: p.isGuest,
        ...(opts.isRanked
          ? { elo: opts.mode === 'no_guess' ? (p.noGuessElo ?? INITIAL_ELO) : (p.classicElo ?? INITIAL_ELO) }
          : {}),
        connected: true,
      });
    }
  }

  get currentRoundNumber(): number {
    return this.round?.roundNumber ?? 0;
  }

  get isEnded(): boolean {
    return this.matchEnded;
  }

  getParticipantIds(): string[] {
    return [...this.playerOrder];
  }

  getFinalScores(): Record<string, number> {
    return { ...this.scores };
  }

  getReplayIds(): readonly string[] {
    return [...this.replayIds];
  }

  hasPlayer(userId: string): boolean {
    return this.playerInfos.has(userId);
  }

  start(): void {
    const nowMs = this.opts.config.clockNowMs();
    const isPrivateOrTournament = this.roomCode !== null || this.tournament !== null;
    const joinDelayMs = isPrivateOrTournament ? 0 : Math.max(0, this.opts.config.matchFoundDelayMs);
    const joinAtMs = nowMs + joinDelayMs;
    this.matchFoundJoinAtMs = joinDelayMs > 0 ? joinAtMs : null;

    this.broadcast(S2C_EVENTS.MATCH_FOUND, {
      matchId: this.matchId,
      mode: this.mode,
      isRanked: this.isRanked,
      boardConfig: this.boardConfig,
      bestOf: this.bestOf,
      players: this.getPlayerInfoList(),
      roomCode: this.roomCode,
      ...(this.tournament ? { tournament: this.tournament } : {}),
      joinAtMs,
      serverNowMs: nowMs,
    });

    if (joinDelayMs <= 0) {
      this.startRoundCountdown(1);
      return;
    }

    this.matchFoundTimer = setTimeout(() => {
      this.matchFoundTimer = null;
      this.matchFoundJoinAtMs = null;
      this.startRoundCountdown(1);
    }, joinDelayMs);
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private clearTimers(): void {
    if (this.matchFoundTimer) {
      clearTimeout(this.matchFoundTimer);
      this.matchFoundTimer = null;
    }
    if (this.countdownTimer) {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.classicDeadlineTimer) {
      clearTimeout(this.classicDeadlineTimer);
      this.classicDeadlineTimer = null;
    }
    if (this.nextRoundTimer) {
      clearTimeout(this.nextRoundTimer);
      this.nextRoundTimer = null;
    }
    this.clearLockoutTimers();
  }

  private clearLockoutTimers(): void {
    if (!this.round) return;
    for (const pr of this.round.players.values()) {
      if (pr.lockoutTimer) {
        clearTimeout(pr.lockoutTimer);
        pr.lockoutTimer = null;
      }
    }
  }

  private clearClassicTimer(): void {
    if (this.classicDeadlineTimer) {
      clearTimeout(this.classicDeadlineTimer);
      this.classicDeadlineTimer = null;
    }
  }

  private getPlayerInfoList(): MatchPlayerInfo[] {
    return this.playerOrder.map((id) => ({ ...this.playerInfos.get(id)! }));
  }

  private getOpponentId(userId: string): string {
    return this.playerOrder[0] === userId ? this.playerOrder[1]! : this.playerOrder[0]!;
  }

  private broadcast<E extends S2CEventName>(event: E, payload: S2CPayloadMap[E]): void {
    for (const userId of this.playerOrder) {
      this.opts.sendToUser(userId, event, payload);
    }
  }

  private sendError(userId: string, code: (typeof ERROR_CODES)[keyof typeof ERROR_CODES], message: string, event?: string, seq?: number): void {
    this.opts.sendToUser(userId, S2C_EVENTS.ERROR, { code, message, event, seq });
  }

  private generateRoundBoard(seed: string): { board: MineBoard; noGuessFallback: boolean } {
    if (this.mode === 'classic') {
      return {
        board: generateClassicBoard(this.boardConfig, seed),
        noGuessFallback: false,
      };
    }
    const res = generateNoGuessBoard(this.boardConfig, seed, {
      timeoutMs: this.opts.config.noGuessTimeoutMs,
      maxAttempts: this.opts.config.noGuessMaxAttempts,
      enableRepair: true,
    });
    return { board: res.board, noGuessFallback: res.fallbackUsed };
  }

  private startRoundCountdown(roundNumber: number): void {
    if (this.disposed || this.matchEnded) return;
    this.clearTimers();

    const seed = `${this.matchId}:r${roundNumber}:${randomBytes(8).toString('hex')}`;
    const { board, noGuessFallback } = this.generateRoundBoard(seed);
    const threeBv = calculate3BV(board);
    const nowMs = this.opts.config.clockNowMs();
    const playStartMs = nowMs + this.opts.config.countdownMs;

    const players = new Map<string, PlayerRuntime>();
    for (const userId of this.playerOrder) {
      players.set(userId, {
        info: this.playerInfos.get(userId)!,
        state: createInitialPlayerState(board),
        activeExplodedCount: 0,
        lockoutEndsAtMs: null,
        lockoutTimer: null,
        readyForNext: false,
      });
    }

    this.round = {
      roundNumber,
      board,
      seed: board.seed,
      threeBv,
      noGuessFallback,
      phase: 'COUNTDOWN',
      countdownStartMs: nowMs,
      playStartMs,
      players,
      moves: [],
      chase: null,
      nextRoundStartsAtMs: null,
      roundFinalized: false,
      replayId: `rep_${randomUUID()}`,
    };

    // Never include seed or mine locations in MATCH_COUNTDOWN.
    this.broadcast(S2C_EVENTS.MATCH_COUNTDOWN, {
      matchId: this.matchId,
      roundNumber,
      bestOf: this.bestOf,
      mode: this.mode,
      isRanked: this.isRanked,
      boardConfig: this.boardConfig,
      startCell: board.startCell,
      countdownStartMs: nowMs,
      playStartMs,
      serverNowMs: nowMs,
      scores: { ...this.scores },
      players: this.getPlayerInfoList(),
      noGuessFallback,
    });

    const delayMs = Math.max(0, playStartMs - nowMs);
    this.countdownTimer = setTimeout(() => {
      this.countdownTimer = null;
      this.beginActivePlay();
    }, delayMs);
  }

  private beginActivePlay(): void {
    if (this.disposed || this.matchEnded || !this.round || this.round.phase !== 'COUNTDOWN') return;
    const nowMs = this.opts.config.clockNowMs();
    this.round.playStartMs = nowMs;
    this.round.phase = 'ACTIVE';

    const { x, y } = this.round.board.startCell;
    for (const userId of this.playerOrder) {
      const pr = this.round.players.get(userId)!;
      const res = applyReveal(this.round.board, pr.state, x, y, this.mode, 0, { isAutoStart: true });
      this.round.moves.push({ userId, offsetMs: 0, type: 'auto_start', x, y });

      // Never include seed or unrevealed mine locations in MATCH_STARTED.
      this.opts.sendToUser(userId, S2C_EVENTS.MATCH_STARTED, {
        matchId: this.matchId,
        roundNumber: this.round.roundNumber,
        playStartMs: this.round.playStartMs,
        serverNowMs: nowMs,
        initialDeltas: res.deltas,
        revealedSafeCount: pr.state.revealedSafeCount,
        totalSafeCells: this.round.board.totalSafeCells,
        remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
      });
    }

    for (const userId of this.playerOrder) {
      this.sendOpponentProgress(userId, nowMs);
    }

    // Handle edge case where the auto-open clears the entire board.
    this.evaluateAndAdvanceRound(nowMs);
  }

  private computeRemainingMinesEstimate(pr: PlayerRuntime): number {
    return Math.max(0, this.round.board.mineCount - pr.state.flagCount - pr.activeExplodedCount);
  }

  private syncExpiredLockout(userId: string, pr: PlayerRuntime, nowMs: number): void {
    if (pr.lockoutEndsAtMs === null || nowMs < pr.lockoutEndsAtMs) return;
    if (pr.lockoutTimer) {
      clearTimeout(pr.lockoutTimer);
      pr.lockoutTimer = null;
    }
    pr.lockoutEndsAtMs = null;
    const deltas = convertExplodedMinesToLockedFlags(this.round.board, pr.state);
    pr.activeExplodedCount = 0;
    if (
      deltas.length > 0 &&
      !this.disposed &&
      !this.matchEnded &&
      !this.round.roundFinalized &&
      this.round.phase === 'ACTIVE'
    ) {
      const elapsedMs = Math.max(0, nowMs - this.round.playStartMs);
      this.emitBoardDelta(userId, pr, deltas, elapsedMs, nowMs);
      this.sendOpponentProgress(userId, nowMs);
    }
  }

  private triggerClassicLockout(userId: string, pr: PlayerRuntime, nowMs: number): void {
    if (this.mode !== 'classic' || pr.state.status !== 'PLAYING') return;
    const durationMs = lockoutDurationForMistakeMs(pr.state.mistakeCount);
    if (durationMs <= 0) return;
    pr.lockoutEndsAtMs = nowMs + durationMs;
    if (pr.lockoutTimer) {
      clearTimeout(pr.lockoutTimer);
      pr.lockoutTimer = null;
    }
    const expectedRound = this.round.roundNumber;
    pr.lockoutTimer = setTimeout(() => {
      pr.lockoutTimer = null;
      this.onLockoutExpired(expectedRound, userId);
    }, durationMs);
  }

  private onLockoutExpired(expectedRound: number, userId: string): void {
    if (this.disposed || this.matchEnded || !this.round || this.round.roundFinalized) return;
    if (this.round.roundNumber !== expectedRound) return;
    const pr = this.round.players.get(userId);
    if (!pr) return;
    this.syncExpiredLockout(userId, pr, this.opts.config.clockNowMs());
  }

  private countExploded(deltas: readonly CellDelta[]): number {
    let n = 0;
    for (const d of deltas) {
      if (d.state === 'mine_hit') n++;
    }
    return n;
  }

  private buildOpponentProgress(targetUserId: string): OpponentProgress {
    const pr = this.round.players.get(targetUserId)!;
    const total = Math.max(1, this.round.board.totalSafeCells);
    const percentCleared = Number(((pr.state.revealedSafeCount / total) * 100).toFixed(1));
    return {
      userId: targetUserId,
      percentCleared,
      revealedSafeCount: pr.state.revealedSafeCount,
      totalSafeCells: this.round.board.totalSafeCells,
      remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
      flagCount: pr.state.flagCount,
      clicks: { ...pr.state.clicks },
      mistakeCount: pr.state.mistakeCount,
      penaltyMs: pr.state.penaltyMs,
      lockoutEndsAtMs: pr.lockoutEndsAtMs,
      status: pr.state.status,
      finishedAtMs: pr.state.finishedAtMs,
      finalTimeMs: pr.state.finalTimeMs,
      connected: this.playerInfos.get(targetUserId)!.connected,
    };
  }

  private sendOpponentProgress(actorUserId: string, nowMs: number): void {
    const opponentId = this.getOpponentId(actorUserId);
    const progress = this.buildOpponentProgress(actorUserId);
    this.opts.sendToUser(opponentId, S2C_EVENTS.OPPONENT_PROGRESS, {
      ...progress,
      matchId: this.matchId,
      roundNumber: this.round.roundNumber,
      serverNowMs: nowMs,
    });
  }

  private getAuthoritativeCellState(pr: PlayerRuntime, x: number, y: number): PublicCellState {
    const idx = y * this.round.board.width + x;
    if (pr.state.explodedMines[idx] === 1) return 'mine_hit';
    if (pr.state.lockedFlags[idx] === 1) return 'locked_flag';
    if (pr.state.revealed[idx] === 1) return 'revealed';
    if (pr.state.flagged[idx] === 1) return 'flagged';
    return 'hidden';
  }

  private validateActiveAction(userId: string, roundNumber: number, eventName: string, seq?: number): { pr: PlayerRuntime; nowMs: number; elapsedMs: number } | null {
    if (!this.round) {
      this.sendError(userId, ERROR_CODES.MATCH_NOT_STARTED, 'Match countdown is still running', eventName, seq);
      return null;
    }
    if (this.matchEnded || this.round.roundFinalized || this.round.phase === 'ENDED' || this.round.phase === 'INTERMISSION') {
      this.sendError(userId, ERROR_CODES.MATCH_ALREADY_ENDED, 'Round is no longer active', eventName, seq);
      return null;
    }
    if (this.round.phase === 'COUNTDOWN') {
      this.sendError(userId, ERROR_CODES.MATCH_NOT_STARTED, 'Match countdown is still running', eventName, seq);
      return null;
    }
    if (roundNumber !== this.round.roundNumber) {
      this.sendError(userId, ERROR_CODES.INVALID_ACTION, 'Stale round number', eventName, seq);
      return null;
    }
    const pr = this.round.players.get(userId);
    if (!pr) {
      this.sendError(userId, ERROR_CODES.NOT_MATCH_PARTICIPANT, 'Not a participant in this match', eventName, seq);
      return null;
    }
    if (pr.state.status !== 'PLAYING') {
      this.sendError(userId, ERROR_CODES.PLAYER_NOT_PLAYING, 'Player has already finished or lost this round', eventName, seq);
      return null;
    }
    const nowMs = this.opts.config.clockNowMs();
    this.syncExpiredLockout(userId, pr, nowMs);
    if (pr.lockoutEndsAtMs !== null && nowMs < pr.lockoutEndsAtMs) {
      this.sendError(userId, ERROR_CODES.INVALID_ACTION, 'Board is locked after hitting a mine', eventName, seq);
      return null;
    }
    const elapsedMs = Math.max(0, nowMs - this.round.playStartMs);

    return { pr, nowMs, elapsedMs };
  }

  private emitBoardDelta(userId: string, pr: PlayerRuntime, deltas: readonly CellDelta[], elapsedMs: number, nowMs: number, ackSeq?: number): void {
    this.opts.sendToUser(userId, S2C_EVENTS.BOARD_DELTA, {
      matchId: this.matchId,
      roundNumber: this.round.roundNumber,
      ...(ackSeq !== undefined ? { ackSeq } : {}),
      deltas,
      revealedSafeCount: pr.state.revealedSafeCount,
      totalSafeCells: this.round.board.totalSafeCells,
      flagCount: pr.state.flagCount,
      remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
      mistakeCount: pr.state.mistakeCount,
      penaltyMs: pr.state.penaltyMs,
      lockoutEndsAtMs: pr.lockoutEndsAtMs,
      elapsedMs,
      status: pr.state.status,
      finishedAtMs: pr.state.finishedAtMs,
      finalTimeMs: pr.state.finalTimeMs,
      clicks: { ...pr.state.clicks },
      serverNowMs: nowMs,
    });
  }

  handleReveal(userId: string, roundNumber: number, x: number, y: number, seq?: number): void {
    const ctx = this.validateActiveAction(userId, roundNumber, 'game.reveal', seq);
    if (!ctx) return;
    const { pr, nowMs, elapsedMs } = ctx;

    if (x < 0 || y < 0 || x >= this.round.board.width || y >= this.round.board.height) {
      this.sendError(userId, ERROR_CODES.INVALID_COORDINATES, 'Coordinates out of bounds', 'game.reveal', seq);
      return;
    }

    this.opts.anomalyLogger.recordGameClick(userId, pr.info.username, this.matchId, roundNumber, nowMs);
    const res = applyReveal(this.round.board, pr.state, x, y, this.mode, elapsedMs);
    if (res.reason !== 'OUT_OF_BOUNDS' && res.reason !== 'NOT_PLAYING') {
      this.round.moves.push({ userId, offsetMs: elapsedMs, type: 'reveal', x, y });
    }
    pr.activeExplodedCount += this.countExploded(res.deltas);
    if (this.mode === 'classic' && res.hitMine && pr.state.status === 'PLAYING') {
      this.triggerClassicLockout(userId, pr, nowMs);
    }

    this.emitBoardDelta(userId, pr, res.deltas, elapsedMs, nowMs, seq);
    if (res.changed) {
      this.sendOpponentProgress(userId, nowMs);
      this.evaluateAndAdvanceRound(nowMs);
    }
  }

  handleFlag(userId: string, roundNumber: number, x: number, y: number, flagged: boolean, seq?: number): void {
    const pr = this.round?.players.get(userId);
    if (!pr) {
      this.sendError(userId, ERROR_CODES.NOT_MATCH_PARTICIPANT, 'Not a participant in this match', 'game.flag', seq);
      return;
    }

    const nowMs = this.opts.config.clockNowMs();
    if (this.matchEnded || this.round.roundFinalized || this.round.phase !== 'ACTIVE' || roundNumber !== this.round.roundNumber || pr.state.status !== 'PLAYING') {
      if (x >= 0 && y >= 0 && x < this.round.board.width && y < this.round.board.height) {
        this.opts.sendToUser(userId, S2C_EVENTS.FLAG_RECONCILE, {
          matchId: this.matchId,
          roundNumber: this.round.roundNumber,
          ...(seq !== undefined ? { ackSeq: seq } : {}),
          x,
          y,
          state: this.getAuthoritativeCellState(pr, x, y),
          flagCount: pr.state.flagCount,
          remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
          reason: this.round.phase === 'COUNTDOWN' ? 'MATCH_NOT_STARTED' : 'NOT_PLAYING',
          serverNowMs: nowMs,
        });
      }
      return;
    }

    if (x < 0 || y < 0 || x >= this.round.board.width || y >= this.round.board.height) {
      this.sendError(userId, ERROR_CODES.INVALID_COORDINATES, 'Coordinates out of bounds', 'game.flag', seq);
      return;
    }

    this.syncExpiredLockout(userId, pr, nowMs);
    if (pr.lockoutEndsAtMs !== null && nowMs < pr.lockoutEndsAtMs) {
      this.opts.sendToUser(userId, S2C_EVENTS.FLAG_RECONCILE, {
        matchId: this.matchId,
        roundNumber: this.round.roundNumber,
        ...(seq !== undefined ? { ackSeq: seq } : {}),
        x,
        y,
        state: this.getAuthoritativeCellState(pr, x, y),
        flagCount: pr.state.flagCount,
        remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
        reason: 'LOCKED_OUT',
        serverNowMs: nowMs,
      });
      return;
    }

    const elapsedMs = Math.max(0, nowMs - this.round.playStartMs);
    this.opts.anomalyLogger.recordGameClick(userId, pr.info.username, this.matchId, roundNumber, nowMs);
    const res = applyFlag(this.round.board, pr.state, x, y, flagged);

    if (!res.changed) {
      this.opts.sendToUser(userId, S2C_EVENTS.FLAG_RECONCILE, {
        matchId: this.matchId,
        roundNumber: this.round.roundNumber,
        ...(seq !== undefined ? { ackSeq: seq } : {}),
        x,
        y,
        state: this.getAuthoritativeCellState(pr, x, y),
        flagCount: pr.state.flagCount,
        remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
        reason: res.reason ?? 'NO_CHANGE',
        serverNowMs: nowMs,
      });
      return;
    }

    this.round.moves.push({ userId, offsetMs: elapsedMs, type: 'flag', x, y, flagged });
    this.emitBoardDelta(userId, pr, res.deltas, elapsedMs, nowMs, seq);
    this.sendOpponentProgress(userId, nowMs);
  }

  handleChord(userId: string, roundNumber: number, x: number, y: number, seq?: number): void {
    const ctx = this.validateActiveAction(userId, roundNumber, 'game.chord', seq);
    if (!ctx) return;
    const { pr, nowMs, elapsedMs } = ctx;

    if (x < 0 || y < 0 || x >= this.round.board.width || y >= this.round.board.height) {
      this.sendError(userId, ERROR_CODES.INVALID_COORDINATES, 'Coordinates out of bounds', 'game.chord', seq);
      return;
    }

    this.opts.anomalyLogger.recordGameClick(userId, pr.info.username, this.matchId, roundNumber, nowMs);
    const res = applyChord(this.round.board, pr.state, x, y, this.mode, elapsedMs);
    if (res.reason !== 'OUT_OF_BOUNDS' && res.reason !== 'NOT_PLAYING') {
      this.round.moves.push({ userId, offsetMs: elapsedMs, type: 'chord', x, y });
    }
    pr.activeExplodedCount += this.countExploded(res.deltas);
    if (this.mode === 'classic' && res.hitMine && pr.state.status === 'PLAYING') {
      this.triggerClassicLockout(userId, pr, nowMs);
    }

    this.emitBoardDelta(userId, pr, res.deltas, elapsedMs, nowMs, seq);
    if (res.changed) {
      this.sendOpponentProgress(userId, nowMs);
      this.evaluateAndAdvanceRound(nowMs);
    }
  }

  handleForfeit(userId: string): void {
    if (this.matchEnded || this.disposed || !this.round) return;
    const pr = this.round.players.get(userId);
    if (!pr) return;

    const nowMs = this.opts.config.clockNowMs();
    const opponentId = this.getOpponentId(userId);

    // Forfeit during intermission between BO3/BO5 rounds cancels the next round timer
    // and forfeits the entire series immediately.
    if (this.round.roundFinalized) {
      if (this.round.phase !== 'INTERMISSION') return;
      this.clearTimers();
      this.matchEnded = true;
      this.round.phase = 'ENDED';
      void this.finalizeMatch(opponentId, nowMs);
      return;
    }

    if (pr.state.status !== 'PLAYING') return;

    const elapsedMs = this.round.phase === 'ACTIVE' ? Math.max(0, nowMs - this.round.playStartMs) : 0;
    pr.state.status = 'FORFEITED';
    pr.state.finishedAtMs = elapsedMs;
    pr.state.finalTimeMs = null;
    this.round.moves.push({ userId, offsetMs: elapsedMs, type: 'forfeit', x: 0, y: 0 });
    this.sendOpponentProgress(userId, nowMs);
    this.finalizeRound(opponentId, 'FORFEIT', nowMs, { forceSeriesWinner: opponentId });
  }

  handleRoundNext(userId: string, roundNumber: number): void {
    if (this.matchEnded || !this.round || this.round.phase !== 'INTERMISSION' || roundNumber !== this.round.roundNumber) {
      return;
    }
    const pr = this.round.players.get(userId);
    if (!pr || pr.readyForNext) return;
    pr.readyForNext = true;
    const readyUserIds = this.playerOrder.filter((id) => this.round.players.get(id)!.readyForNext);
    this.broadcast(S2C_EVENTS.ROUND_READY_STATE, {
      matchId: this.matchId,
      roundNumber: this.round.roundNumber,
      readyUserIds,
      nextRoundStartsAtMs: this.round.nextRoundStartsAtMs,
      serverNowMs: this.opts.config.clockNowMs(),
    });
    if (readyUserIds.length === this.playerOrder.length) {
      this.startRoundCountdown(this.round.roundNumber + 1);
    }
  }

  setPlayerConnected(userId: string, connected: boolean): void {
    const info = this.playerInfos.get(userId);
    if (!info) return;
    this.playerInfos.set(userId, { ...info, connected });
    const opponentId = this.getOpponentId(userId);
    this.opts.sendToUser(opponentId, S2C_EVENTS.OPPONENT_CONNECTION, {
      matchId: this.matchId,
      userId,
      connected,
      serverNowMs: this.opts.config.clockNowMs(),
    });
    // NOTE: Match continues normally without pausing on disconnect.
  }

  sendBoardSync(userId: string): void {
    if (!this.playerInfos.has(userId)) return;
    if (!this.round) {
      if (!this.matchEnded && this.matchFoundJoinAtMs !== null) {
        this.opts.sendToUser(userId, S2C_EVENTS.MATCH_FOUND, {
          matchId: this.matchId,
          mode: this.mode,
          isRanked: this.isRanked,
          boardConfig: this.boardConfig,
          bestOf: this.bestOf,
          players: this.getPlayerInfoList(),
          roomCode: this.roomCode,
          ...(this.tournament ? { tournament: this.tournament } : {}),
          joinAtMs: this.matchFoundJoinAtMs,
          serverNowMs: this.opts.config.clockNowMs(),
        });
      }
      return;
    }
    const pr = this.round.players.get(userId)!;
    const nowMs = this.opts.config.clockNowMs();
    const opponentId = this.getOpponentId(userId);
    const oppPr = this.round.players.get(opponentId)!;
    this.syncExpiredLockout(userId, pr, nowMs);
    this.syncExpiredLockout(opponentId, oppPr, nowMs);
    const elapsedMs =
      this.round.phase === 'COUNTDOWN'
        ? 0
        : pr.state.finishedAtMs !== null
          ? pr.state.finishedAtMs
          : Math.max(0, nowMs - this.round.playStartMs);

    const cells: SyncCell[] = [];
    const { width, totalCells, adjCounts } = this.round.board;
    for (let idx = 0; idx < totalCells; idx++) {
      const x = idx % width;
      const y = Math.floor(idx / width);
      if (pr.state.explodedMines[idx] === 1) {
        cells.push({ x, y, state: 'mine_hit' });
      } else if (pr.state.lockedFlags[idx] === 1) {
        cells.push({ x, y, state: 'locked_flag' });
      } else if (pr.state.revealed[idx] === 1) {
        cells.push({ x, y, state: 'revealed', value: adjCounts[idx]! });
      } else if (pr.state.flagged[idx] === 1) {
        cells.push({ x, y, state: 'flagged' });
      }
    }

    const payload: BoardSyncPayload = {
      matchId: this.matchId,
      roundNumber: this.round.roundNumber,
      bestOf: this.bestOf,
      mode: this.mode,
      isRanked: this.isRanked,
      roomCode: this.roomCode,
      ...(this.tournament ? { tournament: this.tournament } : {}),
      boardConfig: this.boardConfig,
      startCell: this.round.board.startCell,
      phase: this.round.phase,
      countdownStartMs: this.round.countdownStartMs,
      playStartMs: this.round.playStartMs,
      serverNowMs: nowMs,
      scores: { ...this.scores },
      players: this.getPlayerInfoList(),
      noGuessFallback: this.round.noGuessFallback,
      self: {
        cells,
        revealedSafeCount: pr.state.revealedSafeCount,
        totalSafeCells: this.round.board.totalSafeCells,
        flagCount: pr.state.flagCount,
        remainingMinesEstimate: this.computeRemainingMinesEstimate(pr),
        mistakeCount: pr.state.mistakeCount,
        penaltyMs: pr.state.penaltyMs,
        lockoutEndsAtMs: pr.lockoutEndsAtMs,
        elapsedMs,
        status: pr.state.status,
        finishedAtMs: pr.state.finishedAtMs,
        finalTimeMs: pr.state.finalTimeMs,
        clicks: { ...pr.state.clicks },
      },
      opponent: this.buildOpponentProgress(opponentId),
      chase: this.round.chase ? { ...this.round.chase } : null,
      nextRoundStartsAtMs: this.round.nextRoundStartsAtMs,
      intermissionReadyUserIds:
        this.round.phase === 'INTERMISSION'
          ? this.playerOrder.filter((id) => this.round.players.get(id)!.readyForNext)
          : [],
    };

    // Strictly NO seed and NO unrevealed mine positions in BOARD_SYNC.
    this.opts.sendToUser(userId, S2C_EVENTS.BOARD_SYNC, payload);
  }

  private evaluateAndAdvanceRound(nowMs: number): void {
    if (this.round.roundFinalized || this.matchEnded || this.disposed) return;

    const idA = this.playerOrder[0]!;
    const idB = this.playerOrder[1]!;
    const pA = this.round.players.get(idA)!;
    const pB = this.round.players.get(idB)!;

    const resolution = evaluateRoundResolution(
      this.mode,
      this.round.playStartMs,
      nowMs,
      {
        userId: idA,
        status: pA.state.status,
        mistakeCount: pA.state.mistakeCount,
        finishedAtMs: pA.state.finishedAtMs,
        finalTimeMs: pA.state.finalTimeMs,
      },
      {
        userId: idB,
        status: pB.state.status,
        mistakeCount: pB.state.mistakeCount,
        finishedAtMs: pB.state.finishedAtMs,
        finalTimeMs: pB.state.finalTimeMs,
      },
    );

    if (resolution.resolved) {
      this.finalizeRound(resolution.winnerUserId, resolution.reason!, nowMs);
      return;
    }

    if (resolution.chase) {
      const prev = this.round.chase;
      this.round.chase = resolution.chase;
      this.clearClassicTimer();
      const waitMs = Math.max(1, resolution.chase.deadlineMs - nowMs + 1);
      const expectedRound = this.round.roundNumber;
      this.classicDeadlineTimer = setTimeout(() => {
        this.classicDeadlineTimer = null;
        this.onClassicDeadlineTick(expectedRound);
      }, waitMs);

      if (
        !prev ||
        prev.deadlineMs !== resolution.chase.deadlineMs ||
        prev.chasingMistakeCount !== resolution.chase.chasingMistakeCount
      ) {
        this.broadcast(S2C_EVENTS.CLASSIC_CHASE, {
          ...resolution.chase,
          matchId: this.matchId,
          roundNumber: this.round.roundNumber,
          serverNowMs: nowMs,
        });
      }
    }
  }

  private onClassicDeadlineTick(expectedRound: number): void {
    if (this.disposed || this.matchEnded || this.round.roundFinalized) return;
    if (this.round.roundNumber !== expectedRound) return;
    const nowMs = this.opts.config.clockNowMs();
    this.evaluateAndAdvanceRound(nowMs);
  }

  private finalizeRound(
    winnerUserId: string | null,
    reason: CoreRoundEndReason,
    nowMs: number,
    opts?: { forceSeriesWinner?: string },
  ): void {
    if (this.round.roundFinalized || this.matchEnded) return;
    this.round.roundFinalized = true;
    this.clearTimers();

    if (winnerUserId !== null) {
      this.scores[winnerUserId] = (this.scores[winnerUserId] ?? 0) + 1;
    }

    const roundElapsedMs = Math.max(0, nowMs - this.round.playStartMs);

    // Freeze BOTH players immediately at the exact round-end timestamp.
    for (const userId of this.playerOrder) {
      const pr = this.round.players.get(userId)!;
      if (pr.state.status === 'PLAYING') {
        pr.state.status = winnerUserId === userId ? 'WON' : 'ENDED';
      }
      if (pr.state.finishedAtMs === null) {
        pr.state.finishedAtMs = roundElapsedMs;
      }
      if (pr.state.finalTimeMs === null) {
        pr.state.finalTimeMs = Math.max(0, pr.state.finishedAtMs) + Math.max(0, pr.state.penaltyMs);
      }
    }

    const stats: PlayerRoundStats[] = this.playerOrder.map((userId) => {
      const pr = this.round.players.get(userId)!;
      const isBoardCompleted = pr.state.status === 'FINISHED';
      const elapsedMs = pr.state.finishedAtMs ?? roundElapsedMs;
      const effective3Bv = isBoardCompleted
        ? this.round.threeBv
        : calculateSolved3BV(this.round.board, pr.state.revealed);
      const metrics = calculatePlayerMetrics(
        effective3Bv,
        elapsedMs,
        pr.state.penaltyMs,
        pr.state.clicks,
        true,
      );
      if (isBoardCompleted) {
        this.opts.anomalyLogger.recordRoundMetrics(
          userId,
          pr.info.username,
          this.matchId,
          this.round.roundNumber,
          this.round.threeBv,
          metrics.threeBvPerSec,
          nowMs,
        );
      }
      return {
        userId,
        username: pr.info.username,
        status: pr.state.status,
        completionTimeMs: isBoardCompleted ? pr.state.finishedAtMs : null,
        elapsedMs,
        penaltyMs: pr.state.penaltyMs,
        finalTimeMs: metrics.finalTimeMs,
        threeBv: this.round.threeBv,
        threeBvPerSec: metrics.threeBvPerSec,
        efficiency: metrics.efficiency,
        clicks: { ...pr.state.clicks },
        flagCount: pr.state.flagCount,
        mistakeCount: pr.state.mistakeCount,
        revealedSafeCount: pr.state.revealedSafeCount,
        totalSafeCells: this.round.board.totalSafeCells,
      };
    });

    for (const st of stats) {
      const perf = this.playerMatchPerf.get(st.userId);
      if (!perf) continue;
      perf.roundsPlayed += 1;
      perf.totalMistakes += st.mistakeCount;
      perf.totalPenaltyMs += st.penaltyMs;
      if (st.completionTimeMs !== null) {
        perf.clearCount += 1;
        perf.totalClearTimeMs += st.completionTimeMs;
        perf.bestClearTimeMs =
          perf.bestClearTimeMs === null
            ? st.completionTimeMs
            : Math.min(perf.bestClearTimeMs, st.completionTimeMs);
      }
    }

    const mines = getMineIndices(this.round.board);
    const replay: StoredReplay = {
      replayId: this.round.replayId,
      matchId: this.matchId,
      roundNumber: this.round.roundNumber,
      mode: this.mode,
      isRanked: this.isRanked,
      boardConfig: this.boardConfig,
      seed: this.round.seed,
      mines,
      startCell: this.round.board.startCell,
      threeBv: this.round.threeBv,
      noGuessFallback: this.round.noGuessFallback,
      createdAtMs: nowMs,
      players: this.getPlayerInfoList(),
      winnerUserId,
      reason,
      stats,
      moves: [...this.round.moves],
      ...(this.tournament
        ? {
            tournament: this.tournament,
            isPublic: this.tournament.isPublic,
          }
        : {}),
    };
    this.replayIds.push(replay.replayId);

    const idA = this.playerOrder[0]!;
    const idB = this.playerOrder[1]!;
    const scoreA = this.scores[idA] ?? 0;
    const scoreB = this.scores[idB] ?? 0;
    const roundsRemaining = Math.max(0, this.bestOf - this.round.roundNumber);
    let seriesWinner: string | null = null;
    let seriesComplete = false;
    if (opts?.forceSeriesWinner) {
      seriesWinner = opts.forceSeriesWinner;
      seriesComplete = true;
    } else if (scoreA >= this.winsNeeded) {
      seriesWinner = idA;
      seriesComplete = true;
    } else if (scoreB >= this.winsNeeded) {
      seriesWinner = idB;
      seriesComplete = true;
    } else if (roundsRemaining === 0) {
      seriesComplete = true;
      seriesWinner = scoreA > scoreB ? idA : scoreB > scoreA ? idB : null;
    } else if (scoreA > scoreB + roundsRemaining) {
      seriesWinner = idA;
      seriesComplete = true;
    } else if (scoreB > scoreA + roundsRemaining) {
      seriesWinner = idB;
      seriesComplete = true;
    }
    const nextRoundStartsAtMs = seriesComplete ? null : nowMs + this.opts.config.intermissionMs;

    this.round.nextRoundStartsAtMs = nextRoundStartsAtMs;
    this.round.phase = seriesComplete ? 'ENDED' : 'INTERMISSION';
    if (seriesComplete) {
      this.matchEnded = true;
    }

    const roundEndedPayload = {
      matchId: this.matchId,
      roundNumber: this.round.roundNumber,
      bestOf: this.bestOf,
      mode: this.mode,
      isRanked: this.isRanked,
      winnerUserId,
      reason,
      seed: this.round.seed,
      mines,
      threeBv: this.round.threeBv,
      noGuessFallback: this.round.noGuessFallback,
      stats,
      scores: { ...this.scores },
      seriesComplete,
      nextRoundStartsAtMs,
      replayId: replay.replayId,
      endedAtMs: nowMs,
      serverNowMs: nowMs,
    };

    void (async () => {
      try {
        await this.opts.storage.saveReplay(replay);
      } catch (err) {
        console.error('[match] Failed to save replay:', err);
      }

      if (this.disposed) return;
      this.broadcast(S2C_EVENTS.ROUND_ENDED, roundEndedPayload);

      if (seriesComplete) {
        await this.finalizeMatch(seriesWinner, nowMs);
      } else {
        const expectedRound = this.round.roundNumber;
        this.nextRoundTimer = setTimeout(() => {
          this.nextRoundTimer = null;
          if (!this.disposed && !this.matchEnded && this.round.roundNumber === expectedRound) {
            this.startRoundCountdown(expectedRound + 1);
          }
        }, this.opts.config.intermissionMs);
      }
    })();
  }

  private async finalizeMatch(winnerUserId: string | null, endedAtMs: number): Promise<void> {
    const idA = this.playerOrder[0]!;
    const idB = this.playerOrder[1]!;
    const eloChanges: EloDelta[] = [];
    const summaryPlayers: MatchSummaryPlayer[] = [];

    const toPerfFields = (userId: string) => {
      const p = this.playerMatchPerf.get(userId) ?? {
        bestClearTimeMs: null,
        totalClearTimeMs: 0,
        clearCount: 0,
        totalMistakes: 0,
        totalPenaltyMs: 0,
        roundsPlayed: 0,
      };
      return {
        perf: p,
        dto: {
          bestClearTimeMs: p.bestClearTimeMs,
          avgClearTimeMs: p.clearCount > 0 ? Math.round(p.totalClearTimeMs / p.clearCount) : null,
          clearsCount: p.clearCount,
          totalMistakes: p.totalMistakes,
          totalPenaltyMs: p.totalPenaltyMs,
          roundsPlayed: p.roundsPlayed,
        },
      };
    };

    try {
      const userA = await this.opts.authService.getStoredUser(idA);
      const userB = await this.opts.authService.getStoredUser(idB);

      if (userA && userB) {
        const outcomeA: 'WIN' | 'LOSS' | 'DRAW' =
          winnerUserId === idA ? 'WIN' : winnerUserId === idB ? 'LOSS' : 'DRAW';
        const outcomeB: 'WIN' | 'LOSS' | 'DRAW' =
          winnerUserId === idB ? 'WIN' : winnerUserId === idA ? 'LOSS' : 'DRAW';
        const perfA = toPerfFields(idA);
        const perfB = toPerfFields(idB);
        const otherMode: GameMode = this.mode === 'no_guess' ? 'classic' : 'no_guess';

        if (this.isRanked && !userA.isGuest && !userB.isGuest) {
          const eloBeforeA = this.mode === 'no_guess' ? userA.noGuessElo : userA.classicElo;
          const eloBeforeB = this.mode === 'no_guess' ? userB.noGuessElo : userB.classicElo;
          const scoreA: 0 | 0.5 | 1 = outcomeA === 'WIN' ? 1 : outcomeA === 'LOSS' ? 0 : 0.5;
          const eloRes = calculateElo(eloBeforeA, eloBeforeB, scoreA);

          const buildRankedUpdate = (
            user: StoredUser,
            outcome: 'WIN' | 'LOSS' | 'DRAW',
            newRating: number,
            delta: number,
            perf: PlayerMatchPerf,
          ): StoredUser => {
            const existingOther = user.rankedStats?.[otherMode] ?? {
              ...createEmptyModeStats(
                Math.max(INITIAL_ELO, otherMode === 'no_guess' ? user.noGuessElo : user.classicElo),
              ),
              matchesPlayed:
                otherMode === 'no_guess'
                  ? user.noGuessWins + user.noGuessLosses + user.noGuessDraws
                  : user.classicWins + user.classicLosses + user.classicDraws,
              wins: otherMode === 'no_guess' ? user.noGuessWins : user.classicWins,
              losses: otherMode === 'no_guess' ? user.noGuessLosses : user.classicLosses,
              draws: otherMode === 'no_guess' ? user.noGuessDraws : user.classicDraws,
            };
            const curPrevBucket = user.rankedStats?.[this.mode] ?? {
              ...createEmptyModeStats(
                Math.max(INITIAL_ELO, this.mode === 'no_guess' ? user.noGuessElo : user.classicElo),
              ),
              matchesPlayed:
                this.mode === 'no_guess'
                  ? user.noGuessWins + user.noGuessLosses + user.noGuessDraws
                  : user.classicWins + user.classicLosses + user.classicDraws,
              wins: this.mode === 'no_guess' ? user.noGuessWins : user.classicWins,
              losses: this.mode === 'no_guess' ? user.noGuessLosses : user.classicLosses,
              draws: this.mode === 'no_guess' ? user.noGuessDraws : user.classicDraws,
            };
            const updatedBucket = mergeModeStats(curPrevBucket, outcome, perf, newRating);
            const nextRankedStats =
              this.mode === 'no_guess'
                ? { no_guess: updatedBucket, classic: existingOther }
                : { no_guess: existingOther, classic: updatedBucket };
            const nextHistory = {
              no_guess:
                this.mode === 'no_guess'
                  ? appendEloPoint(user.eloHistory?.no_guess, {
                      matchId: this.matchId,
                      timestampMs: endedAtMs,
                      elo: newRating,
                      delta,
                    })
                  : [...(user.eloHistory?.no_guess ?? [])],
              classic:
                this.mode === 'classic'
                  ? appendEloPoint(user.eloHistory?.classic, {
                      matchId: this.matchId,
                      timestampMs: endedAtMs,
                      elo: newRating,
                      delta,
                    })
                  : [...(user.eloHistory?.classic ?? [])],
            };
            return this.mode === 'no_guess'
              ? {
                  ...user,
                  noGuessElo: newRating,
                  noGuessWins: user.noGuessWins + (outcome === 'WIN' ? 1 : 0),
                  noGuessLosses: user.noGuessLosses + (outcome === 'LOSS' ? 1 : 0),
                  noGuessDraws: user.noGuessDraws + (outcome === 'DRAW' ? 1 : 0),
                  rankedStats: nextRankedStats,
                  eloHistory: nextHistory,
                }
              : {
                  ...user,
                  classicElo: newRating,
                  classicWins: user.classicWins + (outcome === 'WIN' ? 1 : 0),
                  classicLosses: user.classicLosses + (outcome === 'LOSS' ? 1 : 0),
                  classicDraws: user.classicDraws + (outcome === 'DRAW' ? 1 : 0),
                  rankedStats: nextRankedStats,
                  eloHistory: nextHistory,
                };
          };

          await this.opts.authService.saveStoredUser(
            buildRankedUpdate(userA, outcomeA, eloRes.newRatingA, eloRes.deltaA, perfA.perf),
          );
          await this.opts.authService.saveStoredUser(
            buildRankedUpdate(userB, outcomeB, eloRes.newRatingB, eloRes.deltaB, perfB.perf),
          );

          eloChanges.push(
            { userId: idA, pool: this.mode, before: eloBeforeA, after: eloRes.newRatingA, delta: eloRes.deltaA },
            { userId: idB, pool: this.mode, before: eloBeforeB, after: eloRes.newRatingB, delta: eloRes.deltaB },
          );
          summaryPlayers.push(
            {
              userId: idA,
              username: userA.username,
              isGuest: false,
              eloBefore: eloBeforeA,
              eloAfter: eloRes.newRatingA,
              ...perfA.dto,
            },
            {
              userId: idB,
              username: userB.username,
              isGuest: false,
              eloBefore: eloBeforeB,
              eloAfter: eloRes.newRatingB,
              ...perfB.dto,
            },
          );
        } else {
          // Unranked / Custom match: update ONLY unrankedStats for registered users (never Elo/W-L-D/guests).
          const updateUnrankedForRegistered = async (
            user: StoredUser,
            outcome: 'WIN' | 'LOSS' | 'DRAW',
            perf: PlayerMatchPerf,
          ) => {
            if (user.isGuest) return;
            const prevOther = user.unrankedStats?.[otherMode] ?? createEmptyModeStats();
            const updatedBucket = mergeModeStats(user.unrankedStats?.[this.mode], outcome, perf);
            const nextUnrankedStats =
              this.mode === 'no_guess'
                ? { no_guess: updatedBucket, classic: prevOther }
                : { no_guess: prevOther, classic: updatedBucket };
            await this.opts.authService.saveStoredUser({
              ...user,
              unrankedStats: nextUnrankedStats,
            });
          };
          await updateUnrankedForRegistered(userA, outcomeA, perfA.perf);
          await updateUnrankedForRegistered(userB, outcomeB, perfB.perf);

          summaryPlayers.push(
            { userId: idA, username: userA.username, isGuest: userA.isGuest, ...perfA.dto },
            { userId: idB, username: userB.username, isGuest: userB.isGuest, ...perfB.dto },
          );
        }
      }

      const summary: MatchSummaryRecord = {
        matchId: this.matchId,
        mode: this.mode,
        isRanked: this.isRanked,
        boardConfig: this.boardConfig,
        bestOf: this.bestOf,
        players: summaryPlayers,
        winnerUserId,
        finalScores: { ...this.scores },
        replayIds: [...this.replayIds],
        createdAtMs: this.createdAtMs,
        endedAtMs,
        ...(this.tournament ? { tournament: this.tournament } : {}),
      };
      await this.opts.storage.saveMatch(summary);
    } catch (err) {
      console.error('[match] Failed to finalize match stats/Elo:', err);
    }

    if (this.disposed) return;

    this.broadcast(S2C_EVENTS.MATCH_ENDED, {
      matchId: this.matchId,
      mode: this.mode,
      isRanked: this.isRanked,
      winnerUserId,
      finalScores: { ...this.scores },
      eloChanges,
      replayIds: [...this.replayIds],
      roomCode: this.roomCode,
      ...(this.tournament ? { tournament: this.tournament } : {}),
      serverNowMs: endedAtMs,
    });

    this.opts.onMatchEnded(this, winnerUserId);
  }
}
