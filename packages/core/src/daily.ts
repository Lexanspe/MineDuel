import { cellIndex, createInitialPlayerState, generateClassicBoard, getMineIndices } from './board';
import { applyReveal } from './floodFill';
import { calculate3BV, calculatePuzzle3BV } from './metrics';
import { deriveSubSeed, hashSeed } from './prng';
import { analyzePuzzleState, collectPuzzleCandidatesFromBoard, solveNoGuess } from './solver';
import type {
  CoreBoardConfig,
  CorePoint,
  DailyPuzzleFocusRegion,
  DailyPuzzleTechnique,
  MineBoard,
} from './types';

export const DAILY_BOARD_CONFIG: CoreBoardConfig = Object.freeze({
  width: 16,
  height: 16,
  mines: 40,
});

export const DAILY_PUZZLE_GENERATOR_VERSION = 2;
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

export interface DailyPuzzleSnapshot {
  readonly date: string;
  readonly version: number;
  readonly boardConfig: CoreBoardConfig;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: CorePoint;
  readonly initialRevealed: readonly number[];
  readonly initialFlagged: readonly number[];
  readonly remainingMines: number;
  readonly remainingCells: number;
  readonly remainingSafeCells: number;
  readonly threeBv: number;
  readonly focusRegion: DailyPuzzleFocusRegion;
  readonly technique: DailyPuzzleTechnique;
  readonly generatedAtMs: number;
}

export interface GenerateDailyPuzzleOptions {
  readonly seed?: string;
  readonly maxAttempts?: number;
  readonly nowMs?: number;
}

export function computePuzzleFocusRegion(
  width: number,
  height: number,
  initialRevealed: readonly number[],
  initialFlagged: readonly number[],
): DailyPuzzleFocusRegion {
  const known = new Uint8Array(width * height);
  for (const idx of initialRevealed) {
    if (idx >= 0 && idx < known.length) known[idx] = 1;
  }
  for (const idx of initialFlagged) {
    if (idx >= 0 && idx < known.length) known[idx] = 1;
  }
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (known[y * width + x] === 1) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) {
    return { minX: 0, minY: 0, maxX: Math.max(0, width - 1), maxY: Math.max(0, height - 1) };
  }
  return {
    minX: Math.max(0, minX - 1),
    minY: Math.max(0, minY - 1),
    maxX: Math.min(width - 1, maxX + 1),
    maxY: Math.min(height - 1, maxY + 1),
  };
}

function scorePuzzleCandidate(
  openingTechnique: DailyPuzzleTechnique,
  usedMinecount: boolean,
  remainingMines: number,
  remainingSafeCells: number,
  deductionSteps: number,
  focusRegion: DailyPuzzleFocusRegion,
): number {
  let score = 0;
  if (openingTechnique === 'minecount') score += 100;
  else if (openingTechnique === 'tank') score += 65;
  else score += 35;

  if (usedMinecount) score += 40;
  if (remainingMines >= 3 && remainingMines <= 5) score += 25;
  else if (remainingMines === 2 || remainingMines === 6) score += 12;

  if (remainingSafeCells >= 3 && remainingSafeCells <= 16) score += 20;
  if (deductionSteps >= 3) score += 25;
  else if (deductionSteps >= 2) score += 15;

  const rw = focusRegion.maxX - focusRegion.minX + 1;
  const rh = focusRegion.maxY - focusRegion.minY + 1;
  if (rw <= 8 && rh <= 8) score += 15;
  else if (rw <= 10 && rh <= 10) score += 8;

  return score;
}

/**
 * Generates a solver-verified midgame/endgame Minesweeper puzzle snapshot to be stored
 * in the database keyed by UTC date (`YYYY-MM-DD`). `dateStr` is stored as metadata only
 * and is never used as a generation seed when `options.seed` is supplied.
 */
export function generateDailyPuzzle(
  dateStr: string,
  options: GenerateDailyPuzzleOptions = {},
): DailyPuzzleSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const baseSeed =
    options.seed ??
    `${nowMs.toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  const maxAttempts = options.maxAttempts ?? 160;
  const cfg = DAILY_BOARD_CONFIG;

  let best: { snapshot: DailyPuzzleSnapshot; score: number } | null = null;
  let fallbackBoard: MineBoard | null = null;

  const runSearchPass = (
    attempts: number,
    seedTag: string,
    bounds: {
      minRemainingMines: number;
      maxRemainingMines: number;
      minRemainingSafe: number;
      minRemainingUnknown: number;
      maxRemainingUnknown: number;
    },
    earlyExitScore: number,
  ): void => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const candidate = generateClassicBoard(cfg, deriveSubSeed(baseSeed, `${seedTag}:${attempt}`));
      if (has3x3MineCluster(candidate)) continue;
      if (!fallbackBoard) fallbackBoard = candidate;

      const checkpoints = collectPuzzleCandidatesFromBoard(candidate, {
        maxTankVars: 20,
        maxNodesPerComponent: 4096,
        ...bounds,
      });
      if (checkpoints.length === 0) continue;

      for (const cp of checkpoints) {
        const analysis = analyzePuzzleState(candidate, cp.initialRevealed, cp.initialFlagged, {
          maxTankVars: 20,
          maxNodesPerComponent: 4096,
        });
        if (
          !analysis.solvable ||
          analysis.openingHasTier1 ||
          analysis.openingTechnique === 'none' ||
          analysis.openingTechnique === 'tier1'
        ) {
          continue;
        }
        const focusRegion = computePuzzleFocusRegion(
          cfg.width,
          cfg.height,
          cp.initialRevealed,
          cp.initialFlagged,
        );
        const score = scorePuzzleCandidate(
          analysis.openingTechnique,
          analysis.usedMinecount,
          analysis.remainingMines,
          analysis.remainingSafeCells,
          analysis.deductionSteps,
          focusRegion,
        );
        if (!best || score > best.score) {
          best = {
            score,
            snapshot: {
              date: dateStr,
              version: DAILY_PUZZLE_GENERATOR_VERSION,
              boardConfig: { ...cfg },
              seed: candidate.seed,
              mines: getMineIndices(candidate),
              startCell: { ...candidate.startCell },
              initialRevealed: [...cp.initialRevealed],
              initialFlagged: [...cp.initialFlagged],
              remainingMines: analysis.remainingMines,
              remainingCells: analysis.remainingUnknown,
              remainingSafeCells: analysis.remainingSafeCells,
              threeBv: calculatePuzzle3BV(candidate, cp.initialRevealed),
              focusRegion,
              technique: analysis.openingTechnique,
              generatedAtMs: nowMs,
            },
          };
        }
      }

      if (best && attempt >= 12 && best.score >= earlyExitScore) {
        return;
      }
    }
  };

  runSearchPass(
    maxAttempts,
    'p1',
    {
      minRemainingMines: 2,
      maxRemainingMines: 6,
      minRemainingSafe: 2,
      minRemainingUnknown: 5,
      maxRemainingUnknown: 28,
    },
    165,
  );

  if (!best) {
    runSearchPass(
      40,
      'p2',
      {
        minRemainingMines: 2,
        maxRemainingMines: 9,
        minRemainingSafe: 2,
        minRemainingUnknown: 5,
        maxRemainingUnknown: 45,
      },
      120,
    );
  }

  if (best !== null) {
    return (best as { snapshot: DailyPuzzleSnapshot; score: number }).snapshot;
  }

  // Last-resort safe fallback: verified No-Guess opening board so callers never crash.
  let chosen = fallbackBoard ?? generateClassicBoard(cfg, deriveSubSeed(baseSeed, 'fb'));
  for (let i = 0; i < 60; i++) {
    const candidate = generateClassicBoard(cfg, deriveSubSeed(baseSeed, `fb:${i}`));
    if (has3x3MineCluster(candidate)) continue;
    const solved = solveNoGuess(candidate, candidate.startCell.x, candidate.startCell.y, {
      maxTankVars: 20,
      maxNodesPerComponent: 4096,
    });
    if (solved.solvable) {
      chosen = candidate;
      break;
    }
  }
  const initState = createInitialPlayerState(chosen);
  applyReveal(chosen, initState, chosen.startCell.x, chosen.startCell.y, 'no_guess', 0, {
    isAutoStart: true,
  });
  const initialRevealed: number[] = [];
  for (let i = 0; i < chosen.totalCells; i++) {
    if (initState.revealed[i] === 1) initialRevealed.push(i);
  }
  const focusRegion = computePuzzleFocusRegion(cfg.width, cfg.height, initialRevealed, []);
  return {
    date: dateStr,
    version: DAILY_PUZZLE_GENERATOR_VERSION,
    boardConfig: { ...cfg },
    seed: chosen.seed,
    mines: getMineIndices(chosen),
    startCell: { ...chosen.startCell },
    initialRevealed,
    initialFlagged: [],
    remainingMines: chosen.mineCount,
    remainingCells: chosen.totalCells - initialRevealed.length,
    remainingSafeCells: chosen.totalSafeCells - initialRevealed.length,
    threeBv: calculatePuzzle3BV(chosen, initialRevealed),
    focusRegion,
    technique: 'subset',
    generatedAtMs: nowMs,
  };
}

export const DAILY_ARCHIVE_MIN_DATE = '2026-12-30';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export interface CalendarMonthDescriptor {
  readonly year: number;
  readonly month: number; // 1..12
  readonly key: string; // 'YYYY-MM'
  readonly label: string; // e.g. 'December 2026'
  readonly firstWeekday: number; // 0 (Sun) .. 6 (Sat)
  readonly daysInMonth: number;
  readonly dates: readonly string[]; // ['YYYY-MM-01', ...]
}

export function buildUtcCalendarMonths(
  todayUtc: string,
  monthCount: number,
  minDate = DAILY_ARCHIVE_MIN_DATE,
): CalendarMonthDescriptor[] {
  const todayMatch = UTC_DATE_RE.exec(todayUtc);
  const minMatch = UTC_DATE_RE.exec(minDate);
  if (!todayMatch || monthCount <= 0) return [];

  let year = Number(todayMatch[1]);
  let month = Number(todayMatch[2]);
  const minYear = minMatch ? Number(minMatch[1]) : 1970;
  const minMonth = minMatch ? Number(minMatch[2]) : 1;

  const result: CalendarMonthDescriptor[] = [];
  for (let i = 0; i < monthCount; i++) {
    if (year < minYear || (year === minYear && month < minMonth)) {
      break;
    }
    const mm = String(month).padStart(2, '0');
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const dates: string[] = [];
    for (let day = 1; day <= daysInMonth; day++) {
      dates.push(`${year}-${mm}-${String(day).padStart(2, '0')}`);
    }
    result.push({
      year,
      month,
      key: `${year}-${mm}`,
      label: `${MONTH_NAMES[month - 1]} ${year}`,
      firstWeekday,
      daysInMonth,
      dates,
    });
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
  }
  return result;
}

export function formatUtcDateReadable(dateStr: string): string {
  if (!isValidUtcDateString(dateStr)) return dateStr;
  const match = UTC_DATE_RE.exec(dateStr);
  if (!match) return dateStr;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return `${SHORT_MONTH_NAMES[month - 1]} ${day}, ${year}`;
}
