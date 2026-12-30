import { cellIndex, forEachNeighbor, isInBounds } from './board';
import type { ActionResult, CoreCellDelta, CoreGameMode, MineBoard, PlayerBoardState } from './types';

/**
 * Converts any active exploded mine cells (shown as red X during Classic lockout)
 * into permanent, non-interactive locked flags once lockout expires.
 */
export function convertExplodedMinesToLockedFlags(
  board: MineBoard,
  state: PlayerBoardState,
): CoreCellDelta[] {
  const deltas: CoreCellDelta[] = [];
  const { width, totalCells } = board;
  for (let idx = 0; idx < totalCells; idx++) {
    if (state.explodedMines[idx] === 1 && state.lockedFlags[idx] === 0) {
      state.explodedMines[idx] = 0;
      state.lockedFlags[idx] = 1;
      if (state.flagged[idx] === 1) {
        state.flagged[idx] = 0;
      } else {
        state.flagCount++;
      }
      state.lockedFlagCount++;
      deltas.push({ x: idx % width, y: Math.floor(idx / width), state: 'locked_flag' });
    }
  }
  return deltas;
}

/**
 * Iterative BFS flood-fill from a guaranteed-safe unrevealed cell.
 * Respects strict board boundaries (corners/edges) and skips revealed, flagged,
 * or exploded cells.
 */
export function floodFillSafeCell(
  board: MineBoard,
  state: PlayerBoardState,
  startX: number,
  startY: number,
  deltas: CoreCellDelta[],
): void {
  const startIdx = cellIndex(board.width, startX, startY);
  if (
    state.revealed[startIdx] === 1 ||
    state.flagged[startIdx] === 1 ||
    state.lockedFlags[startIdx] === 1 ||
    state.explodedMines[startIdx] === 1 ||
    board.mines[startIdx] === 1
  ) {
    return;
  }

  const queueX: number[] = [startX];
  const queueY: number[] = [startY];
  state.revealed[startIdx] = 1;
  state.revealedSafeCount++;
  const startVal = board.adjCounts[startIdx]!;
  deltas.push({ x: startX, y: startY, state: 'revealed', value: startVal });

  let head = 0;
  while (head < queueX.length) {
    const cx = queueX[head]!;
    const cy = queueY[head]!;
    head++;
    const cIdx = cellIndex(board.width, cx, cy);
    if (board.adjCounts[cIdx] !== 0) {
      continue;
    }
    forEachNeighbor(board.width, board.height, cx, cy, (nx, ny, nIdx) => {
      if (
        state.revealed[nIdx] === 1 ||
        state.flagged[nIdx] === 1 ||
        state.lockedFlags[nIdx] === 1 ||
        state.explodedMines[nIdx] === 1 ||
        board.mines[nIdx] === 1
      ) {
        return;
      }
      state.revealed[nIdx] = 1;
      state.revealedSafeCount++;
      const nVal = board.adjCounts[nIdx]!;
      deltas.push({ x: nx, y: ny, state: 'revealed', value: nVal });
      if (nVal === 0) {
        queueX.push(nx);
        queueY.push(ny);
      }
    });
  }
}

/**
 * Applies a frozen starting puzzle state (pre-revealed safe cells and pre-flagged mines)
 * directly onto a PlayerBoardState without counting setup tiles as user clicks.
 */
export function applyInitialPuzzleState(
  board: MineBoard,
  state: PlayerBoardState,
  initialRevealed: readonly number[],
  initialFlagged: readonly number[],
): void {
  const { totalCells } = board;
  for (const idx of initialRevealed) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= totalCells) continue;
    if (board.mines[idx] === 0 && state.revealed[idx] === 0) {
      state.revealed[idx] = 1;
      state.revealedSafeCount++;
    }
  }
  for (const idx of initialFlagged) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= totalCells) continue;
    if (state.revealed[idx] === 0 && state.flagged[idx] === 0) {
      state.flagged[idx] = 1;
      state.flagCount++;
    }
  }
}

export interface RevealOptions {
  readonly isAutoStart?: boolean;
}

export function applyReveal(
  board: MineBoard,
  state: PlayerBoardState,
  x: number,
  y: number,
  mode: CoreGameMode,
  elapsedMs: number,
  options?: RevealOptions,
): ActionResult {
  const isAutoStart = options?.isAutoStart === true;
  if (state.status !== 'PLAYING') {
    return { changed: false, deltas: [], hitMine: false, reason: 'NOT_PLAYING' };
  }
  if (!isInBounds(board.width, board.height, x, y)) {
    return { changed: false, deltas: [], hitMine: false, reason: 'OUT_OF_BOUNDS' };
  }

  const idx = cellIndex(board.width, x, y);
  if (state.revealed[idx] === 1) {
    if (!isAutoStart) state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'ALREADY_REVEALED' };
  }
  if (state.flagged[idx] === 1) {
    if (!isAutoStart) state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'FLAGGED' };
  }
  if (state.lockedFlags[idx] === 1) {
    if (!isAutoStart) state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'LOCKED_FLAG' };
  }
  if (state.explodedMines[idx] === 1) {
    if (!isAutoStart) state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'ALREADY_EXPLODED' };
  }

  if (!isAutoStart) {
    state.clicks.left++;
  }

  const safeElapsed = Math.max(0, elapsedMs);
  const deltas: CoreCellDelta[] = [];

  if (board.mines[idx] === 1) {
    state.explodedMines[idx] = 1;
    deltas.push({ x, y, state: 'mine_hit' });
    if (mode === 'no_guess') {
      state.status = 'LOST_MINE';
      state.finishedAtMs = safeElapsed;
      state.finalTimeMs = null;
    } else {
      state.mistakeCount++;
    }
    return { changed: true, deltas, hitMine: true };
  }

  floodFillSafeCell(board, state, x, y, deltas);

  // No-Flag support: revealing all safe cells wins regardless of flag count.
  if (state.revealedSafeCount === board.totalSafeCells) {
    state.status = 'FINISHED';
    state.finishedAtMs = safeElapsed;
    state.finalTimeMs = safeElapsed;
  }

  return { changed: deltas.length > 0, deltas, hitMine: false };
}

export function applyFlag(
  board: MineBoard,
  state: PlayerBoardState,
  x: number,
  y: number,
  flagged: boolean,
): ActionResult {
  if (state.status !== 'PLAYING') {
    return { changed: false, deltas: [], hitMine: false, reason: 'NOT_PLAYING' };
  }
  if (!isInBounds(board.width, board.height, x, y)) {
    return { changed: false, deltas: [], hitMine: false, reason: 'OUT_OF_BOUNDS' };
  }

  const idx = cellIndex(board.width, x, y);
  if (state.revealed[idx] === 1) {
    return { changed: false, deltas: [], hitMine: false, reason: 'ALREADY_REVEALED' };
  }
  if (state.lockedFlags[idx] === 1) {
    return { changed: false, deltas: [], hitMine: false, reason: 'LOCKED_FLAG' };
  }
  if (state.explodedMines[idx] === 1) {
    return { changed: false, deltas: [], hitMine: false, reason: 'ALREADY_EXPLODED' };
  }

  const currentlyFlagged = state.flagged[idx] === 1;
  if (currentlyFlagged === flagged) {
    return { changed: false, deltas: [], hitMine: false, reason: 'NO_CHANGE' };
  }

  state.flagged[idx] = flagged ? 1 : 0;
  state.flagCount += flagged ? 1 : -1;
  state.clicks.right++;

  return {
    changed: true,
    deltas: [{ x, y, state: flagged ? 'flagged' : 'unflagged' }],
    hitMine: false,
  };
}
