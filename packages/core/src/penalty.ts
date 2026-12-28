import type { CoreGameMode, CorePlayerStatus } from './types';

export const CLASSIC_PENALTY_STEP_MS = 5000;
export const CLASSIC_LOCKOUT_BASE_MS = 3000;
export const CLASSIC_LOCKOUT_MAX_MS = 12000;

/**
 * Escalating real-time board lockout duration on the n-th mistake (1-indexed):
 * 3s, 6s, 9s, 12s, 12s, ... (capped at 12s).
 */
export function lockoutDurationForMistakeMs(mistakeNumber: number): number {
  if (!Number.isInteger(mistakeNumber) || mistakeNumber <= 0) {
    return 0;
  }
  return Math.min(CLASSIC_LOCKOUT_MAX_MS, CLASSIC_LOCKOUT_BASE_MS * mistakeNumber);
}

/**
 * Legacy helper retained for API compatibility; Classic now uses real-time lockouts.
 */
export function penaltyForMistakeMs(n: number): number {
  if (!Number.isInteger(n) || n <= 0) {
    return 0;
  }
  return CLASSIC_PENALTY_STEP_MS * n;
}

/**
 * Legacy helper retained for API compatibility; Classic now uses real-time lockouts.
 */
export function totalPenaltyMs(k: number): number {
  if (!Number.isInteger(k) || k <= 0) {
    return 0;
  }
  return (CLASSIC_PENALTY_STEP_MS * k * (k + 1)) / 2;
}

export function effectiveTimeMs(elapsedMs: number, _mistakeCount?: number): number {
  return Math.max(0, elapsedMs);
}

/**
 * Legacy helper retained for API compatibility.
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

/**
 * Pure authoritative round end-condition evaluator for both No-Guess and Classic.
 * Classic now uses real-time board lockouts on mine hits, so finishing first wins
 * immediately with no hidden penalty debt or chase timer.
 * Never calls Date.now() — caller provides explicit server nowMs.
 */
export function evaluateRoundResolution(
  mode: CoreGameMode,
  _playStartMs: number,
  _nowMs: number,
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
