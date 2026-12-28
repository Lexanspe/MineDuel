import { createPrng, type Prng } from './prng';
import type { CoreBoardConfig, CorePoint, MineBoard, PlayerBoardState } from './types';

export function validateBoardConfig(width: number, height: number, mines: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || !Number.isInteger(mines)) {
    throw new RangeError('Board width, height, and mines must be integers');
  }
  if (width < 3 || height < 3) {
    throw new RangeError('Board dimensions must be at least 3x3');
  }
  const maxMines = width * height - 9;
  if (mines < 1 || mines > maxMines) {
    throw new RangeError(`Mines must be between 1 and ${maxMines} for a ${width}x${height} board`);
  }
}

export function isInBounds(width: number, height: number, x: number, y: number): boolean {
  return x >= 0 && x < width && y >= 0 && y < height;
}

export function cellIndex(width: number, x: number, y: number): number {
  return y * width + x;
}

export function indexToPoint(width: number, idx: number): CorePoint {
  return { x: idx % width, y: Math.floor(idx / width) };
}

export function forEachNeighbor(
  width: number,
  height: number,
  x: number,
  y: number,
  fn: (nx: number, ny: number, nIdx: number) => void,
): void {
  const minX = Math.max(0, x - 1);
  const maxX = Math.min(width - 1, x + 1);
  const minY = Math.max(0, y - 1);
  const maxY = Math.min(height - 1, y + 1);
  for (let ny = minY; ny <= maxY; ny++) {
    const rowOffset = ny * width;
    for (let nx = minX; nx <= maxX; nx++) {
      if (nx === x && ny === y) continue;
      fn(nx, ny, rowOffset + nx);
    }
  }
}

export function computeAdjCounts(width: number, height: number, mines: Uint8Array): Uint8Array {
  const total = width * height;
  const adj = new Uint8Array(total);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mines[idx] === 1) {
        adj[idx] = 9;
        continue;
      }
      let count = 0;
      forEachNeighbor(width, height, x, y, (_nx, _ny, nIdx) => {
        if (mines[nIdx] === 1) count++;
      });
      adj[idx] = count;
    }
  }
  return adj;
}

/**
 * Always picks an interior cell so the 3x3 area around it strictly contains
 * 9 distinct in-bounds safe cells.
 */
export function pickStartCell(width: number, height: number, rng: Prng): CorePoint {
  if (width < 3 || height < 3) {
    throw new RangeError('Board must be at least 3x3 to pick an interior start cell');
  }
  const x = 1 + rng.nextInt(width - 2);
  const y = 1 + rng.nextInt(height - 2);
  return { x, y };
}

export function generateClassicBoard(
  config: CoreBoardConfig,
  seed: string,
  explicitStart?: CorePoint,
): MineBoard {
  const { width, height, mines: mineCount } = config;
  validateBoardConfig(width, height, mineCount);

  const rng = createPrng(seed);
  const startCell = explicitStart ? { x: explicitStart.x, y: explicitStart.y } : pickStartCell(width, height, rng);
  if (!isInBounds(width, height, startCell.x, startCell.y)) {
    throw new RangeError(`Start cell (${startCell.x}, ${startCell.y}) is out of bounds`);
  }

  const totalCells = width * height;
  const excluded = new Uint8Array(totalCells);
  excluded[cellIndex(width, startCell.x, startCell.y)] = 1;
  forEachNeighbor(width, height, startCell.x, startCell.y, (_nx, _ny, nIdx) => {
    excluded[nIdx] = 1;
  });

  const candidates: number[] = [];
  for (let i = 0; i < totalCells; i++) {
    if (excluded[i] === 0) candidates.push(i);
  }
  if (mineCount > candidates.length) {
    throw new RangeError(`Cannot place ${mineCount} mines with ${candidates.length} candidate cells`);
  }

  rng.shuffle(candidates);
  const mines = new Uint8Array(totalCells);
  for (let i = 0; i < mineCount; i++) {
    mines[candidates[i]!] = 1;
  }

  const adjCounts = computeAdjCounts(width, height, mines);
  return {
    width,
    height,
    mineCount,
    totalCells,
    totalSafeCells: totalCells - mineCount,
    seed,
    startCell,
    mines,
    adjCounts,
  };
}

export function buildBoardFromMines(
  config: CoreBoardConfig,
  seed: string,
  mineIndices: readonly number[],
  startCell: CorePoint,
): MineBoard {
  const { width, height } = config;
  const totalCells = width * height;
  const mines = new Uint8Array(totalCells);
  let actualMines = 0;
  for (const idx of mineIndices) {
    if (idx < 0 || idx >= totalCells) {
      throw new RangeError(`Mine index ${idx} out of bounds for ${width}x${height}`);
    }
    if (mines[idx] === 0) {
      mines[idx] = 1;
      actualMines++;
    }
  }
  const adjCounts = computeAdjCounts(width, height, mines);
  return {
    width,
    height,
    mineCount: actualMines,
    totalCells,
    totalSafeCells: totalCells - actualMines,
    seed,
    startCell: { x: startCell.x, y: startCell.y },
    mines,
    adjCounts,
  };
}

export function getMineIndices(board: MineBoard): number[] {
  const result: number[] = [];
  for (let i = 0; i < board.totalCells; i++) {
    if (board.mines[i] === 1) result.push(i);
  }
  return result;
}

export function createInitialPlayerState(board: MineBoard): PlayerBoardState {
  return {
    revealed: new Uint8Array(board.totalCells),
    flagged: new Uint8Array(board.totalCells),
    lockedFlags: new Uint8Array(board.totalCells),
    explodedMines: new Uint8Array(board.totalCells),
    revealedSafeCount: 0,
    flagCount: 0,
    lockedFlagCount: 0,
    mistakeCount: 0,
    penaltyMs: 0,
    clicks: {
      left: 0,
      right: 0,
      chord: 0,
      wasted: 0,
    },
    status: 'PLAYING',
    finishedAtMs: null,
    finalTimeMs: null,
  };
}
