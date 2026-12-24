import { describe, expect, it } from 'vitest';
import {
  buildBoardFromMines,
  cellIndex,
  generateNoGuessBoard,
  solveNoGuess,
} from '@minesweeper/core';

describe('No-Guess solver & safeguard behavior', () => {
  it('rejects a classic unsolvable 50/50 board', () => {
    // 4x2 board with a 2-cell 50/50 at the far right edge:
    //   S(0,0)=0  (1,0)=1  (2,0)=?  (3,0)=?
    //   (0,1)=0   (1,1)=1  (2,1)=?  (3,1)=?
    // Put mines at (2,0) and (2,1)? No, that gives '2' at (1,0) and (1,1).
    // True 50/50: 4x3 board where (0,0)-(1,2) open safely, x=2 all mines except...
    // Simplest true 50/50: 2x2 board? Need >=3x3:
    // 4x3: put wall of mines at x=2 (y=0,1,2) -> no, put 1 mine in {(3,0), (3,1)}?
    // Wait: let x=0,1 be 0/wall, mines at (2,0), (2,2), (3,1)? Let's build a textbook 50/50:
    // Row 0: . . M M
    // Row 1: . . 3 ?   (M at (3,0) and (2,0) and (2,2) -> (2,1) sees 3; wait need symmetric pair)
    // Textbook symmetric 50/50 in corner of 5x3:
    // Row 0: S . . M M
    // Row 1: . . . M .   <- (4,1) and (4,2) symmetric!
    // Row 2: . . . M M
    // Better: (3,0)=M, (3,1)=M, (3,2)=M is a wall; behind it (4,0)=? (4,1)=? (4,2)=? with 1 mine remaining!
    // Every mine configuration behind a complete wall with 1 mine in 2 cells is an exact 50/50!
    const w = 5;
    const h = 3;
    const mines = [
      cellIndex(w, 3, 0),
      cellIndex(w, 3, 1),
      cellIndex(w, 3, 2),
      cellIndex(w, 4, 0), // hidden behind solid wall alongside safe (4,1) and (4,2)
    ];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'fifty-fifty', mines, {
      x: 0,
      y: 1,
    });
    const res = solveNoGuess(board, 0, 1);
    expect(res.solvable).toBe(false);
    expect(res.timedOut).toBe(false);
  });

  it('solves global minecount endgame where local constraints alone stall', () => {
    // Same solid wall at x=3, EXCEPT 0 mines behind the wall -> global minecount proves x=4 all safe!
    const w = 5;
    const h = 3;
    const mines = [
      cellIndex(w, 3, 0),
      cellIndex(w, 3, 1),
      cellIndex(w, 3, 2),
    ];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'minecount-safe', mines, {
      x: 0,
      y: 1,
    });
    const res = solveNoGuess(board, 0, 1);
    expect(res.solvable).toBe(true);
    expect(res.timedOut).toBe(false);
  });

  it('solves 1-2-1 pattern via pairwise subset/difference deduction', () => {
    // 5x4 board:
    // row 0: . . . . .
    // row 1: . . . . .
    // row 2: 1 2 1 -> mines at (1,3) and (3,3)? wait (0,2)=1,(1,2)=2,(2,2)=1 requires mines at (0,3) and (2,3)!
    const w = 5;
    const h = 4;
    const mines = [
      cellIndex(w, 0, 3),
      cellIndex(w, 2, 3),
    ];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'pattern-121', mines, {
      x: 1,
      y: 0,
    });
    const res = solveNoGuess(board, 1, 0);
    expect(res.solvable).toBe(true);
    expect(res.timedOut).toBe(false);
  });

  it('generates verified No-Guess boards for Beginner, Intermediate, and Expert sizes', () => {
    const configs = [
      { width: 9, height: 9, mines: 10, seed: 'ng-beg-1' },
      { width: 16, height: 16, mines: 40, seed: 'ng-int-1' },
      { width: 30, height: 16, mines: 99, seed: 'ng-exp-1' },
    ];
    for (const cfg of configs) {
      const gen = generateNoGuessBoard(
        { width: cfg.width, height: cfg.height, mines: cfg.mines },
        cfg.seed,
        { maxAttempts: 250, timeoutMs: 2500 },
      );
      // Independently re-verify if solver marked it solvable.
      if (gen.solvable) {
        expect(gen.fallbackUsed).toBe(false);
        const recheck = solveNoGuess(gen.board, gen.board.startCell.x, gen.board.startCell.y);
        expect(recheck.solvable).toBe(true);
      } else {
        // Safeguard fallback must always return a valid playable board with 3x3 safe start.
        expect(gen.fallbackUsed).toBe(true);
        expect(gen.board.mineCount).toBe(cfg.mines);
      }
      // Beginner and Intermediate should almost always succeed within the generous timeout.
      if (cfg.width <= 16) {
        expect(gen.solvable).toBe(true);
      }
    }
  });

  it('enforces strict timeout fallback safeguard without infinite loops', () => {
    let fakeTime = 0;
    const result = generateNoGuessBoard(
      { width: 30, height: 16, mines: 99 },
      'timeout-test',
      {
        maxAttempts: 10000,
        timeoutMs: 10,
        nowMs: () => {
          fakeTime += 6;
          return fakeTime;
        },
      },
    );
    expect(result.fallbackUsed).toBe(true);
    expect(result.solvable).toBe(false);
    expect(result.stopReason).toBe('TIMEOUT');
    expect(result.attempts).toBeLessThanOrEqual(3);
    expect(result.board.mineCount).toBe(99);
  });

  it('enforces strict maxAttempts fallback safeguard', () => {
    // Extremely dense custom board (almost impossible to be solvable) with maxAttempts=1.
    const result = generateNoGuessBoard(
      { width: 10, height: 10, mines: 80 },
      'dense-max-attempts',
      { maxAttempts: 1, timeoutMs: 5000, enableRepair: false },
    );
    expect(result.attempts).toBe(1);
    expect(result.board.mineCount).toBe(80);
    if (!result.solvable) {
      expect(result.fallbackUsed).toBe(true);
      expect(result.stopReason).toBe('MAX_ATTEMPTS');
    }
  });
});
