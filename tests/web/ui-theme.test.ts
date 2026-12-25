import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PublicCellState } from '@minesweeper/protocol';
import {
  BoardRenderer,
  CLEAN_BOARD_BG,
  computeCellContourEdges,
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
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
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

  return { canvas, ctx, fills, texts };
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
    // 3x3 board:
    // R H H
    // R R F
    // H H F
    const cells: PublicCellState[] = [
      'revealed', 'hidden', 'hidden',
      'revealed', 'revealed', 'flagged',
      'hidden', 'hidden', 'flagged',
    ];

    // Top-left of L-shaped revealed island (0,0): outer top/left/right, open bottom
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

    // Corner cell of L-shaped revealed island (0,1): open top and right, concave innerTR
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

    // Contiguous vertical flagged island (2,1) and (2,2): shared edge hidden
    expect(computeCellContourEdges(cells, 3, 3, 2, 1).bottom).toBe(false);
    expect(computeCellContourEdges(cells, 3, 3, 2, 1).top).toBe(true);
    expect(computeCellContourEdges(cells, 3, 3, 2, 2).top).toBe(false);
    expect(computeCellContourEdges(cells, 3, 3, 2, 2).bottom).toBe(true);

    // 2x2 revealed island hides all interior edges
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

    // Single isolated revealed cell has all 4 edges true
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

  it('renders seamless Clean background, island contours, and centered digits in BoardRenderer', () => {
    const { canvas, fills, texts } = createMockCanvas();
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      callbacks: {
        isAnimationsEnabled: () => false,
        getUiTheme: () => 'clean',
      },
    });

    const cells: PublicCellState[] = ['revealed', 'revealed', 'flagged', 'hidden'];
    const values = new Int8Array([1, 2, -1, -1]);

    renderer.render({
      boardKey: 'clean-test',
      width: 2,
      height: 2,
      cells,
      values,
      nowMs: 1000,
    });

    expect(fills[0]?.style).toBe(CLEAN_BOARD_BG);
    expect(fills.some((f) => f.style === '#6f6c64')).toBe(true); // revealed island contour
    expect(fills.some((f) => f.style === '#ca3431')).toBe(true); // flagged island contour
    expect(texts.map((t) => t.text)).toEqual(['1', '2']);

    // Classic mode preserves original framed cell rendering without CLEAN_BOARD_BG full clear fill
    fills.length = 0;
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
      width: 2,
      height: 2,
      cells,
      values,
      nowMs: 1000,
    });

    expect(fills[0]?.style).toBe('#22211e');
    expect(fills.some((f) => f.style === '#6f6c64')).toBe(false);
    expect(texts.map((t) => t.text)).toEqual(['1', '2']);

    // Dynamic theme switching re-renders cleanly
    fills.length = 0;
    classicRenderer.setUiTheme('clean');
    expect(fills[0]?.style).toBe(CLEAN_BOARD_BG);
  });

  it('renders Clean play headers and SVG mode icons in MatchViewController and SoloViewController while preserving Classic DOM IDs', () => {
    const fakeClient = {
      getSelfElapsedMs: () => 5200,
      getSnapshot: () => makeSnapshot(makeMatch()),
    } as unknown as GameClient;

    const matchCtrl = new MatchViewController(fakeClient, () => {}, () => {}, () => true);
    const matchHtml = matchCtrl.render(makeSnapshot(makeMatch()));
    expect(matchHtml).toContain('id="match-clean-header"');
    expect(matchHtml).toContain('id="btn-match-clean-exit"');
    expect(matchHtml).toContain('id="match-clean-mines"');
    expect(matchHtml).toContain('id="match-clean-elapsed"');
    expect(matchHtml).toContain('id="btn-match-clean-details"');
    expect(matchHtml).toContain('id="btn-match-clean-theme"');
    expect(matchHtml).toContain('id="btn-match-clean-settings"');
    expect(matchHtml).toContain('class="mode-icon-svg"');
    expect(matchHtml).toContain('class="mode-switch-label"');
    // Classic DOM IDs remain untouched
    expect(matchHtml).toContain('id="match-opp-bar"');
    expect(matchHtml).toContain('id="match-self-bar"');
    expect(matchHtml).toContain('id="btn-mode-reveal"');
    expect(matchHtml).toContain('id="btn-mode-flag"');

    const memStore = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const soloStore = new SoloRunStore(memStore);
    const soloCtrl = new SoloViewController(
      fakeClient,
      soloStore,
      () => {},
      () => {},
      () => {},
      () => true,
    );
    soloCtrl.startRun({ mode: 'no_guess', boardConfig: { width: 9, height: 9, mines: 10 } });
    const soloHtml = soloCtrl.render(makeSnapshot(null));
    expect(soloHtml).toContain('id="solo-clean-header"');
    expect(soloHtml).toContain('id="btn-solo-clean-menu"');
    expect(soloHtml).toContain('id="btn-solo-clean-restart"');
    expect(soloHtml).toContain('id="solo-clean-mines"');
    expect(soloHtml).toContain('id="solo-clean-elapsed"');
    expect(soloHtml).toContain('id="btn-solo-clean-theme"');
    expect(soloHtml).toContain('id="btn-solo-clean-settings"');
    expect(soloHtml).toContain('solo-play-header-classic');
    expect(soloHtml).toContain('class="mode-icon-svg"');
    expect(soloHtml).toContain('id="solo-btn-mode-reveal"');
    expect(soloHtml).toContain('id="solo-btn-mode-flag"');
  });
});
