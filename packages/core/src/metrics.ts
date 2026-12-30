import { forEachNeighbor, indexToPoint } from './board';
import type { CoreClickCounts, CorePlayerRoundStats, MineBoard } from './types';

/**
 * Exact standard Minesweeper 3BV (Bechtel's Board Benchmark Value):
 *   3BV = (number of 8-connected components of '0' cells)
 *       + (number of safe numbered cells not adjacent to any '0' cell)
 */
export function calculate3BV(board: MineBoard): number {
  const { width, height, totalCells, mines, adjCounts } = board;
  const visited = new Uint8Array(totalCells);
  let threeBv = 0;

  // Step 1: Count 8-connected openings (components of zero cells).
  for (let i = 0; i < totalCells; i++) {
    if (mines[i] === 1 || adjCounts[i] !== 0 || visited[i] === 1) continue;
    threeBv++;
    const queue: number[] = [i];
    visited[i] = 1;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      const pt = indexToPoint(width, cur);
      forEachNeighbor(width, height, pt.x, pt.y, (_nx, _ny, nIdx) => {
        if (visited[nIdx] === 1 || mines[nIdx] === 1) return;
        visited[nIdx] = 1;
        if (adjCounts[nIdx] === 0) queue.push(nIdx);
      });
    }
  }

  // Step 2: Count isolated numbered safe cells (not bordering any zero cell).
  for (let i = 0; i < totalCells; i++) {
    if (mines[i] === 1 || visited[i] === 1) continue;
    threeBv++;
  }

  return threeBv;
}

/**
 * Counts the 3BV portion already solved in a player's revealed mask:
 *   - each 8-connected '0' opening with at least one revealed '0' cell
 *   - each isolated safe numbered cell (not bordering any '0' cell) that is revealed
 */
export function calculateSolved3BV(board: MineBoard, revealed: Uint8Array): number {
  const { width, height, totalCells, mines, adjCounts } = board;
  const visited = new Uint8Array(totalCells);
  let solved = 0;

  for (let i = 0; i < totalCells; i++) {
    if (mines[i] === 1 || adjCounts[i] !== 0 || visited[i] === 1) continue;
    let anyZeroRevealed = revealed[i] === 1;
    const queue: number[] = [i];
    visited[i] = 1;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      const pt = indexToPoint(width, cur);
      forEachNeighbor(width, height, pt.x, pt.y, (_nx, _ny, nIdx) => {
        if (visited[nIdx] === 1 || mines[nIdx] === 1) return;
        visited[nIdx] = 1;
        if (adjCounts[nIdx] === 0) {
          if (revealed[nIdx] === 1) anyZeroRevealed = true;
          queue.push(nIdx);
        }
      });
    }
    if (anyZeroRevealed) solved++;
  }

  for (let i = 0; i < totalCells; i++) {
    if (mines[i] === 1 || visited[i] === 1) continue;
    if (revealed[i] === 1) solved++;
  }

  return solved;
}

/**
 * Remaining unsolved 3BV for a partially revealed puzzle snapshot (minimum 1).
 */
export function calculatePuzzle3BV(
  board: MineBoard,
  initialRevealed: readonly number[],
): number {
  const mask = new Uint8Array(board.totalCells);
  for (const idx of initialRevealed) {
    if (Number.isInteger(idx) && idx >= 0 && idx < board.totalCells) {
      mask[idx] = 1;
    }
  }
  return Math.max(1, calculate3BV(board) - calculateSolved3BV(board, mask));
}

export function calculatePlayerMetrics(
  threeBv: number,
  elapsedMs: number,
  penaltyMs: number,
  clicks: CoreClickCounts,
  computeMetrics: boolean,
): CorePlayerRoundStats {
  const effectiveElapsedSec = Math.max(elapsedMs, 1) / 1000;
  const totalClicks = clicks.left + clicks.right + clicks.chord + clicks.wasted;
  const threeBvPerSec = computeMetrics ? Number((threeBv / effectiveElapsedSec).toFixed(3)) : 0;
  const efficiency =
    computeMetrics && totalClicks > 0 ? Number(((threeBv / totalClicks) * 100).toFixed(2)) : 0;

  return {
    threeBv,
    threeBvPerSec,
    efficiency,
    finalTimeMs: computeMetrics ? Math.max(0, elapsedMs) + Math.max(0, penaltyMs) : null,
  };
}
