import { randomUUID } from 'node:crypto';
import {
  applyChord,
  applyDailyStreakIncrement,
  applyFlag,
  applyReveal,
  calculatePlayerMetrics,
  createInitialPlayerState,
  DAILY_BOARD_CONFIG,
  generateDailyBoard,
  getNextUtcResetMs,
  getPreviousUtcDateString,
  getUtcDateString,
  isValidUtcDateString,
  resolveEffectiveDailyStreak,
  type DailyBoardResult,
} from '@minesweeper/core';
import type {
  DailyActivityResponse,
  DailyAttemptRecord,
  DailyAttemptStatus,
  DailyLeaderboardEntry,
  DailyOverviewResponse,
  DailyShareResponse,
  DailyStartResponse,
  DailyStreakSummary,
  DailySubmitRequest,
  DailySubmitResponse,
  ReplayMove,
  StoredReplay,
  UserProfile,
} from '@minesweeper/protocol';
import { AuthError } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { StorageRepository, StoredDailyStreaks, StoredUser } from '../storage/repository';

const MAX_CACHED_BOARDS = 14;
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
    .filter((a) => a.status === 'SOLVED' && a.timeMs !== null)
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
  private readonly boardCache = new Map<string, DailyBoardResult>();

  constructor(
    private readonly config: ServerConfig,
    private readonly storage: StorageRepository,
  ) {}

  getTodayDate(): string {
    return getUtcDateString(this.config.clockNowMs());
  }

  getDailyBoard(dateStr: string): DailyBoardResult {
    const cached = this.boardCache.get(dateStr);
    if (cached) return cached;
    const generated = generateDailyBoard(dateStr, this.config.dailySeedSalt);
    this.boardCache.set(dateStr, generated);
    while (this.boardCache.size > MAX_CACHED_BOARDS) {
      const oldestKey = this.boardCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.boardCache.delete(oldestKey);
    }
    return generated;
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
  ): Promise<DailyStreakSummary> {
    const todayUtc = this.getTodayDate();
    const user = await this.storage.getUserById(userId);
    if (!user) {
      return resolveDailyStreakSummary(undefined, todayUtc);
    }
    const cur = user.dailyStreaks ?? emptyStoredDailyStreaks();
    const boardInc = applyDailyStreakIncrement(cur.boardCurrent, cur.boardMax, cur.lastBoardSolvedDate, solvedDate);
    const loginInc = applyDailyStreakIncrement(cur.loginCurrent, cur.loginMax, cur.lastLoginDate, solvedDate);
    const nextBest =
      cur.bestDailyTimeMs === null ? timeMs : Math.min(cur.bestDailyTimeMs, timeMs);
    const next: StoredDailyStreaks = {
      boardCurrent: boardInc.changed ? boardInc.current : cur.boardCurrent,
      boardMax: boardInc.changed ? boardInc.max : cur.boardMax,
      lastBoardSolvedDate: boardInc.changed ? boardInc.lastDate : cur.lastBoardSolvedDate,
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
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    const date = requestedDate ? requestedDate.trim() : todayUtc;
    if (!isValidUtcDateString(date)) {
      throw new AuthError('INVALID_PAYLOAD', 'Invalid UTC date format (expected YYYY-MM-DD)', 400);
    }

    const attempts = await this.storage.getDailyAttempts(date);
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
      replayId: entry.isReplayPublic || entry.userId === viewerId ? entry.replayId : null,
      isReplayPublic: entry.isReplayPublic,
    }));

    const myAttempt = viewerId ? attempts.find((a) => a.userId === viewerId) ?? null : null;
    const myRankIdx = viewerId ? sorted.findIndex((a) => a.userId === viewerId) : -1;
    const myRank = myRankIdx >= 0 ? myRankIdx + 1 : null;
    const streaks = viewerId ? await this.getUserStreakSummary(viewerId, todayUtc) : null;

    return {
      date,
      nextResetAtMs: getNextUtcResetMs(nowMs),
      mode: 'no_guess',
      boardConfig: { ...DAILY_BOARD_CONFIG },
      myAttempt,
      myRank,
      streaks,
      leaderboard,
    };
  }

  async recordActivity(user: UserProfile): Promise<DailyActivityResponse> {
    const nowMs = this.config.clockNowMs();
    const date = getUtcDateString(nowMs);
    const streaks = (await this.recordLoginActivity(user.userId, nowMs)) ?? resolveDailyStreakSummary(undefined, date);
    return { date, streaks };
  }

  async startDaily(user: UserProfile): Promise<DailyStartResponse> {
    const nowMs = this.config.clockNowMs();
    const date = getUtcDateString(nowMs);
    const streaks = (await this.recordLoginActivity(user.userId, nowMs)) ?? resolveDailyStreakSummary(undefined, date);
    const existing = await this.storage.getDailyAttempt(date, user.userId);
    const daily = this.getDailyBoard(date);

    return {
      date,
      nextResetAtMs: getNextUtcResetMs(nowMs),
      isPractice: existing !== null,
      mode: 'no_guess',
      boardConfig: { ...DAILY_BOARD_CONFIG },
      seed: daily.seed,
      mines: [...daily.mines],
      startCell: { ...daily.startCell },
      threeBv: daily.threeBv,
      streaks,
    };
  }

  async submitAttempt(user: UserProfile, req: DailySubmitRequest): Promise<DailySubmitResponse> {
    const nowMs = this.config.clockNowMs();
    const todayUtc = getUtcDateString(nowMs);
    const yesterdayUtc = getPreviousUtcDateString(todayUtc);
    const date = typeof req.date === 'string' ? req.date.trim() : '';
    if (!isValidUtcDateString(date)) {
      throw new AuthError('INVALID_PAYLOAD', 'Invalid UTC date format (expected YYYY-MM-DD)', 400);
    }
    if (date !== todayUtc && date !== yesterdayUtc) {
      throw new AuthError('INVALID_PAYLOAD', 'Daily submission date is no longer active', 400);
    }
    if (!Array.isArray(req.moves) || req.moves.length > MAX_DAILY_MOVES) {
      throw new AuthError('INVALID_PAYLOAD', 'Invalid daily moves payload', 400);
    }

    const daily = this.getDailyBoard(date);
    const board = daily.board;
    const state = createInitialPlayerState(board);
    const normalizedMoves: ReplayMove[] = [
      {
        userId: user.userId,
        offsetMs: 0,
        type: 'auto_start',
        x: board.startCell.x,
        y: board.startCell.y,
      },
    ];

    applyReveal(board, state, board.startCell.x, board.startCell.y, 'no_guess', 0, {
      isAutoStart: true,
    });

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
    const metrics = calculatePlayerMetrics(daily.threeBv, elapsedMs, 0, state.clicks, true);
    const timeMs = won ? elapsedMs : null;

    const existing = await this.storage.getDailyAttempt(date, user.userId);
    if (existing) {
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
        threeBv: daily.threeBv,
        threeBvPerSec: won ? metrics.threeBvPerSec : 0,
        attempt: existing,
        myRank: rankIdx >= 0 ? rankIdx + 1 : null,
        streaks,
        replayId: existing.replayId,
      };
    }

    const replayId = `daily_${date.replace(/-/g, '')}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
      boardConfig: { ...DAILY_BOARD_CONFIG },
      seed: daily.seed,
      mines: [...daily.mines],
      startCell: { ...daily.startCell },
      threeBv: daily.threeBv,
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
          threeBv: daily.threeBv,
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
      isPublic: false,
    };

    const record: DailyAttemptRecord = {
      date,
      userId: user.userId,
      username: user.username,
      status,
      timeMs,
      clicks: totalClicks,
      threeBv: daily.threeBv,
      threeBvPerSec: won ? metrics.threeBvPerSec : 0,
      finishedAt: nowMs,
      replayId,
      isReplayPublic: false,
    };

    await this.storage.saveReplay(replay);
    await this.storage.saveDailyAttempt(record);
    const streaks = won
      ? await this.recordBoardSolved(user.userId, date, elapsedMs)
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
      threeBv: daily.threeBv,
      threeBvPerSec: record.threeBvPerSec,
      attempt: record,
      myRank: rankIdx >= 0 ? rankIdx + 1 : null,
      streaks,
      replayId,
    };
  }

  async shareReplay(
    user: UserProfile,
    opts: { date?: string; replayId?: string },
  ): Promise<DailyShareResponse> {
    let targetDate: string | null = null;
    if (typeof opts.date === 'string' && opts.date.trim()) {
      const trimmed = opts.date.trim();
      if (!isValidUtcDateString(trimmed)) {
        throw new AuthError('INVALID_PAYLOAD', 'Invalid UTC date format (expected YYYY-MM-DD)', 400);
      }
      targetDate = trimmed;
    }

    let attempt: DailyAttemptRecord | null = null;
    if (typeof opts.replayId === 'string' && opts.replayId.trim()) {
      const replay = await this.storage.getReplay(opts.replayId.trim());
      if (!replay || !replay.isDaily) {
        throw new AuthError('NOT_FOUND', 'Daily replay not found', 404);
      }
      const ownerId = replay.players[0]?.userId;
      if (ownerId !== user.userId) {
        throw new AuthError('FORBIDDEN', 'Only the owner can share this daily replay', 403);
      }
      const resolvedDate = replay.dailyDate ?? targetDate ?? this.getTodayDate();
      attempt = await this.storage.getDailyAttempt(resolvedDate, user.userId);
      if (!attempt) {
        await this.storage.updateReplayPublic(replay.replayId, true);
        return {
          date: resolvedDate,
          replayId: replay.replayId,
          isReplayPublic: true,
          sharePath: `/replay/${encodeURIComponent(replay.replayId)}`,
        };
      }
    } else {
      const date = targetDate ?? this.getTodayDate();
      attempt = await this.storage.getDailyAttempt(date, user.userId);
    }

    if (!attempt) {
      throw new AuthError('NOT_FOUND', 'No daily attempt found to share', 404);
    }
    if (attempt.userId !== user.userId) {
      throw new AuthError('FORBIDDEN', 'Only the owner can share this daily replay', 403);
    }

    await this.storage.updateDailyAttemptReplayPublic(attempt.date, user.userId, true);
    await this.storage.updateReplayPublic(attempt.replayId, true);

    return {
      date: attempt.date,
      replayId: attempt.replayId,
      isReplayPublic: true,
      sharePath: `/replay/${encodeURIComponent(attempt.replayId)}`,
    };
  }
}
