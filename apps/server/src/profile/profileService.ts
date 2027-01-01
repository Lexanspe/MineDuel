import {
  INITIAL_ELO,
  type EloHistoryPoint,
  type GameMode,
  type MatchHistoryModeFilter,
  type MatchHistoryQueueFilter,
  type ProfileMatchesResponse,
  type ProfileMatchHistoryItem,
  type ProfileModeStats,
  type ProfileResponse,
  type ProfileStatsScope,
  type ProfileVisibilityResponse,
} from '@minesweeper/protocol';
import { resolveDailyStreakSummary } from '../daily/dailyService';
import { getUtcDateString } from '@minesweeper/core';
import {
  createEmptyModeStats,
  resolveUserSettings,
  toPublicUser,
  type StorageRepository,
  type StoredModeStats,
  type StoredUser,
} from '../storage/repository';

export function parseProfileScope(raw: string | null): ProfileStatsScope {
  if (raw === 'ranked' || raw === 'unranked' || raw === 'both') return raw;
  return 'both';
}

export function parseQueueFilter(raw: string | null): MatchHistoryQueueFilter {
  if (raw === 'ranked' || raw === 'unranked' || raw === 'all') return raw;
  return 'all';
}

export function parseModeFilter(raw: string | null): MatchHistoryModeFilter {
  if (raw === 'no-guess' || raw === 'no_guess') return 'no_guess';
  if (raw === 'classic') return 'classic';
  return 'all';
}

function getRankedBucket(user: StoredUser, mode: GameMode): StoredModeStats {
  const existing = user.rankedStats?.[mode];
  if (existing) return existing;
  // Backfill legacy registered records cleanly from top-level Ranked W-L-D.
  const wins = mode === 'no_guess' ? user.noGuessWins : user.classicWins;
  const losses = mode === 'no_guess' ? user.noGuessLosses : user.classicLosses;
  const draws = mode === 'no_guess' ? user.noGuessDraws : user.classicDraws;
  const elo = mode === 'no_guess' ? user.noGuessElo : user.classicElo;
  return {
    ...createEmptyModeStats(Math.max(INITIAL_ELO, elo)),
    matchesPlayed: wins + losses + draws,
    wins,
    losses,
    draws,
  };
}

function getUnrankedBucket(user: StoredUser, mode: GameMode): StoredModeStats {
  return user.unrankedStats?.[mode] ?? createEmptyModeStats();
}

function combineBuckets(a: StoredModeStats, b: StoredModeStats): StoredModeStats {
  let bestClearTimeMs: number | null = null;
  if (a.bestClearTimeMs !== null && b.bestClearTimeMs !== null) {
    bestClearTimeMs = Math.min(a.bestClearTimeMs, b.bestClearTimeMs);
  } else {
    bestClearTimeMs = a.bestClearTimeMs ?? b.bestClearTimeMs;
  }
  return {
    matchesPlayed: a.matchesPlayed + b.matchesPlayed,
    wins: a.wins + b.wins,
    losses: a.losses + b.losses,
    draws: a.draws + b.draws,
    bestClearTimeMs,
    totalClearTimeMs: a.totalClearTimeMs + b.totalClearTimeMs,
    clearCount: a.clearCount + b.clearCount,
    totalMistakes: a.totalMistakes + b.totalMistakes,
    totalPenaltyMs: a.totalPenaltyMs + b.totalPenaltyMs,
    roundsPlayed: a.roundsPlayed + b.roundsPlayed,
  };
}

function buildModeStats(
  user: StoredUser,
  mode: GameMode,
  scope: ProfileStatsScope,
  leaderboardRank: number | null,
): ProfileModeStats {
  const rankedBucket = getRankedBucket(user, mode);
  const unrankedBucket = getUnrankedBucket(user, mode);
  const bucket =
    scope === 'ranked'
      ? rankedBucket
      : scope === 'unranked'
        ? unrankedBucket
        : combineBuckets(rankedBucket, unrankedBucket);

  const winRate = bucket.matchesPlayed > 0 ? Number(((bucket.wins / bucket.matchesPlayed) * 100).toFixed(1)) : 0;
  const avgClearTimeMs =
    bucket.clearCount > 0 ? Math.round(bucket.totalClearTimeMs / bucket.clearCount) : null;
  const avgMistakes =
    mode === 'classic' && bucket.roundsPlayed > 0
      ? Number((bucket.totalMistakes / bucket.roundsPlayed).toFixed(2))
      : null;
  const avgPenaltyMs =
    mode === 'classic' && bucket.roundsPlayed > 0
      ? Math.round(bucket.totalPenaltyMs / bucket.roundsPlayed)
      : null;

  const base: ProfileModeStats = {
    mode,
    scope,
    matchesPlayed: bucket.matchesPlayed,
    wins: bucket.wins,
    losses: bucket.losses,
    draws: bucket.draws,
    winRate,
    bestClearTimeMs: bucket.bestClearTimeMs,
    avgClearTimeMs,
    avgMistakes,
    avgPenaltyMs,
  };

  // Never expose Elo, Peak Elo, or Rank when viewing Unranked scope.
  if (scope === 'unranked') {
    return base;
  }

  const elo = mode === 'no_guess' ? user.noGuessElo : user.classicElo;
  const peakElo = Math.max(elo, rankedBucket.peakElo ?? elo);
  return {
    ...base,
    elo,
    peakElo,
    leaderboardRank,
  };
}

export class ProfileService {
  constructor(
    private readonly storage: StorageRepository,
    private readonly isUserOnline: (userId: string) => boolean,
    private readonly clockNowMs: () => number = () => Date.now(),
  ) {}

  private async resolveRegisteredUser(usernameOrId: string): Promise<StoredUser | null> {
    const trimmed = usernameOrId.trim();
    if (!trimmed) return null;
    const byName = await this.storage.getUserByUsername(trimmed);
    const target = byName ?? (await this.storage.getUserById(trimmed));
    if (!target || target.isGuest) return null;
    return target;
  }

  private computeLeaderboardRank(allUsers: readonly StoredUser[], userId: string, mode: GameMode): number | null {
    const registered = allUsers.filter((u) => !u.isGuest);
    registered.sort((a, b) =>
      mode === 'no_guess' ? b.noGuessElo - a.noGuessElo : b.classicElo - a.classicElo,
    );
    const idx = registered.findIndex((u) => u.userId === userId);
    return idx >= 0 ? idx + 1 : null;
  }

  async getProfile(
    usernameOrId: string,
    viewerUserId: string | null,
    scope: ProfileStatsScope,
  ): Promise<ProfileResponse | null> {
    const target = await this.resolveRegisteredUser(usernameOrId);
    if (!target) return null;

    const isProfilePublic = target.isProfilePublic !== false;
    const isOwner = viewerUserId !== null && viewerUserId === target.userId;
    const isOnline = this.isUserOnline(target.userId);

    if (!isProfilePublic && !isOwner) {
      return {
        userId: target.userId,
        username: target.username,
        createdAtMs: target.createdAtMs,
        isProfilePublic: false,
        isOwner: false,
        isOnline,
        isPrivateRestricted: true,
        scope,
      };
    }

    const allUsers = scope === 'unranked' ? [] : await this.storage.listUsers();
    const ngRank = scope === 'unranked' ? null : this.computeLeaderboardRank(allUsers, target.userId, 'no_guess');
    const clRank = scope === 'unranked' ? null : this.computeLeaderboardRank(allUsers, target.userId, 'classic');

    const eloHistory: { no_guess: readonly EloHistoryPoint[]; classic: readonly EloHistoryPoint[] } = {
      no_guess: target.eloHistory?.no_guess ?? [],
      classic: target.eloHistory?.classic ?? [],
    };

    return {
      userId: target.userId,
      username: target.username,
      createdAtMs: target.createdAtMs,
      isProfilePublic,
      isOwner,
      isOnline,
      isPrivateRestricted: false,
      scope,
      stats: {
        no_guess: buildModeStats(target, 'no_guess', scope, ngRank),
        classic: buildModeStats(target, 'classic', scope, clRank),
      },
      eloHistory,
      dailyStreaks: resolveDailyStreakSummary(
        target.dailyStreaks,
        getUtcDateString(this.clockNowMs()),
      ),
    };
  }

  async getProfileMatches(
    usernameOrId: string,
    viewerUserId: string | null,
    queue: MatchHistoryQueueFilter,
    mode: MatchHistoryModeFilter,
    limit: number,
  ): Promise<ProfileMatchesResponse | null> {
    const target = await this.resolveRegisteredUser(usernameOrId);
    if (!target) return null;

    const isProfilePublic = target.isProfilePublic !== false;
    const isOwner = viewerUserId !== null && viewerUserId === target.userId;

    if (!isProfilePublic && !isOwner) {
      return {
        userId: target.userId,
        username: target.username,
        isPrivateRestricted: true,
        queue,
        mode,
        total: 0,
        matches: [],
      };
    }

    const allForUser = await this.storage.listRecentMatches(500, target.userId);
    const filtered = allForUser.filter((m) => {
      if (queue === 'ranked' && !m.isRanked) return false;
      if (queue === 'unranked' && m.isRanked) return false;
      if (mode !== 'all' && m.mode !== mode) return false;
      return true;
    });

    const total = filtered.length;
    const slice = filtered.slice(0, Math.max(0, limit));

    // Cache opponent guest lookup for legacy match summaries lacking `isGuest`.
    const guestCache = new Map<string, boolean>();
    const resolveIsGuest = async (userId: string, known?: boolean): Promise<boolean> => {
      if (typeof known === 'boolean') return known;
      if (guestCache.has(userId)) return guestCache.get(userId)!;
      const u = await this.storage.getUserById(userId);
      const isGuest = u?.isGuest ?? true;
      guestCache.set(userId, isGuest);
      return isGuest;
    };

    const matches: ProfileMatchHistoryItem[] = [];
    for (const m of slice) {
      const selfEntry = m.players.find((p) => p.userId === target.userId);
      const oppEntry = m.players.find((p) => p.userId !== target.userId);
      if (!selfEntry) continue;

      const oppId = oppEntry?.userId ?? '';
      const oppName = oppEntry?.username ?? 'Unknown';
      const oppIsGuest = oppEntry ? await resolveIsGuest(oppEntry.userId, oppEntry.isGuest) : true;

      const outcome: 'WIN' | 'LOSS' | 'DRAW' =
        m.winnerUserId === null
          ? 'DRAW'
          : m.winnerUserId === target.userId
            ? 'WIN'
            : 'LOSS';

      const eloDelta =
        m.isRanked && typeof selfEntry.eloBefore === 'number' && typeof selfEntry.eloAfter === 'number'
          ? selfEntry.eloAfter - selfEntry.eloBefore
          : null;

      matches.push({
        matchId: m.matchId,
        mode: m.mode,
        isRanked: m.isRanked,
        boardConfig: m.boardConfig,
        bestOf: m.bestOf,
        outcome,
        selfScore: m.finalScores[target.userId] ?? 0,
        opponentScore: oppEntry ? (m.finalScores[oppEntry.userId] ?? 0) : 0,
        opponent: {
          userId: oppId,
          username: oppName,
          isGuest: oppIsGuest,
        },
        clearTimeMs: selfEntry.bestClearTimeMs ?? null,
        eloDelta,
        replayId: m.replayIds[0] ?? null,
        replayIds: [...m.replayIds],
        endedAtMs: m.endedAtMs,
        ...(m.tournament ? { tournament: m.tournament } : {}),
      });
    }

    return {
      userId: target.userId,
      username: target.username,
      isPrivateRestricted: false,
      queue,
      mode,
      total,
      matches,
    };
  }

  async updateVisibility(
    userId: string,
    isProfilePublic: boolean,
  ): Promise<ProfileVisibilityResponse | null> {
    const user = await this.storage.getUserById(userId);
    if (!user || user.isGuest) return null;
    const updated: StoredUser = {
      ...user,
      isProfilePublic,
      settings: {
        ...resolveUserSettings(user),
        isProfilePublic,
      },
    };
    await this.storage.saveUser(updated);
    return {
      user: toPublicUser(updated),
      isProfilePublic,
    };
  }
}
