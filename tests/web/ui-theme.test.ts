import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PublicCellState } from '@minesweeper/protocol';
import { BoardAnimationController } from '../../apps/web/src/canvas/boardAnimations';
import {
  getContrastRatio,
  getRelativeLuminance,
  isLightColor,
  LIGHT_BG_DIGIT_COLORS,
  resolveBoardPalette,
} from '../../apps/web/src/canvas/boardColors';
import {
  BoardRenderer,
  CLEAN_FLAGGED_BG,
  CLEAN_FLAGGED_CONTOUR,
  CLEAN_HIDDEN_BG,
  CLEAN_ISLAND_FRAME,
  CLEAN_REVEALED_BG,
  CLEAN_REVEALED_CONTOUR,
  CLEAN_REVEALED_DIVIDER,
  MERGE_CLOSE_PRESENCE,
  TOUCH_HOVER_DELAY_MS,
  computeCellContourEdges,
  computeParametricFlagCellGeometry,
  insetIslandLoop,
  isFlagLikeCell,
  sampleCleanTileTransition,
  traceIslandLoops,
  tracePaddedPredicateLoops,
  tracePaddedUnrevealedLoops,
} from '../../apps/web/src/canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  DEFAULT_UI_THEME,
  isNumberColorMode,
  isUiTheme,
  loadBoardColors,
  loadNumberColorMode,
  loadTouchHoverHighlight,
  loadUiTheme,
  normalizeHexColor,
  saveBoardColors,
  saveNumberColorMode,
  saveTouchHoverHighlight,
  saveUiTheme,
} from '../../apps/web/src/settings/preferences';
import { SoloRunStore } from '../../apps/web/src/solo/soloStorage';
import { MatchViewController } from '../../apps/web/src/views/matchView';
import { SoloViewController } from '../../apps/web/src/views/soloView';

function createMemoryWindow() {
  const store = new Map<string, string>();
  return {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => store.clear(),
    },
    store,
  };
}

function createMockCanvas() {
  type ArcToCall = { x1: number; y1: number; x2: number; y2: number; r: number };
  type QuadCall = { cpx: number; cpy: number; x: number; y: number };
  const fills: Array<{ style: string; x: number; y: number; w: number; h: number }> = [];
  const pathFills: Array<{
    style: string;
    rule?: string;
    alpha: number;
    arcTos: ArcToCall[];
    quadCurves: QuadCall[];
    closeCount: number;
  }> = [];
  const pathStrokes: Array<{ style: string; lineWidth: number; lineCap: string; moveCount: number }> = [];
  const texts: Array<{ text: string; x: number; y: number; style: string; font: string }> = [];
  const arcTos: ArcToCall[] = [];
  const quadCurves: QuadCall[] = [];
  const alphaStack: number[] = [];
  let currentArcTos: ArcToCall[] = [];
  let currentQuadCurves: QuadCall[] = [];
  let currentCloseCount = 0;
  let currentMoveCount = 0;
  let fillStyle = '#000';
  let strokeStyle = '#000';

  const ctx = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: string) {
      fillStyle = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v: string) {
      strokeStyle = v;
    },
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    globalAlpha: 1,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fills.push({ style: fillStyle, x, y, w, h });
    }),
    strokeRect: vi.fn(),
    fillText: vi.fn((text: string, x: number, y: number) => {
      texts.push({ text, x, y, style: fillStyle, font: ctx.font });
    }),
    save: vi.fn(() => {
      alphaStack.push(ctx.globalAlpha);
    }),
    restore: vi.fn(() => {
      ctx.globalAlpha = alphaStack.pop() ?? 1;
    }),
    translate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(() => {
      currentArcTos = [];
      currentQuadCurves = [];
      currentCloseCount = 0;
      currentMoveCount = 0;
    }),
    moveTo: vi.fn(() => {
      currentMoveCount++;
    }),
    lineTo: vi.fn(),
    arcTo: vi.fn((x1: number, y1: number, x2: number, y2: number, r: number) => {
      const call = { x1, y1, x2, y2, r };
      arcTos.push(call);
      currentArcTos.push(call);
    }),
    quadraticCurveTo: vi.fn((cpx: number, cpy: number, x: number, y: number) => {
      const call = { cpx, cpy, x, y };
      quadCurves.push(call);
      currentQuadCurves.push(call);
    }),
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(() => {
      pathStrokes.push({
        style: strokeStyle,
        lineWidth: ctx.lineWidth,
        lineCap: ctx.lineCap,
        moveCount: currentMoveCount,
      });
    }),
    fill: vi.fn((rule?: string) => {
      pathFills.push({
        style: fillStyle,
        rule,
        alpha: ctx.globalAlpha,
        arcTos: [...currentArcTos],
        quadCurves: [...currentQuadCurves],
        closeCount: currentCloseCount,
      });
    }),
    closePath: vi.fn(() => {
      currentCloseCount++;
    }),
  };

  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
    getContext: vi.fn(() => ctx),
    parentElement: null,
  } as unknown as HTMLCanvasElement;

  return { canvas, ctx, fills, pathFills, pathStrokes, texts, arcTos, quadCurves };
}

function makeSnapshot(match: ActiveMatchView | null): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: 'tok',
    user: {
      userId: 'u1',
      username: 'Alice',
      isGuest: false,
      noGuessElo: 1200,
      classicElo: 1200,
      noGuessWins: 0,
      noGuessLosses: 0,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      isProfilePublic: true,
      createdAtMs: 0,
    },
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };
}

function makeMatch(): ActiveMatchView {
  return {
    matchId: 'm_clean',
    roundNumber: 1,
    bestOf: 3,
    mode: 'no_guess',
    isRanked: false,
    roomCode: null,
    boardConfig: { width: 9, height: 9, mines: 10 },
    startCell: { x: 4, y: 4 },
    phase: 'ACTIVE',
    countdownStartMs: 0,
    playStartMs: 1000,
    scores: { u1: 1, u2: 0 },
    players: [
      { userId: 'u1', username: 'Alice', isGuest: false, connected: true },
      { userId: 'u2', username: 'Bob', isGuest: false, connected: true },
    ],
    noGuessFallback: false,
    cells: new Array(81).fill('hidden'),
    values: new Int8Array(81).fill(-1),
    revealedSafeCount: 10,
    totalSafeCells: 71,
    flagCount: 2,
    remainingMinesEstimate: 8,
    mistakeCount: 0,
    penaltyMs: 0,
    status: 'PLAYING',
    finishedAtMs: null,
    finalTimeMs: null,
    clicks: { left: 4, right: 2, chord: 0, wasted: 0 },
    opponent: {
      userId: 'u2',
      percentCleared: 22,
      revealedSafeCount: 16,
      totalSafeCells: 71,
      remainingMinesEstimate: 9,
      flagCount: 1,
      clicks: { left: 5, right: 1, chord: 0, wasted: 0 },
      mistakeCount: 0,
      penaltyMs: 0,
      status: 'PLAYING',
      finishedAtMs: null,
      finalTimeMs: null,
      connected: true,
    },
    chase: null,
    lastRoundEnded: null,
    matchEnded: null,
  };
}

describe('Clean UI & board theme', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults uiTheme to classic, persists clean, and guards invalid values', () => {
    const fakeWin = createMemoryWindow();
    vi.stubGlobal('window', fakeWin);

    expect(DEFAULT_UI_THEME).toBe('classic');
    expect(isUiTheme('classic')).toBe(true);
    expect(isUiTheme('clean')).toBe(true);
    expect(isUiTheme('neon')).toBe(false);
    expect(loadUiTheme()).toBe('classic');

    saveUiTheme('clean');
    expect(loadUiTheme()).toBe('clean');

    fakeWin.localStorage.setItem('ms_comp_ui_theme', 'invalid-theme');
    expect(loadUiTheme()).toBe('classic');

    saveUiTheme('classic');
    expect(loadUiTheme()).toBe('classic');
  });

  it('computes unified island contour edges and concave inner corners accurately', () => {
    const cells: PublicCellState[] = [
      'revealed', 'hidden', 'hidden',
      'revealed', 'revealed', 'flagged',
      'hidden', 'hidden', 'flagged',
    ];

    expect(computeCellContourEdges(cells, 3, 3, 0, 0)).toEqual({
      top: true,
      right: true,
      bottom: false,
      left: true,
      innerTL: false,
      innerTR: false,
      innerBL: false,
      innerBR: false,
    });

    expect(computeCellContourEdges(cells, 3, 3, 0, 1)).toEqual({
      top: false,
      right: false,
      bottom: true,
      left: true,
      innerTL: false,
      innerTR: true,
      innerBL: false,
      innerBR: false,
    });

    expect(computeCellContourEdges(cells, 3, 3, 2, 1).bottom).toBe(false);
    expect(computeCellContourEdges(cells, 3, 3, 2, 1).top).toBe(true);
    expect(computeCellContourEdges(cells, 3, 3, 2, 2).top).toBe(false);
    expect(computeCellContourEdges(cells, 3, 3, 2, 2).bottom).toBe(true);

    const square: PublicCellState[] = ['revealed', 'revealed', 'revealed', 'revealed'];
    expect(computeCellContourEdges(square, 2, 2, 0, 0)).toEqual({
      top: true,
      right: false,
      bottom: false,
      left: true,
      innerTL: false,
      innerTR: false,
      innerBL: false,
      innerBR: false,
    });

    const single: PublicCellState[] = ['revealed'];
    expect(computeCellContourEdges(single, 1, 1, 0, 0)).toEqual({
      top: true,
      right: true,
      bottom: true,
      left: true,
      innerTL: false,
      innerTR: false,
      innerBL: false,
      innerBR: false,
    });
  });

  it('traces simplified non-intersecting closed loops for islands, holes, and diagonal kisses', () => {
    // Isolated single cell => 1 loop with 4 corners.
    expect(traceIslandLoops(['revealed'], 1, 1, 'revealed')).toHaveLength(1);
    expect(traceIslandLoops(['revealed'], 1, 1, 'revealed')[0]).toHaveLength(4);

    // 2x2 merged block => 1 loop with 4 corners (no interior vertices).
    const block: PublicCellState[] = ['revealed', 'revealed', 'revealed', 'revealed'];
    expect(traceIslandLoops(block, 2, 2, 'revealed')).toHaveLength(1);
    expect(traceIslandLoops(block, 2, 2, 'revealed')[0]).toHaveLength(4);
    expect(traceIslandLoops(block, 2, 2, 'revealed', 'merge')).toHaveLength(1);
    expect(traceIslandLoops(block, 2, 2, 'revealed', 'merge')[0]).toHaveLength(4);

    // L-shape => 1 loop with 6 corners.
    const lShape: PublicCellState[] = [
      'revealed', 'hidden',
      'revealed', 'revealed',
    ];
    const lLoops = traceIslandLoops(lShape, 2, 2, 'revealed');
    expect(lLoops).toHaveLength(1);
    expect(lLoops[0]).toHaveLength(6);
    const lMergeLoops = traceIslandLoops(lShape, 2, 2, 'revealed', 'merge');
    expect(lMergeLoops).toHaveLength(1);
    expect(lMergeLoops[0]).toHaveLength(6);

    // 3x3 donut with hidden center => 2 loops (outer 4 corners + inner hole 4 corners).
    const donut: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'hidden', 'revealed',
      'revealed', 'revealed', 'revealed',
    ];
    const donutLoops = traceIslandLoops(donut, 3, 3, 'revealed');
    expect(donutLoops).toHaveLength(2);
    expect(donutLoops.map((l) => l.length)).toEqual([4, 4]);

    // Diagonal checkerboard kiss (TL+BR) => split gives 2 loops [4, 4]; merge gives 1 unified 8-vertex loop.
    const diag: PublicCellState[] = [
      'flagged', 'hidden',
      'hidden', 'flagged',
    ];
    const diagSplitLoops = traceIslandLoops(diag, 2, 2, 'flagged');
    expect(diagSplitLoops).toHaveLength(2);
    expect(diagSplitLoops.map((l) => l.length)).toEqual([4, 4]);

    const diagMergeLoops = traceIslandLoops(diag, 2, 2, 'flagged', 'merge');
    expect(diagMergeLoops).toHaveLength(1);
    expect(diagMergeLoops[0]).toHaveLength(8);

    // Anti-diagonal checkerboard kiss (TR+BL) => merge also gives 1 unified 8-vertex loop (edge-order invariant).
    const antiDiag: PublicCellState[] = [
      'hidden', 'flagged',
      'flagged', 'hidden',
    ];
    const antiDiagMergeLoops = traceIslandLoops(antiDiag, 2, 2, 'flagged', 'merge');
    expect(antiDiagMergeLoops).toHaveLength(1);
    expect(antiDiagMergeLoops[0]).toHaveLength(8);

    // 3x3 diamond ring => merge produces 2 loops: 12-vertex outer perimeter + 4-vertex inner hole.
    const diamondRing: PublicCellState[] = [
      'hidden', 'flagged', 'hidden',
      'flagged', 'hidden', 'flagged',
      'hidden', 'flagged', 'hidden',
    ];
    const ringMergeLoops = traceIslandLoops(diamondRing, 3, 3, 'flagged', 'merge');
    expect(ringMergeLoops).toHaveLength(2);
    expect(ringMergeLoops.map((l) => l.length).sort((a, b) => b - a)).toEqual([12, 4]);
  });

  it('insets orthogonal split island loops accurately for outer edges, concave corners, and holes', () => {
    const s = 30;
    const inset = 3;

    // 1x1 cell => exact inset rectangle.
    const [singleLoop] = traceIslandLoops(['flagged'], 1, 1, 'flagged', 'split');
    expect(insetIslandLoop(singleLoop!, s, inset)).toEqual([
      { x: 3, y: 3 },
      { x: 27, y: 3 },
      { x: 27, y: 27 },
      { x: 3, y: 27 },
    ]);

    // 2x2 block => single 4-vertex inset rectangle (zero interior seams).
    const block: PublicCellState[] = ['flagged', 'flagged', 'flagged', 'flagged'];
    const [blockLoop] = traceIslandLoops(block, 2, 2, 'flagged', 'split');
    expect(insetIslandLoop(blockLoop!, s, inset)).toEqual([
      { x: 3, y: 3 },
      { x: 57, y: 3 },
      { x: 57, y: 57 },
      { x: 3, y: 57 },
    ]);

    // L-shape => concave inner corner (1, 1) shifts to (s - 3, s + 3).
    const lShape: PublicCellState[] = [
      'flagged', 'hidden',
      'flagged', 'flagged',
    ];
    const [lLoop] = traceIslandLoops(lShape, 2, 2, 'flagged', 'split');
    const lInset = insetIslandLoop(lLoop!, s, inset);
    expect(lInset).toHaveLength(6);
    expect(lInset).toContainEqual({ x: s - inset, y: s + inset });

    // 3x3 donut hole => inner hole expands outward by inset on every side.
    const donut: PublicCellState[] = [
      'flagged', 'flagged', 'flagged',
      'flagged', 'hidden', 'flagged',
      'flagged', 'flagged', 'flagged',
    ];
    const donutLoops = traceIslandLoops(donut, 3, 3, 'flagged', 'split');
    expect(donutLoops).toHaveLength(2);
    const holeInset = insetIslandLoop(donutLoops[1]!, s, inset);
    expect(holeInset).toContainEqual({ x: s - inset, y: s - inset });
    expect(holeInset).toContainEqual({ x: s * 2 + inset, y: s - inset });
    expect(holeInset).toContainEqual({ x: s * 2 + inset, y: s * 2 + inset });
    expect(holeInset).toContainEqual({ x: s - inset, y: s * 2 + inset });
  });

  it('traces padded unrevealed loops treating flagged cells as outside so borders stay straight under flags', () => {
    // Row 0: [R] [F] [R], Row 1: [H] [H] [H] => unrevealed row has a completely straight horizontal top edge at y=1.
    const rowBelowFlag: PublicCellState[] = [
      'revealed', 'flagged', 'revealed',
      'hidden', 'hidden', 'hidden',
    ];
    const rowLoops = tracePaddedUnrevealedLoops(rowBelowFlag, 3, 2, 'split');
    expect(rowLoops).toHaveLength(1);
    expect(rowLoops[0]).toEqual([
      { x: -1, y: 1 },
      { x: 4, y: 1 },
      { x: 4, y: 3 },
      { x: -1, y: 3 },
    ]);

    // 3x3 board with revealed (0,0) and flagged (0,1) => both are outside hidden, cutting a clean straight edge at x=1, y<=2.
    const cells: PublicCellState[] = [
      'revealed', 'hidden', 'hidden',
      'flagged', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const loops = tracePaddedUnrevealedLoops(cells, 3, 3, 'split');
    expect(loops).toHaveLength(1);
    const loop = loops[0]!;
    expect(loop.some((p) => p.x === -1)).toBe(true);
    expect(loop.some((p) => p.x === 4)).toBe(true);
    expect(loop.some((p) => p.y === -1)).toBe(true);
    expect(loop.some((p) => p.y === 4)).toBe(true);
    expect(loop).toContainEqual({ x: 1, y: 2 });
    expect(loop).toContainEqual({ x: 1, y: -1 });
    expect(loop).toContainEqual({ x: -1, y: 2 });

    // All-hidden board produces a single outer padded rectangle with zero interior cuts.
    const allHidden: PublicCellState[] = [
      'hidden', 'hidden',
      'hidden', 'hidden',
    ];
    const fullLoops = tracePaddedUnrevealedLoops(allHidden, 2, 2, 'split');
    expect(fullLoops).toHaveLength(1);
    expect(fullLoops[0]).toEqual([
      { x: -1, y: -1 },
      { x: 3, y: -1 },
      { x: 3, y: 3 },
      { x: -1, y: 3 },
    ]);

    // All-revealed or all-flagged boards produce zero unrevealed loops.
    const allRevealed: PublicCellState[] = ['revealed', 'revealed', 'revealed', 'revealed'];
    const allFlagged: PublicCellState[] = ['flagged', 'flagged', 'flagged', 'flagged'];
    expect(tracePaddedUnrevealedLoops(allRevealed, 2, 2, 'split')).toHaveLength(0);
    expect(tracePaddedUnrevealedLoops(allFlagged, 2, 2, 'split')).toHaveLength(0);
  });

  it('renders transparent outer corners, unified hidden+flagged contour, revealed-only dividers, reduced digits, and single-color flag icon in Clean mode', () => {
    const { canvas, fills, pathFills, pathStrokes, texts } = createMockCanvas();
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => true,
        getUiTheme: () => 'clean',
      },
    });

    const hiddenBoard: PublicCellState[] = [
      'hidden', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const values = new Int8Array([1, 2, -1, -1, -1, -1, -1, -1, -1]);

    // Initial render: transparent outer corners (no opaque CLEAN_BOARD_BG slab), unified CLEAN_HIDDEN_BG fill, zero grid lines.
    renderer.render({
      boardKey: 'clean-island-test',
      width: 3,
      height: 3,
      cells: hiddenBoard,
      values,
      nowMs: 1000,
    });
    expect(fills[0]?.style).toBe(CLEAN_REVEALED_BG);
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')).toBe(true);
    expect(fills.some((f) => f.style === '#292724')).toBe(false); // zero unrevealed grid lines

    // Reveal two adjacent cells + flag one cell => animations active, single unified unrevealed+flagged contour & stroke, interior revealed divider, single-color flag icon (no isolated flag box or red).
    fills.length = 0;
    pathFills.length = 0;
    pathStrokes.length = 0;
    texts.length = 0;

    const updatedBoard: PublicCellState[] = [
      'revealed', 'revealed', 'flagged',
      'hidden', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    renderer.render({
      boardKey: 'clean-island-test',
      width: 3,
      height: 3,
      cells: updatedBoard,
      values,
      nowMs: 1060,
    });
    expect(renderer.hasActiveAnimations(1060)).toBe(true);
    expect(CLEAN_REVEALED_CONTOUR).toBe(CLEAN_ISLAND_FRAME);
    expect(CLEAN_FLAGGED_CONTOUR).toBe(CLEAN_ISLAND_FRAME);
    // Frame 0 (alpha = 0): cell 2 stays seamlessly inside CLEAN_HIDDEN_BG evenodd (no premature dark border or square cover).
    expect(pathFills.filter((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')).toHaveLength(1);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);
    expect(pathFills.some((f) => f.style === CLEAN_FLAGGED_BG)).toBe(false);
    expect(pathStrokes.filter((st) => st.style === CLEAN_REVEALED_BG)).toHaveLength(0);
    expect(pathStrokes.filter((st) => st.style === CLEAN_ISLAND_FRAME)).toHaveLength(0);
    // Single-color flat flag icon (zero red #ca3431 in Clean mode).
    expect(pathFills.some((f) => f.style === '#ca3431')).toBe(false);
    // Divider ticks between revealed cells wait until both cells finish their reveal wave (no early edge patches).
    expect(pathStrokes.filter((st) => st.style === CLEAN_REVEALED_DIVIDER)).toHaveLength(0);
    expect(fills.some((f) => f.style === '#292724')).toBe(false); // still zero hidden grid lines

    // Mid-animation (nowMs: 1120): single-pass rounded flag body fades smoothly with alpha in (0, 1).
    pathFills.length = 0;
    renderer.render({
      boardKey: 'clean-island-test',
      width: 3,
      height: 3,
      cells: updatedBoard,
      values,
      nowMs: 1120,
    });
    const midFlagFills = pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG);
    expect(midFlagFills.length).toBeGreaterThanOrEqual(1);
    expect(midFlagFills[0]!.alpha).toBeGreaterThan(0);
    expect(midFlagFills[0]!.alpha).toBeLessThan(1);
    expect(pathFills.filter((f) => f.style === CLEAN_REVEALED_BG && f.rule === 'evenodd')).toHaveLength(0);

    // After animations settle, the flagged tile forms its exact inset contour and digits render crisp, centered, and at reduced font size (0.48 * cellSize).
    pathFills.length = 0;
    texts.length = 0;
    pathStrokes.length = 0;
    renderer.render({
      boardKey: 'clean-island-test',
      width: 3,
      height: 3,
      cells: updatedBoard,
      values,
      nowMs: 1400,
    });
    const updatedFlagFills = pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG);
    expect(updatedFlagFills.length).toBeGreaterThanOrEqual(1);
    const cellSize = canvas.width / 3;
    const expectedFrameW = Math.max(1.5, Math.min(2.6, cellSize * 0.085));
    expect(
      updatedFlagFills[0]?.arcTos.some(
        (pt) => Math.abs(pt.x1 - (2 * cellSize + expectedFrameW)) < 0.01 && Math.abs(pt.y1 - (cellSize - expectedFrameW)) < 0.01,
      ),
    ).toBe(true);
    const s = canvas.width / 3;
    const expectedFontPx = Math.max(10, Math.round(s * 0.48));
    expect(renderer.hasActiveAnimations(1400)).toBe(false);
    expect(texts.map((t) => t.text)).toEqual(['1', '2']);
    expect(texts[0]?.font).toContain(`${expectedFontPx}px`);
    // Exactly 1 subtle interior divider tick between the 2 adjacent settled revealed cells (zero ticks on outer/flagged edges).
    const dividerStrokes = pathStrokes.filter((st) => st.style === CLEAN_REVEALED_DIVIDER);
    expect(dividerStrokes).toHaveLength(1);
    expect(dividerStrokes[0]?.lineCap).toBe('round');
    expect(dividerStrokes[0]?.moveCount).toBe(1);

    // Diagonal flagged cells keep separate rounded inner grey squares (zero inner-grey quadCurves);
    // the dark outer border curves around adjacent hidden cells via unrevLoops (evenodd).
    pathFills.length = 0;
    pathStrokes.length = 0;
    const diagBoard: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'hidden', 'flagged', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    renderer.render({
      boardKey: 'clean-diag-test',
      width: 3,
      height: 3,
      cells: diagBoard,
      values,
      nowMs: 2000,
    });
    expect(pathStrokes.filter((st) => st.style === CLEAN_REVEALED_DIVIDER)).toHaveLength(0);
    expect(pathFills.filter((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')).toHaveLength(1);
    const diagFlagFills = pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG);
    expect(diagFlagFills).toHaveLength(2);
    expect(
      diagFlagFills[0]?.arcTos.some(
        (pt) => Math.abs(pt.x1 - (cellSize - expectedFrameW)) < 0.01 && Math.abs(pt.y1 - (cellSize - expectedFrameW)) < 0.01,
      ),
    ).toBe(true);
    expect(diagFlagFills.some((f) => f.quadCurves.length > 0)).toBe(false);
    expect(pathStrokes.filter((st) => st.style === CLEAN_REVEALED_BG)).toHaveLength(0);
    expect(pathStrokes.filter((st) => st.style === CLEAN_ISLAND_FRAME)).toHaveLength(0);
    expect(pathFills.some((f) => f.style === '#ca3431')).toBe(false);

    // L-shape of 3 revealed cells => zero outer dark outline on revealed cells, only 2 interior revealed dividers.
    pathFills.length = 0;
    pathStrokes.length = 0;
    const lBoard: PublicCellState[] = [
      'revealed', 'hidden', 'hidden',
      'revealed', 'revealed', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    renderer.render({
      boardKey: 'clean-l-test',
      width: 3,
      height: 3,
      cells: lBoard,
      values,
      nowMs: 2000,
    });
    expect(pathFills.filter((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')).toHaveLength(1);
    expect(pathStrokes.filter((st) => st.style === CLEAN_ISLAND_FRAME)).toHaveLength(0);
    const lDividers = pathStrokes.find((st) => st.style === CLEAN_REVEALED_DIVIDER);
    expect(lDividers?.lineCap).toBe('round');
    expect(lDividers?.moveCount).toBe(2);

    // Classic mode preserves original tiled cell rendering and two-tone red flag.
    fills.length = 0;
    pathFills.length = 0;
    pathStrokes.length = 0;
    texts.length = 0;
    const classicRenderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => false,
        getUiTheme: () => 'classic',
      },
    });
    classicRenderer.render({
      boardKey: 'classic-test',
      width: 3,
      height: 3,
      cells: updatedBoard,
      values,
      nowMs: 1400,
    });

    expect(fills[0]?.style).toBe('#22211e');
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')).toBe(false);
    expect(pathStrokes.some((st) => st.style === CLEAN_REVEALED_DIVIDER)).toBe(false);
    expect(pathFills.some((f) => f.style === '#ca3431')).toBe(true); // classic keeps red flag
    expect(texts.map((t) => t.text)).toEqual(['1', '2']);

    // Dynamic theme switching re-renders immediately.
    fills.length = 0;
    pathFills.length = 0;
    classicRenderer.setUiTheme('clean');
    expect(fills[0]?.style).toBe(CLEAN_REVEALED_BG);
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')).toBe(true);
  });

  it('renders shared minimal play headers and live quick theme toggle state in Match and Solo views', () => {
    const fakeClient = {
      getSelfElapsedMs: () => 5200,
      getSnapshot: () => makeSnapshot(makeMatch()),
    } as unknown as GameClient;

    const matchClassic = new MatchViewController(
      fakeClient, () => {}, () => {}, () => true,
      undefined, undefined, undefined,
      () => 'classic',
    );
    const matchClassicHtml = matchClassic.render(makeSnapshot(makeMatch()));
    expect(matchClassicHtml).toContain('id="match-clean-header"');
    expect(matchClassicHtml).toContain('id="btn-match-clean-exit"');
    expect(matchClassicHtml).toContain('id="match-clean-mines"');
    expect(matchClassicHtml).toContain('id="match-clean-elapsed"');
    expect(matchClassicHtml).toContain('id="btn-match-clean-details"');
    expect(matchClassicHtml).toMatch(/id="btn-match-clean-theme"[^>]*aria-pressed="false"/);
    expect(matchClassicHtml).toContain('id="btn-match-clean-settings"');
    expect(matchClassicHtml).toContain('class="mode-icon-svg"');
    expect(matchClassicHtml).toContain('class="mode-switch-label"');
    // Classic DOM IDs remain intact
    expect(matchClassicHtml).toContain('id="match-opp-bar"');
    expect(matchClassicHtml).toContain('id="match-self-bar"');
    expect(matchClassicHtml).toContain('id="btn-mode-reveal"');
    expect(matchClassicHtml).toContain('id="btn-mode-flag"');

    const matchClean = new MatchViewController(
      fakeClient, () => {}, () => {}, () => true,
      undefined, undefined, undefined,
      () => 'clean',
    );
    expect(matchClean.render(makeSnapshot(makeMatch()))).toMatch(
      /id="btn-match-clean-theme"[^>]*aria-pressed="true"/,
    );

    const memStore = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const soloStore = new SoloRunStore(memStore);
    const soloClean = new SoloViewController(
      fakeClient,
      soloStore,
      () => {},
      () => {},
      () => {},
      () => true,
      undefined,
      () => 'clean',
    );
    soloClean.startRun({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 } });
    const soloHtml = soloClean.render(makeSnapshot(null));
    expect(soloHtml).toContain('id="solo-clean-header"');
    expect(soloHtml).toContain('id="btn-solo-clean-menu"');
    expect(soloHtml).toContain('id="btn-solo-clean-restart"');
    expect(soloHtml).toContain('id="solo-clean-mines"');
    expect(soloHtml).toContain('id="solo-clean-elapsed"');
    expect(soloHtml).toMatch(/id="btn-solo-clean-theme"[^>]*aria-pressed="true"/);
    expect(soloHtml).toContain('id="btn-solo-clean-settings"');
    expect(soloHtml).toContain('solo-play-header-classic');
    expect(soloHtml).toContain('class="mode-icon-svg"');
    expect(soloHtml).toContain('id="solo-btn-mode-reveal"');
    expect(soloHtml).toContain('id="solo-btn-mode-flag"');
    expect(soloHtml).toContain('id="solo-postgame-bar"');
    expect(soloHtml).toContain('id="btn-solo-start-new-game"');
    expect(soloHtml).toContain('data-postgame-preset="intermediate"');
  });

  it('triggers pan-aware delayed mobile touch hover and chord-preview highlight in both classic and clean modes', () => {
    vi.useFakeTimers();
    try {
      const makeEventTarget = () => {
        const listeners = new Map<string, Set<EventListener>>();
        return {
          addEventListener: vi.fn((type: string, cb: EventListener) => {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type)!.add(cb);
          }),
          removeEventListener: vi.fn((type: string, cb: EventListener) => {
            listeners.get(type)?.delete(cb);
          }),
          dispatch(type: string, ev: Record<string, unknown>) {
            for (const cb of listeners.get(type) ?? []) {
              cb(ev as unknown as Event);
            }
          },
        };
      };

      const fakeWin = makeEventTarget();
      vi.stubGlobal('window', {
        ...fakeWin,
        devicePixelRatio: 1,
        innerWidth: 400,
        innerHeight: 800,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      });

      for (const theme of ['classic', 'clean'] as const) {
        const { canvas, fills } = createMockCanvas();
        const viewport = makeEventTarget();
        const canvasTarget = makeEventTarget();
        Object.assign(viewport, {
          clientWidth: 102,
          clientHeight: 102,
          style: {} as Record<string, string>,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 102, height: 102 }),
        });
        Object.assign(canvas, {
          parentElement: viewport,
          addEventListener: canvasTarget.addEventListener,
          removeEventListener: canvasTarget.removeEventListener,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 102, height: 102 }),
        });

        let currentInputMode: 'reveal' | 'flag' = 'reveal';
        const renderer = new BoardRenderer(canvas, {
          interactive: true,
          callbacks: {
            isInputEnabled: () => true,
            isLeftClickChordEnabled: () => true,
            getInputMode: () => currentInputMode,
            getUiTheme: () => theme,
            isTouchHoverEnabled: () => true,
          },
        });
        const cells: PublicCellState[] = [
          'hidden', 'hidden', 'hidden',
          'hidden', 'revealed', 'hidden',
          'hidden', 'hidden', 'hidden',
        ];
        const values = new Int8Array([-1, -1, -1, -1, 1, -1, -1, -1, -1]);
        renderer.render({ boardKey: `touch-chord-${theme}`, width: 3, height: 3, cells, values, nowMs: 0 });

        const chordColor = theme === 'clean' ? '#2c2a26' : '#292724';
        const hoverColor = theme === 'clean' ? '#3e3c37' : '#413e3a';
        const hasChordFill = () => fills.some((f) => f.style === chordColor);
        const hasHoverFill = () => fills.some((f) => f.style === hoverColor);

        // Press revealed number (1,1): NEVER activates synchronously on touchstart.
        fills.length = 0;
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 1, clientX: 51, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        expect(hasChordFill()).toBe(false);

        // After TOUCH_HOVER_DELAY_MS while stationary (< 8px), chord preview activates.
        fills.length = 0;
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS);
        expect(hasChordFill()).toBe(true);

        // Holding steady past long-press (210ms) and > 600ms synthetic mouse window keeps chord preview active without flickering.
        fills.length = 0;
        vi.advanceTimersByTime(800);
        // Contextmenu on viewport during long touch hold is prevented, and synthetic mouseleave/mousemove are ignored while touch is active.
        const ctxPrevent = vi.fn();
        viewport.dispatch('contextmenu', { preventDefault: ctxPrevent });
        expect(ctxPrevent).toHaveBeenCalledTimes(1);
        canvasTarget.dispatch('mouseleave', {});
        renderer.render({ boardKey: `touch-chord-${theme}`, width: 3, height: 3, cells, values, nowMs: 900 });
        expect(hasChordFill()).toBe(true);

        // Window blur clears active touch highlight and resets suppression cleanly.
        fills.length = 0;
        fakeWin.dispatch('blur', {});
        expect(hasChordFill()).toBe(false);

        // Next touch after blur works normally.
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 10, clientX: 51, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        fills.length = 0;
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS);
        expect(hasChordFill()).toBe(true);

        // Release clears chord preview.
        fills.length = 0;
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 10, clientX: 51, clientY: 51 }],
        });
        expect(hasChordFill()).toBe(false);

        // Holding steady on a revealed number in Flag mode also keeps chord preview active indefinitely past 210ms.
        currentInputMode = 'flag';
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 11, clientX: 51, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        fills.length = 0;
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS);
        expect(hasChordFill()).toBe(true);
        fills.length = 0;
        vi.advanceTimersByTime(600);
        renderer.render({ boardKey: `touch-chord-${theme}`, width: 3, height: 3, cells, values, nowMs: 1600 });
        expect(hasChordFill()).toBe(true);
        fills.length = 0;
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 11, clientX: 51, clientY: 51 }],
        });
        expect(hasChordFill()).toBe(false);
        currentInputMode = 'reveal';

        // Press hidden cell (0,0) and stay stationary => hover highlight activates after delay.
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 2, clientX: 15, clientY: 15 }],
          preventDefault: vi.fn(),
        });
        fills.length = 0;
        expect(hasHoverFill()).toBe(false);
        // Sub-threshold movement (8px < 10px) does not cancel pending hover.
        viewport.dispatch('touchmove', {
          touches: [{ identifier: 2, clientX: 23, clientY: 15 }],
          preventDefault: vi.fn(),
        });
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS);
        expect(hasHoverFill()).toBe(true);

        // Move >= 10px => cancels hover immediately and suppresses it until touchend.
        fills.length = 0;
        viewport.dispatch('touchmove', {
          touches: [{ identifier: 2, clientX: 26, clientY: 15 }],
          preventDefault: vi.fn(),
        });
        expect(hasHoverFill()).toBe(false);
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 2, clientX: 26, clientY: 15 }],
        });

        // Moving >= 10px BEFORE delay cancels pending timer so highlight never appears.
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 3, clientX: 51, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        viewport.dispatch('touchmove', {
          touches: [{ identifier: 3, clientX: 62, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        fills.length = 0;
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS + 50);
        expect(hasChordFill()).toBe(false);
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 3, clientX: 62, clientY: 51 }],
        });

        // Multi-finger pinch suppresses chord preview immediately.
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 4, clientX: 51, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS);
        fills.length = 0;
        viewport.dispatch('touchstart', {
          touches: [
            { identifier: 4, clientX: 51, clientY: 51 },
            { identifier: 5, clientX: 90, clientY: 90 },
          ],
          preventDefault: vi.fn(),
        });
        expect(hasChordFill()).toBe(false);
        viewport.dispatch('touchcancel', { touches: [], changedTouches: [] });

        // Disabling touch hover prevents highlights entirely.
        renderer.setTouchHoverEnabled(false);
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 6, clientX: 51, clientY: 51 }],
          preventDefault: vi.fn(),
        });
        fills.length = 0;
        vi.advanceTimersByTime(TOUCH_HOVER_DELAY_MS + 50);
        expect(hasChordFill()).toBe(false);
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 6, clientX: 51, clientY: 51 }],
        });
        renderer.destroy();
      }

      // Single-finger panning works at 100% zoom (both active and post-game) while keeping min zoom at 100%.
      {
        const { canvas } = createMockCanvas();
        const viewport = makeEventTarget();
        const canvasTarget = makeEventTarget();
        Object.assign(viewport, {
          clientWidth: 300,
          clientHeight: 300,
          style: {} as Record<string, string>,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
        });
        Object.assign(canvas, {
          parentElement: viewport,
          addEventListener: canvasTarget.addEventListener,
          removeEventListener: canvasTarget.removeEventListener,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 320 }),
        });
        const onReveal = vi.fn();
        let enabled = false; // post-game / disabled board at 100% zoom still allows single-finger pan
        const renderer = new BoardRenderer(canvas, {
          interactive: true,
          callbacks: {
            isInputEnabled: () => enabled,
            onReveal,
          },
        });
        renderer.render({
          boardKey: 'pan-100-test',
          width: 30,
          height: 16,
          cells: new Array(480).fill('hidden'),
          values: new Int8Array(480).fill(-1),
          nowMs: 0,
        });
        expect(renderer.getZoom()).toBe(1);
        const getCam = () => (renderer as unknown as { camera: { panX: number; panY: number } }).camera;
        const camBefore = { ...getCam() };
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 20, clientX: 150, clientY: 150 }],
          preventDefault: vi.fn(),
        });
        viewport.dispatch('touchmove', {
          touches: [{ identifier: 20, clientX: 110, clientY: 140 }],
          preventDefault: vi.fn(),
        });
        expect(renderer.getZoom()).toBe(1);
        expect(canvas.style.transform).toBe('');
        expect(getCam().panX).not.toBe(camBefore.panX);
        expect(getCam().panY).not.toBe(camBefore.panY);
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 20, clientX: 110, clientY: 140 }],
        });
        expect(onReveal).not.toHaveBeenCalled();

        // Active play at 100% zoom also pans with 1 finger without triggering reveal tap.
        enabled = true;
        const camBeforeActive = { ...getCam() };
        viewport.dispatch('touchstart', {
          touches: [{ identifier: 21, clientX: 150, clientY: 150 }],
          preventDefault: vi.fn(),
        });
        viewport.dispatch('touchmove', {
          touches: [{ identifier: 21, clientX: 190, clientY: 160 }],
          preventDefault: vi.fn(),
        });
        expect(renderer.getZoom()).toBe(1);
        expect(canvas.style.transform).toBe('');
        expect(getCam().panX).not.toBe(camBeforeActive.panX);
        expect(getCam().panY).not.toBe(camBeforeActive.panY);
        viewport.dispatch('touchend', {
          touches: [],
          changedTouches: [{ identifier: 21, clientX: 190, clientY: 160 }],
        });
        expect(onReveal).not.toHaveBeenCalled();
        renderer.destroy();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists numberColorMode and touchHoverHighlight and applies monochrome digits immediately', () => {
    const fakeWin = createMemoryWindow();
    vi.stubGlobal('window', fakeWin);

    expect(DEFAULT_NUMBER_COLOR_MODE).toBe('colored');
    expect(isNumberColorMode('colored')).toBe(true);
    expect(isNumberColorMode('monochrome')).toBe(true);
    expect(isNumberColorMode('rainbow')).toBe(false);
    expect(loadNumberColorMode()).toBe('colored');
    saveNumberColorMode('monochrome');
    expect(loadNumberColorMode()).toBe('monochrome');
    fakeWin.localStorage.setItem('ms_comp_number_color_mode', 'bogus');
    expect(loadNumberColorMode()).toBe('colored');

    expect(DEFAULT_TOUCH_HOVER_HIGHLIGHT).toBe(true);
    expect(loadTouchHoverHighlight()).toBe(true);
    saveTouchHoverHighlight(false);
    expect(loadTouchHoverHighlight()).toBe(false);
    saveTouchHoverHighlight(true);
    expect(loadTouchHoverHighlight()).toBe(true);

    const monoDark = resolveBoardPalette('clean', DEFAULT_BOARD_COLORS, 'monochrome');
    const monoLight = resolveBoardPalette(
      'clean',
      { unrevealed: '#e2e8f0', revealed: '#f4f1ea' },
      'monochrome',
    );
    expect(monoDark.cleanFlaggedBg).toBe('#494640');
    expect(monoDark.cleanFlaggedBg).not.toBe(monoDark.cleanHiddenBg);
    for (let d = 1; d <= 8; d++) {
      expect(monoDark.digitColors[d]).toBe('#f0f0ed');
      expect(monoLight.digitColors[d]).toBe('#141413');
    }

    const { canvas, texts } = createMockCanvas();
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => false,
        getUiTheme: () => 'clean',
        getNumberColorMode: () => 'colored',
      },
    });
    const cells: PublicCellState[] = ['revealed', 'revealed', 'revealed', 'hidden'];
    const values = new Int8Array([1, 2, 3, -1]);
    renderer.render({ boardKey: 'mono-test', width: 2, height: 2, cells, values, nowMs: 1000 });
    expect(new Set(texts.map((t) => t.style)).size).toBe(3);

    texts.length = 0;
    renderer.setNumberColorMode('monochrome');
    expect(texts.map((t) => t.style)).toEqual(['#f0f0ed', '#f0f0ed', '#f0f0ed']);
  });

  it('persists custom board colors, normalizes hex values, and removes cleared keys', () => {
    const fakeWin = createMemoryWindow();
    vi.stubGlobal('window', fakeWin);

    expect(DEFAULT_BOARD_COLORS).toEqual({ unrevealed: null, revealed: null });
    expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });
    expect(normalizeHexColor('#AABBCC')).toBe('#aabbcc');
    expect(normalizeHexColor('  #123456 ')).toBe('#123456');
    expect(normalizeHexColor('#fff')).toBeNull();
    expect(normalizeHexColor('not-a-hex')).toBeNull();

    saveBoardColors({ unrevealed: '#4A5568', revealed: '#F4F1EA' });
    expect(loadBoardColors()).toEqual({ unrevealed: '#4a5568', revealed: '#f4f1ea' });

    fakeWin.localStorage.setItem('ms_comp_board_color_unrevealed', 'bad-value');
    expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: '#f4f1ea' });

    saveBoardColors({ unrevealed: null, revealed: null });
    expect(fakeWin.store.has('ms_comp_board_color_unrevealed')).toBe(false);
    expect(fakeWin.store.has('ms_comp_board_color_revealed')).toBe(false);
  });

  it('derives high-contrast digit and flag polarity from custom color luminance', () => {
    expect(getRelativeLuminance('#000000')).toBeCloseTo(0, 4);
    expect(getRelativeLuminance('#ffffff')).toBeCloseTo(1, 4);
    expect(isLightColor('#22211e')).toBe(false);
    expect(isLightColor('#f4f1ea')).toBe(true);

    const lightPalette = resolveBoardPalette('clean', {
      unrevealed: '#e2e8f0',
      revealed: '#f4f1ea',
    });
    expect(lightPalette.isLightRevealed).toBe(true);
    expect(lightPalette.isLightUnrevealed).toBe(true);
    expect(lightPalette.contrastText).toBe('#141413');
    expect(lightPalette.digitColors[1]).toBe(LIGHT_BG_DIGIT_COLORS[1]);
    expect(lightPalette.classicFlagPole).toBe('#1c1b19');
    expect(lightPalette.cleanHiddenBg).toBe('#e2e8f0');
    expect(lightPalette.cleanRevealedBg).toBe('#f4f1ea');
    for (let d = 1; d <= 8; d++) {
      expect(getContrastRatio(lightPalette.digitColors[d]!, '#f4f1ea')).toBeGreaterThanOrEqual(3);
    }

    // Saturated custom revealed color falls back to high-contrast ink for clashing digits.
    const redPalette = resolveBoardPalette('classic', {
      unrevealed: '#333333',
      revealed: '#cc3333',
    });
    for (let d = 1; d <= 8; d++) {
      expect(getContrastRatio(redPalette.digitColors[d]!, '#cc3333')).toBeGreaterThanOrEqual(3);
    }
  });

  it('applies custom board colors immediately in both classic and clean modes via setBoardColors()', () => {
    const { canvas, fills, pathFills, texts } = createMockCanvas();
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => false,
        getUiTheme: () => 'clean',
        getBoardColors: () => ({ unrevealed: '#455a64', revealed: '#f4f1ea' }),
      },
    });
    const cells: PublicCellState[] = [
      'revealed', 'hidden',
      'flagged', 'revealed',
    ];
    const values = new Int8Array([1, -1, -1, 2]);

    renderer.render({
      boardKey: 'custom-color-clean',
      width: 2,
      height: 2,
      cells,
      values,
      nowMs: 1000,
    });
    expect(pathFills.some((f) => f.style === '#455a64' && f.rule === 'evenodd')).toBe(true);
    expect(fills.some((f) => f.style === '#f4f1ea')).toBe(true);
    expect(texts.find((t) => t.text === '1')?.style).toBe(LIGHT_BG_DIGIT_COLORS[1]);

    // Switching to classic preserves custom colors and updates immediately.
    fills.length = 0;
    pathFills.length = 0;
    texts.length = 0;
    renderer.setUiTheme('classic');
    expect(fills.some((f) => f.style === '#455a64')).toBe(true);
    expect(fills.some((f) => f.style === '#f4f1ea')).toBe(true);
    expect(texts.find((t) => t.text === '2')?.style).toBe(LIGHT_BG_DIGIT_COLORS[2]);

    // setBoardColors re-renders immediately and is not overwritten by subsequent render().
    fills.length = 0;
    renderer.setBoardColors({ unrevealed: '#1e3a5f', revealed: '#102030' });
    expect(fills.some((f) => f.style === '#1e3a5f')).toBe(true);
    expect(fills.some((f) => f.style === '#102030')).toBe(true);
    fills.length = 0;
    renderer.render({
      boardKey: 'custom-color-clean',
      width: 2,
      height: 2,
      cells,
      values,
      nowMs: 1050,
    });
    expect(fills.some((f) => f.style === '#1e3a5f')).toBe(true);
    expect(fills.some((f) => f.style === '#102030')).toBe(true);
  });

  it('scopes wheel zoom toward cursor and middle-click drag pan to desktopCameraControls and cleans up', () => {
    vi.useFakeTimers();
    try {
      const makeEventTarget = () => {
        const listeners = new Map<string, Set<EventListener>>();
        return {
          listeners,
          addEventListener: vi.fn((type: string, cb: EventListener) => {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type)!.add(cb);
          }),
          removeEventListener: vi.fn((type: string, cb: EventListener) => {
            listeners.get(type)?.delete(cb);
          }),
          dispatch(type: string, ev: Record<string, unknown>) {
            for (const cb of listeners.get(type) ?? []) {
              cb(ev as unknown as Event);
            }
          },
          listenerCount(type: string) {
            return listeners.get(type)?.size ?? 0;
          },
        };
      };

      const fakeWin = makeEventTarget();
      vi.stubGlobal('window', {
        ...fakeWin,
        devicePixelRatio: 1,
        innerWidth: 1024,
        innerHeight: 768,
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      });

      const { canvas } = createMockCanvas();
      const viewport = makeEventTarget();
      const canvasTarget = makeEventTarget();
      Object.assign(viewport, {
        clientWidth: 400,
        clientHeight: 400,
        style: {} as Record<string, string>,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      });
      Object.assign(canvas, {
        parentElement: viewport,
        addEventListener: canvasTarget.addEventListener,
        removeEventListener: canvasTarget.removeEventListener,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 144, height: 144 }),
      });

      const onZoomChange = vi.fn();
      const soloRenderer = new BoardRenderer(canvas, {
        interactive: true,
        desktopCameraControls: true,
        callbacks: { onZoomChange, isInputEnabled: () => true },
      });
      soloRenderer.render({
        boardKey: 'solo-cam-test',
        width: 4,
        height: 4,
        cells: new Array(16).fill('hidden'),
        values: new Int8Array(16).fill(-1),
        nowMs: 0,
      });

      expect(viewport.listenerCount('mousedown')).toBe(1);
      expect(viewport.listenerCount('auxclick')).toBe(1);
      expect(fakeWin.listenerCount('mousemove')).toBe(1);
      expect(fakeWin.listenerCount('blur')).toBe(1);

      const wheelPrevent = vi.fn();
      viewport.dispatch('wheel', {
        deltaY: -120,
        deltaX: 0,
        deltaMode: 0,
        clientX: 220,
        clientY: 180,
        preventDefault: wheelPrevent,
      });
      expect(wheelPrevent).toHaveBeenCalledTimes(1);
      const zoomAfterWheel = soloRenderer.getZoom();
      expect(zoomAfterWheel).toBeGreaterThan(1);
      expect(onZoomChange).toHaveBeenCalledWith(zoomAfterWheel);

      // Trackpad pinch (ctrlKey + small deltaY) zooms smoothly and prevents browser page zoom.
      const pinchPrevent = vi.fn();
      viewport.dispatch('wheel', {
        deltaY: -10,
        deltaX: 0,
        deltaMode: 0,
        ctrlKey: true,
        clientX: 220,
        clientY: 180,
        preventDefault: pinchPrevent,
      });
      expect(pinchPrevent).toHaveBeenCalledTimes(1);
      expect(soloRenderer.getZoom()).toBeGreaterThan(zoomAfterWheel);

      // Middle-click mousedown and auxclick prevent default auto-scroll and pan via window mousemove.
      const getCam = () => (soloRenderer as unknown as { camera: { panX: number; panY: number } }).camera;
      const camBeforePan = { ...getCam() };
      const downPrevent = vi.fn();
      const auxPrevent = vi.fn();
      viewport.dispatch('mousedown', { button: 1, clientX: 100, clientY: 100, preventDefault: downPrevent });
      viewport.dispatch('auxclick', { button: 1, preventDefault: auxPrevent });
      expect(downPrevent).toHaveBeenCalledTimes(1);
      expect(auxPrevent).toHaveBeenCalledTimes(1);
      expect(canvas.style.cursor).toBe('grabbing');

      fakeWin.dispatch('mousemove', { buttons: 4, clientX: 130, clientY: 120 });
      expect(canvas.style.transform).toBe('');
      expect(getCam().panX).not.toBe(camBeforePan.panX);
      expect(getCam().panY).not.toBe(camBeforePan.panY);

      fakeWin.dispatch('mouseup', { button: 1, clientX: 130, clientY: 120 });
      expect(canvas.style.cursor).toBe('pointer');

      soloRenderer.destroy();
      expect(viewport.listenerCount('mousedown')).toBe(0);
      expect(viewport.listenerCount('auxclick')).toBe(0);
      expect(fakeWin.listenerCount('mousemove')).toBe(0);
      expect(fakeWin.listenerCount('blur')).toBe(0);

      // Without desktopCameraControls (multiplayer), wheel at 100% does not zoom and middle-click is ignored.
      const mpZoomSpy = vi.fn();
      const mpRenderer = new BoardRenderer(canvas, {
        interactive: true,
        callbacks: { onZoomChange: mpZoomSpy, isInputEnabled: () => true },
      });
      mpRenderer.render({
        boardKey: 'mp-cam-test',
        width: 4,
        height: 4,
        cells: new Array(16).fill('hidden'),
        values: new Int8Array(16).fill(-1),
        nowMs: 0,
      });
      expect(viewport.listenerCount('mousedown')).toBe(0);
      expect(viewport.listenerCount('auxclick')).toBe(0);
      const mpWheelPrevent = vi.fn();
      viewport.dispatch('wheel', {
        deltaY: -120,
        deltaX: 0,
        deltaMode: 0,
        clientX: 200,
        clientY: 200,
        preventDefault: mpWheelPrevent,
      });
      expect(mpWheelPrevent).not.toHaveBeenCalled();
      expect(mpRenderer.getZoom()).toBe(1);
      expect(mpZoomSpy).not.toHaveBeenCalled();
      mpRenderer.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-flags remaining unflagged mines on win with flag_place animation across classic and clean themes', () => {
    for (const theme of ['classic', 'clean'] as const) {
      const { canvas, fills, pathFills } = createMockCanvas();
      const renderer = new BoardRenderer(canvas, {
        interactive: false,
        callbacks: {
          isAnimationsEnabled: () => true,
          getUiTheme: () => theme,
        },
      });
      const baseCells: PublicCellState[] = [
        'revealed', 'hidden',
        'revealed', 'mine_hit',
      ];
      const values = new Int8Array([1, -1, 1, -1]);

      // Baseline render before win.
      renderer.render({
        boardKey: `auto-flag-${theme}`,
        width: 2,
        height: 2,
        cells: baseCells,
        values,
        nowMs: 1000,
      });

      // Win render converts hidden mine at idx 1 to flag (leaving mine_hit at idx 3 untouched) and animates flag_place.
      fills.length = 0;
      pathFills.length = 0;
      renderer.render({
        boardKey: `auto-flag-${theme}`,
        width: 2,
        height: 2,
        cells: baseCells,
        values,
        autoFlagMines: [1, 3],
        nowMs: 1040,
      });
      expect(renderer.hasActiveAnimations(1040)).toBe(true);

      // No unflagged mine icons drawn (mine_hit draws #fca5a5, unflagged overlay mines draw #cbd5e1/#1e293b).
      expect(pathFills.some((f) => f.style === '#cbd5e1')).toBe(false);
      expect(pathFills.some((f) => f.style === '#1e293b')).toBe(false);
      // Classic uses red triangle flag; Clean uses single-color flat flag silhouette (zero red).
      if (theme === 'classic') {
        expect(pathFills.some((f) => f.style === '#ca3431')).toBe(true);
        expect(fills.some((f) => f.style === '#4a1616')).toBe(true);
      } else {
        // On frame 0 (t = 0) contentAlpha is 0; render mid-transition (nowMs: 1080) to verify the flat #f0f0ed flag icon.
        renderer.render({
          boardKey: `auto-flag-${theme}`,
          width: 2,
          height: 2,
          cells: baseCells,
          values,
          autoFlagMines: [1, 3],
          nowMs: 1080,
        });
        expect(pathFills.some((f) => f.style === '#ca3431')).toBe(false);
        expect(pathFills.some((f) => f.style === '#f0f0ed')).toBe(true);
        expect(pathFills.some((f) => f.style === '#4a1616')).toBe(true);
      }
      // Original cells array is never mutated.
      expect(baseCells[1]).toBe('hidden');
    }
  });

  it('renders Clean reveal wave as cover overlay over final rounded contour with synced corner patches and divider fade', () => {
    const { canvas, fills, pathFills, pathStrokes } = createMockCanvas();
    const anim = new BoardAnimationController({ pacing: 'solo' });
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      anim,
      callbacks: {
        isAnimationsEnabled: () => true,
        getUiTheme: () => 'clean',
      },
    });

    const hiddenBoard: PublicCellState[] = Array.from({ length: 16 }, () => 'hidden');
    const values = new Int8Array(16).fill(1);

    // Baseline all-hidden board at t = 1000.
    renderer.render({
      boardKey: 'clean-wave-contour-sync',
      width: 4,
      height: 4,
      cells: hiddenBoard,
      values,
      nowMs: 1000,
    });

    // Reveal top-left 3x3 minus (2,2) so (2,2) is a permanently hidden cell with a convex
    // top-left corner touching waiting wave cells (2,1) and (1,2) from origin (0,0).
    const pocketBoard: PublicCellState[] = [
      'revealed', 'revealed', 'revealed', 'hidden',
      'revealed', 'revealed', 'revealed', 'hidden',
      'revealed', 'revealed', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden', 'hidden',
    ];
    anim.setNextRevealOrigin({ x: 0, y: 0 });
    fills.length = 0;
    pathFills.length = 0;
    pathStrokes.length = 0;
    renderer.render({
      boardKey: 'clean-wave-contour-sync',
      width: 4,
      height: 4,
      cells: pocketBoard,
      values,
      nowMs: 1050,
    });

    expect(renderer.hasActiveAnimations(1050)).toBe(true);
    const waveHiddenFill = pathFills.find(
      (f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd',
    );
    expect(waveHiddenFill).toBeDefined();

    // While (2,1) & (1,2) are still waiting (t = 0), vertex (2,2) stays sharp (no premature arcTo rounding)
    // and no legacy Part C square corner patch is drawn.
    const s = canvas.width / 4;
    const rOuter = Math.max(3.2, Math.min(7.5, s * 0.23));
    const isCorner22 = (pt: { x1: number; y1: number }) =>
      Math.abs(pt.x1 - 2 * s) < 0.01 && Math.abs(pt.y1 - 2 * s) < 0.01;
    expect(waveHiddenFill!.arcTos.some(isCorner22)).toBe(false);
    expect(
      fills.some(
        (f) =>
          f.style === CLEAN_HIDDEN_BG &&
          Math.abs(f.x - 2 * s) < 0.01 &&
          Math.abs(f.y - 2 * s) < 0.01 &&
          f.w < s * 0.5 &&
          f.h < s * 0.5,
      ),
    ).toBe(false);
    // Waiting cells must not produce settled divider ticks ahead of the wave.
    expect(pathStrokes.filter((st) => st.style === CLEAN_REVEALED_DIVIDER)).toHaveLength(0);

    // Mid-wave (t = 1320): (2,1) and (1,2) are actively revealing; vertex (2,2) stays at full rOuter
    // while the superset convex spandrel cover fades out smoothly in front of it (zero sharp square flash).
    fills.length = 0;
    pathFills.length = 0;
    renderer.render({
      boardKey: 'clean-wave-contour-sync',
      width: 4,
      height: 4,
      cells: pocketBoard,
      values,
      nowMs: 1320,
    });
    const midHiddenFill = pathFills.find(
      (f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd',
    );
    const midCorner22 = midHiddenFill?.arcTos.find(isCorner22);
    expect(midCorner22).toBeDefined();
    expect(midCorner22!.r).toBeCloseTo(rOuter, 3);
    const midCovers = pathFills.filter((f) => f.style === CLEAN_HIDDEN_BG && f.rule === undefined);
    expect(midCovers.some((c) => c.alpha > 0 && c.alpha < 1)).toBe(true);

    // After reveal wave finishes at t = 2000, vertex (2,2) reaches exact rOuter and settled divider ticks render.
    fills.length = 0;
    pathFills.length = 0;
    pathStrokes.length = 0;
    renderer.render({
      boardKey: 'clean-wave-contour-sync',
      width: 4,
      height: 4,
      cells: pocketBoard,
      values,
      nowMs: 2000,
    });

    expect(renderer.hasActiveAnimations(2000)).toBe(false);
    const settledHiddenFill = pathFills.find(
      (f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd',
    );
    const settledCorner22 = settledHiddenFill?.arcTos.find(isCorner22);
    expect(settledCorner22?.r).toBeCloseTo(rOuter, 3);
    expect(pathStrokes.filter((st) => st.style === CLEAN_REVEALED_DIVIDER)).toHaveLength(1);
  });

  it('keeps solo-board-expand and solo-board-exit keyframes free of clip-path and border-radius', () => {
    const cssPath = resolve(process.cwd(), 'apps/web/src/styles.css');
    const css = readFileSync(cssPath, 'utf8');
    const extractBlock = (name: string): string => {
      const start = css.indexOf(`@keyframes ${name}`);
      expect(start).toBeGreaterThanOrEqual(0);
      let depth = 0;
      let started = false;
      for (let i = start; i < css.length; i++) {
        if (css[i] === '{') {
          depth++;
          started = true;
        } else if (css[i] === '}') {
          depth--;
          if (started && depth === 0) {
            return css.slice(start, i + 1);
          }
        }
      }
      return '';
    };

    const expandBlock = extractBlock('solo-board-expand');
    const exitBlock = extractBlock('solo-board-exit');
    expect(expandBlock).not.toMatch(/clip-path|border-radius/i);
    expect(exitBlock).not.toMatch(/clip-path|border-radius/i);
  });

  it('derives opaque locked-flag palette tokens darker than normal flags for dark and light themes', () => {
    const dark = resolveBoardPalette('clean', DEFAULT_BOARD_COLORS);
    expect(dark.cleanLockedFlagBg).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.cleanLockedFlagIcon).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.cleanLockedPadlockColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.classicLockedFlagBg).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.classicLockedFlagPole).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.classicLockedFlagCloth).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark.classicLockedPadlockColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(getRelativeLuminance(dark.cleanLockedFlagBg)).toBeLessThan(
      getRelativeLuminance(dark.cleanFlaggedBg),
    );
    expect(getRelativeLuminance(dark.classicLockedFlagBg)).toBeLessThan(
      getRelativeLuminance(dark.classicHiddenBg),
    );

    const light = resolveBoardPalette('clean', { unrevealed: '#e2e8f0', revealed: '#f4f1ea' });
    expect(light.cleanLockedFlagBg).toMatch(/^#[0-9a-f]{6}$/);
    expect(getRelativeLuminance(light.cleanLockedFlagBg)).toBeLessThan(
      getRelativeLuminance(light.cleanFlaggedBg),
    );
    expect(getRelativeLuminance(light.classicLockedFlagBg)).toBeLessThan(
      getRelativeLuminance(light.classicHiddenBg),
    );
  });

  it('unifies horizontal, vertical, L-shape, diagonal, and locked-normal flag contours without bridge bars', () => {
    const horizMixed: PublicCellState[] = [
      'revealed', 'revealed', 'revealed', 'revealed',
      'revealed', 'locked_flag', 'flagged', 'revealed',
      'revealed', 'revealed', 'revealed', 'revealed',
    ];
    const horizLoops = tracePaddedPredicateLoops(horizMixed, 4, 3, isFlagLikeCell, 'split');
    expect(horizLoops).toHaveLength(1);
    expect(horizLoops[0]).toHaveLength(4);

    const vertPair: PublicCellState[] = [
      'revealed', 'flagged', 'revealed',
      'revealed', 'locked_flag', 'revealed',
      'revealed', 'revealed', 'revealed',
    ];
    const vertLoops = tracePaddedPredicateLoops(vertPair, 3, 3, isFlagLikeCell, 'split');
    expect(vertLoops).toHaveLength(1);
    expect(vertLoops[0]).toHaveLength(4);

    const cellsLocked: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'locked_flag', 'locked_flag',
      'revealed', 'revealed', 'revealed',
    ];
    const lockedLoops = tracePaddedPredicateLoops(cellsLocked, 3, 3, isFlagLikeCell, 'split');
    expect(lockedLoops).toHaveLength(1);
    expect(lockedLoops[0]).toHaveLength(4);

    // L-shape merges into one 6-vertex concave contour.
    const lShape: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'flagged', 'flagged', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const lLoops = tracePaddedPredicateLoops(lShape, 3, 3, isFlagLikeCell, 'split');
    expect(lLoops).toHaveLength(1);
    expect(lLoops[0]).toHaveLength(6);

    // Diagonal pair stays two separate loops.
    const diagPair: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'hidden', 'flagged', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const diagLoops = tracePaddedPredicateLoops(diagPair, 3, 3, isFlagLikeCell, 'split');
    expect(diagLoops).toHaveLength(2);
  });

  it('renders unified flag islands, cover waves, corner patches, locked gradients, and padlock badges without bridge rects', () => {
    const gradients: Array<{ x0: number; y0: number; x1: number; y1: number; stops: Array<[number, string]> }> = [];
    const alphas: number[] = [];
    const arcs: number[] = [];
    const clips: Array<string | undefined> = [];
    const fills: Array<{ style: unknown; x: number; y: number; w: number; h: number }> = [];
    const pathFills: Array<{ style: unknown; rule?: string }> = [];
    let fillStyle: unknown = '#000';
    let strokeStyle: unknown = '#000';
    let globalAlpha = 1;

    const ctx = {
      get fillStyle() { return fillStyle; },
      set fillStyle(v: unknown) { fillStyle = v; },
      get strokeStyle() { return strokeStyle; },
      set strokeStyle(v: unknown) { strokeStyle = v; },
      get globalAlpha() { return globalAlpha; },
      set globalAlpha(v: number) {
        globalAlpha = v;
        alphas.push(v);
      },
      lineWidth: 1,
      lineJoin: 'miter',
      lineCap: 'butt',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        fills.push({ style: fillStyle, x, y, w, h });
      }),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(() => { globalAlpha = 1; }),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arcTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      arc: vi.fn(() => { arcs.push(1); }),
      rect: vi.fn(),
      clip: vi.fn((rule?: string) => { clips.push(rule); }),
      stroke: vi.fn(),
      fill: vi.fn((rule?: string) => { pathFills.push({ style: fillStyle, rule }); }),
      closePath: vi.fn(),
      createLinearGradient: vi.fn((x0: number, y0: number, x1: number, y1: number) => {
        const g = {
          x0,
          y0,
          x1,
          y1,
          stops: [] as Array<[number, string]>,
          addColorStop(offset: number, color: string) {
            this.stops.push([offset, color]);
          },
        };
        gradients.push(g);
        return g;
      }),
    };

    const canvas = {
      width: 0,
      height: 0,
      style: {} as Record<string, string>,
      classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
      getContext: vi.fn(() => ctx),
      parentElement: null,
    } as unknown as HTMLCanvasElement;

    const palette = resolveBoardPalette('clean', DEFAULT_BOARD_COLORS);
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => true,
        getUiTheme: () => 'clean',
      },
    });
    const values = new Int8Array(9).fill(0);

    // 1. Settled locked_flag adjacent to flagged in Clean mode (single-pass per-cell clipped gradient).
    const settledCells: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'locked_flag', 'flagged',
      'revealed', 'revealed', 'revealed',
    ];
    renderer.render({ boardKey: 'lock-grad', width: 3, height: 3, cells: settledCells, values, nowMs: 1000 });
    expect(clips.length).toBeGreaterThanOrEqual(2);
    expect(gradients.length).toBe(2); // two-half alpha gradient across shared edge
    expect(gradients.every((g) => g.stops.length === 2)).toBe(true);
    expect(arcs.length).toBeGreaterThanOrEqual(2);
    expect(alphas.every((a) => a >= 1)).toBe(true);
    expect(pathFills.some((f) => f.style === palette.cleanLockedFlagBg)).toBe(true);

    // 2. Animating flag_place adjacent to settled locked_flag renders rounded two-half gradient on frame 1 (per-corner cover underneath, zero sharp fillRect).
    const beforeAnim: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'locked_flag', 'hidden',
      'revealed', 'revealed', 'revealed',
    ];
    renderer.render({ boardKey: 'lock-anim', width: 3, height: 3, cells: beforeAnim, values, nowMs: 2000 });
    renderer.render({ boardKey: 'lock-anim', width: 3, height: 3, cells: settledCells, values, nowMs: 2010 });
    gradients.length = 0;
    clips.length = 0;
    pathFills.length = 0;
    fills.length = 0;
    alphas.length = 0;
    renderer.render({ boardKey: 'lock-anim', width: 3, height: 3, cells: settledCells, values, nowMs: 2020 });
    expect(alphas.some((a) => a > 0 && a < 1)).toBe(true);
    expect(gradients.length).toBeGreaterThanOrEqual(2);
    expect(gradients.every((g) => g.stops.length === 2)).toBe(true);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);

    // 3. Animating flag_remove adjacent to settled flag fades single-pass parametric body smoothly and leaves zero artifacts after settle.
    const twoFlags: PublicCellState[] = [
      'flagged', 'flagged', 'hidden',
      'revealed', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const oneFlag: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'revealed', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    renderer.render({ boardKey: 'unflag-sync', width: 3, height: 3, cells: twoFlags, values, nowMs: 3000 });
    renderer.render({ boardKey: 'unflag-sync', width: 3, height: 3, cells: oneFlag, values, nowMs: 3010 });
    clips.length = 0;
    fills.length = 0;
    pathFills.length = 0;
    alphas.length = 0;
    renderer.render({ boardKey: 'unflag-sync', width: 3, height: 3, cells: oneFlag, values, nowMs: 3090 });
    expect(alphas.some((a) => a > 0 && a < 1)).toBe(true);
    expect(pathFills.some((f) => f.style === CLEAN_FLAGGED_BG)).toBe(true);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);

    // After unflag completes, only settled unrevealed + single flag remain.
    clips.length = 0;
    fills.length = 0;
    alphas.length = 0;
    renderer.render({ boardKey: 'unflag-sync', width: 3, height: 3, cells: oneFlag, values, nowMs: 3400 });
    expect(fills.filter((f) => f.style === CLEAN_FLAGGED_BG)).toHaveLength(0);
    expect(alphas.every((a) => a >= 1)).toBe(true);

    // 4. L-shape diagonal flag placement animates smoothly via single-pass bodies + concave fillet (no sharp square fillRect).
    const lBase: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'flagged', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const lFull: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'flagged', 'flagged', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    renderer.render({ boardKey: 'l-morph', width: 3, height: 3, cells: lBase, values, nowMs: 4000 });
    renderer.render({ boardKey: 'l-morph', width: 3, height: 3, cells: lFull, values, nowMs: 4010 });
    clips.length = 0;
    fills.length = 0;
    pathFills.length = 0;
    alphas.length = 0;
    renderer.render({ boardKey: 'l-morph', width: 3, height: 3, cells: lFull, values, nowMs: 4090 });
    expect(alphas.some((a) => a > 0 && a < 1)).toBe(true);
    expect(pathFills.some((f) => f.style === CLEAN_FLAGGED_BG)).toBe(true);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);

    // 5. mine_hit -> locked_flag fades rounded silhouette + padlock badge without any CLEAN_HIDDEN_BG cover.
    const hitState: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'mine_hit', 'revealed',
      'revealed', 'revealed', 'revealed',
    ];
    const lockState: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'locked_flag', 'revealed',
      'revealed', 'revealed', 'revealed',
    ];
    renderer.render({ boardKey: 'mine-to-lock', width: 3, height: 3, cells: hitState, values, nowMs: 5000 });
    renderer.render({ boardKey: 'mine-to-lock', width: 3, height: 3, cells: lockState, values, nowMs: 5010 });
    pathFills.length = 0;
    fills.length = 0;
    alphas.length = 0;
    renderer.render({ boardKey: 'mine-to-lock', width: 3, height: 3, cells: lockState, values, nowMs: 5090 });
    expect(alphas.some((a) => a > 0 && a < 1)).toBe(true);
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);

    // 6. Classic settled locked_flag uses opaque background, padlock badge arcs, and no alpha wash.
    alphas.length = 0;
    arcs.length = 0;
    fills.length = 0;
    renderer.setUiTheme('classic');
    renderer.render({ boardKey: 'lock-classic', width: 3, height: 3, cells: settledCells, values, nowMs: 6000 });
    expect(fills.some((f) => f.style === palette.classicLockedFlagBg)).toBe(true);
    expect(fills.some((f) => f.style === 'rgba(0, 0, 0, 0.24)')).toBe(false);
    expect(arcs.length).toBeGreaterThanOrEqual(2);
    expect(alphas.every((a) => a >= 1)).toBe(true);
  });

  it('synchronizes enclosed cell concave corner radii, flush cover dissolve, and digit fade from t = 0', () => {
    expect(sampleCleanTileTransition(0)).toEqual({
      progress: 0,
      contourRadiusFactor: 0,
      coverAlpha: 1,
      contentAlpha: 0,
      contentScale: 0.76,
    });
    expect(sampleCleanTileTransition(0.5)).toEqual({
      progress: 0.5,
      contourRadiusFactor: 0.5,
      coverAlpha: 0.5,
      contentAlpha: 0.5,
      contentScale: 0.88,
    });
    expect(sampleCleanTileTransition(1)).toEqual({
      progress: 1,
      contourRadiusFactor: 1,
      coverAlpha: 0,
      contentAlpha: 1,
      contentScale: 1,
    });

    const { canvas, fills, pathFills, texts } = createMockCanvas();
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => true,
        getUiTheme: () => 'clean',
      },
    });
    const allHidden: PublicCellState[] = Array.from({ length: 9 }, () => 'hidden');
    const centerOpen: PublicCellState[] = [
      'hidden', 'hidden', 'hidden',
      'hidden', 'revealed', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const values = new Int8Array(9).fill(3);

    renderer.render({ boardKey: 'enclosed-sync', width: 3, height: 3, cells: allHidden, values, nowMs: 1000 });
    renderer.render({ boardKey: 'enclosed-sync', width: 3, height: 3, cells: centerOpen, values, nowMs: 1010 });

    const s = canvas.width / 3;
    const rConcave = Math.max(2.6, Math.min(6.0, s * 0.19));
    const isInnerHoleCorner = (a: { x1: number; y1: number }) =>
      a.x1 >= s - 0.5 && a.x1 <= 2 * s + 0.5 && a.y1 >= s - 0.5 && a.y1 <= 2 * s + 0.5;

    // Early frame (nowMs = 1020, raw = 10/180): digit already renders (no 0.22 pop delay),
    // per-corner cover dissolves in place, and all 4 concave hole radii stay at full rConcave (zero sharp square flash).
    fills.length = 0;
    pathFills.length = 0;
    texts.length = 0;
    renderer.render({ boardKey: 'enclosed-sync', width: 3, height: 3, cells: centerOpen, values, nowMs: 1020 });
    const earlyUnrev = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')!;
    const earlyInner = earlyUnrev.arcTos.filter(isInnerHoleCorner);
    expect(earlyInner).toHaveLength(4);
    for (const a of earlyInner) {
      expect(a.r).toBeCloseTo(rConcave, 3);
    }
    const earlyCover = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === undefined);
    expect(earlyCover).toBeDefined();
    expect(earlyCover!.alpha).toBeGreaterThan(0);
    expect(earlyCover!.alpha).toBeLessThan(1);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);
    expect(texts.some((t) => t.text === '3')).toBe(true);

    // Mid frame (nowMs = 1070): concave radii remain full rConcave while cover alpha continues dissolving smoothly.
    fills.length = 0;
    pathFills.length = 0;
    renderer.render({ boardKey: 'enclosed-sync', width: 3, height: 3, cells: centerOpen, values, nowMs: 1070 });
    const midUnrev = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')!;
    const midInner = midUnrev.arcTos.filter(isInnerHoleCorner);
    expect(midInner).toHaveLength(4);
    expect(midInner[0]!.r).toBeCloseTo(rConcave, 3);
    const midCover = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === undefined);
    expect(midCover).toBeDefined();
    expect(midCover!.alpha).toBeLessThan(earlyCover!.alpha);

    // Settled frame (nowMs = 1300): radii hit exact rConcave and cover disappears.
    fills.length = 0;
    pathFills.length = 0;
    renderer.render({ boardKey: 'enclosed-sync', width: 3, height: 3, cells: centerOpen, values, nowMs: 1300 });
    const settledUnrev = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')!;
    const settledInner = settledUnrev.arcTos.filter(isInnerHoleCorner);
    expect(settledInner).toHaveLength(4);
    expect(settledInner[0]!.r).toBeCloseTo(rConcave, 3);
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG && f.rule === undefined)).toBe(false);
    expect(fills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(false);
  });

  it('renders single-pass parametric flag geometry without offscreen crossfade or ghost seams', () => {
    const s = 40;
    const frameW = 2.6;
    const rFlagConvex = 4.9;

    // 1. Entrance scale: 0.5 -> 1.0, rounded corners already present on frame 0.
    const entering = computeParametricFlagCellGeometry({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 0,
      pL: 0,
      pR: 0,
      pT: 0,
      pB: 0,
      pTL: 0,
      pTR: 0,
      pBL: 0,
      pBR: 0,
      padSameR: false,
      padSameB: false,
    });
    expect(entering.scale).toBeCloseTo(0.5, 5);
    expect(entering.rBase).toBeCloseTo(rFlagConvex * 0.5, 5);
    expect(entering.xR - entering.xL).toBeCloseTo((s - 2 * frameW) * 0.5, 5);
    expect(entering.tl).toEqual({ kind: 'round', r: rFlagConvex * 0.5 });

    // 2. Orthogonal merge: neighbor's outer straight edges extend from tangent offset as pR grows 0 -> MERGE_CLOSE_PRESENCE,
    // and arriving cell aligns its perpendicular free edges smoothly toward frameW (no stair-step notch).
    const mHalf = Math.min(1, 0.5 / MERGE_CLOSE_PRESENCE);
    const mergeHalf = computeParametricFlagCellGeometry({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 1,
      pL: 0,
      pR: 0.5,
      pT: 0,
      pB: 0,
      pTL: 0,
      pTR: 0,
      pBL: 0,
      pBR: 0,
      padSameR: false,
      padSameB: false,
    });
    expect(mergeHalf.xR).toBeCloseTo(2 * s - frameW * (1 - mHalf), 5);
    expect(mergeHalf.tr).toEqual({ kind: 'round', r: rFlagConvex * (1 - mHalf) });
    expect(mergeHalf.padR).toBe(0); // zero overlap while animating

    const arrivingMerge = computeParametricFlagCellGeometry({
      x: 2,
      y: 1,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 0.5,
      pL: 1,
      pR: 0,
      pT: 0,
      pB: 0,
      pTL: 0,
      pTR: 0,
      pBL: 0,
      pBR: 0,
      padSameR: false,
      padSameB: false,
    });
    const expectedInsetY =
      arrivingMerge.freeInset + (frameW - arrivingMerge.freeInset) * mHalf;
    expect(arrivingMerge.yT).toBeCloseTo(s + expectedInsetY, 5);
    expect(arrivingMerge.yB).toBeCloseTo(2 * s - expectedInsetY, 5);
    expect(arrivingMerge.yT).toBeLessThan(s + arrivingMerge.freeInset);

    const mergeSettled = computeParametricFlagCellGeometry({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 1,
      pL: 0,
      pR: 1,
      pT: 0,
      pB: 0,
      pTL: 0,
      pTR: 0,
      pBL: 0,
      pBR: 0,
      padSameR: true,
      padSameB: false,
    });
    expect(mergeSettled.xR).toBeCloseTo(2 * s, 5);
    expect(mergeSettled.tr).toEqual({ kind: 'round', r: 0 });
    expect(mergeSettled.padR).toBe(0.4);

    // 3. L-shape inner corner notch prevents diagonal protrusion into empty quadrant.
    const lCorner = computeParametricFlagCellGeometry({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 1,
      pL: 0,
      pR: 1,
      pT: 0,
      pB: 1,
      pTL: 0,
      pTR: 0,
      pBL: 0,
      pBR: 0,
      padSameR: true,
      padSameB: true,
    });
    expect(lCorner.br).toEqual({ kind: 'notch', nx: 2 * s - frameW, ny: 2 * s - frameW });

    // 4. Board-wall cell keeps its inner grey rounded square completely intact (never stretched into the wall).
    const wallFlag = computeParametricFlagCellGeometry({
      x: 0,
      y: 0,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 1,
      pL: 0,
      pR: 0,
      pT: 0,
      pB: 0,
      pTL: 0,
      pTR: 0,
      pBL: 0,
      pBR: 0,
      padSameR: false,
      padSameB: false,
    });
    expect(wallFlag.xL).toBeCloseTo(frameW, 5);
    expect(wallFlag.yT).toBeCloseTo(frameW, 5);
    expect(wallFlag.tl).toEqual({ kind: 'round', r: rFlagConvex });

    // 5. Renderer draws single-pass with zero drawImage offscreen compositing, no diagonal inner-grey fill,
    // full rOuter/rConcaveOuter on frame 0 and final frame, and smooth diagonal disconnect webs.
    const { canvas, ctx, pathFills, pathStrokes, quadCurves } = createMockCanvas();
    const drawImageSpy = vi.fn();
    (ctx as unknown as { drawImage?: unknown }).drawImage = drawImageSpy;
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => true,
        getUiTheme: () => 'clean',
      },
    });
    const values = new Int8Array(25).fill(0);
    const diagBase: PublicCellState[] = Array.from({ length: 25 }, () => 'hidden');
    diagBase[1 * 5 + 1] = 'flagged';
    diagBase[2 * 5 + 2] = 'flagged';

    // Settled diagonal pair keeps 2 separate inner grey squares (zero quadCurves) while unrevLoops forms the dark outer bridge.
    renderer.render({ boardKey: 'param-diag', width: 5, height: 5, cells: diagBase, values, nowMs: 1000 });
    expect(drawImageSpy).not.toHaveBeenCalled();
    expect(quadCurves).toHaveLength(0);
    expect(pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG)).toHaveLength(2);

    // Diagonal disconnect: unflag (2, 2) -> per-cell cover (1) + convex spandrels (2) + concave web (1)
    // merge into ONE single nonzero union fill (zero double-alpha hairline seams).
    const diagOne = diagBase.slice();
    diagOne[2 * 5 + 2] = 'hidden';
    renderer.render({ boardKey: 'param-diag', width: 5, height: 5, cells: diagOne, values, nowMs: 1010 });
    pathFills.length = 0;
    renderer.render({ boardKey: 'param-diag', width: 5, height: 5, cells: diagOne, values, nowMs: 1070 });
    const discCovers = pathFills.filter((f) => f.style === CLEAN_HIDDEN_BG && f.rule === undefined);
    expect(discCovers).toHaveLength(1);
    expect(discCovers[0]!.closeCount).toBeGreaterThanOrEqual(4);
    expect(discCovers[0]!.alpha).toBeGreaterThan(0);
    expect(discCovers[0]!.alpha).toBeLessThan(1);

    // Frame 0 of placing and final frame of removing an isolated flag keep full rConcaveOuter hole corners,
    // and the Clean flag icon renders as ONE combined filled path (zero pole/pennant overlap brightening).
    const allHidden: PublicCellState[] = Array.from({ length: 25 }, () => 'hidden');
    const oneCenter = allHidden.slice();
    oneCenter[2 * 5 + 2] = 'flagged';
    const cellS = canvas.width / 5;
    const rConcave = Math.max(2.6, Math.min(6.0, cellS * 0.19));
    const inCenterHole = (a: { x1: number; y1: number }) =>
      a.x1 >= 2 * cellS - 0.5 && a.x1 <= 3 * cellS + 0.5 && a.y1 >= 2 * cellS - 0.5 && a.y1 <= 3 * cellS + 0.5;
    const cleanPalette = resolveBoardPalette('clean', DEFAULT_BOARD_COLORS);
    renderer.render({ boardKey: 'iso-round', width: 5, height: 5, cells: allHidden, values, nowMs: 1500 });
    renderer.render({ boardKey: 'iso-round', width: 5, height: 5, cells: oneCenter, values, nowMs: 1510 });
    pathFills.length = 0;
    pathStrokes.length = 0;
    renderer.render({ boardKey: 'iso-round', width: 5, height: 5, cells: oneCenter, values, nowMs: 1520 });
    const f0Hole = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')!.arcTos.filter(inCenterHole);
    expect(f0Hole).toHaveLength(4);
    expect(f0Hole.every((a) => Math.abs(a.r - rConcave) < 0.01)).toBe(true);
    const flagIconFills = pathFills.filter((f) => f.style === cleanPalette.cleanFlagIcon);
    expect(flagIconFills).toHaveLength(1);
    expect(flagIconFills[0]!.closeCount).toBe(3);
    expect(pathStrokes.some((st) => st.style === cleanPalette.cleanFlagIcon)).toBe(false);

    renderer.render({ boardKey: 'iso-round', width: 5, height: 5, cells: oneCenter, values, nowMs: 1900 });
    renderer.render({ boardKey: 'iso-round', width: 5, height: 5, cells: allHidden, values, nowMs: 1910 });
    pathFills.length = 0;
    renderer.render({ boardKey: 'iso-round', width: 5, height: 5, cells: allHidden, values, nowMs: 1910 + 120 });
    const finalHole = pathFills.find((f) => f.style === CLEAN_HIDDEN_BG && f.rule === 'evenodd')!.arcTos.filter(inCenterHole);
    expect(finalHole).toHaveLength(4);
    expect(finalHole.every((a) => Math.abs(a.r - rConcave) < 0.01)).toBe(true);

    // Filling the orthogonal corner (2, 1) transitions smoothly to L-shape + smooth concave fillets.
    const lFill = diagBase.slice();
    lFill[1 * 5 + 2] = 'flagged';
    renderer.render({ boardKey: 'param-l', width: 5, height: 5, cells: diagBase, values, nowMs: 2000 });
    renderer.render({ boardKey: 'param-l', width: 5, height: 5, cells: lFill, values, nowMs: 2010 });
    pathFills.length = 0;
    quadCurves.length = 0;
    renderer.render({ boardKey: 'param-l', width: 5, height: 5, cells: lFill, values, nowMs: 2050 });
    expect(drawImageSpy).not.toHaveBeenCalled();
    expect(pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG).some((f) => f.alpha > 0 && f.alpha < 1)).toBe(true);
    expect(quadCurves).toHaveLength(0);

    // Insert between two horizontally separated flags ((1, 3) & (3, 3) -> fill (2, 3)) animates smoothly with zero ghost layer.
    const pairBase: PublicCellState[] = Array.from({ length: 25 }, () => 'hidden');
    pairBase[3 * 5 + 1] = 'flagged';
    pairBase[3 * 5 + 3] = 'flagged';
    renderer.render({ boardKey: 'param-insert', width: 5, height: 5, cells: pairBase, values, nowMs: 2500 });
    const triplet = pairBase.slice();
    triplet[3 * 5 + 2] = 'flagged';
    renderer.render({ boardKey: 'param-insert', width: 5, height: 5, cells: triplet, values, nowMs: 2510 });
    pathFills.length = 0;
    renderer.render({ boardKey: 'param-insert', width: 5, height: 5, cells: triplet, values, nowMs: 2570 });
    expect(drawImageSpy).not.toHaveBeenCalled();
    expect(pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG).some((f) => f.alpha > 0 && f.alpha < 1)).toBe(true);

    // 6. T-shape mid-transition: vertical 3-flag column {T, C, B} settled + entering right flag R.
    // Facing left corners are suppressed (r === 0), R tucks seamlessly into C, yT/yB align flush
    // with the concave fillets, and R + both concave fillets merge into ONE single union fill.
    const tGeom = computeParametricFlagCellGeometry({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
      s,
      frameW,
      rFlagConvex,
      p: 0.55,
      pL: 1,
      pR: 0,
      pT: 0,
      pB: 0,
      pTL: 1,
      pTR: 0,
      pBL: 1,
      pBR: 0,
      padSameR: false,
      padSameB: false,
      snapAttached: true,
      tuckL: frameW + rFlagConvex,
    });
    expect(tGeom.xL).toBeCloseTo(s - frameW - rFlagConvex, 5);
    expect(tGeom.tl).toEqual({ kind: 'round', r: 0 });
    expect(tGeom.bl).toEqual({ kind: 'round', r: 0 });
    expect(tGeom.yT).toBeCloseTo(s + frameW, 5);
    expect(tGeom.yB).toBeCloseTo(2 * s - frameW, 5);

    const tBase: PublicCellState[] = Array.from({ length: 25 }, () => 'hidden');
    tBase[0 * 5 + 1] = 'flagged';
    tBase[1 * 5 + 1] = 'flagged';
    tBase[2 * 5 + 1] = 'flagged';
    const tFull = tBase.slice();
    tFull[1 * 5 + 2] = 'flagged';
    renderer.render({ boardKey: 'param-t', width: 5, height: 5, cells: tBase, values, nowMs: 3000 });
    renderer.render({ boardKey: 'param-t', width: 5, height: 5, cells: tFull, values, nowMs: 3010 });
    pathFills.length = 0;
    renderer.render({ boardKey: 'param-t', width: 5, height: 5, cells: tFull, values, nowMs: 3055 });
    const animTFills = pathFills.filter((f) => f.style === CLEAN_FLAGGED_BG && f.alpha > 0 && f.alpha < 1);
    expect(animTFills).toHaveLength(1);
    expect(animTFills[0]!.closeCount).toBe(3); // entering cell R + top & bottom concave fillets in one union fill

    renderer.destroy();
  });
});
