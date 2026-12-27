import {
  ERROR_CODES,
  RANKED_BOARD_CONFIG,
  S2C_EVENTS,
  type ErrorCode,
  type GameMode,
} from '@minesweeper/protocol';
import type { AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { MatchManager } from '../game/matchManager';
import type { SendToUserFn } from '../game/matchSession';
import type { StoredUser } from '../storage/repository';

type PoolKey = 'ranked:no_guess' | 'ranked:classic' | 'unranked:no_guess' | 'unranked:classic';

export interface QueueEtaThresholds {
  readonly windowMs: number;
  readonly maxSamplesPerPool: number;
  readonly minRecentMatches: number;
  readonly minActivePlayers: number;
  readonly minEtaMs: number;
  readonly maxEtaMs: number;
}

export const DEFAULT_QUEUE_ETA_THRESHOLDS: QueueEtaThresholds = Object.freeze({
  windowMs: 20 * 60_000,
  maxSamplesPerPool: 60,
  minRecentMatches: 4,
  minActivePlayers: 6,
  minEtaMs: 5_000,
  maxEtaMs: 300_000,
});

export function computeMedianWaitMs(
  waits: readonly number[],
  minEtaMs = DEFAULT_QUEUE_ETA_THRESHOLDS.minEtaMs,
  maxEtaMs = DEFAULT_QUEUE_ETA_THRESHOLDS.maxEtaMs,
): number | null {
  const valid = waits.filter((w) => Number.isFinite(w) && w >= 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  const median =
    valid.length % 2 === 1 ? valid[mid]! : (valid[mid - 1]! + valid[mid]!) / 2;
  return Math.round(Math.max(minEtaMs, Math.min(maxEtaMs, median)));
}

interface WaitSample {
  readonly matchedAtMs: number;
  readonly waitMs: number;
}

interface QueueEntry {
  readonly userId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly mmr: number;
  readonly joinedAtMs: number;
}

const ALL_POOLS: readonly PoolKey[] = [
  'ranked:no_guess',
  'ranked:classic',
  'unranked:no_guess',
  'unranked:classic',
];

function toPoolKey(mode: GameMode, isRanked: boolean): PoolKey {
  return `${isRanked ? 'ranked' : 'unranked'}:${mode}`;
}

function parsePoolKey(poolKey: PoolKey): { mode: GameMode; isRanked: boolean } {
  const [tier, mode] = poolKey.split(':') as ['ranked' | 'unranked', GameMode];
  return { mode, isRanked: tier === 'ranked' };
}

/**
 * Quad-pool matchmaking manager:
 *   - Ranked No-Guess & Ranked Classic (registered accounts only)
 *   - Unranked No-Guess & Unranked Classic (guests + registered accounts, hidden MMR pairing)
 * All pools use the single fixed RANKED_BOARD_CONFIG to avoid splitting queues.
 */
export class QueueManager {
  private readonly queues: Record<PoolKey, QueueEntry[]> = {
    'ranked:no_guess': [],
    'ranked:classic': [],
    'unranked:no_guess': [],
    'unranked:classic': [],
  };
  private readonly recentWaitSamples: Record<PoolKey, WaitSample[]> = {
    'ranked:no_guess': [],
    'ranked:classic': [],
    'unranked:no_guess': [],
    'unranked:classic': [],
  };
  private readonly etaThresholds: QueueEtaThresholds;
  private readonly userQueue = new Map<string, { mode: GameMode; isRanked: boolean }>();
  private tickTimer: NodeJS.Timeout | null = null;
  private matching = new Set<PoolKey>();

  constructor(
    private readonly config: ServerConfig,
    private readonly authService: AuthService,
    private readonly matchManager: MatchManager,
    private readonly sendToUser: SendToUserFn,
    private readonly getOnlineCount?: () => number,
    private readonly isUserInRoom?: (userId: string) => boolean,
  ) {
    this.etaThresholds = {
      ...DEFAULT_QUEUE_ETA_THRESHOLDS,
      ...(config.queueEtaThresholds ?? {}),
    };
    this.tickTimer = setInterval(() => {
      void this.tryMatchAllPools();
    }, config.queueTickMs);
    this.tickTimer.unref?.();
  }

  private pruneWaitSamples(poolKey: PoolKey, nowMs: number): WaitSample[] {
    const cutoff = nowMs - this.etaThresholds.windowMs;
    const pruned = this.recentWaitSamples[poolKey].filter((s) => s.matchedAtMs >= cutoff);
    if (pruned.length > this.etaThresholds.maxSamplesPerPool) {
      pruned.splice(0, pruned.length - this.etaThresholds.maxSamplesPerPool);
    }
    this.recentWaitSamples[poolKey] = pruned;
    return pruned;
  }

  recordWaitSample(mode: GameMode, isRanked: boolean, waitMs: number, nowMs = this.config.clockNowMs()): void {
    const poolKey = toPoolKey(mode, isRanked);
    const list = this.pruneWaitSamples(poolKey, nowMs);
    list.push({ matchedAtMs: nowMs, waitMs: Math.max(0, Math.round(waitMs)) });
    if (list.length > this.etaThresholds.maxSamplesPerPool) {
      list.splice(0, list.length - this.etaThresholds.maxSamplesPerPool);
    }
  }

  getEstimatedWaitMs(
    mode: GameMode,
    isRanked: boolean,
    nowMs = this.config.clockNowMs(),
  ): number | null {
    const poolKey = toPoolKey(mode, isRanked);
    const samples = this.pruneWaitSamples(poolKey, nowMs);
    if (samples.length < this.etaThresholds.minRecentMatches) {
      return null;
    }
    const activePlayers = Math.max(
      this.getOnlineCount?.() ?? 0,
      this.userQueue.size + this.matchManager.activeCount * 2,
    );
    if (activePlayers < this.etaThresholds.minActivePlayers) {
      return null;
    }
    return computeMedianWaitMs(
      samples.map((s) => s.waitMs),
      this.etaThresholds.minEtaMs,
      this.etaThresholds.maxEtaMs,
    );
  }

  private broadcastPoolQueueStatus(poolKey: PoolKey): void {
    const queue = this.queues[poolKey];
    if (queue.length === 0) return;
    const { mode, isRanked } = parsePoolKey(poolKey);
    const nowMs = this.config.clockNowMs();
    const estimatedWaitMs = this.getEstimatedWaitMs(mode, isRanked, nowMs);
    for (const entry of queue) {
      this.sendToUser(entry.userId, S2C_EVENTS.QUEUE_STATUS, {
        status: 'QUEUED',
        mode,
        isRanked,
        joinedAtMs: entry.joinedAtMs,
        queueSize: queue.length,
        estimatedWaitMs,
        boardConfig: RANKED_BOARD_CONFIG,
      });
    }
  }

  getQueueState(userId: string): { mode: GameMode; isRanked: boolean } | null {
    return this.userQueue.get(userId) ?? null;
  }

  getQueueMode(userId: string): GameMode | null {
    return this.userQueue.get(userId)?.mode ?? null;
  }

  enqueue(
    user: StoredUser,
    mode: GameMode,
    isRanked = true,
  ): { ok: true } | { ok: false; code: ErrorCode; message: string } {
    if (isRanked && user.isGuest) {
      return {
        ok: false,
        code: ERROR_CODES.GUEST_RANKED_FORBIDDEN,
        message: 'Guest accounts cannot join Ranked matchmaking. Create a free account to play Ranked.',
      };
    }
    if (this.matchManager.isUserInMatch(user.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ALREADY_IN_MATCH,
        message: "You're already in an active match.",
      };
    }
    if (this.isUserInRoom?.(user.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ALREADY_IN_ROOM,
        message: 'Leave your current room before joining matchmaking.',
      };
    }

    const existing = this.userQueue.get(user.userId);
    if (existing) {
      if (existing.mode === mode && existing.isRanked === isRanked) {
        return {
          ok: false,
          code: ERROR_CODES.ALREADY_IN_QUEUE,
          message: "You're already in the matchmaking queue.",
        };
      }
      // Atomic Switch Queue: silently dequeue from the old pool before entering the new pool.
      this.dequeue(user.userId, false);
    }

    const poolKey = toPoolKey(mode, isRanked);
    // Internal hidden MMR: guests stay at internal baseline (1200), registered users use their mode Elo.
    const mmr = mode === 'no_guess' ? user.noGuessElo : user.classicElo;
    const nowMs = this.config.clockNowMs();
    this.queues[poolKey].push({ userId: user.userId, mode, isRanked, mmr, joinedAtMs: nowMs });
    this.userQueue.set(user.userId, { mode, isRanked });
    this.sendToUser(user.userId, S2C_EVENTS.QUEUE_STATUS, {
      status: 'QUEUED',
      mode,
      isRanked,
      joinedAtMs: nowMs,
      queueSize: this.queues[poolKey].length,
      estimatedWaitMs: this.getEstimatedWaitMs(mode, isRanked, nowMs),
      boardConfig: RANKED_BOARD_CONFIG,
    });
    void this.tryMatchPool(poolKey);
    return { ok: true };
  }

  dequeue(userId: string, notify = true): void {
    const q = this.userQueue.get(userId);
    if (!q) return;
    const poolKey = toPoolKey(q.mode, q.isRanked);
    this.userQueue.delete(userId);
    this.queues[poolKey] = this.queues[poolKey].filter((e) => e.userId !== userId);
    if (notify) {
      this.sendToUser(userId, S2C_EVENTS.QUEUE_STATUS, {
        status: 'IDLE',
        mode: null,
        isRanked: null,
        joinedAtMs: null,
        queueSize: this.queues[poolKey].length,
        estimatedWaitMs: null,
        boardConfig: RANKED_BOARD_CONFIG,
      });
    }
    this.broadcastPoolQueueStatus(poolKey);
  }

  private async tryMatchAllPools(): Promise<void> {
    for (const poolKey of ALL_POOLS) {
      await this.tryMatchPool(poolKey);
    }
  }

  private async tryMatchPool(poolKey: PoolKey): Promise<void> {
    if (this.matching.has(poolKey)) return;
    this.matching.add(poolKey);
    try {
      const { mode, isRanked } = parsePoolKey(poolKey);
      const queue = this.queues[poolKey];
      const nowMs = this.config.clockNowMs();

      for (let i = 0; i < queue.length; i++) {
        const a = queue[i]!;
        const waitA = Math.max(0, nowMs - a.joinedAtMs);
        const windowA = isRanked
          ? 200 + Math.floor(waitA / 5000) * 100
          : 250 + Math.floor(waitA / 4000) * 150;

        let matchIdx = -1;
        let bestDiff = Number.POSITIVE_INFINITY;
        for (let j = i + 1; j < queue.length; j++) {
          const b = queue[j]!;
          if (b.userId === a.userId) continue;
          const waitB = Math.max(0, nowMs - b.joinedAtMs);
          const windowB = isRanked
            ? 200 + Math.floor(waitB / 5000) * 100
            : 250 + Math.floor(waitB / 4000) * 150;
          const diff = Math.abs(a.mmr - b.mmr);
          if (diff <= Math.max(windowA, windowB) && diff < bestDiff) {
            bestDiff = diff;
            matchIdx = j;
          }
        }

        if (matchIdx === -1) continue;
        const b = queue[matchIdx]!;
        queue.splice(matchIdx, 1);
        queue.splice(i, 1);
        this.userQueue.delete(a.userId);
        this.userQueue.delete(b.userId);

        const userA = await this.authService.getStoredUser(a.userId);
        const userB = await this.authService.getStoredUser(b.userId);
        if (!userA || !userB) continue;
        if (isRanked && (userA.isGuest || userB.isGuest)) continue;

        if (this.matchManager.isUserInMatch(userA.userId) || this.matchManager.isUserInMatch(userB.userId)) {
          continue;
        }

        const waitB = Math.max(0, nowMs - b.joinedAtMs);
        this.recordWaitSample(mode, isRanked, Math.round((waitA + waitB) / 2), nowMs);

        this.sendToUser(a.userId, S2C_EVENTS.QUEUE_STATUS, {
          status: 'IDLE',
          mode: null,
          isRanked: null,
          joinedAtMs: null,
          queueSize: queue.length,
          estimatedWaitMs: null,
          boardConfig: RANKED_BOARD_CONFIG,
        });
        this.sendToUser(b.userId, S2C_EVENTS.QUEUE_STATUS, {
          status: 'IDLE',
          mode: null,
          isRanked: null,
          joinedAtMs: null,
          queueSize: queue.length,
          estimatedWaitMs: null,
          boardConfig: RANKED_BOARD_CONFIG,
        });

        this.matchManager.createMatch({
          mode,
          isRanked,
          boardConfig: RANKED_BOARD_CONFIG,
          bestOf: 1,
          players: [userA, userB],
          roomCode: null,
        });
        this.broadcastPoolQueueStatus(poolKey);
        i--;
      }
    } finally {
      this.matching.delete(poolKey);
    }
  }

  dispose(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const poolKey of ALL_POOLS) {
      this.queues[poolKey] = [];
      this.recentWaitSamples[poolKey] = [];
    }
    this.userQueue.clear();
  }
}
