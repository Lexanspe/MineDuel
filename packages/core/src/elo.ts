import type { EloResult } from './types';

export const DEFAULT_INITIAL_ELO = 1200;
export const DEFAULT_ELO_K_FACTOR = 32;
export const DEFAULT_MIN_ELO = 100;

/**
 * Standard Elo update. scoreA: 1 = A win, 0.5 = draw, 0 = B win.
 */
export function calculateElo(
  ratingA: number,
  ratingB: number,
  scoreA: 0 | 0.5 | 1,
  kFactor = DEFAULT_ELO_K_FACTOR,
  minElo = DEFAULT_MIN_ELO,
): EloResult {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  const expectedB = 1 - expectedA;
  const scoreB = 1 - scoreA;

  const newRatingA = Math.max(minElo, Math.round(ratingA + kFactor * (scoreA - expectedA)));
  const newRatingB = Math.max(minElo, Math.round(ratingB + kFactor * (scoreB - expectedB)));

  return {
    newRatingA,
    newRatingB,
    deltaA: newRatingA - ratingA,
    deltaB: newRatingB - ratingB,
  };
}
