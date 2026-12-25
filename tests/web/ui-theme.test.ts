import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PublicCellState } from '@minesweeper/protocol';
import {
  getContrastRatio,
  getRelativeLuminance,
  isLightColor,
  LIGHT_BG_DIGIT_COLORS,
  resolveBoardPalette,
} from '../../apps/web/src/canvas/boardColors';
import {
  BoardRenderer,
  CLEAN_BOARD_BG,
  CLEAN_EDGE_TICK,
  CLEAN_FLAGGED_BG,
  CLEAN_FLAGGED_CONTOUR,
  CLEAN_HIDDEN_BG,
  CLEAN_ISLAND_FRAME,
  CLEAN_REVEALED_BG,
  CLEAN_REVEALED_CONTOUR,
  computeCellContourEdges,
  insetIslandLoop,
  traceIslandLoops,
} from '../../apps/web/src/canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_UI_THEME,
  isUiTheme,
  loadBoardColors,
  loadUiTheme,
  normalizeHexColor,
  saveBoardColors,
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
  const fills: Array<{ style: string; x: number; y: number; w: number; h: number }> = [];
  const pathFills: Array<{ style: string; rule?: string; arcTos: ArcToCall[]; closeCount: number }> = [];
  const pathStrokes: Array<{ style: string; lineWidth: number; lineCap: string; moveCount: number }> = [];
  const texts: Array<{ text: string; x: number; y: number; style: string }> = [];
  const arcTos: ArcToCall[] = [];
  let currentArcTos: ArcToCall[] = [];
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
      texts.push({ text, x, y, style: fillStyle });
    }),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(() => {
      currentArcTos = [];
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
        arcTos: [...currentArcTos],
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

  return { canvas, ctx, fills, pathFills, pathStrokes, texts, arcTos };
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

  it('renders seamless no-grid slab, dark-framed islands, diagonal fillets, edge ticks, and animations in Clean mode', () => {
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

    // Initial render: seamless #262522 backdrop + single flat #35332f slab, zero grid lines.
    renderer.render({
      boardKey: 'clean-island-test',
      width: 3,
      height: 3,
      cells: hiddenBoard,
      values,
      nowMs: 1000,
    });
    expect(fills[0]?.style).toBe(CLEAN_BOARD_BG);
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(true);
    expect(fills.some((f) => f.style === '#292724')).toBe(false); // zero unrevealed grid lines

    // Reveal two adjacent cells + flag one cell => animations active, dark frames, fills, and edge ticks drawn.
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
    expect(pathFills.filter((f) => f.style === CLEAN_ISLAND_FRAME && f.rule === 'evenodd')).toHaveLength(2);
    expect(pathFills.some((f) => f.style === CLEAN_REVEALED_BG && f.rule === 'evenodd')).toBe(true);
    expect(pathFills.some((f) => f.style === CLEAN_FLAGGED_BG && f.rule === 'evenodd')).toBe(true);
    const tickStrokes = pathStrokes.filter((st) => st.style === CLEAN_EDGE_TICK);
    expect(tickStrokes).toHaveLength(2);
    expect(tickStrokes.every((st) => st.lineCap === 'round')).toBe(true);
    expect(fills.some((f) => f.style === '#292724')).toBe(false); // still zero hidden grid lines

    // After animations settle, digits render crisp & centered with no active animations.
    texts.length = 0;
    renderer.render({
      boardKey: 'clean-island-test',
      width: 3,
      height: 3,
      cells: updatedBoard,
      values,
      nowMs: 1400,
    });
    expect(renderer.hasActiveAnimations(1400)).toBe(false);
    expect(texts.map((t) => t.text)).toEqual(['1', '2']);

    // Diagonal flagged cells (TL+BR) => single 8-corner merged frame with two concave fillets at (s, s) and 8 edge ticks.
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
    const s = canvas.width / 3;
    const diagFrame = pathFills.find((f) => f.style === CLEAN_ISLAND_FRAME && f.rule === 'evenodd');
    expect(diagFrame).toBeDefined();
    expect(diagFrame!.closeCount).toBe(1);
    expect(diagFrame!.arcTos).toHaveLength(8);
    expect(diagFrame!.arcTos.filter((a) => a.x1 === s && a.y1 === s)).toHaveLength(2);
    const diagTicks = pathStrokes.find((st) => st.style === CLEAN_EDGE_TICK);
    expect(diagTicks?.lineCap).toBe('round');
    expect(diagTicks?.moveCount).toBe(8);

    // L-shape of 3 flags => both frame and inner fill emit convex and concave radii with inner concave > inner convex.
    pathFills.length = 0;
    pathStrokes.length = 0;
    const lBoard: PublicCellState[] = [
      'flagged', 'hidden', 'hidden',
      'flagged', 'flagged', 'hidden',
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
    const lFrame = pathFills.find((f) => f.style === CLEAN_ISLAND_FRAME && f.rule === 'evenodd');
    const lInner = pathFills.find((f) => f.style === CLEAN_FLAGGED_BG && f.rule === 'evenodd');
    expect(lFrame?.arcTos).toHaveLength(6);
    expect(lInner?.arcTos).toHaveLength(6);
    const lFrameRadii = [...new Set(lFrame!.arcTos.map((a) => a.r))];
    const lInnerRadii = [...new Set(lInner!.arcTos.map((a) => a.r))];
    expect(lFrameRadii).toHaveLength(2);
    expect(lInnerRadii).toHaveLength(2);
    expect(Math.max(...lInnerRadii)).toBeGreaterThan(Math.min(...lInnerRadii));

    // 2x2 flag block => 1 outer frame loop (4 corners) + 1 flat inner fill loop (4 corners) + 8 outer edge ticks.
    pathFills.length = 0;
    pathStrokes.length = 0;
    const blockBoard: PublicCellState[] = [
      'flagged', 'flagged', 'hidden',
      'flagged', 'flagged', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    renderer.render({
      boardKey: 'clean-block-test',
      width: 3,
      height: 3,
      cells: blockBoard,
      values,
      nowMs: 2000,
    });
    const blockFrame = pathFills.find((f) => f.style === CLEAN_ISLAND_FRAME && f.rule === 'evenodd');
    const blockInner = pathFills.find((f) => f.style === CLEAN_FLAGGED_BG && f.rule === 'evenodd');
    expect(blockFrame?.closeCount).toBe(1);
    expect(blockFrame?.arcTos).toHaveLength(4);
    expect(blockInner?.closeCount).toBe(1);
    expect(blockInner?.arcTos).toHaveLength(4);
    const blockTicks = pathStrokes.find((st) => st.style === CLEAN_EDGE_TICK);
    expect(blockTicks?.lineCap).toBe('round');
    expect(blockTicks?.moveCount).toBe(8);

    // Classic mode preserves original tiled cell rendering.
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
    expect(pathFills.some((f) => f.style === CLEAN_REVEALED_BG)).toBe(false);
    expect(pathFills.some((f) => f.style === CLEAN_ISLAND_FRAME)).toBe(false);
    expect(pathStrokes.some((st) => st.style === CLEAN_EDGE_TICK)).toBe(false);
    expect(texts.map((t) => t.text)).toEqual(['1', '2']);

    // Dynamic theme switching re-renders immediately.
    fills.length = 0;
    pathFills.length = 0;
    classicRenderer.setUiTheme('clean');
    expect(fills[0]?.style).toBe(CLEAN_BOARD_BG);
    expect(pathFills.some((f) => f.style === CLEAN_HIDDEN_BG)).toBe(true);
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
    expect(pathFills.some((f) => f.style === '#455a64')).toBe(true);
    expect(pathFills.some((f) => f.style === '#f4f1ea' && f.rule === 'evenodd')).toBe(true);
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
      expect(soloRenderer.getZoom()).toBeGreaterThan(1);
      expect(onZoomChange).toHaveBeenCalledWith(soloRenderer.getZoom());

      // Middle-click mousedown and auxclick prevent default auto-scroll and pan via window mousemove.
      const transformBeforePan = canvas.style.transform;
      const downPrevent = vi.fn();
      const auxPrevent = vi.fn();
      viewport.dispatch('mousedown', { button: 1, clientX: 100, clientY: 100, preventDefault: downPrevent });
      viewport.dispatch('auxclick', { button: 1, preventDefault: auxPrevent });
      expect(downPrevent).toHaveBeenCalledTimes(1);
      expect(auxPrevent).toHaveBeenCalledTimes(1);
      expect(canvas.style.cursor).toBe('grabbing');

      fakeWin.dispatch('mousemove', { buttons: 4, clientX: 130, clientY: 120 });
      expect(canvas.style.transform).not.toBe(transformBeforePan);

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
});
