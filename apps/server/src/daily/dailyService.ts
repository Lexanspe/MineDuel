import { randomBytes, randomUUID } from 'node:crypto';
import {
  applyChord,
  applyDailyStreakIncrement,
  applyFlag,
  applyInitialPuzzleState,
  applyReveal,
  buildBoardFromMines,
  calculatePlayerMetrics,
  createInitialPlayerState,
  DAILY_ARCHIVE_MIN_DATE,
  DAILY_PUZZLE_GENERATOR_VERSION,
  generateDailyPuzzle,
  getNextUtcResetMs,
  getUtcDateString,
  isValidUtcDateString,
  resolveEffectiveDailyStreak,
} from '@minesweeper/core';
import type {
  DailyActivityResponse,
  DailyAttemptRecord,
  DailyAttemptStatus,
  DailyBulkVisibilityResponse,
  DailyCalendarEntry,
  DailyDefaultVisibilityResponse,
  DailyHistoryResponse,
  DailyLeaderboardEntry,
  DailyOverviewResponse,
  DailyShareResponse,
  DailyStartResponse,
  DailyStreakSummary,
  DailySubmitRequest,
  DailySubmitResponse,
  DailyVisibilityResponse,
  ReplayMove,
  StoredDailyPuzzle,
  StoredReplay,
  UserProfile,
} from '@minesweeper/protocol';
import { AuthError } from '../auth/authService';
import type { ServerConfig } from '../config';
import {
  resolveUserSettings,
  toPublicUser,
  type StorageRepository,
  type StoredDailyStreaks,
  type StoredUser,
} from '../storage/repository';

const MAX_DAILY_MOVES = 5000;

export function emptyStoredDailyStreaks(): StoredDailyStreaks {
  return {
    boardCurrent: 0,
    boardMax: 0,
    lastBoardSolvedDate: null,
    loginCurrent: 0,
    loginMax: 0,
    lastLoginDate: null,
    bestDailyTimeMs: null,
    totalDailySolved: 0,
  };
}

export function resolveDailyStreakSummary(
  streaks: StoredDailyStreaks | undefined,
  todayUtc: string,
): DailyStreakSummary {
  const s = streaks ?? emptyStoredDailyStreaks();
  return {
    boardStreak: resolveEffectiveDailyStreak(s.boardCurrent, s.lastBoardSolvedDate, todayUtc),
    maxBoardStreak: s.boardMax,
    lastBoardSolvedDate: s.lastBoardSolvedDate,
    loginStreak: resolveEffectiveDailyStreak(s.loginCurrent, s.lastLoginDate, todayUtc),
    maxLoginStreak: s.loginMax,
    lastLoginDate: s.lastLoginDate,
    bestDailyTimeMs: s.bestDailyTimeMs,
    totalDailySolved: s.totalDailySolved,
  };
}

function sortDailyAttempts(attempts: readonly DailyAttemptRecord[]): DailyAttemptRecord[] {
  return attempts
    .filter((a) => a.status === 'SOLVED' && a.timeMs !== null && a.isReplayPublic === true)
    .sort((a, b) => {
      const timeDiff = (a.timeMs ?? Number.POSITIVE_INFINITY) - (b.timeMs ?? Number.POSITIVE_INFINITY);
      if (timeDiff !== 0) return timeDiff;
      const clickDiff = a.clicks - b.clicks;
      if (clickDiff !== 0) return clickDiff;
      const bvDiff = b.threeBvPerSec - a.threeBvPerSec;
      if (bvDiff !== 0) return bvDiff;
      return a.finishedAt - b.finishedAt;
    });
}

export class DailyService {
  private migrationPromise: Promise<void> | null = null;
  private readonly inflightPuzzles = new Map<string, Promise<StoredDailyPuzzle>>();

  constructor(
    private readonly config: ServerConfig,
    private readonly storage: StorageRepository,
  ) {}

  private ensureMigrated(): Promise<void> {
    if (!this.migrationPromise) {
      this.migrationPromise = this.storage
        .resetLegacyDailyData(DAILY_ARCHIVE_MIN_DATE, DAILY_PUZZLE_GENERATOR_VERSION)
        .catch((err) => {
          this.migrationPromise = null;
          throw err;
        });
    }
    return this.migrationPromise;
  }

  getTodayDate(): string {
    return getUtcDateString(this.config.clockNowMs());
  }

  private validatePlayableDate(date: string, todayUtc: string): void {
    if (!isValidUtcDateString(date)) {
      throw new AuthError('INVALID_PAYLOAD', 'Invalid UTC date format (expected YYYY-MM-DD)', 400);
    }
    if (date > todayUtc) {
      throw new AuthError('INVALID_PAYLOAD', 'Future daily boards are not available yet', 400);
    }
    if (date < DAILY_ARCHIVE_MIN_DATE) {
      throw new AuthError('INVALID_PAYLOAD', 'Daily date is before archive start', 400);
    }
  }

  async getOrCreateDailyPuzzle(dateStr: string): Promise<StoredDailyPuzzle> {
    await this.ensureMigrated();
    const existing = await this.storage.getDailyPuzzle(dateStr);
    if (existing) return existing;

    const inflight = this.inflightPuzzles.get(dateStr);
    if (inflight) return inflight;

    const task = (async (): Promise<StoredDailyPuzzle> => {
      const generated = generateDailyPuzzle(dateStr, {
        seed: randomBytes(16).toString('hex'),
        nowMs: this.config.clockNowMs(),
      });
      const latest = await this.storage.getDailyPuzzle(dateStr);
      if (latest) return latest;
      await this.storage.saveDailyPuzzle(generated);
      return generated;
    })().finally(() => {
      this.inflightPuzzles.delete(dateStr);
    });

    this.inflightPuzzles.set(dateStr, task);
    return task;
  }

  private buildStartResponse(
    puzzle: StoredDailyPuzzle,
    nowMs: number,
    isPractice: boolean,
    streaks: DailyStreakSummary,
  ): DailyStartResponse {
    return {
      date: puzzle.date,
      nextResetAtMs: getNextUtcResetMs(nowMs),
      isPractice,
      mode: 'no_guess',
      boardConfig: { ...puzzle.boardConfig },
      seed: puzzle.seed,
      mines: [...puzzle.mines],
      startCell: { ...puzzle.startCell },
      initialRevealed: [...puzzle.initialRevealed],
      initialFlagged: [...puzzle.initialFlagged],
      remainingMines: puzzle.remainingMines,
      remainingCells: puzzle.remainingCells,
      focusRegion: { ...puzzle.focusRegion },
      technique: puzzle.technique,
      puzzleVersion: puzzle.version,
      threeBv: puzzle.threeBv,
      streaks,
    };
  }

  async regenerateTodayPuzzle(user: UserProfile): Promise<DailyStartResponse> {
    await this.ensureMigrated();
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    const puzzle = generateDailyPuzzle(todayUtc, {
      seed: randomBytes(16).toString('hex'),
      nowMs,
    });
    await this.storage.saveDailyPuzzle(puzzle);
    await this.storage.deleteDailyAttemptsForDate(todayUtc);
    const streaks =
      (await this.recordLoginActivity(user.userId, nowMs)) ??
      resolveDailyStreakSummary(undefined, todayUtc);
    return this.buildStartResponse(puzzle, nowMs, false, streaks);
  }

  private async getUserStreakSummary(userId: string, todayUtc = this.getTodayDate()): Promise<DailyStreakSummary> {
    const user = await this.storage.getUserById(userId);
    return resolveDailyStreakSummary(user?.dailyStreaks, todayUtc);
  }

  async recordLoginActivity(userId: string, nowMs = this.config.clockNowMs()): Promise<DailyStreakSummary | null> {
    const user = await this.storage.getUserById(userId);
    if (!user) return null;
    const todayUtc = getUtcDateString(nowMs);
    const cur = user.dailyStreaks ?? emptyStoredDailyStreaks();
    const inc = applyDailyStreakIncrement(cur.loginCurrent, cur.loginMax, cur.lastLoginDate, todayUtc);
    if (!inc.changed) {
      return resolveDailyStreakSummary(cur, todayUtc);
    }
    const next: StoredDailyStreaks = {
      ...cur,
      loginCurrent: inc.current,
      loginMax: inc.max,
      lastLoginDate: inc.lastDate,
    };
    const updated: StoredUser = { ...user, dailyStreaks: next };
    await this.storage.saveUser(updated);
    return resolveDailyStreakSummary(next, todayUtc);
  }

  private async recordBoardSolved(
    userId: string,
    solvedDate: string,
    timeMs: number,
    todayUtc: string,
  ): Promise<DailyStreakSummary> {
    const user = await this.storage.getUserById(userId);
    if (!user) {
      return resolveDailyStreakSummary(undefined, todayUtc);
    }
    const cur = user.dailyStreaks ?? emptyStoredDailyStreaks();
    const boardInc =
      solvedDate === todayUtc
        ? applyDailyStreakIncrement(cur.boardCurrent, cur.boardMax, cur.lastBoardSolvedDate, todayUtc)
        : null;
    const loginInc = applyDailyStreakIncrement(cur.loginCurrent, cur.loginMax, cur.lastLoginDate, todayUtc);
    const nextBest =
      cur.bestDailyTimeMs === null ? timeMs : Math.min(cur.bestDailyTimeMs, timeMs);
    const next: StoredDailyStreaks = {
      boardCurrent: boardInc?.changed ? boardInc.current : cur.boardCurrent,
      boardMax: boardInc?.changed ? boardInc.max : cur.boardMax,
      lastBoardSolvedDate: boardInc?.changed ? boardInc.lastDate : cur.lastBoardSolvedDate,
      loginCurrent: loginInc.changed ? loginInc.current : cur.loginCurrent,
      loginMax: loginInc.changed ? loginInc.max : cur.loginMax,
      lastLoginDate: loginInc.changed ? loginInc.lastDate : cur.lastLoginDate,
      bestDailyTimeMs: nextBest,
      totalDailySolved: cur.totalDailySolved + 1,
    };
    await this.storage.saveUser({ ...user, dailyStreaks: next });
    return resolveDailyStreakSummary(next, todayUtc);
  }

  async getOverview(
    viewer: UserProfile | null,
    requestedDate?: string,
  ): Promise<DailyOverviewResponse> {
    await this.ensureMigrated();
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    const date = requestedDate ? requestedDate.trim() : todayUtc;
    this.validatePlayableDate(date, todayUtc);

    const [puzzle, attempts] = await Promise.all([
      this.getOrCreateDailyPuzzle(date),
      this.storage.getDailyAttempts(date),
    ]);
    const sorted = sortDailyAttempts(attempts);
    const viewerId = viewer?.userId ?? null;
    const leaderboard: DailyLeaderboardEntry[] = sorted.map((entry, idx) => ({
      rank: idx + 1,
      userId: entry.userId,
      username: entry.username,
      timeMs: entry.timeMs!,
      clicks: entry.clicks,
      threeBv: entry.threeBv,
      threeBvPerSec: entry.threeBvPerSec,
      finishedAt: entry.finishedAt,
      replayId: entry.replayId,
      isReplayPublic: true,
    }));

    const myAttempt = viewerId ? attempts.find((a) => a.userId === viewerId) ?? null : null;
    const myRankIdx = viewerId ? sorted.findIndex((a) => a.userId === viewerId) : -1;
    const myRank = myRankIdx >= 0 ? myRankIdx + 1 : null;
    const streaks = viewerId ? await this.getUserStreakSummary(viewerId, todayUtc) : null;

    return {
      date,
      todayUtc,
      nextResetAtMs: getNextUtcResetMs(nowMs),
      mode: 'no_guess',
      boardConfig: { ...puzzle.boardConfig },
      remainingMines: puzzle.remainingMines,
      remainingCells: puzzle.remainingCells,
      technique: puzzle.technique,
      puzzleVersion: puzzle.version,
      myAttempt,
      myRank,
      streaks,
      leaderboard,
    };
  }

  async getHistory(viewer: UserProfile | null): Promise<DailyHistoryResponse> {
    await this.ensureMigrated();
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    if (!viewer) {
      return {
        todayUtc,
        minDate: DAILY_ARCHIVE_MIN_DATE,
        entries: [],
        streaks: null,
      };
    }
    const attempts = await this.storage.listUserDailyAttempts(viewer.userId);
    const entries: DailyCalendarEntry[] = attempts.map((a) => ({
      date: a.date,
      status: a.status,
      ...(a.retrySolved ? { retrySolved: true } : {}),
      timeMs: a.timeMs,
      isReplayPublic: a.isReplayPublic === true,
    }));
    const streaks = await this.getUserStreakSummary(viewer.userId, todayUtc);
    return {
      todayUtc,
      minDate: DAILY_ARCHIVE_MIN_DATE,
      entries,
      streaks,
    };
  }

  async recordActivity(user: UserProfile): Promise<DailyActivityResponse> {
    const nowMs = this.config.clockNowMs();
    const date = getUtcDateString(nowMs);
    const streaks = (await this.recordLoginActivity(user.userId, nowMs)) ?? resolveDailyStreakSummary(undefined, date);
    return { date, streaks };
  }

  async startDaily(user: UserProfile, requestedDate?: string): Promise<DailyStartResponse> {
    await this.ensureMigrated();
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    const date = requestedDate && requestedDate.trim() ? requestedDate.trim() : todayUtc;
    this.validatePlayableDate(date, todayUtc);
    const streaks = (await this.recordLoginActivity(user.userId, nowMs)) ?? resolveDailyStreakSummary(undefined, todayUtc);
    const [existing, puzzle] = await Promise.all([
      this.storage.getDailyAttempt(date, user.userId),
      this.getOrCreateDailyPuzzle(date),
    ]);

    return this.buildStartResponse(puzzle, nowMs, existing !== null, streaks);
  }

  async submitAttempt(user: UserProfile, req: DailySubmitRequest): Promise<DailySubmitResponse> {
    await this.ensureMigrated();
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    const date = typeof req.date === 'string' ? req.date.trim() : '';
    this.validatePlayableDate(date, todayUtc);
    if (!Array.isArray(req.moves) || req.moves.length > MAX_DAILY_MOVES) {
      throw new AuthError('INVALID_PAYLOAD', 'Invalid daily moves payload', 400);
    }

    const puzzle = await this.getOrCreateDailyPuzzle(date);
    const board = buildBoardFromMines(
      puzzle.boardConfig,
      puzzle.seed,
      puzzle.mines,
      puzzle.startCell,
    );
    const state = createInitialPlayerState(board);
    applyInitialPuzzleState(board, state, puzzle.initialRevealed, puzzle.initialFlagged);
    const normalizedMoves: ReplayMove[] = [];

    let lastOffsetMs = 0;
    let userForfeited = Boolean(req.forfeited);

    for (const rawMove of req.moves) {
      if (!rawMove || typeof rawMove !== 'object') continue;
      if (state.status !== 'PLAYING') break;
      const moveType = rawMove.type;
      if (moveType === 'auto_start') continue;
      const offsetMs =
        typeof rawMove.offsetMs === 'number' && Number.isFinite(rawMove.offsetMs)
          ? Math.max(lastOffsetMs, Math.round(rawMove.offsetMs))
          : lastOffsetMs;
      const x = typeof rawMove.x === 'number' && Number.isInteger(rawMove.x) ? rawMove.x : -1;
      const y = typeof rawMove.y === 'number' && Number.isInteger(rawMove.y) ? rawMove.y : -1;

      if (moveType === 'forfeit') {
        userForfeited = true;
        lastOffsetMs = offsetMs;
        normalizedMoves.push({
          userId: user.userId,
          offsetMs,
          type: 'forfeit',
          x: Math.max(0, Math.min(board.width - 1, x)),
          y: Math.max(0, Math.min(board.height - 1, y)),
        });
        break;
      }

      if (x < 0 || y < 0 || x >= board.width || y >= board.height) {
        continue;
      }

      if (moveType === 'reveal') {
        const res = applyReveal(board, state, x, y, 'no_guess', offsetMs);
        if (res.changed) {
          lastOffsetMs = offsetMs;
          normalizedMoves.push({ userId: user.userId, offsetMs, type: 'reveal', x, y });
        }
      } else if (moveType === 'flag') {
        const flagged = rawMove.flagged !== false;
        const res = applyFlag(board, state, x, y, flagged);
        if (res.changed) {
          lastOffsetMs = offsetMs;
          normalizedMoves.push({ userId: user.userId, offsetMs, type: 'flag', x, y, flagged });
        }
      } else if (moveType === 'chord') {
        const res = applyChord(board, state, x, y, 'no_guess', offsetMs);
        if (res.changed) {
          lastOffsetMs = offsetMs;
          normalizedMoves.push({ userId: user.userId, offsetMs, type: 'chord', x, y });
        }
      }
    }

    const won = !userForfeited && state.status === 'FINISHED';
    const status: DailyAttemptStatus = won ? 'SOLVED' : 'DNF';
    const rawElapsed =
      typeof req.elapsedMs === 'number' && Number.isFinite(req.elapsedMs)
        ? Math.max(0, Math.round(req.elapsedMs))
        : 0;
    const elapsedMs = Math.max(1, lastOffsetMs, rawElapsed);
    const totalClicks = state.clicks.left + state.clicks.right + state.clicks.chord;
    const metrics = calculatePlayerMetrics(puzzle.threeBv, elapsedMs, 0, state.clicks, true);
    const timeMs = won ? elapsedMs : null;

    const storedUser = await this.storage.getUserById(user.userId);
    const defaultPublic = storedUser ? resolveUserSettings(storedUser).dailyDefaultPublic : true;

    const existing = await this.storage.getDailyAttempt(date, user.userId);
    const isRetry = existing !== null;
    const replayId = `daily_${date.replace(/-/g, '')}_${isRetry ? 'r_' : ''}${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const replayStatus = won
      ? 'FINISHED'
      : userForfeited
        ? 'FORFEITED'
        : 'LOST_MINE';
    const replay: StoredReplay = {
      replayId,
      matchId: replayId,
      roundNumber: 1,
      mode: 'no_guess',
      isRanked: false,
      boardConfig: { ...puzzle.boardConfig },
      seed: puzzle.seed,
      mines: [...puzzle.mines],
      startCell: { ...puzzle.startCell },
      initialRevealed: [...puzzle.initialRevealed],
      initialFlagged: [...puzzle.initialFlagged],
      focusRegion: { ...puzzle.focusRegion },
      threeBv: puzzle.threeBv,
      noGuessFallback: false,
      createdAtMs: nowMs,
      players: [
        {
          userId: user.userId,
          username: user.username,
          isGuest: user.isGuest,
          connected: true,
        },
      ],
      winnerUserId: won ? user.userId : null,
      reason: won ? 'SOLVED_FIRST' : userForfeited ? 'FORFEIT' : 'OPPONENT_HIT_MINE',
      stats: [
        {
          userId: user.userId,
          username: user.username,
          status: replayStatus,
          completionTimeMs: won ? elapsedMs : null,
          elapsedMs,
          penaltyMs: 0,
          finalTimeMs: won ? elapsedMs : null,
          threeBv: puzzle.threeBv,
          threeBvPerSec: won ? metrics.threeBvPerSec : 0,
          efficiency: won ? metrics.efficiency : 0,
          clicks: { ...state.clicks },
          flagCount: state.flagCount,
          mistakeCount: state.mistakeCount,
          revealedSafeCount: state.revealedSafeCount,
          totalSafeCells: board.totalSafeCells,
        },
      ],
      moves: normalizedMoves,
      isDaily: true,
      dailyDate: date,
      ...(isRetry ? { isDailyRetry: true } : {}),
      isPublic: defaultPublic,
    };

    await this.storage.saveReplay(replay);

    if (existing) {
      const updatedExisting: DailyAttemptRecord = {
        ...existing,
        retryReplayIds: [...(existing.retryReplayIds ?? []), replayId],
        ...(existing.status === 'DNF' && won ? { retrySolved: true } : {}),
      };
      await this.storage.saveDailyAttempt(updatedExisting);
      const streaks =
        (await this.recordLoginActivity(user.userId, nowMs)) ??
        resolveDailyStreakSummary(undefined, todayUtc);
      const attempts = await this.storage.getDailyAttempts(date);
      const sorted = sortDailyAttempts(attempts);
      const rankIdx = sorted.findIndex((a) => a.userId === user.userId);
      return {
        date,
        isPractice: true,
        status,
        timeMs,
        clicks: totalClicks,
        threeBv: puzzle.threeBv,
        threeBvPerSec: won ? metrics.threeBvPerSec : 0,
        attempt: updatedExisting,
        myRank: rankIdx >= 0 ? rankIdx + 1 : null,
        streaks,
        replayId,
        isReplayPublic: defaultPublic,
      };
    }

    const record: DailyAttemptRecord = {
      date,
      userId: user.userId,
      username: user.username,
      status,
      timeMs,
      clicks: totalClicks,
      threeBv: puzzle.threeBv,
      threeBvPerSec: won ? metrics.threeBvPerSec : 0,
      finishedAt: nowMs,
      replayId,
      isReplayPublic: defaultPublic,
    };

    await this.storage.saveDailyAttempt(record);
    const streaks = won
      ? await this.recordBoardSolved(user.userId, date, elapsedMs, todayUtc)
      : (await this.recordLoginActivity(user.userId, nowMs)) ??
        resolveDailyStreakSummary(undefined, todayUtc);

    const attempts = await this.storage.getDailyAttempts(date);
    const sorted = sortDailyAttempts(attempts);
    const rankIdx = sorted.findIndex((a) => a.userId === user.userId);

    return {
      date,
      isPractice: false,
      status,
      timeMs,
      clicks: totalClicks,
      threeBv: puzzle.threeBv,
      threeBvPerSec: record.threeBvPerSec,
      attempt: record,
      myRank: rankIdx >= 0 ? rankIdx + 1 : null,
      streaks,
      replayId,
      isReplayPublic: defaultPublic,
    };
  }

  async setPlayVisibility(
    user: UserProfile,
    opts: { date?: string; replayId?: string; isPublic: boolean },
  ): Promise<DailyVisibilityResponse> {
    const todayUtc = this.getTodayDate();
    let targetDate: string | null = null;
    if (typeof opts.date === 'string' && opts.date.trim()) {
      const trimmed = opts.date.trim();
      if (!isValidUtcDateString(trimmed)) {
        throw new AuthError('INVALID_PAYLOAD', 'Invalid UTC date format (expected YYYY-MM-DD)', 400);
      }
      targetDate = trimmed;
    }

    if (typeof opts.replayId === 'string' && opts.replayId.trim()) {
      const replay = await this.storage.getReplay(opts.replayId.trim());
      if (!replay || !replay.isDaily) {
        throw new AuthError('NOT_FOUND', 'Daily replay not found', 404);
      }
      const ownerId = replay.players[0]?.userId;
      if (ownerId !== user.userId) {
        throw new AuthError('FORBIDDEN', 'Only the owner can change this daily replay visibility', 403);
      }
      const resolvedDate = replay.dailyDate ?? targetDate ?? todayUtc;
      await this.storage.updateReplayPublic(replay.replayId, opts.isPublic);
      const attempt = await this.storage.getDailyAttempt(resolvedDate, user.userId);
      if (attempt && attempt.replayId === replay.replayId) {
        await this.storage.updateDailyAttemptReplayPublic(attempt.date, user.userId, opts.isPublic);
      }
      return {
        date: resolvedDate,
        replayId: replay.replayId,
        isReplayPublic: opts.isPublic,
        sharePath: `/replay/${encodeURIComponent(replay.replayId)}`,
      };
    }

    const date = targetDate ?? todayUtc;
    const attempt = await this.storage.getDailyAttempt(date, user.userId);
    if (!attempt) {
      throw new AuthError('NOT_FOUND', 'No daily attempt found', 404);
    }
    if (attempt.userId !== user.userId) {
      throw new AuthError('FORBIDDEN', 'Only the owner can change this daily replay visibility', 403);
    }

    await this.storage.updateDailyAttemptReplayPublic(attempt.date, user.userId, opts.isPublic);
    await this.storage.updateReplayPublic(attempt.replayId, opts.isPublic);

    return {
      date: attempt.date,
      replayId: attempt.replayId,
      isReplayPublic: opts.isPublic,
      sharePath: `/replay/${encodeURIComponent(attempt.replayId)}`,
    };
  }

  async shareReplay(
    user: UserProfile,
    opts: { date?: string; replayId?: string },
  ): Promise<DailyShareResponse> {
    return this.setPlayVisibility(user, { ...opts, isPublic: true });
  }

  async setDefaultVisibility(
    user: UserProfile,
    isPublic: boolean,
  ): Promise<DailyDefaultVisibilityResponse> {
    const stored = await this.storage.getUserById(user.userId);
    if (!stored) {
      throw new AuthError('NOT_FOUND', 'User not found', 404);
    }
    const nextSettings = {
      ...resolveUserSettings(stored),
      dailyDefaultPublic: isPublic,
    };
    const updated: StoredUser = {
      ...stored,
      settings: nextSettings,
    };
    await this.storage.saveUser(updated);
    return {
      dailyDefaultPublic: isPublic,
      user: toPublicUser(updated),
    };
  }

  async setAllVisibility(
    user: UserProfile,
    isPublic: boolean,
  ): Promise<DailyBulkVisibilityResponse> {
    const { updatedDays, updatedReplays } = await this.storage.setAllUserDailyVisibility(
      user.userId,
      isPublic,
    );
    return {
      isPublic,
      updatedDays,
      updatedReplays,
    };
  }
}
