import type { CoreGameMode, CorePlayerStatus } from './types';

export const CLASSIC_PENALTY_STEP_MS = 5000;

/**
 * Penalty added on the n-th mistake (1-indexed): 5 * n seconds.
 * (+5s, +10s, +15s, +20s, ...)
 */
export function penaltyForMistakeMs(n: number): number {
  if (!Number.isInteger(n) || n <= 0) {
    return 0;
  }
  return CLASSIC_PENALTY_STEP_MS * n;
}

/**
 * Total accumulated penalty after k mistakes:
 * 5 * k * (k + 1) / 2 seconds (0s, 5s, 15s, 30s, 50s, ...)
 */
export function totalPenaltyMs(k: number): number {
  if (!Number.isInteger(k) || k <= 0) {
    return 0;
  }
  return (CLASSIC_PENALTY_STEP_MS * k * (k + 1)) / 2;
}

export function effectiveTimeMs(elapsedMs: number, mistakeCount: number): number {
  return Math.max(0, elapsedMs) + totalPenaltyMs(mistakeCount);
}

/**
 * Absolute server timestamp at which the chasing player's effective time
 * equals the leader's final time. Strictly past this timestamp (deadlineMs + 1),
 * the leader wins immediately.
 */
export function computeClassicChaseDeadlineMs(
  playStartMs: number,
  targetFinalTimeMs: number,
  chasingMistakeCount: number,
): number {
  return playStartMs + targetFinalTimeMs - totalPenaltyMs(chasingMistakeCount);
}

export interface RoundPlayerSnapshot {
  readonly userId: string;
  readonly status: CorePlayerStatus;
  readonly mistakeCount: number;
  readonly finishedAtMs: number | null;
  readonly finalTimeMs: number | null;
}

export type CoreRoundEndReason =
  | 'SOLVED_FIRST'
  | 'OPPONENT_HIT_MINE'
  | 'LOWER_FINAL_TIME'
  | 'OPPONENT_EXCEEDED_TIME'
  | 'FORFEIT'
  | 'DRAW';

export interface ClassicChaseSnapshot {
  readonly leaderUserId: string;
  readonly leaderFinalTimeMs: number;
  readonly chasingUserId: string;
  readonly deadlineMs: number;
  readonly chasingMistakeCount: number;
  readonly chasingPenaltyMs: number;
}

export interface RoundResolution {
  readonly resolved: boolean;
  readonly winnerUserId: string | null;
  readonly reason: CoreRoundEndReason | null;
  readonly chase: ClassicChaseSnapshot | null;
}

function getFinalTime(p: RoundPlayerSnapshot, fallbackElapsedMs: number): number {
  if (p.finalTimeMs !== null) return p.finalTimeMs;
  const elapsed = p.finishedAtMs ?? fallbackElapsedMs;
  return effectiveTimeMs(elapsed, p.mistakeCount);
}

/**
 * Pure authoritative round end-condition evaluator for both No-Guess and Classic.
 * Never calls Date.now() — caller provides explicit server nowMs.
 */
export function evaluateRoundResolution(
  mode: CoreGameMode,
  playStartMs: number,
  nowMs: number,
  playerA: RoundPlayerSnapshot,
  playerB: RoundPlayerSnapshot,
): RoundResolution {
  const unresolved: RoundResolution = { resolved: false, winnerUserId: null, reason: null, chase: null };

  // Forfeits resolve immediately in both modes.
  if (playerA.status === 'FORFEITED' && playerB.status === 'FORFEITED') {
    return { resolved: true, winnerUserId: null, reason: 'DRAW', chase: null };
  }
  if (playerA.status === 'FORFEITED') {
    return { resolved: true, winnerUserId: playerB.userId, reason: 'FORFEIT', chase: null };
  }
  if (playerB.status === 'FORFEITED') {
    return { resolved: true, winnerUserId: playerA.userId, reason: 'FORFEIT', chase: null };
  }

  if (mode === 'no_guess') {
    if (playerA.status === 'LOST_MINE' && playerB.status === 'LOST_MINE') {
      return { resolved: true, winnerUserId: null, reason: 'DRAW', chase: null };
    }
    if (playerA.status === 'LOST_MINE') {
      return { resolved: true, winnerUserId: playerB.userId, reason: 'OPPONENT_HIT_MINE', chase: null };
    }
    if (playerB.status === 'LOST_MINE') {
      return { resolved: true, winnerUserId: playerA.userId, reason: 'OPPONENT_HIT_MINE', chase: null };
    }
    if (playerA.status === 'FINISHED' && playerB.status === 'FINISHED') {
      const tA = playerA.finishedAtMs ?? 0;
      const tB = playerB.finishedAtMs ?? 0;
      if (tA < tB) return { resolved: true, winnerUserId: playerA.userId, reason: 'SOLVED_FIRST', chase: null };
      if (tB < tA) return { resolved: true, winnerUserId: playerB.userId, reason: 'SOLVED_FIRST', chase: null };
      return { resolved: true, winnerUserId: null, reason: 'DRAW', chase: null };
    }
    if (playerA.status === 'FINISHED') {
      return { resolved: true, winnerUserId: playerA.userId, reason: 'SOLVED_FIRST', chase: null };
    }
    if (playerB.status === 'FINISHED') {
      return { resolved: true, winnerUserId: playerB.userId, reason: 'SOLVED_FIRST', chase: null };
    }
    return unresolved;
  }

  // Classic mode: linear time penalty, match continues while trailing player's
  // (current elapsed time + current total penalty) <= leader's Final Time.
  const elapsedNowMs = Math.max(0, nowMs - playStartMs);

  if (playerA.status === 'FINISHED' && playerB.status === 'FINISHED') {
    const finalA = getFinalTime(playerA, elapsedNowMs);
    const finalB = getFinalTime(playerB, elapsedNowMs);
    if (finalA < finalB) {
      return { resolved: true, winnerUserId: playerA.userId, reason: 'LOWER_FINAL_TIME', chase: null };
    }
    if (finalB < finalA) {
      return { resolved: true, winnerUserId: playerB.userId, reason: 'LOWER_FINAL_TIME', chase: null };
    }
    return { resolved: true, winnerUserId: null, reason: 'DRAW', chase: null };
  }

  if (playerA.status === 'FINISHED' && playerB.status === 'PLAYING') {
    const finalA = getFinalTime(playerA, elapsedNowMs);
    const effB = effectiveTimeMs(elapsedNowMs, playerB.mistakeCount);
    if (effB > finalA) {
      return { resolved: true, winnerUserId: playerA.userId, reason: 'OPPONENT_EXCEEDED_TIME', chase: null };
    }
    return {
      resolved: false,
      winnerUserId: null,
      reason: null,
      chase: {
        leaderUserId: playerA.userId,
        leaderFinalTimeMs: finalA,
        chasingUserId: playerB.userId,
        deadlineMs: computeClassicChaseDeadlineMs(playStartMs, finalA, playerB.mistakeCount),
        chasingMistakeCount: playerB.mistakeCount,
        chasingPenaltyMs: totalPenaltyMs(playerB.mistakeCount),
      },
    };
  }

  if (playerB.status === 'FINISHED' && playerA.status === 'PLAYING') {
    const finalB = getFinalTime(playerB, elapsedNowMs);
    const effA = effectiveTimeMs(elapsedNowMs, playerA.mistakeCount);
    if (effA > finalB) {
      return { resolved: true, winnerUserId: playerB.userId, reason: 'OPPONENT_EXCEEDED_TIME', chase: null };
    }
    return {
      resolved: false,
      winnerUserId: null,
      reason: null,
      chase: {
        leaderUserId: playerB.userId,
        leaderFinalTimeMs: finalB,
        chasingUserId: playerA.userId,
        deadlineMs: computeClassicChaseDeadlineMs(playStartMs, finalB, playerA.mistakeCount),
        chasingMistakeCount: playerA.mistakeCount,
        chasingPenaltyMs: totalPenaltyMs(playerA.mistakeCount),
      },
    };
  }

  return unresolved;
}
