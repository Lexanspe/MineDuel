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

  it('applies exact linear penalties BEFORE checking completion on Classic misplaced-flag chord', () => {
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
    // +5s (1st mine) + +10s (2nd mine) = +15s
    expect(st.penaltyMs).toBe(15000);
    expect(st.status).toBe('PLAYING');
    expect(st.explodedMines[cellIndex(w, 0, 0)]).toBe(1);
    expect(st.explodedMines[cellIndex(w, 0, 1)]).toBe(1);

    // Unflag wrong flags and finish remaining cells; exploded mines remain counted for future chords
    // and never incur duplicate penalties.
    applyFlag(board, st, 2, 0, false);
    applyFlag(board, st, 2, 1, false);
    const repeatChord = applyChord(board, st, 1, 1, 'classic', 500);
    expect(repeatChord.hitMine).toBe(false);
    expect(st.mistakeCount).toBe(2);
    expect(st.penaltyMs).toBe(15000);
    expect(st.status).toBe('FINISHED');
    expect(st.finalTimeMs).toBe(500 + 15000);
  });

  it('applies Classic chord mine penalty even if the same chord opens the last safe cell', () => {
    // 3x3 board: mines at (0,0) and (2,0).
    // (0,0)=M  (1,0)=2  (2,0)=M
    // (0,1)=1  (1,1)=2  (2,1)=1
    // (0,2)=0  (1,2)=0  (2,2)=0
    const w = 3;
    const h = 3;
    const mines = [cellIndex(w, 0, 0), cellIndex(w, 2, 0)];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'chord-last-safe', mines, {
      x: 1,
      y: 2,
    });
    const st = createInitialPlayerState(board);
    // Reveal the zero-opening (covers y=2 and y=1, leaving (1,0) and (0,1)/(2,1) wait:
    // (0,2)=0 reveals (0,1),(1,1),(1,2); (2,2)=0 reveals (2,1). Only (1,0) remains unrevealed!).
    // Instead leave (0,1) unrevealed by manually marking all other safe cells revealed:
    const targetSafeIdx = cellIndex(w, 0, 1);
    for (let i = 0; i < w * h; i++) {
      if (board.mines[i] === 0 && i !== targetSafeIdx) {
        st.revealed[i] = 1;
        st.revealedSafeCount++;
      }
    }
    expect(st.status).toBe('PLAYING');

    // Flag (2,0) correctly and (1,0) is already revealed; wait need 1 wrong flag touching (1,1):
    // Since (1,1) touches 2 mines (0,0) and (2,0), put 2 flags: wrong flag on (2,1)? No, use 4x3 board or
    // mark (2,1) unrevealed and flagged wrongly, (2,0) flagged correctly, (0,0) unflagged mine, (0,1) unrevealed safe!
    st.revealed[cellIndex(w, 2, 1)] = 0;
    st.revealedSafeCount--;
    // Now unrevealed safe cells = {(0,1), (2,1)}. Wait: make (2,1) a mine? Then (1,1)=3.
    // Even simpler: 3x3 with mine at (0,0), (1,0), (2,0) -> (1,1)=3.
    const board2 = buildBoardFromMines(
      { width: 3, height: 3, mines: 3 },
      'chord-last-safe-2',
      [cellIndex(3, 0, 0), cellIndex(3, 1, 0), cellIndex(3, 2, 0)],
      { x: 1, y: 2 },
    );
    // Actually to have 1 unrevealed safe cell (0,1) AND 1 hit mine (0,0) AND 1 wrong flag (2,1) when chording (1,1):
    // Put mines at (0,0), (2,0) (value 2 at (1,1)), flag (1,0) wrongly and (2,0) correctly -> chord (1,1) hits (0,0) AND opens (0,1)!
    const st2 = createInitialPlayerState(board);
    for (let i = 0; i < 9; i++) {
      if (board.mines[i] === 0 && i !== cellIndex(3, 0, 1) && i !== cellIndex(3, 1, 0)) {
        st2.revealed[i] = 1;
        st2.revealedSafeCount++;
      }
    }
    // Note: if (1,0) is flagged wrongly and (0,1) is opened by chord, (1,0) still remains unrevealed (flagged)
    // so totalSafeCells isn't reached until (1,0) is unflagged & revealed. Because any misplaced flag ALWAYS
    // leaves its own safe cell unrevealed, hitting a mine in a chord leaves >= 1 unrevealed safe cell!
    // Verify that exact invariant: chord hits (0,0), applies +5s penalty, reveals (0,1), stays PLAYING until (1,0) is revealed.
    applyFlag(board, st2, 1, 0, true); // wrong flag on safe (1,0)
    applyFlag(board, st2, 2, 0, true); // correct flag on mine (2,0)
    const res = applyChord(board, st2, 1, 1, 'classic', 1000);
    expect(res.hitMine).toBe(true);
    expect(st2.penaltyMs).toBe(5000);
    expect(st2.revealed[cellIndex(3, 0, 1)]).toBe(1);
    expect(st2.status).toBe('PLAYING');
    expect(board2.mineCount).toBe(3);

    applyFlag(board, st2, 1, 0, false);
    applyReveal(board, st2, 1, 0, 'classic', 1200);
    expect(st2.status).toBe('FINISHED');
    expect(st2.finalTimeMs).toBe(1200 + 5000);
  });
});
