import { cellIndex, generateClassicBoard, getMineIndices } from './board';
import { calculate3BV } from './metrics';
import { deriveSubSeed, hashSeed } from './prng';
import { solveNoGuess } from './solver';
import type { CoreBoardConfig, CorePoint, MineBoard } from './types';

export const DAILY_BOARD_CONFIG: CoreBoardConfig = Object.freeze({
  width: 16,
  height: 16,
  mines: 40,
});

export const DEFAULT_DAILY_SALT = 'mineduel-daily-v1';

const UTC_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function getUtcDateString(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isValidUtcDateString(dateStr: string): boolean {
  const match = UTC_DATE_RE.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const ms = Date.UTC(year, month - 1, day);
  return getUtcDateString(ms) === dateStr;
}

export function getPreviousUtcDateString(dateStr: string): string {
  const match = UTC_DATE_RE.exec(dateStr);
  if (!match) {
    throw new RangeError(`Invalid UTC date string: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const prevMs = Date.UTC(year, month - 1, day - 1);
  return getUtcDateString(prevMs);
}

export function getNextUtcResetMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

export function deriveDailySeed(dateStr: string, salt = DEFAULT_DAILY_SALT): string {
  const [h1, h2, h3, h4] = hashSeed(`${dateStr}:${salt}`);
  return [h1, h2, h3, h4].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

export function has3x3MineCluster(board: MineBoard): boolean {
  const { width, height, mines } = board;
  if (width < 3 || height < 3) return false;
  for (let y = 0; y <= height - 3; y++) {
    for (let x = 0; x <= width - 3; x++) {
      let allMines = true;
      for (let dy = 0; dy < 3 && allMines; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          if (mines[cellIndex(width, x + dx, y + dy)] !== 1) {
            allMines = false;
            break;
          }
        }
      }
      if (allMines) return true;
    }
  }
  return false;
}

export interface DailyBoardResult {
  readonly date: string;
  readonly board: MineBoard;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: CorePoint;
  readonly threeBv: number;
  readonly attempts: number;
  readonly solvable: boolean;
}

/**
 * Generates a deterministic daily No-Guess board from the UTC date string and salt.
 * Uses strictly deterministic attempt counts and solver node limits (no wall-clock timeout)
 * so every CPU and runtime produces the exact same mine layout.
 */
export function generateDailyBoard(
  dateStr: string,
  salt = DEFAULT_DAILY_SALT,
  maxAttempts = 500,
): DailyBoardResult {
  const baseSeed = deriveDailySeed(dateStr, salt);
  let fallbackClusterFree: MineBoard | null = null;
  let fallbackAny: MineBoard | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const attemptSeed = deriveSubSeed(baseSeed, attempt);
    const candidate = generateClassicBoard(DAILY_BOARD_CONFIG, attemptSeed);
    if (!fallbackAny) fallbackAny = candidate;
    if (has3x3MineCluster(candidate)) continue;
    if (!fallbackClusterFree) fallbackClusterFree = candidate;

    const solved = solveNoGuess(candidate, candidate.startCell.x, candidate.startCell.y, {
      maxTankVars: 22,
      maxNodesPerComponent: 4096,
    });
    if (solved.solvable) {
      return {
        date: dateStr,
        board: candidate,
        seed: candidate.seed,
        mines: getMineIndices(candidate),
        startCell: { ...candidate.startCell },
        threeBv: calculate3BV(candidate),
        attempts: attempt + 1,
        solvable: true,
      };
    }
  }

  const chosen = fallbackClusterFree ?? fallbackAny ?? generateClassicBoard(DAILY_BOARD_CONFIG, baseSeed);
  return {
    date: dateStr,
    board: chosen,
    seed: chosen.seed,
    mines: getMineIndices(chosen),
    startCell: { ...chosen.startCell },
    threeBv: calculate3BV(chosen),
    attempts: maxAttempts,
    solvable: false,
  };
}

export interface DailyStreakIncrementResult {
  readonly current: number;
  readonly max: number;
  readonly lastDate: string;
  readonly changed: boolean;
}

export function applyDailyStreakIncrement(
  current: number,
  max: number,
  lastDate: string | null,
  todayUtc: string,
): DailyStreakIncrementResult {
  if (lastDate === todayUtc) {
    return { current, max, lastDate: todayUtc, changed: false };
  }
  const prevUtc = getPreviousUtcDateString(todayUtc);
  const nextCurrent = lastDate === prevUtc ? current + 1 : 1;
  const nextMax = Math.max(max, nextCurrent);
  return {
    current: nextCurrent,
    max: nextMax,
    lastDate: todayUtc,
    changed: true,
  };
}

export function resolveEffectiveDailyStreak(
  current: number,
  lastDate: string | null,
  todayUtc: string,
): number {
  if (!lastDate || current <= 0) return 0;
  if (lastDate === todayUtc) return current;
  if (lastDate === getPreviousUtcDateString(todayUtc)) return current;
  return 0;
}
