import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PublicCellState } from '@minesweeper/protocol';
import {
  BoardRenderer,
  CLEAN_BOARD_BG,
  CLEAN_FLAGGED_BG,
  CLEAN_FLAGGED_CONTOUR,
  CLEAN_HIDDEN_BG,
  CLEAN_REVEALED_BG,
  CLEAN_REVEALED_CONTOUR,
  computeCellContourEdges,
  traceIslandLoops,
} from '../../apps/web/src/canvas/boardRenderer';
import {
  DEFAULT_UI_THEME,
  isUiTheme,
  loadUiTheme,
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
  const fills: Array<{ style: string; x: number; y: number; w: number; h: number }> = [];
  const pathFills: Array<{ style: string; rule?: string }> = [];
  const pathStrokes: Array<{ style: string; lineWidth: number }> = [];
  const texts: Array<{ text: string; x: number; y: number; style: string }> = [];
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
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(() => {
      pathStrokes.push({ style: strokeStyle, lineWidth: ctx.lineWidth });
    }),
    fill: vi.fn((rule?: string) => {
      pathFills.push({ style: fillStyle, rule });
    }),
    closePath: vi.fn(),
  };

  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
    getContext: vi.fn(() => ctx),
    parentElement: null,
  } as unknown as HTMLCanvasElement;

  return { canvas, ctx, fills, pathFills, pathStrokes, texts };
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

    // L-shape => 1 loop with 6 corners.
    const lShape: PublicCellState[] = [
      'revealed', 'hidden',
      'revealed', 'revealed',
    ];
    const lLoops = traceIslandLoops(lShape, 2, 2, 'revealed');
    expect(lLoops).toHaveLength(1);
    expect(lLoops[0]).toHaveLength(6);

    // 3x3 donut with hidden center => 2 loops (outer 4 corners + inner hole 4 corners).
    const donut: PublicCellState[] = [
      'revealed', 'revealed', 'revealed',
      'revealed', 'hidden', 'revealed',
      'revealed', 'revealed', 'revealed',
    ];
    const donutLoops = traceIslandLoops(donut, 3, 3, 'revealed');
    expect(donutLoops).toHaveLength(2);
    expect(donutLoops.map((l) => l.length)).toEqual([4, 4]);

    // Diagonal checkerboard kiss => 2 distinct non-intersecting loops of 4 corners each.
    const diag: PublicCellState[] = [
      'flagged', 'hidden',
      'hidden', 'flagged',
    ];
    const diagLoops = traceIslandLoops(diag, 2, 2, 'flagged');
    expect(diagLoops).toHaveLength(2);
    expect(diagLoops.map((l) => l.length)).toEqual([4, 4]);
  });

  it('renders seamless no-grid slab, rounded islands, and tactile animations in Clean mode', () => {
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

    // Reveal two adjacent cells + flag one cell => animations active and rounded islands rendered.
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
    expect(pathFills.some((f) => f.style === CLEAN_REVEALED_BG && f.rule === 'evenodd')).toBe(true);
    expect(pathStrokes.some((s) => s.style === CLEAN_REVEALED_CONTOUR)).toBe(true);
    expect(pathFills.some((f) => f.style === CLEAN_FLAGGED_BG && f.rule === 'evenodd')).toBe(true);
    expect(pathStrokes.some((s) => s.style === CLEAN_FLAGGED_CONTOUR)).toBe(true);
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

    // Classic mode preserves original tiled cell rendering.
    fills.length = 0;
    pathFills.length = 0;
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
});
