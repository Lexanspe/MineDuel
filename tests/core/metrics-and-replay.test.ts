import { describe, expect, it } from 'vitest';
import {
  buildBoardFromMines,
  calculate3BV,
  calculateElo,
  calculatePlayerMetrics,
  calculateSolved3BV,
  cellIndex,
  createInitialPlayerState,
  getReplayDurationMs,
  reconstructReplayBoard,
  replayPlayerAtOffset,
  type CoreReplayData,
} from '@minesweeper/core';

describe('3BV, metrics, Elo, and replay playback', () => {
  it('computes exact 3BV on hand-calculated boards', () => {
    // 5x5 with 1 mine at (4,4): single opening covers entire board -> 3BV = 1.
    const b1 = buildBoardFromMines({ width: 5, height: 5, mines: 1 }, '3bv-1', [cellIndex(5, 4, 4)], {
      x: 0,
      y: 0,
    });
    expect(calculate3BV(b1)).toBe(1);

    // 5x3 board with vertical mine wall at x=2 (y=0,1,2): two separate openings (left & right) -> 3BV = 2.
    const b2 = buildBoardFromMines(
      { width: 5, height: 3, mines: 3 },
      '3bv-2',
      [cellIndex(5, 2, 0), cellIndex(5, 2, 1), cellIndex(5, 2, 2)],
      { x: 0, y: 1 },
    );
    expect(calculate3BV(b2)).toBe(2);

    // 5x3 board with mines at (3,1), (4,1), (3,2):
    //   y=0: 0 0 1 2 2
    //   y=1: 0 0 2 M M
    //   y=2: 0 0 2 M 3
    // 1 zero-opening + 3 isolated numbered cells ((3,0), (4,0), (4,2)) = 4.
    const b3 = buildBoardFromMines(
      { width: 5, height: 3, mines: 3 },
      '3bv-3',
      [cellIndex(5, 3, 1), cellIndex(5, 4, 1), cellIndex(5, 3, 2)],
      { x: 0, y: 1 },
    );
    expect(calculate3BV(b3)).toBe(4);
  });

  it('computes partial and full solved 3BV accurately', () => {
    const w = 5;
    const h = 3;
    const b = buildBoardFromMines(
      { width: w, height: h, mines: 3 },
      'solved-3bv',
      [cellIndex(w, 2, 0), cellIndex(w, 2, 1), cellIndex(w, 2, 2)],
      { x: 0, y: 1 },
    );
    const st = createInitialPlayerState(b);
    expect(calculateSolved3BV(b, st.revealed)).toBe(0);

    st.revealed[cellIndex(w, 0, 1)] = 1;
    expect(calculateSolved3BV(b, st.revealed)).toBe(1);

    for (let i = 0; i < b.totalCells; i++) {
      if (b.mines[i] === 0) st.revealed[i] = 1;
    }
    expect(calculateSolved3BV(b, st.revealed)).toBe(calculate3BV(b));

    const b2 = buildBoardFromMines(
      { width: w, height: h, mines: 3 },
      'solved-3bv-iso',
      [cellIndex(w, 3, 1), cellIndex(w, 4, 1), cellIndex(w, 3, 2)],
      { x: 0, y: 1 },
    );
    const st2 = createInitialPlayerState(b2);
    st2.revealed[cellIndex(w, 0, 1)] = 1; // opening
    st2.revealed[cellIndex(w, 4, 2)] = 1; // isolated number
    expect(calculateSolved3BV(b2, st2.revealed)).toBe(2);
    for (let i = 0; i < b2.totalCells; i++) {
      if (b2.mines[i] === 0) st2.revealed[i] = 1;
    }
    expect(calculateSolved3BV(b2, st2.revealed)).toBe(calculate3BV(b2));
  });

  it('computes 3BV/s and IOE% accurately', () => {
    const m = calculatePlayerMetrics(20, 10_000, 5_000, { left: 10, right: 5, chord: 5, wasted: 0 }, true);
    expect(m.threeBv).toBe(20);
    expect(m.threeBvPerSec).toBe(2);
    expect(m.efficiency).toBe(100);
    expect(m.finalTimeMs).toBe(15_000);

    const zeroClicks = calculatePlayerMetrics(5, 1000, 0, { left: 0, right: 0, chord: 0, wasted: 0 }, true);
    expect(zeroClicks.efficiency).toBe(0);
  });

  it('updates Elo symmetrically for equal ratings and respects floor', () => {
    const win = calculateElo(1200, 1200, 1);
    expect(win.deltaA).toBe(16);
    expect(win.deltaB).toBe(-16);

    const draw = calculateElo(1200, 1200, 0.5);
    expect(draw.deltaA).toBe(0);
    expect(draw.deltaB).toBe(0);

    const floor = calculateElo(100, 1500, 0);
    expect(floor.newRatingA).toBe(100);
  });

  it('reconstructs deterministic replay frames at arbitrary timestamps', () => {
    const w = 5;
    const h = 5;
    const mineIdx = cellIndex(w, 4, 4);
    const replay: CoreReplayData = {
      mode: 'no_guess',
      boardConfig: { width: w, height: h, mines: 1 },
      seed: 'replay-seed',
      mines: [mineIdx],
      startCell: { x: 0, y: 0 },
      moves: [
        { userId: 'u1', offsetMs: 0, type: 'auto_start', x: 0, y: 0 },
        { userId: 'u1', offsetMs: 500, type: 'flag', x: 4, y: 4, flagged: true },
      ],
    };
    const board = reconstructReplayBoard(replay);
    expect(getReplayDurationMs(replay)).toBe(500);

    const atStart = replayPlayerAtOffset(board, replay, 'u1', 0);
    expect(atStart.state.status).toBe('FINISHED');
    expect(atStart.state.flagCount).toBe(0);

    const atEnd = replayPlayerAtOffset(board, replay, 'u1', 500);
    expect(atEnd.state.flagCount).toBe(0); // flag after already FINISHED is ignored cleanly
    expect(atEnd.appliedMoveCount).toBe(2);
  });
});
