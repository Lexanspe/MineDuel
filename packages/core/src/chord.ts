import { cellIndex, forEachNeighbor, isInBounds } from './board';
import { floodFillSafeCell } from './floodFill';
import { penaltyForMistakeMs } from './penalty';
import type { ActionResult, CoreCellDelta, CoreGameMode, CorePoint, MineBoard, PlayerBoardState } from './types';

/**
 * Chording around a revealed numbered cell.
 * - Counts both player flags and already-exploded mines (in Classic mode) toward the required number.
 * - Always processes mine targets FIRST so No-Guess ends in immediate loss and Classic
 *   applies exact linear penalties BEFORE checking whether the board is finished.
 */
export function applyChord(
  board: MineBoard,
  state: PlayerBoardState,
  x: number,
  y: number,
  mode: CoreGameMode,
  elapsedMs: number,
): ActionResult {
  if (state.status !== 'PLAYING') {
    return { changed: false, deltas: [], hitMine: false, reason: 'NOT_PLAYING' };
  }
  if (!isInBounds(board.width, board.height, x, y)) {
    return { changed: false, deltas: [], hitMine: false, reason: 'OUT_OF_BOUNDS' };
  }

  const idx = cellIndex(board.width, x, y);
  if (state.revealed[idx] !== 1) {
    state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'NOT_REVEALED' };
  }

  const required = board.adjCounts[idx]!;
  if (required <= 0) {
    state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'ZERO_CELL' };
  }

  let markedCount = 0;
  const mineTargets: CorePoint[] = [];
  const safeTargets: CorePoint[] = [];

  forEachNeighbor(board.width, board.height, x, y, (nx, ny, nIdx) => {
    if (state.flagged[nIdx] === 1 || state.explodedMines[nIdx] === 1) {
      markedCount++;
      return;
    }
    if (state.revealed[nIdx] === 1) {
      return;
    }
    if (board.mines[nIdx] === 1) {
      mineTargets.push({ x: nx, y: ny });
    } else {
      safeTargets.push({ x: nx, y: ny });
    }
  });

  if (markedCount !== required) {
    state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'FLAG_COUNT_MISMATCH' };
  }

  if (mineTargets.length === 0 && safeTargets.length === 0) {
    state.clicks.wasted++;
    return { changed: false, deltas: [], hitMine: false, reason: 'NO_TARGETS' };
  }

  state.clicks.chord++;
  const safeElapsed = Math.max(0, elapsedMs);
  const deltas: CoreCellDelta[] = [];
  let hitMine = false;

  // Process all mine targets first.
  if (mineTargets.length > 0) {
    hitMine = true;
    if (mode === 'no_guess') {
      for (const t of mineTargets) {
        const tIdx = cellIndex(board.width, t.x, t.y);
        if (state.explodedMines[tIdx] === 0) {
          state.explodedMines[tIdx] = 1;
          deltas.push({ x: t.x, y: t.y, state: 'mine_hit' });
        }
      }
      state.status = 'LOST_MINE';
      state.finishedAtMs = safeElapsed;
      state.finalTimeMs = null;
      return { changed: true, deltas, hitMine: true };
    }

    // Classic mode: apply linear time penalty for each newly hit mine.
    for (const t of mineTargets) {
      const tIdx = cellIndex(board.width, t.x, t.y);
      if (state.explodedMines[tIdx] === 0) {
        state.explodedMines[tIdx] = 1;
        state.mistakeCount++;
        state.penaltyMs += penaltyForMistakeMs(state.mistakeCount);
        deltas.push({ x: t.x, y: t.y, state: 'mine_hit' });
      }
    }
  }

  // Reveal all safe target cells (with flood-fill on zeros).
  for (const t of safeTargets) {
    floodFillSafeCell(board, state, t.x, t.y, deltas);
  }

  // Check completion AFTER penalties have been applied.
  if (state.revealedSafeCount === board.totalSafeCells) {
    state.status = 'FINISHED';
    state.finishedAtMs = safeElapsed;
    state.finalTimeMs = safeElapsed + state.penaltyMs;
  }

  return { changed: deltas.length > 0, deltas, hitMine };
}
