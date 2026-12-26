import { describe, expect, it } from 'vitest';
import { getMineCountBounds, validateCustomBoardConfig } from '@minesweeper/protocol';
import {
  applyFlag,
  applyReveal,
  buildBoardFromMines,
  cellIndex,
  createInitialPlayerState,
  generateClassicBoard,
  generateNoGuessBoard,
  getMineIndices,
} from '@minesweeper/core';

describe('Board generation & determinism', () => {
  it('reproduces identical Classic boards from the same seed and differs across seeds', () => {
    const config = { width: 16, height: 16, mines: 40 };
    const b1 = generateClassicBoard(config, 'seed-alpha-123');
    const b2 = generateClassicBoard(config, 'seed-alpha-123');
    const b3 = generateClassicBoard(config, 'seed-beta-456');

    expect(b1.startCell).toEqual(b2.startCell);
    expect(getMineIndices(b1)).toEqual(getMineIndices(b2));
    expect(Array.from(b1.adjCounts)).toEqual(Array.from(b2.adjCounts));

    expect(getMineIndices(b1)).not.toEqual(getMineIndices(b3));
  });

  it('reproduces identical No-Guess boards deterministically from the same seed', () => {
    const config = { width: 9, height: 9, mines: 10 };
    const r1 = generateNoGuessBoard(config, 'ng-seed-det-1', { maxAttempts: 50, timeoutMs: 1000 });
    const r2 = generateNoGuessBoard(config, 'ng-seed-det-1', { maxAttempts: 50, timeoutMs: 1000 });

    expect(r1.solvable).toBe(true);
    expect(r1.board.startCell).toEqual(r2.board.startCell);
    expect(getMineIndices(r1.board)).toEqual(getMineIndices(r2.board));
  });

  it('guarantees an interior 3x3 safe zone yielding at least 9 revealed cells on auto-open', () => {
    const config = { width: 16, height: 16, mines: 40 };
    for (let i = 0; i < 20; i++) {
      const board = generateClassicBoard(config, `safe-start-${i}`);
      const { x: sx, y: sy } = board.startCell;
      expect(sx).toBeGreaterThanOrEqual(1);
      expect(sx).toBeLessThanOrEqual(config.width - 2);
      expect(sy).toBeGreaterThanOrEqual(1);
      expect(sy).toBeLessThanOrEqual(config.height - 2);

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          expect(board.mines[cellIndex(config.width, sx + dx, sy + dy)]).toBe(0);
        }
      }

      const st = createInitialPlayerState(board);
      const res = applyReveal(board, st, sx, sy, 'no_guess', 0, { isAutoStart: true });
      expect(res.hitMine).toBe(false);
      expect(st.revealedSafeCount).toBeGreaterThanOrEqual(9);
      expect(st.clicks.left).toBe(0);
    }
  });
});

describe('Flood-fill boundaries (corners & edges) & No-Flag win', () => {
  it('flood-fills cleanly from all 4 corners without wraparound or out-of-bounds', () => {
    const w = 6;
    const h = 5;
    // Place a diagonal mine wall isolating each corner region slightly while letting flood-fill hit edges.
    const corners = [
      { x: 0, y: 0 },
      { x: w - 1, y: 0 },
      { x: 0, y: h - 1 },
      { x: w - 1, y: h - 1 },
    ];
    // Mines strictly at far side from (0,0): bottom-right corner row/col barrier.
    const mines = [
      cellIndex(w, 3, 0),
      cellIndex(w, 3, 1),
      cellIndex(w, 3, 2),
      cellIndex(w, 0, 3),
      cellIndex(w, 1, 3),
      cellIndex(w, 2, 3),
      cellIndex(w, 3, 3),
    ];
    const board = buildBoardFromMines({ width: w, height: h, mines: mines.length }, 'corner-test', mines, {
      x: 1,
      y: 1,
    });
    const st = createInitialPlayerState(board);
    const res = applyReveal(board, st, 0, 0, 'no_guess', 100);
    expect(res.changed).toBe(true);
    expect(res.hitMine).toBe(false);

    // Every revealed cell must be strictly in bounds [0..w-1, 0..h-1] and non-mine, and unique.
    const seen = new Set<string>();
    for (const d of res.deltas) {
      expect(d.x).toBeGreaterThanOrEqual(0);
      expect(d.x).toBeLessThan(w);
      expect(d.y).toBeGreaterThanOrEqual(0);
      expect(d.y).toBeLessThan(h);
      expect(board.mines[cellIndex(w, d.x, d.y)]).toBe(0);
      const key = `${d.x},${d.y}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }

    // Should reveal the 3x3 enclosed box (0..2, 0..2) = 9 cells and NEVER wrap across x=3 or y=3.
    expect(st.revealedSafeCount).toBe(9);
    for (let y = 0; y <= 2; y++) {
      for (let x = 0; x <= 2; x++) {
        expect(st.revealed[cellIndex(w, x, y)]).toBe(1);
      }
    }
    expect(st.revealed[cellIndex(w, w - 1, 0)]).toBe(0);
    expect(st.revealed[cellIndex(w, 0, h - 1)]).toBe(0);

    // Test starting directly on each remaining corner of an open board with 1 mine in center-far spot.
    for (const c of corners) {
      const oppX = c.x === 0 ? w - 1 : 0;
      const oppY = c.y === 0 ? h - 1 : 0;
      const singleMineBoard = buildBoardFromMines(
        { width: w, height: h, mines: 1 },
        `c-${c.x}-${c.y}`,
        [cellIndex(w, oppX, oppY)],
        c,
      );
      const cs = createInitialPlayerState(singleMineBoard);
      const cr = applyReveal(singleMineBoard, cs, c.x, c.y, 'no_guess', 50);
      expect(cr.hitMine).toBe(false);
      expect(cs.revealedSafeCount).toBe(w * h - 1);
      // No-Flag win!
      expect(cs.flagCount).toBe(0);
      expect(cs.status).toBe('FINISHED');
    }
  });

  it('flood-fills cleanly from all 4 edges and respects placed flags', () => {
    const w = 7;
    const h = 7;
    const mines = [cellIndex(w, 6, 6)];
    const edges = [
      { x: 3, y: 0 }, // top edge
      { x: 3, y: h - 1 }, // bottom edge
      { x: 0, y: 3 }, // left edge
      { x: w - 1, y: 3 }, // right edge
    ];

    for (const edge of edges) {
      const board = buildBoardFromMines({ width: w, height: h, mines: 1 }, 'edge-test', mines, edge);
      const st = createInitialPlayerState(board);
      // Place a flag on a safe cell — flood-fill MUST NOT overwrite or reveal flagged cell.
      const flagX = 1;
      const flagY = 1;
      applyFlag(board, st, flagX, flagY, true);
      const res = applyReveal(board, st, edge.x, edge.y, 'classic', 100);
      expect(res.hitMine).toBe(false);
      expect(st.flagged[cellIndex(w, flagX, flagY)]).toBe(1);
      expect(st.revealed[cellIndex(w, flagX, flagY)]).toBe(0);
      expect(st.revealedSafeCount).toBe(w * h - 2);
      expect(st.status).toBe('PLAYING');

      // Unflag and reveal last safe cell -> wins.
      applyFlag(board, st, flagX, flagY, false);
      applyReveal(board, st, flagX, flagY, 'classic', 200);
      expect(st.status).toBe('FINISHED');
      expect(st.finalTimeMs).toBe(200);
    }
  });

  it('enforces mode-aware minimum and maximum mine count bounds across custom board sizes', () => {
    // 5x5 = 25 cells, hardMax = 25 - 9 - 2 = 14
    expect(getMineCountBounds(5, 5, 'no_guess')).toEqual({ minMines: 1, maxMines: 7, maxDensityPct: 28 });
    expect(getMineCountBounds(5, 5, 'classic')).toEqual({ minMines: 1, maxMines: 14, maxDensityPct: 60 });

    // 40x30 = 1200 cells -> 5% floor = 60, NG cap = 336 (28%), Classic cap = 720 (60%)
    expect(getMineCountBounds(40, 30, 'no_guess')).toEqual({ minMines: 60, maxMines: 336, maxDensityPct: 28 });
    expect(getMineCountBounds(40, 30, 'classic')).toEqual({ minMines: 60, maxMines: 720, maxDensityPct: 60 });

    // Degenerate 40x30/1191 mines (0.00s auto-draw bug) is strictly rejected in both modes.
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 1191 }, 'classic').ok).toBe(false);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 1191 }, 'no_guess').ok).toBe(false);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 59 }, 'classic').ok).toBe(false);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 60 }, 'no_guess').ok).toBe(true);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 336 }, 'no_guess').ok).toBe(true);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 337 }, 'no_guess').ok).toBe(false);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 720 }, 'classic').ok).toBe(true);
    expect(validateCustomBoardConfig({ width: 40, height: 30, mines: 721 }, 'classic').ok).toBe(false);

    // Standard presets remain valid in both modes.
    expect(validateCustomBoardConfig({ width: 9, height: 9, mines: 10 }, 'no_guess').ok).toBe(true);
    expect(validateCustomBoardConfig({ width: 16, height: 16, mines: 40 }, 'no_guess').ok).toBe(true);
    expect(validateCustomBoardConfig({ width: 30, height: 16, mines: 99 }, 'no_guess').ok).toBe(true);
  });
});
