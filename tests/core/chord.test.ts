import { describe, expect, it } from 'vitest';
import {
  applyChord,
  applyFlag,
  applyReveal,
  buildBoardFromMines,
  cellIndex,
  createInitialPlayerState,
} from '@minesweeper/core';

describe('Chord mechanics (accurate & misplaced flags)', () => {
  it('opens safe neighbors and triggers flood-fill on accurate flag chord', () => {
    // 5x5 board with 1 mine at (0,0)
    const w = 5;
    const h = 5;
    const board = buildBoardFromMines({ width: w, height: h, mines: 1 }, 'chord-ok', [cellIndex(w, 0, 0)], {
      x: 4,
      y: 4,
    });
    const st = createInitialPlayerState(board);
    // Reveal (1,1) which has value 1
    applyReveal(board, st, 1, 1, 'no_guess', 100);
    expect(st.revealedSafeCount).toBe(1);

    // Chord with 0 flags should be a no-op
    const noOp = applyChord(board, st, 1, 1, 'no_guess', 150);
    expect(noOp.changed).toBe(false);
    expect(noOp.reason).toBe('FLAG_COUNT_MISMATCH');

    // Place accurate flag on (0,0)
    applyFlag(board, st, 0, 0, true);
    // Excess flag prevents chord
    applyFlag(board, st, 2, 0, true);
    const excess = applyChord(board, st, 1, 1, 'no_guess', 180);
    expect(excess.changed).toBe(false);
    expect(excess.reason).toBe('FLAG_COUNT_MISMATCH');

    // Remove excess flag and chord -> opens all remaining safe cells via flood-fill and wins!
    applyFlag(board, st, 2, 0, false);
    const ok = applyChord(board, st, 1, 1, 'no_guess', 250);
    expect(ok.changed).toBe(true);
    expect(ok.hitMine).toBe(false);
    expect(st.revealedSafeCount).toBe(w * h - 1);
    expect(st.status).toBe('FINISHED');
    expect(st.finalTimeMs).toBe(250);
  });

  it('triggers immediate sudden-death loss in No-Guess mode when chording with misplaced flag', () => {
    const w = 5;
    const h = 5;
    // Mine at (0,0)
    const board = buildBoardFromMines({ width: w, height: h, mines: 1 }, 'chord-bad-ng', [cellIndex(w, 0, 0)], {
      x: 4,
      y: 4,
    });
    const st = createInitialPlayerState(board);
    applyReveal(board, st, 1, 1, 'no_guess', 100);
    // Misplaced flag on safe cell (2,2) instead of mine (0,0)
    applyFlag(board, st, 2, 2, true);

    const res = applyChord(board, st, 1, 1, 'no_guess', 300);
    expect(res.changed).toBe(true);
    expect(res.hitMine).toBe(true);
    expect(st.status).toBe('LOST_MINE');
    expect(st.finalTimeMs).toBeNull();
    expect(st.explodedMines[cellIndex(w, 0, 0)]).toBe(1);
    // Even though safe neighbors would have flood-filled the entire board, No-Guess MUST lose!
    expect(st.revealedSafeCount).toBe(1);
  });

  it('records Classic mistakes with zero additive penalty and counts locked/exploded mines toward chords', () => {
    const w = 5;
    const h = 5;
    // Two mines around (1,1): (0,0) and (0,1). Put 2 WRONG flags on (2,0) and (2,1).
    const mines = [cellIndex(w, 0, 0), cellIndex(w, 0, 1)];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'chord-bad-cl', mines, {
      x: 4,
      y: 4,
    });
    const st = createInitialPlayerState(board);
    applyReveal(board, st, 1, 1, 'classic', 100);
    applyFlag(board, st, 2, 0, true);
    applyFlag(board, st, 2, 1, true);

    const res = applyChord(board, st, 1, 1, 'classic', 400);
    expect(res.changed).toBe(true);
    expect(res.hitMine).toBe(true);
    expect(st.mistakeCount).toBe(2);
    expect(st.penaltyMs).toBe(0);
    expect(st.status).toBe('PLAYING');
    expect(st.explodedMines[cellIndex(w, 0, 0)]).toBe(1);
    expect(st.explodedMines[cellIndex(w, 0, 1)]).toBe(1);

    // Unflag wrong flags and finish remaining cells; exploded mines remain counted for future chords
    // and never incur duplicate mistakes.
    applyFlag(board, st, 2, 0, false);
    applyFlag(board, st, 2, 1, false);
    const repeatChord = applyChord(board, st, 1, 1, 'classic', 500);
    expect(repeatChord.hitMine).toBe(false);
    expect(st.mistakeCount).toBe(2);
    expect(st.penaltyMs).toBe(0);
    expect(st.status).toBe('FINISHED');
    expect(st.finalTimeMs).toBe(500);
  });

  it('keeps board playable until misplaced flag is revealed after Classic chord mine hit', () => {
    const w = 3;
    const h = 3;
    const mines = [cellIndex(w, 0, 0), cellIndex(w, 2, 0)];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'chord-last-safe', mines, {
      x: 1,
      y: 2,
    });
    const st2 = createInitialPlayerState(board);
    for (let i = 0; i < 9; i++) {
      if (board.mines[i] === 0 && i !== cellIndex(3, 0, 1) && i !== cellIndex(3, 1, 0)) {
        st2.revealed[i] = 1;
        st2.revealedSafeCount++;
      }
    }
    applyFlag(board, st2, 1, 0, true); // wrong flag on safe (1,0)
    applyFlag(board, st2, 2, 0, true); // correct flag on mine (2,0)
    const res = applyChord(board, st2, 1, 1, 'classic', 1000);
    expect(res.hitMine).toBe(true);
    expect(st2.mistakeCount).toBe(1);
    expect(st2.penaltyMs).toBe(0);
    expect(st2.revealed[cellIndex(3, 0, 1)]).toBe(1);
    expect(st2.status).toBe('PLAYING');

    applyFlag(board, st2, 1, 0, false);
    applyReveal(board, st2, 1, 0, 'classic', 1200);
    expect(st2.status).toBe('FINISHED');
    expect(st2.finalTimeMs).toBe(1200);
  });
});
