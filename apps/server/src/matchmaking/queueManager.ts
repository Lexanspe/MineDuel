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
  private readonly userQueue = new Map<string, { mode: GameMode; isRanked: boolean }>();
  private tickTimer: NodeJS.Timeout | null = null;
  private matching = new Set<PoolKey>();

  constructor(
    private readonly config: ServerConfig,
    private readonly authService: AuthService,
    private readonly matchManager: MatchManager,
    private readonly sendToUser: SendToUserFn,
  ) {
    this.tickTimer = setInterval(() => {
      void this.tryMatchAllPools();
    }, config.queueTickMs);
    this.tickTimer.unref?.();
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
    if (this.userQueue.has(user.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ALREADY_IN_QUEUE,
        message: 'Already in a matchmaking queue',
      };
    }
    if (this.matchManager.isUserInMatch(user.userId)) {
      return {
        ok: false,
        code: ERROR_CODES.ALREADY_IN_MATCH,
        message: 'Already in an active match',
      };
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
        boardConfig: RANKED_BOARD_CONFIG,
      });
    }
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

        this.sendToUser(a.userId, S2C_EVENTS.QUEUE_STATUS, {
          status: 'IDLE',
          mode: null,
          isRanked: null,
          joinedAtMs: null,
          queueSize: queue.length,
          boardConfig: RANKED_BOARD_CONFIG,
        });
        this.sendToUser(b.userId, S2C_EVENTS.QUEUE_STATUS, {
          status: 'IDLE',
          mode: null,
          isRanked: null,
          joinedAtMs: null,
          queueSize: queue.length,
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
    }
    this.userQueue.clear();
  }
}
