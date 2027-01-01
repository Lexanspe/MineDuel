import type { GameMode, Point, PublicCellState } from '@minesweeper/protocol';
import {
  loadBoardColors,
  loadNumberColorMode,
  loadSoloOpeningCurve,
  loadTouchHoverHighlight,
  normalizeHexColor,
  type BoardColors,
  type BoardInputMode,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import {
  BoardAnimationController,
  evalSoloCurve,
  sampleMineSweepCell,
  type BoardFinishOutcome,
} from './boardAnimations';
import {
  adjustCameraForViewportResize,
  centerCamera,
  clampCamera,
  computeOpeningFocusZoom,
  panCamera,
  zoomCameraAtPoint,
  type CameraState,
  type ViewportBounds,
} from './boardCamera';
import { mixHex, parseHexColor, resolveBoardPalette, type ResolvedBoardPalette } from './boardColors';
import {
  clampZoom,
  computeWheelZoom,
  resolvePrimaryAction,
  resolveSecondaryAction,
  TOUCH_DRAG_THRESHOLD_PX,
  TOUCH_LONG_PRESS_MS,
  type BoardAction,
} from './boardInput';
import { BoardTouchController, type TouchSample } from './boardTouch';
import { easeOutResultCurve } from '../views/resultTransition';
import {
  getActiveWinterBoardTheme,
  resolveWinterBoardPalette,
  WinterBoardFxState,
} from '../winter/winterBoardFx';

export const CLEAN_BOARD_BG = '#262522';
export const CLEAN_HIDDEN_BG = '#35332f';
export const CLEAN_REVEALED_BG = '#22211e';
export const CLEAN_FLAGGED_BG = '#494640';
export const CLEAN_ISLAND_FRAME = '#1a1917';
export const CLEAN_EDGE_TICK = '#4a4741';
export const CLEAN_REVEALED_DIVIDER = '#363532';
export const CLEAN_REVEALED_CONTOUR = CLEAN_ISLAND_FRAME;
export const CLEAN_FLAGGED_CONTOUR = CLEAN_ISLAND_FRAME;
export const TOUCH_HOVER_DELAY_MS = 65;
export const TOUCH_HOVER_MOVE_THRESHOLD_PX = TOUCH_DRAG_THRESHOLD_PX;

export interface GridPoint {
  readonly x: number;
  readonly y: number;
}

export interface CellContourEdges {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
  innerTL: boolean;
  innerTR: boolean;
  innerBL: boolean;
  innerBR: boolean;
}

/**
 * Computes outer contour edges and concave inner corners for unified island rendering
 * by comparing a cell against its 4 cardinal (and diagonal for concave corners) neighbors.
 */
export function computeCellContourEdges(
  cells: readonly PublicCellState[],
  width: number,
  height: number,
  x: number,
  y: number,
): CellContourEdges {
  const state = cells[y * width + x] ?? 'hidden';
  const matches = (nx: number, ny: number): boolean => {
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
    return (cells[ny * width + nx] ?? 'hidden') === state;
  };
  const top = !matches(x, y - 1);
  const right = !matches(x + 1, y);
  const bottom = !matches(x, y + 1);
  const left = !matches(x - 1, y);
  return {
    top,
    right,
    bottom,
    left,
    innerTL: !top && !left && !matches(x - 1, y - 1),
    innerTR: !top && !right && !matches(x + 1, y - 1),
    innerBL: !bottom && !left && !matches(x - 1, y + 1),
    innerBR: !bottom && !right && !matches(x + 1, y + 1),
  };
}

export type DiagonalKissMode = 'split' | 'merge';

/**
 * Traces contiguous cells matching `targetState` into simplified closed boundary loops
 * in grid vertex coordinates (clockwise for outer perimeters, counter-clockwise for holes).
 *
 * When `diagonalMode` is `'split'` (default), diagonally touching cells form separate loops
 * (safe for exact inward insetting). When `'merge'`, diagonally touching cells turn left at
 * shared 4-way vertices so opposite concave fillets join cleanly with zero gap.
 */
export function traceIslandLoops(
  cells: readonly PublicCellState[],
  width: number,
  height: number,
  targetState: PublicCellState,
  diagonalMode: DiagonalKissMode = 'split',
): GridPoint[][] {
  if (width <= 0 || height <= 0) return [];
  interface DirectedEdge {
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    used: boolean;
  }

  const stride = width + 1;
  const outgoing = new Map<number, DirectedEdge[]>();
  const allEdges: DirectedEdge[] = [];
  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const edge: DirectedEdge = { x0, y0, x1, y1, used: false };
    allEdges.push(edge);
    const key = y0 * stride + x0;
    let bucket = outgoing.get(key);
    if (!bucket) {
      bucket = [];
      outgoing.set(key, bucket);
    }
    bucket.push(edge);
  };

  const isTarget = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return (cells[y * width + x] ?? 'hidden') === targetState;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isTarget(x, y)) continue;
      if (!isTarget(x, y - 1)) addEdge(x, y, x + 1, y);
      if (!isTarget(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      if (!isTarget(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      if (!isTarget(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }

  const loops: GridPoint[][] = [];
  for (const start of allEdges) {
    if (start.used) continue;
    const raw: GridPoint[] = [];
    let current: DirectedEdge | undefined = start;
    let safety = allEdges.length + 1;

    while (current && !current.used && safety-- > 0) {
      current.used = true;
      raw.push({ x: current.x0, y: current.y0 });

      const nextBucket = outgoing.get(current.y1 * stride + current.x1);
      if (!nextBucket || nextBucket.length === 0) break;

      let nextEdge: DirectedEdge | undefined;
      if (nextBucket.length === 1) {
        nextEdge = nextBucket[0];
      } else {
        // Resolve diagonal checkerboard kisses in screen coords (+X right, +Y down).
        // Check all edges in nextBucket (including start) so starting at a 4-way vertex still turns properly.
        const dx = current.x1 - current.x0;
        const dy = current.y1 - current.y0;
        const tx = diagonalMode === 'merge' ? dy : -dy;
        const ty = diagonalMode === 'merge' ? -dx : dx;
        nextEdge =
          nextBucket.find((e) => e.x1 - e.x0 === tx && e.y1 - e.y0 === ty) ??
          nextBucket.find((e) => !e.used && e.x1 - e.x0 === dx && e.y1 - e.y0 === dy) ??
          nextBucket.find((e) => !e.used);
      }

      if (!nextEdge || nextEdge === start || nextEdge.used) break;
      current = nextEdge;
    }

    if (raw.length < 4) continue;
    // Remove collinear intermediate vertices so only actual 90° corners remain.
    const simplified: GridPoint[] = [];
    for (let i = 0; i < raw.length; i++) {
      const prev = raw[(i - 1 + raw.length) % raw.length]!;
      const curr = raw[i]!;
      const next = raw[(i + 1) % raw.length]!;
      const colX = prev.x === curr.x && curr.x === next.x;
      const colY = prev.y === curr.y && curr.y === next.y;
      if (!colX && !colY) {
        simplified.push(curr);
      }
    }
    if (simplified.length >= 4) {
      loops.push(simplified);
    }
  }

  return loops;
}

/**
 * Offsets a simplified orthogonal `'split'` island loop inward by `inset` pixels.
 * Because interior lies to the right of directed edges for both CW outer loops and CCW holes,
 * every 90° corner shifts cleanly by the sum of its adjacent inward unit normals.
 */
export function insetIslandLoop(
  loop: readonly GridPoint[],
  cellSize: number,
  inset: number,
): GridPoint[] {
  const len = loop.length;
  if (len < 4) return [];
  const result: GridPoint[] = [];
  for (let i = 0; i < len; i++) {
    const prev = loop[(i - 1 + len) % len]!;
    const curr = loop[i]!;
    const next = loop[(i + 1) % len]!;
    const ux = Math.sign(curr.x - prev.x);
    const uy = Math.sign(curr.y - prev.y);
    const vx = Math.sign(next.x - curr.x);
    const vy = Math.sign(next.y - curr.y);
    result.push({
      x: curr.x * cellSize + (-uy - vy) * inset,
      y: curr.y * cellSize + (ux + vx) * inset,
    });
  }
  return result;
}

/**
 * Traces contour loops for cells matching `predicate`, padded by 1 clamped border cell on all
 * four sides so outer board edges never receive an interior contour border or double-rounded cutout.
 */
export function tracePaddedPredicateLoops(
  cells: readonly PublicCellState[],
  width: number,
  height: number,
  predicate: (state: PublicCellState) => boolean,
  diagonalMode: DiagonalKissMode = 'split',
): GridPoint[][] {
  if (width <= 0 || height <= 0) return [];
  const pw = width + 2;
  const ph = height + 2;
  const padded = new Array<PublicCellState>(pw * ph);
  for (let py = 0; py < ph; py++) {
    const sy = Math.max(0, Math.min(height - 1, py - 1));
    for (let px = 0; px < pw; px++) {
      const sx = Math.max(0, Math.min(width - 1, px - 1));
      const state = cells[sy * width + sx] ?? 'hidden';
      padded[py * pw + px] = predicate(state) ? 'hidden' : 'revealed';
    }
  }
  return traceIslandLoops(padded, pw, ph, 'hidden', diagonalMode).map((loop) =>
    loop.map((p) => ({ x: p.x - 1, y: p.y - 1 })),
  );
}

/**
 * Traces contour loops for unrevealed (`hidden`) cells only — treating `flagged` cells as outside
 * the unrevealed region (just like `revealed` cells) so unrevealed borders stay straight under flags —
 * padded by 1 clamped border cell on all four sides so outer board edges never receive an interior contour.
 */
export function tracePaddedUnrevealedLoops(
  cells: readonly PublicCellState[],
  width: number,
  height: number,
  diagonalMode: DiagonalKissMode = 'split',
): GridPoint[][] {
  return tracePaddedPredicateLoops(
    cells,
    width,
    height,
    (state) => state === 'hidden',
    diagonalMode,
  );
}

export function isFlagLikeCell(state: PublicCellState): boolean {
  return state === 'flagged' || state === 'locked_flag';
}

export interface CleanTileTransitionSample {
  readonly progress: number;
  /** Corner radius multiplier [0..1] for adjacent unrevealed contour vertices. */
  readonly contourRadiusFactor: number;
  /** Flush unrevealed cover opacity [1..0] (no inward shrink, zero dark moat). */
  readonly coverAlpha: number;
  /** Content (revealed digit or flag icon) opacity [0..1], synchronized from t = 0. */
  readonly contentAlpha: number;
  /** Content (revealed digit or flag icon) scale [0.76..1.0], synchronized from t = 0. */
  readonly contentScale: number;
}

export function sampleCleanTileTransition(t: number): CleanTileTransitionSample {
  const progress = Math.max(0, Math.min(1, t));
  return {
    progress,
    contourRadiusFactor: progress,
    coverAlpha: 1 - progress,
    contentAlpha: progress,
    contentScale: 0.76 + 0.24 * progress,
  };
}

export type ParametricCornerGeom =
  | { readonly kind: 'round'; readonly r: number }
  | { readonly kind: 'notch'; readonly nx: number; readonly ny: number };

export interface ParametricFlagCellGeometry {
  readonly xL: number;
  readonly xR: number;
  readonly yT: number;
  readonly yB: number;
  readonly tl: ParametricCornerGeom;
  readonly tr: ParametricCornerGeom;
  readonly br: ParametricCornerGeom;
  readonly bl: ParametricCornerGeom;
  readonly padR: number;
  readonly padB: number;
  readonly scale: number;
  readonly freeInset: number;
  readonly rBase: number;
}

export interface ParametricFlagCellParams {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly s: number;
  readonly frameW: number;
  readonly rFlagConvex: number;
  readonly p: number;
  readonly pL: number;
  readonly pR: number;
  readonly pT: number;
  readonly pB: number;
  readonly pTL: number;
  readonly pTR: number;
  readonly pBL: number;
  readonly pBR: number;
  readonly padSameR: boolean;
  readonly padSameB: boolean;
  readonly snapAttached?: boolean;
  readonly tuckL?: number;
  readonly tuckR?: number;
  readonly tuckT?: number;
  readonly tuckB?: number;
}

export const MERGE_CLOSE_PRESENCE = 0.85;

export function computeParametricFlagCellGeometry(
  params: ParametricFlagCellParams,
): ParametricFlagCellGeometry {
  const {
    x,
    y,
    s,
    frameW,
    rFlagConvex,
    p,
    pL,
    pR,
    pT,
    pB,
    pTL,
    pTR,
    pBL,
    pBR,
    padSameR,
    padSameB,
    snapAttached = false,
    tuckL = 0,
    tuckR = 0,
    tuckT = 0,
    tuckB = 0,
  } = params;
  const px = x * s;
  const py = y * s;
  const pc = Math.max(0, Math.min(1, p));
  const scale = 0.5 + 0.5 * pc;
  const freeInset = frameW + (1 - scale) * 0.5 * Math.max(0, s - 2 * frameW);
  const rBase = rFlagConvex * scale;

  const mergeM = (pDir: number): number => {
    const clamped = Math.max(0, Math.min(1, pDir));
    if (snapAttached && clamped > 0.005) return 1;
    return Math.min(1, Math.min(pc, clamped) / MERGE_CLOSE_PRESENCE);
  };
  const mL = mergeM(pL);
  const mR = mergeM(pR);
  const mT = mergeM(pT);
  const mB = mergeM(pB);

  const horizAlign = Math.max(mL, mR);
  const vertAlign = Math.max(mT, mB);
  const insetX = freeInset + (frameW - freeInset) * vertAlign;
  const insetY = freeInset + (frameW - freeInset) * horizAlign;

  const xL = px + insetX * (1 - mL) - (mL >= 0.999 ? tuckL : 0);
  const xR = px + s - insetX * (1 - mR) + (mR >= 0.999 ? tuckR : 0);
  const yT = py + insetY * (1 - mT) - (mT >= 0.999 ? tuckT : 0);
  const yB = py + s - insetY * (1 - mB) + (mB >= 0.999 ? tuckB : 0);

  const effTL = Math.max(0, Math.min(1, pTL));
  const effTR = Math.max(0, Math.min(1, pTR));
  const effBR = Math.max(0, Math.min(1, pBR));
  const effBL = Math.max(0, Math.min(1, pBL));

  const cornerTL = (): ParametricCornerGeom => {
    if (mT > 0.001 && mL > 0.001 && effTL < 0.999) {
      const nx = Math.max(xL, px + frameW * (1 - effTL));
      const ny = Math.max(yT, py + frameW * (1 - effTL));
      if (nx > xL + 0.01 && ny > yT + 0.01) return { kind: 'notch', nx, ny };
    }
    return { kind: 'round', r: rBase * (1 - Math.max(mT, mL)) };
  };

  const cornerTR = (): ParametricCornerGeom => {
    if (mT > 0.001 && mR > 0.001 && effTR < 0.999) {
      const nx = Math.min(xR, px + s - frameW * (1 - effTR));
      const ny = Math.max(yT, py + frameW * (1 - effTR));
      if (nx < xR - 0.01 && ny > yT + 0.01) return { kind: 'notch', nx, ny };
    }
    return { kind: 'round', r: rBase * (1 - Math.max(mT, mR)) };
  };

  const cornerBR = (): ParametricCornerGeom => {
    if (mB > 0.001 && mR > 0.001 && effBR < 0.999) {
      const nx = Math.min(xR, px + s - frameW * (1 - effBR));
      const ny = Math.min(yB, py + s - frameW * (1 - effBR));
      if (nx < xR - 0.01 && ny < yB - 0.01) return { kind: 'notch', nx, ny };
    }
    return { kind: 'round', r: rBase * (1 - Math.max(mB, mR)) };
  };

  const cornerBL = (): ParametricCornerGeom => {
    if (mB > 0.001 && mL > 0.001 && effBL < 0.999) {
      const nx = Math.max(xL, px + frameW * (1 - effBL));
      const ny = Math.min(yB, py + s - frameW * (1 - effBL));
      if (nx > xL + 0.01 && ny < yB - 0.01) return { kind: 'notch', nx, ny };
    }
    return { kind: 'round', r: rBase * (1 - Math.max(mB, mL)) };
  };

  return {
    xL,
    xR,
    yT,
    yB,
    tl: cornerTL(),
    tr: cornerTR(),
    br: cornerBR(),
    bl: cornerBL(),
    padR: padSameR ? 0.4 : 0,
    padB: padSameB ? 0.4 : 0,
    scale,
    freeInset,
    rBase,
  };
}

export function isRevealedNumberCell(
  data: Pick<BoardRenderData, 'width' | 'height' | 'cells' | 'values'> | null,
  pt: Point | null,
): boolean {
  if (!data || !pt) return false;
  if (pt.x < 0 || pt.y < 0 || pt.x >= data.width || pt.y >= data.height) return false;
  const idx = pt.y * data.width + pt.x;
  return data.cells[idx] === 'revealed' && (data.values[idx] ?? 0) > 0;
}

export interface BoardRenderData {
  boardKey?: string;
  mode?: GameMode;
  width: number;
  height: number;
  cells: readonly PublicCellState[];
  values: Int8Array;
  startCell?: Point;
  isCountdown?: boolean;
  countdownPulse?: number;
  /** Optional mine indices shown strictly AFTER round ends or in replay. */
  minesOverlay?: readonly number[];
  /** Optional mine indices auto-converted to flags on win/clear (leaves mine_hit/revealed/flagged untouched). */
  autoFlagMines?: readonly number[];
  /** Override per-frame animation time (defaults to performance.now()). */
  nowMs?: number;
}

export interface BoardRendererCallbacks {
  onReveal?: (x: number, y: number) => void;
  onFlag?: (x: number, y: number) => void;
  onChord?: (x: number, y: number) => void;
  isLeftClickChordEnabled?: () => boolean;
  getInputMode?: () => BoardInputMode;
  onZoomChange?: (zoom: number) => void;
  isInputEnabled?: () => boolean;
  isAnimationsEnabled?: () => boolean;
  getUiTheme?: () => UiTheme;
  getBoardColors?: () => BoardColors;
  getNumberColorMode?: () => NumberColorMode;
  isTouchHoverEnabled?: () => boolean;
}

export class BoardRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly viewportEl: HTMLElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: BoardRendererCallbacks;
  private readonly interactive: boolean;
  private readonly desktopCameraControls: boolean;
  private readonly panOnLeftDrag: boolean;
  private readonly maxWidthPx: number;
  private readonly maxHeightPx: number;
  private readonly anim: BoardAnimationController;
  private uiTheme: UiTheme = 'classic';
  private boardColors: BoardColors;
  private numberColorMode: NumberColorMode = 'colored';
  private touchHoverEnabled = true;

  private cellSize = 28;
  private baseBoardW = 0;
  private baseBoardH = 0;
  private fitScale = 1;
  private layoutAnimActive = false;
  private cameraRenderRafId: number | null = null;
  private viewportCssW = 0;
  private viewportCssH = 0;
  private camera: CameraState = { zoom: 1, panX: 0, panY: 0 };
  private initializedCameraBoardKey: string | null = null;
  private boardWidth = 16;
  private boardHeight = 16;
  private lastData: BoardRenderData | null = null;

  private hoverCell: Point | null = null;
  private touchHoverCell: Point | null = null;
  private touchHoverTimer: ReturnType<typeof setTimeout> | null = null;
  private touchHoverSuppressed = false;
  private activeTouchId: number | null = null;
  private touchPressStartX = 0;
  private touchPressStartY = 0;
  private chordPreviewCenter: Point | null = null;
  private chordPressActive = false;
  private leftDown = false;
  private rightDown = false;
  private chordExecutedInPress = false;
  private downCell: Point | null = null;
  private prevCountdownKey: string | null = null;
  private prevIsCountdown = false;

  private lastTouchAtMs = -Infinity;
  private readonly touch = new BoardTouchController();
  private touchStartCell: Point | null = null;
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private wheelRenderTimer: ReturnType<typeof setTimeout> | null = null;
  private cameraAnimRafId: number | null = null;
  private cameraInputLocked = false;
  private shakeTargetEl: HTMLElement | null = null;
  private shakeApplied = false;
  private middlePanning = false;
  private middlePanLastX = 0;
  private middlePanLastY = 0;
  private resizeObserver: ResizeObserver | null = null;
  private lastObservedVpW = 0;
  private lastObservedVpH = 0;
  private readonly winterFx = new WinterBoardFxState();

  constructor(
    canvas: HTMLCanvasElement,
    options: {
      interactive?: boolean;
      desktopCameraControls?: boolean;
      panOnLeftDrag?: boolean;
      maxWidthPx?: number;
      maxHeightPx?: number;
      callbacks?: BoardRendererCallbacks;
      anim?: BoardAnimationController;
    } = {},
  ) {
    this.canvas = canvas;
    this.interactive = options.interactive ?? true;
    this.desktopCameraControls = this.interactive && Boolean(options.desktopCameraControls);
    this.panOnLeftDrag = this.desktopCameraControls && Boolean(options.panOnLeftDrag);
    this.viewportEl = this.interactive ? (canvas.parentElement ?? canvas) : canvas;
    this.shakeTargetEl = this.interactive
      ? ((typeof this.viewportEl.closest === 'function'
          ? (this.viewportEl.closest('.board-stage-frame') as HTMLElement | null)
          : null) ?? this.viewportEl)
      : (this.canvas?.style ? this.canvas : null);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.maxWidthPx = options.maxWidthPx ?? 780;
    this.maxHeightPx = options.maxHeightPx ?? 560;
    this.callbacks = options.callbacks ?? {};
    this.anim = options.anim ?? new BoardAnimationController();
    this.uiTheme = this.callbacks.getUiTheme?.() ?? 'classic';
    this.boardColors = this.callbacks.getBoardColors
      ? {
          unrevealed: normalizeHexColor(this.callbacks.getBoardColors().unrevealed),
          revealed: normalizeHexColor(this.callbacks.getBoardColors().revealed),
        }
      : loadBoardColors();
    this.numberColorMode = this.callbacks.getNumberColorMode?.() ?? loadNumberColorMode();
    this.touchHoverEnabled = this.callbacks.isTouchHoverEnabled?.() ?? loadTouchHoverHighlight();

    this.anim.setStyle(this.uiTheme);
    this.anim.setEnabled(this.callbacks.isAnimationsEnabled?.() ?? true);
    this.canvas.classList.add('board-canvas');
    if (this.interactive) {
      this.bindEvents();
    } else {
      this.canvas.classList.add('is-readonly');
      this.canvas.style.cursor = 'default';
      this.canvas.style.pointerEvents = 'none';
      this.canvas.style.touchAction = 'pan-y';
    }
  }

  private rerenderLast(): void {
    if (!this.lastData) return;
    this.render({ ...this.lastData, nowMs: performance.now() });
  }

  setUiTheme(theme: UiTheme): void {
    this.uiTheme = theme;
    this.anim.setStyle(theme);
    this.rerenderLast();
  }

  setBoardColors(colors: BoardColors): void {
    this.boardColors = {
      unrevealed: normalizeHexColor(colors.unrevealed),
      revealed: normalizeHexColor(colors.revealed),
    };
    this.rerenderLast();
  }

  setNumberColorMode(mode: NumberColorMode): void {
    this.numberColorMode = mode;
    this.rerenderLast();
  }

  setTouchHoverEnabled(enabled: boolean): void {
    this.touchHoverEnabled = enabled;
    if (!enabled) {
      this.clearTouchHoverTimer();
      let changed = false;
      if (this.touchHoverCell !== null) {
        this.touchHoverCell = null;
        changed = true;
      }
      if (!this.leftDown && !this.rightDown && this.chordPreviewCenter !== null) {
        this.chordPreviewCenter = null;
        changed = true;
      }
      if (changed) {
        this.rerenderLast();
      }
    }
  }

  setAnimationsEnabled(enabled: boolean): void {
    this.anim.setEnabled(enabled);
    if (!enabled) {
      this.clearShakeTransform();
    }
  }

  private clearShakeTransform(): void {
    if (this.shakeApplied && this.shakeTargetEl) {
      this.shakeTargetEl.style.transform = '';
      this.shakeApplied = false;
    }
  }

  resetAnimations(): void {
    this.anim.reset();
    this.winterFx.reset();
    this.clearShakeTransform();
  }

  refreshTheme(): void {
    this.rerenderLast();
  }

  triggerWinterTestEffect(
    kind: 'reveal' | 'chord' | 'flag' | 'win' | 'fail',
    cellIndex?: number,
  ): void {
    const winter = getActiveWinterBoardTheme();
    if (!winter || !this.lastData) return;
    const w = this.lastData.width;
    const h = this.lastData.height;
    const gx = cellIndex !== undefined ? cellIndex % w : Math.floor(w / 2);
    const gy = cellIndex !== undefined ? Math.floor(cellIndex / w) : Math.floor(h / 2);
    this.winterFx.triggerManualEffect(
      kind,
      gx,
      gy,
      w,
      h,
      this.cellSize || 24,
      performance.now(),
      winter,
    );
    this.rerenderLast();
  }

  triggerRoundFinish(outcome: BoardFinishOutcome, nowMs = performance.now()): void {
    if (this.callbacks.isAnimationsEnabled) {
      this.anim.setEnabled(this.callbacks.isAnimationsEnabled());
    }
    this.anim.triggerRoundFinish(outcome, nowMs);
    const winter = getActiveWinterBoardTheme();
    if (winter && this.anim.isEnabled()) {
      this.winterFx.triggerFinish(
        outcome,
        nowMs,
        winter,
        this.boardWidth,
        this.boardHeight,
        this.cellSize || 24,
      );
    }
  }

  hasActiveAnimations(nowMs = performance.now()): boolean {
    return this.anim.hasActive(nowMs) || this.winterFx.hasActive(nowMs);
  }

  getZoom(): number {
    return this.camera.zoom;
  }

  getBaseBoardSize(): { readonly width: number; readonly height: number } {
    return { width: this.baseBoardW, height: this.baseBoardH };
  }

  private getBounds(): ViewportBounds {
    return {
      viewportWidth: this.viewportEl.clientWidth || this.baseBoardW,
      viewportHeight: this.viewportEl.clientHeight || this.baseBoardH,
      boardWidth: this.baseBoardW * this.fitScale,
      boardHeight: this.baseBoardH * this.fitScale,
    };
  }

  private boardOverflowsViewport(): boolean {
    if (!this.interactive) return false;
    const b = this.getBounds();
    return (
      b.boardWidth * this.camera.zoom > b.viewportWidth + 0.5 ||
      b.boardHeight * this.camera.zoom > b.viewportHeight + 0.5
    );
  }

  private canTouchPan(): boolean {
    return this.interactive;
  }

  private applyCameraTransform(): void {
    if (!this.interactive) return;
    this.canvas.style.transformOrigin = '';
    this.canvas.style.transform = '';
    this.scheduleCameraRender();
  }

  private scheduleCameraRender(): void {
    if (!this.lastData) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.rerenderLast();
      return;
    }
    if (this.cameraRenderRafId !== null) return;
    this.cameraRenderRafId = requestAnimationFrame(() => {
      this.cameraRenderRafId = null;
      if (this.lastData) {
        this.rerenderLast();
      }
    });
  }

  private cancelScheduledCameraRender(): void {
    if (this.cameraRenderRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.cameraRenderRafId);
    }
    this.cameraRenderRafId = null;
  }

  setCameraInputLocked(locked: boolean): void {
    this.cameraInputLocked = locked;
    if (locked) {
      this.stopMiddlePan();
      this.touch.reset();
      this.clearWheelRenderTimer();
    }
  }

  isCameraInputLocked(): boolean {
    return this.cameraInputLocked;
  }

  setZoom(nextZoom: number, options?: { center?: boolean }): void {
    if (!this.interactive || this.cameraInputLocked) return;
    this.cancelCameraAnimation();
    const prevZoom = this.camera.zoom;
    const bounds = this.getBounds();
    if (options?.center) {
      this.camera = centerCamera(nextZoom, bounds);
    } else {
      this.camera = zoomCameraAtPoint(
        this.camera,
        nextZoom,
        bounds.viewportWidth / 2,
        bounds.viewportHeight / 2,
        bounds,
      );
    }
    this.applyCameraTransform();
    if (Math.abs(this.camera.zoom - prevZoom) > 0.0001) {
      this.callbacks.onZoomChange?.(this.camera.zoom);
      if (this.lastData && !this.touch.isMultiTouchGesture()) {
        this.rerenderLast();
      }
    }
  }

  private cancelCameraAnimation(): void {
    if (this.cameraAnimRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.cameraAnimRafId);
      this.cameraAnimRafId = null;
    }
    this.layoutAnimActive = false;
  }

  syncViewportLayout(options?: {
    animateMs?: number;
    fitScale?: number;
    targetZoom?: number;
    prevViewportTop?: number;
    lockInput?: boolean;
  }): void {
    if (!this.interactive || !this.lastData) {
      if (options?.lockInput) this.setCameraInputLocked(false);
      return;
    }
    this.cancelCameraAnimation();
    if (options?.lockInput) this.setCameraInputLocked(true);

    const nextFit = Math.max(0.5, Math.min(1, options?.fitScale ?? 1));
    const targetZoom = options?.targetZoom ?? this.camera.zoom;
    const rect = this.viewportEl.getBoundingClientRect();
    const vpW = this.viewportEl.clientWidth || rect.width || this.baseBoardW;
    const vpH = this.viewportEl.clientHeight || rect.height || this.baseBoardH;
    this.lastObservedVpW = vpW;
    this.lastObservedVpH = vpH;

    const panYOffset =
      options?.prevViewportTop !== undefined ? options.prevViewportTop - rect.top : 0;

    const startFit = this.fitScale;
    const startCam: CameraState = {
      zoom: this.camera.zoom,
      panX: this.camera.panX,
      panY: this.camera.panY + panYOffset,
    };
    const nextBounds: ViewportBounds = {
      viewportWidth: vpW,
      viewportHeight: vpH,
      boardWidth: this.baseBoardW * nextFit,
      boardHeight: this.baseBoardH * nextFit,
    };
    const targetCam = centerCamera(targetZoom, nextBounds);

    const unchanged =
      Math.abs(startFit - nextFit) < 0.001 &&
      Math.abs(startCam.zoom - targetCam.zoom) < 0.001 &&
      Math.abs(startCam.panX - targetCam.panX) < 0.5 &&
      Math.abs(startCam.panY - targetCam.panY) < 0.5;

    const animateMs = options?.animateMs ?? 0;
    const prevZoom = this.camera.zoom;
    if (
      unchanged ||
      animateMs <= 0 ||
      !this.anim.isEnabled() ||
      typeof requestAnimationFrame !== 'function'
    ) {
      this.fitScale = nextFit;
      this.camera = targetCam;
      this.applyCameraTransform();
      if (Math.abs(this.camera.zoom - prevZoom) > 0.0001) {
        this.callbacks.onZoomChange?.(this.camera.zoom);
      }
      if (options?.lockInput) this.setCameraInputLocked(false);
      this.rerenderLast();
      return;
    }

    this.fitScale = startFit;
    this.camera = startCam;
    this.applyCameraTransform();
    this.layoutAnimActive = true;

    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - startTime) / animateMs));
      const eased = easeOutResultCurve(t);
      this.fitScale = startFit + (nextFit - startFit) * eased;
      this.camera = {
        zoom: startCam.zoom + (targetCam.zoom - startCam.zoom) * eased,
        panX: startCam.panX + (targetCam.panX - startCam.panX) * eased,
        panY: startCam.panY + (targetCam.panY - startCam.panY) * eased,
      };
      this.applyCameraTransform();
      if (t >= 1) {
        this.cameraAnimRafId = null;
        this.layoutAnimActive = false;
        this.fitScale = nextFit;
        this.camera = targetCam;
        this.applyCameraTransform();
        if (options?.lockInput) this.setCameraInputLocked(false);
        if (Math.abs(this.camera.zoom - prevZoom) > 0.0001) {
          this.callbacks.onZoomChange?.(this.camera.zoom);
        }
        if (!this.touch.isMultiTouchGesture()) {
          this.rerenderLast();
        }
        return;
      }
      this.cameraAnimRafId = requestAnimationFrame(step);
    };
    this.cameraAnimRafId = requestAnimationFrame(step);
  }

  animateToCenter(
    targetZoom = 1,
    durationMs = 280,
    easingFn?: (t: number) => number,
    options?: { lockInput?: boolean; onComplete?: () => void },
  ): void {
    if (!this.interactive || !this.lastData) {
      if (options?.lockInput) this.setCameraInputLocked(false);
      options?.onComplete?.();
      return;
    }
    this.cancelCameraAnimation();
    if (options?.lockInput) this.setCameraInputLocked(true);
    const bounds = this.getBounds();
    const target = centerCamera(targetZoom, bounds);
    const start = { ...this.camera };
    const unchanged =
      Math.abs(start.zoom - target.zoom) < 0.001 &&
      Math.abs(start.panX - target.panX) < 0.5 &&
      Math.abs(start.panY - target.panY) < 0.5;
    if (unchanged) {
      if (options?.lockInput) this.setCameraInputLocked(false);
      options?.onComplete?.();
      return;
    }

    if (
      !this.anim.isEnabled() ||
      durationMs <= 0 ||
      typeof requestAnimationFrame !== 'function'
    ) {
      this.camera = target;
      this.applyCameraTransform();
      this.callbacks.onZoomChange?.(this.camera.zoom);
      if (options?.lockInput) this.setCameraInputLocked(false);
      this.rerenderLast();
      options?.onComplete?.();
      return;
    }

    const vpHalfW = bounds.viewportWidth / 2;
    const vpHalfH = bounds.viewportHeight / 2;
    const startBoardX = (vpHalfW - start.panX) / start.zoom;
    const startBoardY = (vpHalfH - start.panY) / start.zoom;
    const targetBoardX = (vpHalfW - target.panX) / target.zoom;
    const targetBoardY = (vpHalfH - target.panY) / target.zoom;
    const zoomRatio = target.zoom / start.zoom;
    const ease = easingFn ?? ((t: number) => this.easeOutCubicLocal(t));

    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - startTime) / durationMs));
      const eased = ease(t);
      const curZoom = start.zoom * Math.pow(zoomRatio, eased);
      const curBoardX = startBoardX + (targetBoardX - startBoardX) * eased;
      const curBoardY = startBoardY + (targetBoardY - startBoardY) * eased;
      this.camera = {
        zoom: curZoom,
        panX: vpHalfW - curBoardX * curZoom,
        panY: vpHalfH - curBoardY * curZoom,
      };
      this.applyCameraTransform();
      this.callbacks.onZoomChange?.(this.camera.zoom);
      if (t >= 1) {
        this.cameraAnimRafId = null;
        this.camera = target;
        this.applyCameraTransform();
        this.callbacks.onZoomChange?.(this.camera.zoom);
        if (options?.lockInput) this.setCameraInputLocked(false);
        if (this.lastData && !this.touch.isMultiTouchGesture()) {
          this.rerenderLast();
        }
        options?.onComplete?.();
        return;
      }
      this.cameraAnimRafId = requestAnimationFrame(step);
    };
    this.cameraAnimRafId = requestAnimationFrame(step);
  }

  /**
   * Solo-only opening camera glide that smoothly zooms in to frame roughly 6x10 cells
   * (mobile) or 30x15 cells (desktop) centered on the first clicked cell using the
   * configured Solo opening curve and duration. Cancelled automatically on any user interaction.
   */
  animateOpeningFocus(
    cell: Point,
    options?: { targetZoom?: number; durationMs?: number; easingFn?: (t: number) => number },
  ): void {
    if (!this.interactive || !this.lastData || !this.anim.isEnabled()) return;
    this.cancelCameraAnimation();
    const bounds = this.getBounds();
    const start = { ...this.camera };
    const dynamicZoom = computeOpeningFocusZoom(
      bounds.viewportWidth,
      bounds.viewportHeight,
      this.cellSize,
      this.fitScale,
    );
    const targetZoom = clampZoom(Math.max(start.zoom, options?.targetZoom ?? dynamicZoom));
    const cellCenterX = (cell.x + 0.5) * this.cellSize * this.fitScale;
    const cellCenterY = (cell.y + 0.5) * this.cellSize * this.fitScale;
    const target = clampCamera(
      {
        zoom: targetZoom,
        panX: bounds.viewportWidth / 2 - cellCenterX * targetZoom,
        panY: bounds.viewportHeight / 2 - cellCenterY * targetZoom,
      },
      bounds,
    );

    const unchanged =
      Math.abs(start.zoom - target.zoom) < 0.001 &&
      Math.abs(start.panX - target.panX) < 0.5 &&
      Math.abs(start.panY - target.panY) < 0.5;
    if (unchanged) return;

    const openingCurve = loadSoloOpeningCurve();
    const durationMs = options?.durationMs ?? openingCurve.durationMs;
    const ease = options?.easingFn ?? ((t: number) => evalSoloCurve(t, openingCurve));
    if (durationMs <= 0 || typeof requestAnimationFrame !== 'function') {
      this.camera = target;
      this.applyCameraTransform();
      this.callbacks.onZoomChange?.(this.camera.zoom);
      this.rerenderLast();
      return;
    }

    const vpHalfW = bounds.viewportWidth / 2;
    const vpHalfH = bounds.viewportHeight / 2;
    const startBoardX = (vpHalfW - start.panX) / start.zoom;
    const startBoardY = (vpHalfH - start.panY) / start.zoom;
    const targetBoardX = (vpHalfW - target.panX) / target.zoom;
    const targetBoardY = (vpHalfH - target.panY) / target.zoom;
    const zoomRatio = target.zoom / start.zoom;

    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - startTime) / durationMs));
      const eased = ease(t);
      const curZoom = start.zoom * Math.pow(zoomRatio, eased);
      const curBoardX = startBoardX + (targetBoardX - startBoardX) * eased;
      const curBoardY = startBoardY + (targetBoardY - startBoardY) * eased;
      this.camera = {
        zoom: curZoom,
        panX: vpHalfW - curBoardX * curZoom,
        panY: vpHalfH - curBoardY * curZoom,
      };
      this.applyCameraTransform();
      this.callbacks.onZoomChange?.(this.camera.zoom);
      if (t >= 1) {
        this.cameraAnimRafId = null;
        this.camera = target;
        this.applyCameraTransform();
        this.callbacks.onZoomChange?.(this.camera.zoom);
        if (this.lastData && !this.touch.isMultiTouchGesture()) {
          this.rerenderLast();
        }
        return;
      }
      this.cameraAnimRafId = requestAnimationFrame(step);
    };
    this.cameraAnimRafId = requestAnimationFrame(step);
  }

  /**
   * Immediately frames a rectangular cell region (used by Daily puzzles) so the active
   * cluster fills the viewport cleanly while still letting the player zoom/pan freely.
   */
  focusCellRegion(
    region: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
    options?: { readonly paddingCells?: number; readonly minZoom?: number; readonly maxZoom?: number },
  ): void {
    if (!this.interactive || !this.lastData) return;
    this.cancelCameraAnimation();
    const bounds = this.getBounds();
    const cellPx = this.cellSize * this.fitScale;
    if (cellPx <= 0 || bounds.viewportWidth <= 0 || bounds.viewportHeight <= 0) return;

    const padding = options?.paddingCells ?? 1.25;
    const minZ = options?.minZoom ?? 1;
    const maxZ = options?.maxZoom ?? 3.2;
    const regionCols = Math.max(1, region.maxX - region.minX + 1 + padding * 2);
    const regionRows = Math.max(1, region.maxY - region.minY + 1 + padding * 2);
    const regionW = regionCols * cellPx;
    const regionH = regionRows * cellPx;
    const desiredZoom = Math.min(bounds.viewportWidth / regionW, bounds.viewportHeight / regionH);

    const prevZoom = this.camera.zoom;
    if (!Number.isFinite(desiredZoom) || desiredZoom <= 1.08) {
      this.camera = centerCamera(1, bounds);
    } else {
      const targetZoom = clampZoom(Math.max(minZ, Math.min(maxZ, desiredZoom)));
      const centerX = ((region.minX + region.maxX + 1) / 2) * cellPx;
      const centerY = ((region.minY + region.maxY + 1) / 2) * cellPx;
      this.camera = clampCamera(
        {
          zoom: targetZoom,
          panX: bounds.viewportWidth / 2 - centerX * targetZoom,
          panY: bounds.viewportHeight / 2 - centerY * targetZoom,
        },
        bounds,
      );
    }
    this.applyCameraTransform();
    if (Math.abs(this.camera.zoom - prevZoom) > 0.0001) {
      this.callbacks.onZoomChange?.(this.camera.zoom);
    }
    this.rerenderLast();
  }

  private onSafariGesture: EventListener = (ev) => {
    ev.preventDefault();
  };

  private clearWheelRenderTimer(): void {
    if (this.wheelRenderTimer !== null) {
      clearTimeout(this.wheelRenderTimer);
      this.wheelRenderTimer = null;
    }
  }

  private stopMiddlePan(): void {
    if (!this.middlePanning) return;
    this.middlePanning = false;
    this.viewportEl.style.cursor = '';
    this.canvas.style.cursor = this.isEnabled()
      ? 'pointer'
      : this.panOnLeftDrag
        ? 'grab'
        : 'default';
  }

  private onWheel = (ev: WheelEvent): void => {
    if (!this.interactive) return;
    if (this.cameraInputLocked) {
      ev.preventDefault();
      return;
    }
    if (this.desktopCameraControls) {
      if (!this.lastData || ev.deltaY === 0) return;
      ev.preventDefault();
      this.cancelCameraAnimation();
      const prevZoom = this.camera.zoom;
      const rect = this.viewportEl.getBoundingClientRect();
      const focalX = ev.clientX - rect.left;
      const focalY = ev.clientY - rect.top;
      const effectiveDeltaY = ev.ctrlKey ? ev.deltaY * 3 : ev.deltaY;
      const nextZoom = computeWheelZoom(this.camera.zoom, effectiveDeltaY, ev.deltaMode);
      this.camera = zoomCameraAtPoint(this.camera, nextZoom, focalX, focalY, this.getBounds());
      this.applyCameraTransform();
      if (Math.abs(this.camera.zoom - prevZoom) > 0.0001) {
        this.callbacks.onZoomChange?.(this.camera.zoom);
      }
      return;
    }
    if (this.camera.zoom <= 1.001 && !this.boardOverflowsViewport()) return;
    ev.preventDefault();
    this.cancelCameraAnimation();
    this.camera = panCamera(this.camera, -ev.deltaX, -ev.deltaY, this.getBounds());
    this.applyCameraTransform();
  };

  private onViewportMouseDown = (ev: MouseEvent): void => {
    const isPanButton = ev.button === 1 || (this.panOnLeftDrag && ev.button === 0);
    if (!isPanButton || !this.lastData) return;
    if (this.cameraInputLocked) {
      ev.preventDefault();
      return;
    }
    ev.preventDefault();
    this.cancelCameraAnimation();
    this.middlePanning = true;
    this.middlePanLastX = ev.clientX;
    this.middlePanLastY = ev.clientY;
    this.hoverCell = null;
    this.viewportEl.style.cursor = 'grabbing';
    this.canvas.style.cursor = 'grabbing';
  };

  private onViewportAuxClick = (ev: MouseEvent): void => {
    if (ev.button === 1) {
      ev.preventDefault();
    }
  };

  private onWindowMouseMove = (ev: MouseEvent): void => {
    if (!this.middlePanning) return;
    if (this.cameraInputLocked) {
      this.stopMiddlePan();
      return;
    }
    const panMask = this.panOnLeftDrag ? 5 : 4;
    if ((ev.buttons & panMask) === 0) {
      this.stopMiddlePan();
      return;
    }
    const dx = ev.clientX - this.middlePanLastX;
    const dy = ev.clientY - this.middlePanLastY;
    this.middlePanLastX = ev.clientX;
    this.middlePanLastY = ev.clientY;
    this.camera = panCamera(this.camera, dx, dy, this.getBounds());
    this.applyCameraTransform();
  };

  private onWindowBlur = (): void => {
    this.stopMiddlePan();
    const hadHighlight =
      this.hoverCell !== null || this.touchHoverCell !== null || this.chordPreviewCenter !== null;
    this.clearPointerState();
    if (hadHighlight) {
      this.rerenderLast();
    }
  };

  private onWindowResize = (): void => {
    this.rerenderLast();
  };

  private clearLongPressTimer(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private clearTouchHoverTimer(): void {
    if (this.touchHoverTimer !== null) {
      clearTimeout(this.touchHoverTimer);
      this.touchHoverTimer = null;
    }
  }

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.viewportEl.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    this.canvas.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('mouseleave', this.onMouseLeave);
    this.viewportEl.addEventListener('touchstart', this.onTouchStart, { passive: false });
    this.viewportEl.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.viewportEl.addEventListener('touchend', this.onTouchEnd);
    this.viewportEl.addEventListener('touchcancel', this.onTouchCancel);
    this.viewportEl.addEventListener('gesturestart', this.onSafariGesture, { passive: false });
    this.viewportEl.addEventListener('gesturechange', this.onSafariGesture, { passive: false });
    this.viewportEl.addEventListener('wheel', this.onWheel, { passive: false });
    if (this.desktopCameraControls) {
      this.viewportEl.addEventListener('mousedown', this.onViewportMouseDown);
      this.viewportEl.addEventListener('auxclick', this.onViewportAuxClick);
      window.addEventListener('mousemove', this.onWindowMouseMove);
    }
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('mouseup', this.onWindowMouseUp);
    window.addEventListener('resize', this.onWindowResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.lastObservedVpW = this.viewportEl.clientWidth;
      this.lastObservedVpH = this.viewportEl.clientHeight;
      this.resizeObserver = new ResizeObserver(() => {
        const w = this.viewportEl.clientWidth;
        const h = this.viewportEl.clientHeight;
        if (Math.abs(w - this.lastObservedVpW) <= 1 && Math.abs(h - this.lastObservedVpH) <= 1) {
          return;
        }
        const prevW = this.lastObservedVpW;
        const prevH = this.lastObservedVpH;
        this.lastObservedVpW = w;
        this.lastObservedVpH = h;
        if (this.lastData) {
          if (prevW > 0 && prevH > 0 && !this.touch.isMultiTouchGesture()) {
            this.camera = adjustCameraForViewportResize(this.camera, prevW, prevH, this.getBounds());
          }
          this.rerenderLast();
        }
      });
      this.resizeObserver.observe(this.viewportEl);
    }
  }

  destroy(): void {
    this.clearLongPressTimer();
    this.clearTouchHoverTimer();
    this.clearWheelRenderTimer();
    this.cancelScheduledCameraRender();
    this.cancelCameraAnimation();
    this.stopMiddlePan();
    this.winterFx.reset();
    this.clearShakeTransform();
    this.cameraInputLocked = false;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (!this.interactive) return;
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.viewportEl.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.canvas.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mouseleave', this.onMouseLeave);
    this.viewportEl.removeEventListener('touchstart', this.onTouchStart);
    this.viewportEl.removeEventListener('touchmove', this.onTouchMove);
    this.viewportEl.removeEventListener('touchend', this.onTouchEnd);
    this.viewportEl.removeEventListener('touchcancel', this.onTouchCancel);
    this.viewportEl.removeEventListener('gesturestart', this.onSafariGesture);
    this.viewportEl.removeEventListener('gesturechange', this.onSafariGesture);
    this.viewportEl.removeEventListener('wheel', this.onWheel);
    if (this.desktopCameraControls) {
      this.viewportEl.removeEventListener('mousedown', this.onViewportMouseDown);
      this.viewportEl.removeEventListener('auxclick', this.onViewportAuxClick);
      window.removeEventListener('mousemove', this.onWindowMouseMove);
    }
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('mouseup', this.onWindowMouseUp);
    window.removeEventListener('resize', this.onWindowResize);
  }

  private pointFromClient(clientX: number, clientY: number): Point | null {
    if (this.interactive) {
      const rect = this.viewportEl.getBoundingClientRect();
      const totalScale = this.camera.zoom * this.fitScale;
      if (rect.width <= 0 || rect.height <= 0 || totalScale <= 0 || this.cellSize <= 0) return null;
      const bx = (clientX - rect.left - this.camera.panX) / totalScale;
      const by = (clientY - rect.top - this.camera.panY) / totalScale;
      const x = Math.floor(bx / this.cellSize);
      const y = Math.floor(by / this.cellSize);
      if (x < 0 || y < 0 || x >= this.boardWidth || y >= this.boardHeight) return null;
      return { x, y };
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.floor(((clientX - rect.left) / rect.width) * this.boardWidth);
    const y = Math.floor(((clientY - rect.top) / rect.height) * this.boardHeight);
    if (x < 0 || y < 0 || x >= this.boardWidth || y >= this.boardHeight) return null;
    return { x, y };
  }

  private pointFromEvent(ev: MouseEvent): Point | null {
    return this.pointFromClient(ev.clientX, ev.clientY);
  }

  private executeAction(action: BoardAction, x: number, y: number): void {
    if (action === 'reveal') {
      this.anim.setNextRevealOrigin({ x, y });
      this.callbacks.onReveal?.(x, y);
    } else if (action === 'flag') {
      this.callbacks.onFlag?.(x, y);
    } else if (action === 'chord') {
      this.anim.setNextRevealOrigin({ x, y });
      this.callbacks.onChord?.(x, y);
    }
  }

  private getInputMode(): BoardInputMode {
    return this.callbacks.getInputMode?.() ?? 'reveal';
  }

  private onContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
  };

  private isEnabled(): boolean {
    return this.interactive && (this.callbacks.isInputEnabled?.() ?? true);
  }

  private toTouchSamples(list: TouchList): TouchSample[] {
    const out: TouchSample[] = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i]!;
      out.push({ id: t.identifier, clientX: t.clientX, clientY: t.clientY });
    }
    return out;
  }

  clearInteractionState(): void {
    this.clearPlayInputState();
  }

  private clearPlayInputState(): void {
    this.clearLongPressTimer();
    this.clearTouchHoverTimer();
    this.hoverCell = null;
    this.touchHoverCell = null;
    this.touchHoverSuppressed = false;
    this.activeTouchId = null;
    this.chordPreviewCenter = null;
    this.chordPressActive = false;
    this.leftDown = false;
    this.rightDown = false;
    this.chordExecutedInPress = false;
    this.downCell = null;
    this.touchStartCell = null;
  }

  private clearPointerState(): void {
    this.clearPlayInputState();
    this.touch.reset();
  }

  private onMouseDown = (ev: MouseEvent): void => {
    if (this.activeTouchId !== null || performance.now() - this.lastTouchAtMs < 600) return;
    if (!this.isEnabled()) {
      this.clearPlayInputState();
      return;
    }
    const pt = this.pointFromEvent(ev);
    if (!pt || !this.lastData) return;

    const idx = pt.y * this.lastData.width + pt.x;
    const cell = this.lastData.cells[idx] ?? 'hidden';
    const val = this.lastData.values[idx] ?? 0;
    const leftChord = this.callbacks.isLeftClickChordEnabled?.() ?? true;

    if (ev.button === 0) {
      this.leftDown = true;
      this.downCell = pt;
    } else if (ev.button === 2) {
      ev.preventDefault();
      this.rightDown = true;
      this.downCell = pt;
      if (this.leftDown) {
        this.chordPressActive = true;
        this.chordPreviewCenter = isRevealedNumberCell(this.lastData, pt) ? pt : null;
        this.chordExecutedInPress = true;
        this.rerenderLast();
        return;
      }
      // Instant secondary action (Flag in Reveal mode, Reveal/Chord in Flag mode).
      const action = resolveSecondaryAction(cell, val, this.getInputMode(), leftChord);
      this.executeAction(action, pt.x, pt.y);
      return;
    } else {
      return;
    }

    if (this.leftDown && this.rightDown) {
      this.chordPressActive = true;
      this.chordPreviewCenter = isRevealedNumberCell(this.lastData, pt) ? pt : null;
      this.chordExecutedInPress = true;
      this.rerenderLast();
      return;
    }

    if (this.leftDown && leftChord && isRevealedNumberCell(this.lastData, pt)) {
      this.chordPressActive = true;
      this.chordPreviewCenter = pt;
      this.rerenderLast();
    }
  };

  private onMouseMove = (ev: MouseEvent): void => {
    if (this.middlePanning) return;
    if (this.activeTouchId !== null || performance.now() - this.lastTouchAtMs < 600) return;
    if (!this.isEnabled()) {
      if (this.hoverCell || this.chordPreviewCenter) {
        this.clearPlayInputState();
        this.rerenderLast();
      }
      return;
    }
    const pt = this.pointFromEvent(ev);
    const prevHover = this.hoverCell;
    const prevChord = this.chordPreviewCenter;
    if (this.chordPressActive) {
      this.hoverCell = null;
      this.chordPreviewCenter = isRevealedNumberCell(this.lastData, pt) ? pt : null;
    } else {
      this.chordPreviewCenter = null;
      this.hoverCell = pt;
    }
    if (
      prevHover?.x !== this.hoverCell?.x ||
      prevHover?.y !== this.hoverCell?.y ||
      prevChord?.x !== this.chordPreviewCenter?.x ||
      prevChord?.y !== this.chordPreviewCenter?.y
    ) {
      this.rerenderLast();
    }
  };

  private onMouseLeave = (): void => {
    if (this.activeTouchId !== null || performance.now() - this.lastTouchAtMs < 600) return;
    this.hoverCell = null;
    this.chordPreviewCenter = null;
    this.rerenderLast();
  };

  private onWindowMouseUp = (ev: MouseEvent): void => {
    const isPanButton = ev.button === 1 || (this.panOnLeftDrag && ev.button === 0);
    if (this.desktopCameraControls && isPanButton && this.middlePanning) {
      this.stopMiddlePan();
      return;
    }
    if (this.activeTouchId !== null || performance.now() - this.lastTouchAtMs < 600) return;
    if (!this.lastData || !this.isEnabled()) {
      this.clearPlayInputState();
      return;
    }

    const pt = this.pointFromEvent(ev) ?? this.downCell;

    if (ev.button === 0 && this.leftDown) {
      this.leftDown = false;
      const wasChord = this.chordExecutedInPress;
      this.chordPreviewCenter = null;
      if (!this.rightDown) this.chordPressActive = false;
      if (pt && this.pointFromEvent(ev)) {
        if (wasChord) {
          this.callbacks.onChord?.(pt.x, pt.y);
        } else {
          const idx = pt.y * this.lastData.width + pt.x;
          const cell = this.lastData.cells[idx] ?? 'hidden';
          const val = this.lastData.values[idx] ?? 0;
          const leftChord = this.callbacks.isLeftClickChordEnabled?.() ?? true;
          const action = resolvePrimaryAction(cell, val, this.getInputMode(), leftChord);
          this.executeAction(action, pt.x, pt.y);
        }
      }
      if (!this.rightDown) this.chordExecutedInPress = false;
      this.rerenderLast();
      return;
    }

    if (ev.button === 2 && this.rightDown) {
      this.rightDown = false;
      if (this.chordExecutedInPress && pt && this.pointFromEvent(ev)) {
        this.callbacks.onChord?.(pt.x, pt.y);
      }
      this.chordPreviewCenter = null;
      if (!this.leftDown) {
        this.chordPressActive = false;
        this.chordExecutedInPress = false;
      }
      this.rerenderLast();
    }
  };

  private onTouchStart = (ev: TouchEvent): void => {
    this.lastTouchAtMs = performance.now();
    if (this.cameraInputLocked) {
      ev.preventDefault();
      return;
    }
    this.cancelCameraAnimation();
    this.hoverCell = null;
    this.clearTouchHoverTimer();
    if (!this.lastData) {
      this.clearLongPressTimer();
      return;
    }

    const res = this.touch.onTouchStart(
      this.toTouchSamples(ev.touches),
      this.camera,
      this.viewportEl.getBoundingClientRect(),
      this.isEnabled(),
      this.canTouchPan(),
    );
    if (res.preventDefault) ev.preventDefault();
    if (res.cancelLongPress) this.clearLongPressTimer();

    if (!res.startLongPress || !res.tapCandidate || !this.isEnabled()) {
      if (this.touch.isMultiTouchGesture() || ev.touches.length >= 2) {
        this.touchHoverSuppressed = true;
        this.activeTouchId = null;
        this.touchStartCell = null;
      }
      if (this.touchHoverCell !== null || this.chordPreviewCenter !== null) {
        this.touchHoverCell = null;
        this.chordPreviewCenter = null;
        this.rerenderLast();
      }
      return;
    }

    this.activeTouchId = res.tapCandidate.id;
    this.touchPressStartX = res.tapCandidate.clientX;
    this.touchPressStartY = res.tapCandidate.clientY;
    this.touchHoverSuppressed = false;

    const pt = this.pointFromClient(res.tapCandidate.clientX, res.tapCandidate.clientY);
    this.touchStartCell = pt;
    if (this.touchHoverCell !== null || this.chordPreviewCenter !== null) {
      this.touchHoverCell = null;
      this.chordPreviewCenter = null;
      this.rerenderLast();
    }
    if (!pt) {
      return;
    }

    if (this.touchHoverEnabled) {
      this.touchHoverTimer = setTimeout(() => {
        this.touchHoverTimer = null;
        if (
          !this.touchHoverEnabled ||
          !this.isEnabled() ||
          this.touchHoverSuppressed ||
          this.touch.isMultiTouchGesture() ||
          !this.touch.canFireLongPress() ||
          !this.touchStartCell ||
          !this.lastData
        ) {
          return;
        }
        const hoverPt = this.touchStartCell;
        const hoverIdx = hoverPt.y * this.lastData.width + hoverPt.x;
        const hoverState = this.lastData.cells[hoverIdx] ?? 'hidden';
        const hoverVal = this.lastData.values[hoverIdx] ?? 0;
        const leftChordHover = this.callbacks.isLeftClickChordEnabled?.() ?? true;
        if (leftChordHover && hoverState === 'revealed' && hoverVal > 0) {
          this.chordPreviewCenter = hoverPt;
          this.touchHoverCell = null;
          this.rerenderLast();
        } else if (hoverState === 'hidden') {
          this.touchHoverCell = hoverPt;
          this.chordPreviewCenter = null;
          this.rerenderLast();
        }
      }, TOUCH_HOVER_DELAY_MS);
    }

    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      if (
        !this.isEnabled() ||
        !this.touch.canFireLongPress() ||
        !this.touchStartCell ||
        !this.lastData
      ) {
        return;
      }

      const cellPt = this.touchStartCell;
      const idx = cellPt.y * this.lastData.width + cellPt.x;
      const cell = this.lastData.cells[idx] ?? 'hidden';
      // Never fire a long-press secondary action on revealed cells (in either Reveal or Flag mode):
      // holding a revealed number keeps chordPreviewCenter active indefinitely until release or pan.
      if (cell === 'revealed') {
        return;
      }
      const val = this.lastData.values[idx] ?? 0;
      const leftChord = this.callbacks.isLeftClickChordEnabled?.() ?? true;
      const action = resolveSecondaryAction(cell, val, this.getInputMode(), leftChord);
      this.touch.markLongPressFired();

      if (action !== 'none') {
        this.clearTouchHoverTimer();
        this.chordPreviewCenter = null;
        this.touchHoverCell = null;
        this.executeAction(action, cellPt.x, cellPt.y);
        try {
          navigator.vibrate?.(10);
        } catch {
          // ignore unsupported vibrate errors
        }
        this.anim.triggerLongPressCue(idx, action, performance.now());
        this.rerenderLast();
      }
    }, TOUCH_LONG_PRESS_MS);
  };

  private onTouchMove = (ev: TouchEvent): void => {
    this.lastTouchAtMs = performance.now();
    if (this.cameraInputLocked) {
      ev.preventDefault();
      return;
    }
    const res = this.touch.onTouchMove(
      this.toTouchSamples(ev.touches),
      this.camera,
      this.getBounds(),
      this.viewportEl.getBoundingClientRect(),
      this.canTouchPan(),
    );
    if (res.preventDefault) ev.preventDefault();
    if (res.cancelLongPress) this.clearLongPressTimer();

    let movedPastHoverThreshold = ev.touches.length >= 2;
    if (!movedPastHoverThreshold && ev.touches.length === 1) {
      let tracked: Touch | null = null;
      for (let i = 0; i < ev.touches.length; i++) {
        const candidate = ev.touches[i]!;
        if (this.activeTouchId === null || candidate.identifier === this.activeTouchId) {
          tracked = candidate;
          break;
        }
      }
      if (tracked) {
        const dx = tracked.clientX - this.touchPressStartX;
        const dy = tracked.clientY - this.touchPressStartY;
        movedPastHoverThreshold =
          dx * dx + dy * dy >= TOUCH_HOVER_MOVE_THRESHOLD_PX * TOUCH_HOVER_MOVE_THRESHOLD_PX;
        if (
          !movedPastHoverThreshold &&
          this.chordPreviewCenter !== null &&
          !isRevealedNumberCell(this.lastData, this.pointFromClient(tracked.clientX, tracked.clientY))
        ) {
          this.chordPreviewCenter = null;
          this.rerenderLast();
        }
      }
    }

    const shouldSuppressHover =
      movedPastHoverThreshold ||
      res.cancelLongPress ||
      res.cameraChanged ||
      this.touch.isMultiTouchGesture();
    let clearedHighlight = false;
    if (shouldSuppressHover) {
      this.touchHoverSuppressed = true;
      this.clearTouchHoverTimer();
      if (this.chordPreviewCenter !== null || this.touchHoverCell !== null) {
        this.chordPreviewCenter = null;
        this.touchHoverCell = null;
        clearedHighlight = true;
      }
    }
    if (res.cameraChanged) {
      this.cancelCameraAnimation();
      this.camera = res.camera;
      this.applyCameraTransform();
    }
    if (res.zoomChanged) {
      this.callbacks.onZoomChange?.(this.camera.zoom);
    }
    if (clearedHighlight) {
      this.rerenderLast();
    }
  };

  private handleTouchEndOrCancel(ev: TouchEvent, isCancel: boolean): void {
    this.lastTouchAtMs = performance.now();
    if (this.cameraInputLocked) {
      this.touch.reset();
      return;
    }
    this.clearTouchHoverTimer();
    const cellPt = this.touchStartCell;
    const hadTouchHighlight = this.chordPreviewCenter !== null || this.touchHoverCell !== null;
    this.chordPreviewCenter = null;
    this.touchHoverCell = null;
    if (ev.touches.length === 0 || isCancel) {
      this.touchHoverSuppressed = false;
      this.activeTouchId = null;
    }
    const res = this.touch.onTouchEndOrCancel(
      this.toTouchSamples(ev.touches),
      this.toTouchSamples(ev.changedTouches),
      this.camera,
      this.viewportEl.getBoundingClientRect(),
      isCancel,
    );
    if (res.cancelLongPress) this.clearLongPressTimer();

    if (ev.touches.length === 0 || this.touch.isMultiTouchGesture()) {
      this.touchStartCell = null;
    }

    if (res.shouldTap && cellPt && this.lastData && this.isEnabled()) {
      const idx = cellPt.y * this.lastData.width + cellPt.x;
      const cell = this.lastData.cells[idx] ?? 'hidden';
      const val = this.lastData.values[idx] ?? 0;
      const leftChord = this.callbacks.isLeftClickChordEnabled?.() ?? true;
      const action = resolvePrimaryAction(cell, val, this.getInputMode(), leftChord);
      this.executeAction(action, cellPt.x, cellPt.y);
    }

    if (res.needsPostPinchRender || hadTouchHighlight) {
      this.rerenderLast();
    }
  }

  private onTouchEnd = (ev: TouchEvent): void => {
    this.handleTouchEndOrCancel(ev, false);
  };

  private onTouchCancel = (ev: TouchEvent): void => {
    this.handleTouchEndOrCancel(ev, true);
  };

  render(data: BoardRenderData): void {
    const nowMs = data.nowMs ?? performance.now();
    if (this.callbacks.isAnimationsEnabled) {
      this.anim.setEnabled(this.callbacks.isAnimationsEnabled());
    }
    const boardKey = data.boardKey ?? `${data.width}x${data.height}`;
    const isCountdownNow = Boolean(data.isCountdown);
    if (this.prevCountdownKey === boardKey && this.prevIsCountdown && !isCountdownNow) {
      this.anim.triggerStartSnap(nowMs);
    }
    this.prevCountdownKey = boardKey;
    this.prevIsCountdown = isCountdownNow;

    let effectiveCells = data.cells;
    if (data.autoFlagMines && data.autoFlagMines.length > 0) {
      let copied: PublicCellState[] | null = null;
      for (const idx of data.autoFlagMines) {
        if (idx >= 0 && idx < data.cells.length && data.cells[idx] === 'hidden') {
          if (!copied) copied = data.cells.slice();
          copied[idx] = 'flagged';
        }
      }
      if (copied) effectiveCells = copied;
    }
    const renderData: BoardRenderData =
      effectiveCells === data.cells ? data : { ...data, cells: effectiveCells };

    this.anim.syncBoard(boardKey, effectiveCells, nowMs, data.width);

    this.lastData = data;
    this.boardWidth = data.width;
    this.boardHeight = data.height;
    const enabled = this.isEnabled();
    if (!enabled) {
      this.clearPlayInputState();
    }
    this.canvas.style.cursor = this.middlePanning
      ? 'grabbing'
      : enabled
        ? 'pointer'
        : this.panOnLeftDrag
          ? 'grab'
          : 'default';

    const isClean = this.uiTheme === 'clean';
    const winter = getActiveWinterBoardTheme();
    const palette = winter
      ? resolveWinterBoardPalette(this.uiTheme, this.numberColorMode, winter, this.boardColors)
      : resolveBoardPalette(this.uiTheme, this.boardColors, this.numberColorMode);
    const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 768;
    const baseSize =
      this.interactive && isNarrow
        ? Math.max(
            20,
            Math.min(
              34,
              Math.floor(
                ((this.viewportEl.clientWidth || Math.max(240, window.innerWidth - 18)) - 6) /
                  data.width,
              ),
            ),
          )
        : Math.max(
            14,
            Math.min(
              36,
              Math.min(
                Math.floor(this.maxWidthPx / data.width),
                Math.floor(this.maxHeightPx / data.height),
              ),
            ),
          );
    this.cellSize = baseSize;

    const cssW = data.width * baseSize;
    const cssH = data.height * baseSize;
    this.baseBoardW = cssW;
    this.baseBoardH = cssH;

    if (this.interactive) {
      this.viewportEl.style.height = '';
      if (this.initializedCameraBoardKey !== boardKey) {
        this.initializedCameraBoardKey = boardKey;
        this.fitScale = 1;
        this.layoutAnimActive = false;
        const prevZoom = this.camera.zoom;
        this.camera = centerCamera(1, this.getBounds());
        if (Math.abs(prevZoom - 1) > 0.0001) {
          this.callbacks.onZoomChange?.(1);
        }
      } else if (!this.layoutAnimActive) {
        this.camera = clampCamera(this.camera, this.getBounds());
      }
    }

    const dprSource = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const ctx = this.ctx;
    const s = baseSize;
    let visMinX = 0;
    let visMaxX = renderData.width - 1;
    let visMinY = 0;
    let visMaxY = renderData.height - 1;

    if (this.interactive) {
      const vpW = Math.max(1, Math.round(this.viewportEl.clientWidth || cssW));
      const vpH = Math.max(1, Math.round(this.viewportEl.clientHeight || cssH));
      const rawDpr = Math.min(dprSource, 3);
      const effectiveDpr = Math.max(1, Math.min(rawDpr, 4096 / Math.max(1, vpW, vpH)));
      const targetW = Math.round(vpW * effectiveDpr);
      const targetH = Math.round(vpH * effectiveDpr);
      if (
        Math.abs(this.canvas.width - targetW) > 1 ||
        Math.abs(this.canvas.height - targetH) > 1 ||
        this.viewportCssW !== vpW ||
        this.viewportCssH !== vpH
      ) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
        this.canvas.style.width = `${vpW}px`;
        this.canvas.style.height = `${vpH}px`;
        this.viewportCssW = vpW;
        this.viewportCssH = vpH;
      }
      this.canvas.style.transformOrigin = '';
      this.canvas.style.transform = '';

      const totalScale = this.camera.zoom * this.fitScale;
      ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);
      ctx.clearRect(0, 0, vpW, vpH);
      ctx.save();
      ctx.translate(this.camera.panX, this.camera.panY);
      ctx.scale(totalScale, totalScale);

      visMinX = Math.max(0, Math.floor((-this.camera.panX / totalScale) / s) - 1);
      visMaxX = Math.min(renderData.width - 1, Math.ceil(((vpW - this.camera.panX) / totalScale) / s) + 1);
      visMinY = Math.max(0, Math.floor((-this.camera.panY / totalScale) / s) - 1);
      visMaxY = Math.min(renderData.height - 1, Math.ceil(((vpH - this.camera.panY) / totalScale) / s) + 1);
    } else {
      const renderDpr = Math.min(dprSource, 2);
      const targetW = Math.round(cssW * renderDpr);
      const targetH = Math.round(cssH * renderDpr);
      if (Math.abs(this.canvas.width - targetW) > 1 || Math.abs(this.canvas.height - targetH) > 1) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
        this.canvas.style.width = `${cssW}px`;
        this.canvas.style.height = `${cssH}px`;
      }
      ctx.setTransform(renderDpr, 0, 0, renderDpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
    }

    if (winter) {
      this.winterFx.syncCells(
        boardKey,
        effectiveCells,
        data.width,
        baseSize,
        nowMs,
        winter,
        this.anim.isEnabled(),
      );
    }

    const effect = this.anim.getBoardEffect(nowMs);
    const extraShake = winter ? this.winterFx.getExtraShake(nowMs) : { x: 0, y: 0 };
    const totalShakeX = effect.shakeX + extraShake.x;
    const totalShakeY = effect.shakeY + extraShake.y;
    const finish = this.anim.getRoundFinish(nowMs);

    // Apply damped micro screen-shake to the outer board frame so the border shakes with the grid.
    if (this.shakeTargetEl) {
      if (totalShakeX !== 0 || totalShakeY !== 0) {
        this.shakeTargetEl.style.transform = `translate3d(${totalShakeX.toFixed(2)}px, ${totalShakeY.toFixed(2)}px, 0)`;
        this.shakeApplied = true;
      } else {
        this.clearShakeTransform();
      }
    }

    const mineSet = data.minesOverlay ? new Set(data.minesOverlay) : null;
    const fontSize = Math.max(10, Math.round(s * 0.48));
    const bodyFont =
      typeof document !== 'undefined' && typeof getComputedStyle === 'function' && document.body
        ? getComputedStyle(document.body).fontFamily
        : 'system-ui, sans-serif';
    ctx.font = `700 ${fontSize}px ${bodyFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cp = enabled && isRevealedNumberCell(renderData, this.chordPreviewCenter)
      ? this.chordPreviewCenter
      : null;
    const activeHover = enabled ? (this.hoverCell ?? this.touchHoverCell) : null;

    if (isClean) {
      this.renderCleanBoard({
        ctx,
        data: renderData,
        palette,
        s,
        cssW,
        cssH,
        enabled,
        nowMs,
        cp,
        activeHover,
        mineSet,
        finish,
        visMinX,
        visMaxX,
        visMinY,
        visMaxY,
      });
    } else {
      for (let y = visMinY; y <= visMaxY; y++) {
        for (let x = visMinX; x <= visMaxX; x++) {
          const idx = y * renderData.width + x;
          const px = x * s;
          const py = y * s;
          const state = renderData.cells[idx] ?? 'hidden';
          const cellAnim = this.anim.getCellAnim(idx, nowMs);

          const inChordPreview =
            cp !== null && Math.abs(x - cp.x) <= 1 && Math.abs(y - cp.y) <= 1 && state === 'hidden';
          const isHovered = enabled && activeHover?.x === x && activeHover?.y === y;

        if (state === 'revealed') {
          if (cellAnim && cellAnim.type === 'reveal' && cellAnim.waiting) {
            ctx.fillStyle = palette.classicHiddenBg;
            ctx.fillRect(px, py, s, s);
            ctx.fillStyle = palette.classicBevelLight;
            ctx.fillRect(px, py, s, 1);
            ctx.fillRect(px, py, 1, s);
            ctx.fillStyle = palette.classicBevelDark;
            ctx.fillRect(px, py + s - 1, s, 1);
            ctx.fillRect(px + s - 1, py, 1, s);
            continue;
          }

          if (cellAnim && cellAnim.type === 'reveal') {
            ctx.fillStyle = palette.classicHiddenBg;
            ctx.fillRect(px, py, s, s);
            const tileScale = 0.42 + 0.58 * cellAnim.progress;
            const tileSize = s * tileScale;
            const tx = px + (s - tileSize) / 2;
            const ty = py + (s - tileSize) / 2;
            ctx.fillStyle = palette.classicRevealedBg;
            ctx.fillRect(tx, ty, tileSize, tileSize);
            ctx.strokeStyle = palette.classicRevealedStroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(tx + 0.5, ty + 0.5, Math.max(0, tileSize - 1), Math.max(0, tileSize - 1));
            ctx.fillStyle = `rgba(129, 182, 76, ${(0.14 * (1 - cellAnim.progress)).toFixed(3)})`;
            ctx.fillRect(tx + 1, ty + 1, Math.max(0, tileSize - 2), Math.max(0, tileSize - 2));
          } else {
            ctx.fillStyle = palette.classicRevealedBg;
            ctx.fillRect(px, py, s, s);
            ctx.strokeStyle = palette.classicRevealedStroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
          }

          const v = data.values[idx] ?? 0;
          if (v > 0) {
            ctx.fillStyle = palette.digitColors[v] ?? palette.contrastText;
            if (cellAnim && cellAnim.type === 'reveal') {
              const scale = 0.78 + 0.22 * cellAnim.progress;
              ctx.save();
              ctx.globalAlpha = 0.35 + 0.65 * cellAnim.progress;
              ctx.translate(px + s / 2, py + s / 2 + 0.5);
              ctx.scale(scale, scale);
              ctx.fillText(String(v), 0, 0);
              ctx.restore();
            } else {
              ctx.fillText(String(v), px + s / 2, py + s / 2 + 0.5);
            }
          }
        } else if (state === 'mine_hit') {
          ctx.fillStyle = '#4a1616';
          ctx.fillRect(px, py, s, s);
          ctx.strokeStyle = '#ca3431';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
          ctx.strokeStyle = '#f87171';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 1.5, py + 1.5, s - 3, s - 3);

          const drawHitGlyph = (ox: number, oy: number) => {
            if (data.mode === 'classic') {
              this.drawRedX(ctx, ox, oy, s, '#f87171');
            } else {
              this.drawMine(ctx, ox, oy, s, '#fca5a5');
            }
          };

          if (cellAnim && cellAnim.type === 'mine_hit') {
            ctx.fillStyle = `rgba(202, 52, 49, ${(0.45 * (1 - cellAnim.progress)).toFixed(3)})`;
            ctx.fillRect(px + 1, py + 1, s - 2, s - 2);
            const p = cellAnim.raw;
            const scale = p < 0.35 ? 0.75 + (p / 0.35) * 0.33 : 1.08 - ((p - 0.35) / 0.65) * 0.08;
            ctx.save();
            ctx.translate(px + s / 2, py + s / 2);
            ctx.scale(scale, scale);
            drawHitGlyph(-s / 2, -s / 2);
            ctx.restore();
          } else {
            drawHitGlyph(px, py);
          }
        } else if (state === 'locked_flag') {
          ctx.fillStyle = palette.classicLockedFlagBg;
          ctx.fillRect(px, py, s, s);
          ctx.fillStyle = palette.classicBevelLight;
          ctx.fillRect(px, py, s, 1);
          ctx.fillRect(px, py, 1, s);
          ctx.fillStyle = palette.classicBevelDark;
          ctx.fillRect(px, py + s - 1, s, 1);
          ctx.fillRect(px + s - 1, py, 1, s);
          if (cellAnim && cellAnim.type === 'flag_place' && !cellAnim.waiting) {
            const p = cellAnim.progress;
            const scale = 0.65 + 0.35 * p + 0.12 * Math.sin(p * Math.PI);
            ctx.save();
            ctx.globalAlpha = Math.min(1, 0.15 + p * 0.85);
            ctx.translate(px + s / 2, py + s / 2);
            ctx.scale(scale, scale);
            this.drawLockedFlagClassic(ctx, -s / 2, -s / 2, s, palette);
            ctx.restore();
          } else {
            this.drawLockedFlagClassic(ctx, px, py, s, palette);
          }
        } else {
          // Hidden or flagged
          if (inChordPreview) {
            ctx.fillStyle = palette.classicChordBg;
            ctx.fillRect(px, py, s, s);
            ctx.strokeStyle = palette.classicChordStroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
          } else {
            ctx.fillStyle = isHovered ? palette.classicHiddenHover : palette.classicHiddenBg;
            ctx.fillRect(px, py, s, s);
            // Crisp mechanical 1px edge highlight
            ctx.fillStyle = palette.classicBevelLight;
            ctx.fillRect(px, py, s, 1);
            ctx.fillRect(px, py, 1, s);
            ctx.fillStyle = palette.classicBevelDark;
            ctx.fillRect(px, py + s - 1, s, 1);
            ctx.fillRect(px + s - 1, py, 1, s);
          }

          if (state === 'flagged') {
            if (cellAnim && cellAnim.type === 'flag_place') {
              if (!cellAnim.waiting) {
                const p = cellAnim.progress;
                const scale = 0.65 + 0.35 * p + 0.12 * Math.sin(p * Math.PI);
                ctx.save();
                ctx.globalAlpha = Math.min(1, 0.15 + p * 0.85);
                ctx.translate(px + s / 2, py + s / 2);
                ctx.scale(scale, scale);
                this.drawFlag(ctx, -s / 2, -s / 2, s, palette.classicFlagPole, palette.classicFlagCloth);
                ctx.restore();
              }
            } else {
              this.drawFlag(ctx, px, py, s, palette.classicFlagPole, palette.classicFlagCloth);
            }
          } else if (cellAnim && cellAnim.type === 'flag_remove') {
            const scale = 1 - 0.55 * cellAnim.progress;
            ctx.save();
            ctx.globalAlpha = 0.85 * (1 - cellAnim.progress);
            ctx.translate(px + s / 2, py + s / 2);
            ctx.scale(scale, scale);
            this.drawFlag(ctx, -s / 2, -s / 2, s, palette.classicFlagPole, palette.classicFlagCloth);
            ctx.restore();
          }

          if (mineSet && mineSet.has(idx) && state !== 'flagged') {
            const overlayAlpha = finish
              ? sampleMineSweepCell(finish.mineSweepProgress, x, y, data.width, data.height)
              : 1;
            if (overlayAlpha > 0.01) {
              if (overlayAlpha < 0.999) {
                const scale = 0.86 + 0.14 * overlayAlpha;
                ctx.save();
                ctx.globalAlpha = overlayAlpha;
                ctx.translate(px + s / 2, py + s / 2);
                ctx.scale(scale, scale);
                this.drawMine(ctx, -s / 2, -s / 2, s, palette.unrevealedMineColor);
                ctx.restore();
              } else {
                this.drawMine(ctx, px, py, s, palette.unrevealedMineColor);
              }
            }
          } else if (mineSet && !mineSet.has(idx) && state === 'flagged') {
            const overlayAlpha = finish
              ? sampleMineSweepCell(finish.mineSweepProgress, x, y, data.width, data.height)
              : 1;
            if (overlayAlpha > 0.01) {
              const drawWrongFlag = (ox: number, oy: number) => {
                ctx.strokeStyle = '#ca3431';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(ox + 4, oy + 4);
                ctx.lineTo(ox + s - 4, oy + s - 4);
                ctx.moveTo(ox + s - 4, oy + 4);
                ctx.lineTo(ox + 4, oy + s - 4);
                ctx.stroke();
              };
              if (overlayAlpha < 0.999) {
                const scale = 0.86 + 0.14 * overlayAlpha;
                ctx.save();
                ctx.globalAlpha = overlayAlpha;
                ctx.translate(px + s / 2, py + s / 2);
                ctx.scale(scale, scale);
                drawWrongFlag(-s / 2, -s / 2);
                ctx.restore();
              } else {
                drawWrongFlag(px, py);
              }
            }
          }
        }
      }
      }
    }

    if (winter) {
      this.winterFx.renderBoardPattern(
        ctx,
        renderData.cells,
        renderData.width,
        renderData.height,
        palette,
        winter,
        s,
        cssW,
        cssH,
        visMinX,
        visMaxX,
        visMinY,
        visMaxY,
        activeHover,
        nowMs,
      );
    }

    // Highlight exact starting cell & 3x3 guaranteed safe area during countdown.
    if (data.isCountdown && data.startCell) {
      const pulse = this.anim.isEnabled() ? (data.countdownPulse ?? 0.5) : 0.5;
      const sx = data.startCell.x;
      const sy = data.startCell.y;
      const x0 = Math.max(0, sx - 1) * s;
      const y0 = Math.max(0, sy - 1) * s;
      const x1 = Math.min(data.width, sx + 2) * s;
      const y1 = Math.min(data.height, sy + 2) * s;

      ctx.fillStyle = `rgba(129, 182, 76, ${(0.09 + pulse * 0.1).toFixed(3)})`;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

      ctx.strokeStyle = `rgba(129, 182, 76, ${(0.55 + pulse * 0.45).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(sx * s + 1, sy * s + 1, s - 2, s - 2);

      // Center crosshair dot
      ctx.fillStyle = '#81b64c';
      ctx.beginPath();
      ctx.arc(sx * s + s / 2, sy * s + s / 2, Math.max(2.5, s * 0.13), 0, Math.PI * 2);
      ctx.fill();
    } else if (data.startCell) {
      const snap = this.anim.getStartSnapProgress(nowMs);
      if (snap !== null) {
        const sx = data.startCell.x;
        const sy = data.startCell.y;
        const expand = snap * 4;
        const x0 = Math.max(0, sx - 1) * s - expand;
        const y0 = Math.max(0, sy - 1) * s - expand;
        const x1 = Math.min(data.width, sx + 2) * s + expand;
        const y1 = Math.min(data.height, sy + 2) * s + expand;
        ctx.strokeStyle = `rgba(129, 182, 76, ${(0.75 * (1 - snap)).toFixed(3)})`;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
      }
    }

    // Crisp geometric shockwave expanding from a detonated mine cell (no blurry gradients).
    const blast = this.anim.getMineBlast(nowMs);
    if (blast) {
      const bx = blast.cellIndex % data.width;
      const by = Math.floor(blast.cellIndex / data.width);
      const cx = bx * s + s / 2;
      const cy = by * s + s / 2;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, cssW, cssH);
      ctx.clip();

      const washX = Math.max(0, bx - 1) * s;
      const washY = Math.max(0, by - 1) * s;
      const washW = Math.min(data.width, bx + 2) * s - washX;
      const washH = Math.min(data.height, by + 2) * s - washY;
      ctx.fillStyle = `rgba(202, 52, 49, ${(0.18 * (1 - blast.progress)).toFixed(3)})`;
      ctx.fillRect(washX, washY, washW, washH);

      const outerHalf = s * (0.5 + blast.progress * 1.9);
      ctx.strokeStyle = `rgba(202, 52, 49, ${(0.88 * (1 - blast.progress)).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - outerHalf, cy - outerHalf, outerHalf * 2, outerHalf * 2);

      const innerAlpha = 0.72 * Math.max(0, 1 - blast.raw * 1.35);
      if (innerAlpha > 0.01) {
        const innerHalf = s * (0.45 + blast.progress * 1.05);
        ctx.strokeStyle = `rgba(252, 165, 165, ${innerAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - innerHalf, cy - innerHalf, innerHalf * 2, innerHalf * 2);
      }

      ctx.restore();
    }

    // Subtle crisp ring cue on touch long-press so action registration is immediately visible.
    const lpCue = this.anim.getLongPressCue(nowMs);
    if (lpCue) {
      const lx = lpCue.cellIndex % data.width;
      const ly = Math.floor(lpCue.cellIndex / data.width);
      const expand = lpCue.progress * 4;
      const colorRgb = lpCue.action === 'flag' ? '202, 52, 49' : '129, 182, 76';
      ctx.strokeStyle = `rgba(${colorRgb}, ${(0.9 * (1 - lpCue.progress)).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(
        lx * s - expand + 1,
        ly * s - expand + 1,
        s + expand * 2 - 2,
        s + expand * 2 - 2,
      );
    }

    // Brief crimson flash overlay on mine hit (No-Guess sudden death & Classic penalty).
    if (effect.flashAlpha > 0) {
      ctx.fillStyle = `rgba(202, 52, 49, ${effect.flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, cssW, cssH);
    }

    // Restrained board-edge finish highlight pulse (win / loss / draw).
    if (finish && finish.frameAlpha > 0) {
      const rgb =
        finish.outcome === 'win'
          ? '129, 182, 76'
          : finish.outcome === 'loss'
            ? '202, 52, 49'
            : '140, 138, 133';
      if (finish.outcome === 'win') {
        ctx.fillStyle = `rgba(129, 182, 76, ${(0.06 * finish.frameAlpha).toFixed(3)})`;
        ctx.fillRect(0, 0, cssW, cssH);
      }
      ctx.strokeStyle = `rgba(${rgb}, ${(0.92 * finish.frameAlpha).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, cssW - 2, cssH - 2);
      ctx.strokeStyle = `rgba(${rgb}, ${(0.32 * finish.frameAlpha).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(3.5, 3.5, cssW - 7, cssH - 7);
    }

    if (winter) {
      this.winterFx.renderEffects(ctx, winter, cssW, cssH, nowMs);
    }

    if (this.interactive) {
      ctx.restore();
    }
  }

  private easeOutCubicLocal(t: number): number {
    const inv = 1 - Math.max(0, Math.min(1, t));
    return 1 - inv * inv * inv;
  }

  private drawRoundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
  ): void {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private traceRoundedPolygonPath(
    ctx: CanvasRenderingContext2D,
    pixelLoops: readonly GridPoint[][],
    convexRadius: number,
    concaveRadius: number,
    cornerScales?: readonly (readonly number[])[] | null,
  ): void {
    ctx.beginPath();
    for (let li = 0; li < pixelLoops.length; li++) {
      const pts = pixelLoops[li]!;
      const len = pts.length;
      if (len < 4) continue;
      const loopScales = cornerScales?.[li];
      const first = pts[0]!;
      const last = pts[len - 1]!;
      ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
      for (let i = 0; i < len; i++) {
        const prev = pts[(i - 1 + len) % len]!;
        const curr = pts[i]!;
        const next = pts[(i + 1) % len]!;
        const dx1 = curr.x - prev.x;
        const dy1 = curr.y - prev.y;
        const dx2 = next.x - curr.x;
        const dy2 = next.y - curr.y;
        const dPrev = Math.hypot(dx1, dy1);
        const dNext = Math.hypot(dx2, dy2);
        const cross = dx1 * dy2 - dy1 * dx2;
        const scale = loopScales?.[i] ?? 1;
        const targetR = (cross < 0 ? concaveRadius : convexRadius) * scale;
        const r = Math.max(0, Math.min(targetR, dPrev / 2, dNext / 2));
        if (r <= 0.01) {
          ctx.lineTo(curr.x, curr.y);
        } else {
          ctx.arcTo(curr.x, curr.y, next.x, next.y, r);
        }
      }
      ctx.closePath();
    }
  }

  private renderCleanBoard(args: {
    ctx: CanvasRenderingContext2D;
    data: BoardRenderData;
    palette: ResolvedBoardPalette;
    s: number;
    cssW: number;
    cssH: number;
    enabled: boolean;
    nowMs: number;
    cp: Point | null;
    activeHover: Point | null;
    mineSet: Set<number> | null;
    finish: ReturnType<BoardAnimationController['getRoundFinish']>;
    visMinX: number;
    visMaxX: number;
    visMinY: number;
    visMaxY: number;
  }): void {
    const {
      ctx,
      data,
      palette,
      s,
      cssW,
      cssH,
      enabled,
      nowMs,
      cp,
      activeHover,
      mineSet,
      finish,
      visMinX,
      visMaxX,
      visMinY,
      visMaxY,
    } = args;
    const radius = Math.max(3, Math.min(6, s * 0.22));
    const frameW = Math.max(1.5, Math.min(2.6, s * 0.085));
    const rOuter = Math.max(3.2, Math.min(7.5, s * 0.23));
    const rConcaveOuter = Math.max(2.6, Math.min(6.0, s * 0.19));

    ctx.save();
    this.drawRoundedRectPath(ctx, 0, 0, cssW, cssH, rOuter);
    ctx.clip();

    // Layer 1: Revealed base surface (blends seamlessly to edges with zero dark outer frame).
    ctx.fillStyle = palette.cleanRevealedBg;
    ctx.fillRect(0, 0, cssW, cssH);

    // Sample per-cell reveal progress once when animations are active so contour, cover
    // dissolve, divider ticks, and digits all stay in exact lockstep from t = 0.
    let revealProg: Float32Array | null = null;
    if (this.anim.hasCellAnims()) {
      for (let i = 0; i < data.cells.length; i++) {
        if (data.cells[i] !== 'revealed') continue;
        const ca = this.anim.getCellAnim(i, nowMs);
        if (ca && ca.type === 'reveal') {
          if (!revealProg) {
            revealProg = new Float32Array(data.cells.length).fill(1);
          }
          revealProg[i] = ca.waiting ? 0 : ca.progress;
        }
      }
    }

    // Subtle, short, low-contrast centered tick marks strictly between adjacent revealed cells.
    // Settled pairs batch into one stroke; active wave pairs fade in smoothly with min(pA, pB).
    const tickInset = s * 0.36;
    const dividerLineWidth = Math.max(1, Math.min(1.25, s * 0.038));
    const fadingDividers: Array<{ x0: number; y0: number; x1: number; y1: number; alpha: number }> = [];
    ctx.beginPath();
    let hasSettledDividers = false;
    for (let y = visMinY; y <= visMaxY; y++) {
      for (let x = visMinX; x <= visMaxX; x++) {
        const idx = y * data.width + x;
        if ((data.cells[idx] ?? 'hidden') !== 'revealed') continue;
        const px = x * s;
        const py = y * s;
        if (x + 1 < data.width) {
          const rightIdx = y * data.width + (x + 1);
          if ((data.cells[rightIdx] ?? 'hidden') === 'revealed') {
            const tickP = revealProg ? Math.min(revealProg[idx]!, revealProg[rightIdx]!) : 1;
            if (tickP >= 0.999) {
              ctx.moveTo(px + s, py + tickInset);
              ctx.lineTo(px + s, py + s - tickInset);
              hasSettledDividers = true;
            } else if (tickP > 0.01) {
              fadingDividers.push({
                x0: px + s,
                y0: py + tickInset,
                x1: px + s,
                y1: py + s - tickInset,
                alpha: tickP,
              });
            }
          }
        }
        if (y + 1 < data.height) {
          const downIdx = (y + 1) * data.width + x;
          if ((data.cells[downIdx] ?? 'hidden') === 'revealed') {
            const tickP = revealProg ? Math.min(revealProg[idx]!, revealProg[downIdx]!) : 1;
            if (tickP >= 0.999) {
              ctx.moveTo(px + tickInset, py + s);
              ctx.lineTo(px + s - tickInset, py + s);
              hasSettledDividers = true;
            } else if (tickP > 0.01) {
              fadingDividers.push({
                x0: px + tickInset,
                y0: py + s,
                x1: px + s - tickInset,
                y1: py + s,
                alpha: tickP,
              });
            }
          }
        }
      }
    }
    if (hasSettledDividers) {
      ctx.strokeStyle = palette.cleanRevealedDivider;
      ctx.lineWidth = dividerLineWidth;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    if (fadingDividers.length > 0) {
      ctx.strokeStyle = palette.cleanRevealedDivider;
      ctx.lineWidth = dividerLineWidth;
      ctx.lineCap = 'round';
      for (const d of fadingDividers) {
        ctx.save();
        ctx.globalAlpha = d.alpha;
        ctx.beginPath();
        ctx.moveTo(d.x0, d.y0);
        ctx.lineTo(d.x1, d.y1);
        ctx.stroke();
        ctx.restore();
      }
    }

    // While a staggered win auto-flag is still waiting its turn, render it visually as unrevealed
    // so both its background tile and flag icon appear smoothly in wave order instead of snapping.
    let visualCells: readonly PublicCellState[] = data.cells;
    for (let i = 0; i < data.cells.length; i++) {
      if (data.cells[i] === 'flagged') {
        const ca = this.anim.getCellAnim(i, nowMs);
        if (ca && ca.type === 'flag_place' && ca.waiting) {
          if (visualCells === data.cells) visualCells = data.cells.slice();
          (visualCells as PublicCellState[])[i] = 'hidden';
        }
      }
    }

    // Single scan builds baseCells (S_open for unrevLoops), unified openProg (shared by reveals &
    // flags), and per-cell parametric flag presence. Out-of-bounds board walls are treated as
    // virtual occupied (non-hidden) neighbors by traceIslandLoops so only the dark outer contour
    // curves into walls while inner flag squares remain intact.
    const totalCells = data.width * data.height;
    const openProg = new Float32Array(totalCells);
    const flagPresence = new Float32Array(totalCells);
    const flagKind = new Uint8Array(totalCells); // 0 = none, 1 = flagged, 2 = locked_flag
    let baseCells: readonly PublicCellState[] = visualCells;
    let anyFlagPresent = false;
    let anyAnimatingOpen = false;
    let hasLockedFlag = false;

    for (let i = 0; i < totalCells; i++) {
      const cellState = visualCells[i] ?? 'hidden';
      if (cellState === 'revealed') {
        const rp = revealProg ? revealProg[i]! : 1;
        if (rp <= 0.005) {
          openProg[i] = 0;
          if (baseCells === visualCells) baseCells = visualCells.slice();
          (baseCells as PublicCellState[])[i] = 'hidden';
        } else if (rp < 0.995) {
          openProg[i] = rp;
          anyAnimatingOpen = true;
        } else {
          openProg[i] = 1;
        }
      } else if (cellState === 'flagged') {
        const ca = this.anim.getCellAnim(i, nowMs);
        if (ca && ca.type === 'flag_place' && !ca.waiting) {
          const a = ca.alpha ?? ca.progress;
          if (a >= 0.995) {
            openProg[i] = 1;
            flagPresence[i] = 1;
            flagKind[i] = 1;
            anyFlagPresent = true;
          } else if (a > 0.005) {
            openProg[i] = a;
            flagPresence[i] = a;
            flagKind[i] = 1;
            anyFlagPresent = true;
            anyAnimatingOpen = true;
            if (baseCells === visualCells) baseCells = visualCells.slice();
            (baseCells as PublicCellState[])[i] = 'revealed';
          } else {
            openProg[i] = 0;
            if (baseCells === visualCells) baseCells = visualCells.slice();
            (baseCells as PublicCellState[])[i] = 'hidden';
          }
        } else {
          openProg[i] = 1;
          flagPresence[i] = 1;
          flagKind[i] = 1;
          anyFlagPresent = true;
        }
      } else if (cellState === 'locked_flag') {
        openProg[i] = 1;
        const ca = this.anim.getCellAnim(i, nowMs);
        if (ca && ca.type === 'flag_place' && !ca.waiting) {
          const a = ca.alpha ?? ca.progress;
          if (a >= 0.995) {
            flagPresence[i] = 1;
            flagKind[i] = 2;
            anyFlagPresent = true;
            hasLockedFlag = true;
          } else if (a > 0.005) {
            flagPresence[i] = a;
            flagKind[i] = 2;
            anyFlagPresent = true;
            hasLockedFlag = true;
            if (baseCells === visualCells) baseCells = visualCells.slice();
            (baseCells as PublicCellState[])[i] = 'revealed';
          } else {
            if (baseCells === visualCells) baseCells = visualCells.slice();
            (baseCells as PublicCellState[])[i] = 'revealed';
          }
        } else {
          flagPresence[i] = 1;
          flagKind[i] = 2;
          anyFlagPresent = true;
          hasLockedFlag = true;
        }
      } else if (cellState === 'hidden') {
        const ca = this.anim.getCellAnim(i, nowMs);
        if (ca && ca.type === 'flag_remove') {
          const a = ca.alpha ?? (1 - ca.progress);
          if (a >= 0.995) {
            openProg[i] = 1;
            flagPresence[i] = 1;
            flagKind[i] = 1;
            anyFlagPresent = true;
            if (baseCells === visualCells) baseCells = visualCells.slice();
            (baseCells as PublicCellState[])[i] = 'flagged';
          } else if (a > 0.005) {
            openProg[i] = a;
            flagPresence[i] = a;
            flagKind[i] = 1;
            anyFlagPresent = true;
            anyAnimatingOpen = true;
            if (baseCells === visualCells) baseCells = visualCells.slice();
            (baseCells as PublicCellState[])[i] = 'revealed';
          } else {
            openProg[i] = 0;
          }
        } else {
          openProg[i] = 0;
        }
      } else {
        openProg[i] = 1;
      }
    }

    const drawHiddenCellOverlay = (
      targetCtx: CanvasRenderingContext2D,
      cells: readonly PublicCellState[],
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
    ): void => {
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const idx = y * data.width + x;
          if ((cells[idx] ?? 'hidden') !== 'hidden') continue;
          const px = x * s;
          const py = y * s;

          const inChordPreview = cp !== null && Math.abs(x - cp.x) <= 1 && Math.abs(y - cp.y) <= 1;
          const isHovered = enabled && activeHover?.x === x && activeHover?.y === y;
          if (inChordPreview) {
            targetCtx.fillStyle = palette.cleanChordBg;
            targetCtx.fillRect(px, py, s, s);
          } else if (isHovered) {
            targetCtx.fillStyle = palette.cleanHiddenHover;
            targetCtx.fillRect(px, py, s, s);
          }

          if (mineSet && mineSet.has(idx)) {
            const overlayAlpha = finish
              ? sampleMineSweepCell(finish.mineSweepProgress, x, y, data.width, data.height)
              : 1;
            if (overlayAlpha > 0.01) {
              if (overlayAlpha < 0.999) {
                const scale = 0.86 + 0.14 * overlayAlpha;
                targetCtx.save();
                targetCtx.globalAlpha = overlayAlpha;
                targetCtx.translate(px + s / 2, py + s / 2);
                targetCtx.scale(scale, scale);
                this.drawMine(targetCtx, -s / 2, -s / 2, s, palette.unrevealedMineColor);
                targetCtx.restore();
              } else {
                this.drawMine(targetCtx, px, py, s, palette.unrevealedMineColor);
              }
            }
          }
        }
      }
    };

    const rFlagConvex = Math.max(1.4, rOuter - frameW);
    const rFlagConcave = Math.max(1.4, rConcaveOuter + frameW);

    // Layer 2: Unrevealed (`hidden`) contour at full rOuter / rConcaveOuter on every frame.
    // Reusing traceIslandLoops treats out-of-bounds board walls identically to adjacent open cells,
    // so only the dark outer border curves into walls and across diagonal flag gaps.
    const unrevLoops = traceIslandLoops(baseCells, data.width, data.height, 'hidden', 'split');
    if (unrevLoops.length > 0) {
      const unrevPixelLoops = unrevLoops.map((loop) => loop.map((p) => ({ x: p.x * s, y: p.y * s })));
      this.traceRoundedPolygonPath(ctx, unrevPixelLoops, rOuter, rConcaveOuter);
      ctx.fillStyle = palette.cleanHiddenBg;
      ctx.fill('evenodd');

      ctx.save();
      this.traceRoundedPolygonPath(ctx, unrevPixelLoops, rOuter, rConcaveOuter);
      ctx.clip('evenodd');
      drawHiddenCellOverlay(ctx, baseCells, visMinX, visMaxX, visMinY, visMaxY);
      ctx.restore();
    }

    // Layer 2a: Unified superset cover (S_hidden \ S_open) shared identically by reveals & flags.
    // Batches 2a.i + 2a.ii + 2a.iii into ONE nonzero union fill per alpha bucket so overlapping
    // pads/spandrels/webs never double-composite into hairline seams at cell boundaries.
    if (anyAnimatingOpen) {
      const w = data.width;
      const h = data.height;
      const getOpen = (cx: number, cy: number): number => {
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) return 1;
        return openProg[cy * w + cx]!;
      };
      const isClosedOrWall = (cx: number, cy: number): boolean => {
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) return true;
        return openProg[cy * w + cx]! <= 0.005;
      };
      const isSettledHidden = (cx: number, cy: number): boolean => {
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) return false;
        return baseCells[cy * w + cx] === 'hidden';
      };

      const coverBuckets = new Map<number, { alpha: number; draw: Array<() => void> }>();
      const enqueueCover = (alpha: number, draw: () => void): void => {
        if (alpha <= 0.01) return;
        const key = Math.round(alpha * 256);
        let bucket = coverBuckets.get(key);
        if (!bucket) {
          bucket = { alpha, draw: [] };
          coverBuckets.set(key, bucket);
        }
        bucket.draw.push(draw);
      };

      // 2a.i: Per-cell flush cover for animating reveals & flags (zero pad into other animating cells).
      for (let y = visMinY; y <= visMaxY; y++) {
        for (let x = visMinX; x <= visMaxX; x++) {
          const idx = y * w + x;
          const p = openProg[idx]!;
          if (p <= 0.005 || p >= 0.995) continue;
          const coverAlpha = 1 - p;
          if (coverAlpha <= 0.01) continue;
          const cL = isClosedOrWall(x - 1, y);
          const cR = isClosedOrWall(x + 1, y);
          const cT = isClosedOrWall(x, y - 1);
          const cB = isClosedOrWall(x, y + 1);
          const px = x * s;
          const py = y * s;
          const padL = isSettledHidden(x - 1, y) ? 0.5 : 0;
          const padR = isSettledHidden(x + 1, y) ? 0.5 : 0;
          const padT = isSettledHidden(x, y - 1) ? 0.5 : 0;
          const padB = isSettledHidden(x, y + 1) ? 0.5 : 0;
          enqueueCover(coverAlpha, () => {
            this.traceCleanPerCornerCoverSubpath(
              ctx,
              px,
              py,
              s,
              rOuter,
              !cT && !cL,
              !cT && !cR,
              !cB && !cR,
              !cB && !cL,
              padL,
              padR,
              padT,
              padB,
            );
          });
        }
      }

      // 2a.ii: Convex corner spandrels (rOuter) on settled hidden cells adjacent to animating cells
      // (covers orthogonal merges, diagonal bridges, and board-wall curves with one rule).
      const spMinX = Math.max(0, visMinX - 1);
      const spMaxX = Math.min(w - 1, visMaxX + 1);
      const spMinY = Math.max(0, visMinY - 1);
      const spMaxY = Math.min(h - 1, visMaxY + 1);
      const queueConvexSpandrel = (
        pA: number,
        pB: number,
        kx: number,
        ky: number,
        dxA: number,
        dyA: number,
        dxB: number,
        dyB: number,
      ): void => {
        if (pA <= 0.005 || pB <= 0.005) return;
        const minP = Math.min(pA, pB);
        if (minP >= 0.995) return;
        enqueueCover(1 - minP, () => {
          this.traceConcaveCornerFilletSubpath(ctx, kx, ky, dxA, dyA, dxB, dyB, rOuter, 0);
        });
      };
      for (let y = spMinY; y <= spMaxY; y++) {
        for (let x = spMinX; x <= spMaxX; x++) {
          if (baseCells[y * w + x] !== 'hidden') continue;
          const pL = getOpen(x - 1, y);
          const pR = getOpen(x + 1, y);
          const pT = getOpen(x, y - 1);
          const pB = getOpen(x, y + 1);
          const px = x * s;
          const py = y * s;
          queueConvexSpandrel(pL, pT, px, py, 1, 0, 0, 1);
          queueConvexSpandrel(pR, pT, px + s, py, -1, 0, 0, 1);
          queueConvexSpandrel(pR, pB, px + s, py + s, -1, 0, 0, -1);
          queueConvexSpandrel(pL, pB, px, py + s, 1, 0, 0, -1);
        }
      }

      // 2a.iii: Concave corner webs (full rConcaveOuter) inside settled open cells so corners
      // transition smoothly during orthogonal merges, reveals, and diagonal connect/disconnect.
      const vMinX = Math.max(1, visMinX);
      const vMaxX = Math.min(w - 1, visMaxX + 1);
      const vMinY = Math.max(1, visMinY);
      const vMaxY = Math.min(h - 1, visMaxY + 1);
      const queueConcaveWeb = (
        pQ: number,
        pS1: number,
        pS2: number,
        pOpp: number,
        vx: number,
        vy: number,
        dxA: number,
        dyA: number,
        dxB: number,
        dyB: number,
      ): void => {
        if (pQ < 0.995 || pS1 >= 0.995 || pS2 >= 0.995 || pOpp >= 0.995) return;
        const maxOther = Math.max(pS1, pS2, pOpp);
        if (maxOther <= 0.005) return;
        enqueueCover(1 - maxOther, () => {
          this.traceConcaveCornerFilletSubpath(ctx, vx, vy, dxA, dyA, dxB, dyB, rConcaveOuter, 0.4);
        });
      };
      for (let gy = vMinY; gy <= vMaxY; gy++) {
        for (let gx = vMinX; gx <= vMaxX; gx++) {
          const pTL = openProg[(gy - 1) * w + (gx - 1)]!;
          const pTR = openProg[(gy - 1) * w + gx]!;
          const pBL = openProg[gy * w + (gx - 1)]!;
          const pBR = openProg[gy * w + gx]!;
          const vx = gx * s;
          const vy = gy * s;
          queueConcaveWeb(pTL, pTR, pBL, pBR, vx, vy, -1, 0, 0, -1);
          queueConcaveWeb(pTR, pTL, pBR, pBL, vx, vy, 1, 0, 0, -1);
          queueConcaveWeb(pBL, pTL, pBR, pTR, vx, vy, -1, 0, 0, 1);
          queueConcaveWeb(pBR, pTR, pBL, pTL, vx, vy, 1, 0, 0, 1);
        }
      }

      if (coverBuckets.size > 0) {
        ctx.fillStyle = palette.cleanHiddenBg;
        for (const bucket of coverBuckets.values()) {
          ctx.save();
          if (bucket.alpha < 0.999) ctx.globalAlpha = bucket.alpha;
          ctx.beginPath();
          for (const emit of bucket.draw) emit();
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // Layer 2b: Crisp centered digits on revealed cells synchronized from t = 0 with the transition.
    for (let y = visMinY; y <= visMaxY; y++) {
      for (let x = visMinX; x <= visMaxX; x++) {
        const idx = y * data.width + x;
        if ((data.cells[idx] ?? 'hidden') !== 'revealed') continue;
        const v = data.values[idx] ?? 0;
        if (v <= 0) continue;
        const px = x * s;
        const py = y * s;
        ctx.fillStyle = palette.digitColors[v] ?? palette.contrastText;
        if (revealProg && revealProg[idx]! < 1) {
          const tr = sampleCleanTileTransition(revealProg[idx]!);
          if (tr.contentAlpha <= 0.01) continue;
          ctx.save();
          ctx.globalAlpha = tr.contentAlpha;
          ctx.translate(px + s / 2, py + s / 2 + 0.5);
          ctx.scale(tr.contentScale, tr.contentScale);
          ctx.fillText(String(v), 0, 0);
          ctx.restore();
        } else {
          ctx.fillText(String(v), px + s / 2, py + s / 2 + 0.5);
        }
      }
    }

    // Layer 2c: Single-pass parametric flags (zero offscreen crossfade, zero double-alpha overlap).
    if (anyFlagPresent) {
      this.renderCleanParametricFlags({
        ctx,
        data,
        palette,
        s,
        frameW,
        rFlagConvex,
        rFlagConcave,
        flagPresence,
        flagKind,
        hasLockedFlag,
        visMinX,
        visMaxX,
        visMinY,
        visMaxY,
        mineSet,
        finish,
      });
    }

    // Layer 3: Detonated mine_hit cells.
    for (let y = visMinY; y <= visMaxY; y++) {
      for (let x = visMinX; x <= visMaxX; x++) {
        const idx = y * data.width + x;
        if ((data.cells[idx] ?? 'hidden') !== 'mine_hit') continue;
        const px = x * s;
        const py = y * s;
        const cellAnim = this.anim.getCellAnim(idx, nowMs);

        ctx.fillStyle = '#4a1616';
        this.drawRoundedRectPath(ctx, px + 1, py + 1, s - 2, s - 2, radius);
        ctx.fill();
        ctx.strokeStyle = '#ca3431';
        ctx.lineWidth = 2;
        ctx.stroke();

        const drawHitGlyph = (ox: number, oy: number) => {
          if (data.mode === 'classic') {
            this.drawRedX(ctx, ox, oy, s, '#f87171');
          } else {
            this.drawMine(ctx, ox, oy, s, '#fca5a5');
          }
        };

        if (cellAnim && cellAnim.type === 'mine_hit') {
          ctx.fillStyle = `rgba(202, 52, 49, ${(0.45 * (1 - cellAnim.progress)).toFixed(3)})`;
          this.drawRoundedRectPath(ctx, px + 2, py + 2, s - 4, s - 4, Math.max(2, radius - 1));
          ctx.fill();
          const p = cellAnim.raw;
          const scale = p < 0.35 ? 0.75 + (p / 0.35) * 0.33 : 1.08 - ((p - 0.35) / 0.65) * 0.08;
          ctx.save();
          ctx.translate(px + s / 2, py + s / 2);
          ctx.scale(scale, scale);
          drawHitGlyph(-s / 2, -s / 2);
          ctx.restore();
        } else {
          drawHitGlyph(px, py);
        }
      }
    }
    ctx.restore();
  }

  private drawRedX(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    color: string,
  ): void {
    const pad = s * 0.24;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2.2, s * 0.12);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px + pad, py + pad);
    ctx.lineTo(px + s - pad, py + s - pad);
    ctx.moveTo(px + s - pad, py + pad);
    ctx.lineTo(px + pad, py + s - pad);
    ctx.stroke();
  }

  private traceParametricFlagCellSubpath(
    ctx: CanvasRenderingContext2D,
    geom: ParametricFlagCellGeometry,
  ): void {
    const { xL, xR, yT, yB, tl, tr, br, bl, padR, padB } = geom;
    const maxR = Math.max(0, Math.min((xR - xL) * 0.499, (yB - yT) * 0.499));
    const clampR = (c: ParametricCornerGeom): number =>
      c.kind === 'round' ? Math.max(0, Math.min(c.r, maxR)) : 0;

    const rTL = clampR(tl);
    const rTR = clampR(tr);
    const rBR = clampR(br);
    const rBL = clampR(bl);

    if (tl.kind === 'notch') {
      ctx.moveTo(tl.nx, yT);
    } else {
      ctx.moveTo(xL + rTL, yT);
    }

    if (tr.kind === 'notch') {
      ctx.lineTo(tr.nx, yT);
      ctx.lineTo(tr.nx, tr.ny);
      ctx.lineTo(xR + padR, tr.ny);
    } else if (rTR > 0.05) {
      ctx.arcTo(xR, yT, xR, yB, rTR);
    } else {
      ctx.lineTo(xR + padR, yT);
    }

    if (br.kind === 'notch') {
      ctx.lineTo(xR + padR, br.ny);
      ctx.lineTo(br.nx, br.ny);
      ctx.lineTo(br.nx, yB + padB);
    } else if (rBR > 0.05) {
      ctx.arcTo(xR, yB, xL, yB, rBR);
    } else {
      ctx.lineTo(xR + padR, yB + padB);
    }

    if (bl.kind === 'notch') {
      ctx.lineTo(bl.nx, yB + padB);
      ctx.lineTo(bl.nx, bl.ny);
      ctx.lineTo(xL, bl.ny);
    } else if (rBL > 0.05) {
      ctx.arcTo(xL, yB, xL, yT, rBL);
    } else {
      ctx.lineTo(xL, yB + padB);
    }

    if (tl.kind === 'notch') {
      ctx.lineTo(xL, tl.ny);
      ctx.lineTo(tl.nx, tl.ny);
      ctx.lineTo(tl.nx, yT);
    } else if (rTL > 0.05) {
      ctx.arcTo(xL, yT, xR, yT, rTL);
    } else {
      ctx.lineTo(xL, yT);
    }
    ctx.closePath();
  }

  private traceParametricFlagCellPath(
    ctx: CanvasRenderingContext2D,
    geom: ParametricFlagCellGeometry,
  ): void {
    ctx.beginPath();
    this.traceParametricFlagCellSubpath(ctx, geom);
  }

  private traceRoundedRectSubpath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
  ): void {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private traceCleanPerCornerCoverSubpath(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    rOuter: number,
    roundTL: boolean,
    roundTR: boolean,
    roundBR: boolean,
    roundBL: boolean,
    padL: number,
    padR: number,
    padT: number,
    padB: number,
  ): void {
    const xL = px - padL;
    const xR = px + s + padR;
    const yT = py - padT;
    const yB = py + s + padB;
    const maxR = Math.max(0, Math.min(rOuter, (xR - xL) * 0.499, (yB - yT) * 0.499));
    const rTL = roundTL ? maxR : 0;
    const rTR = roundTR ? maxR : 0;
    const rBR = roundBR ? maxR : 0;
    const rBL = roundBL ? maxR : 0;

    ctx.moveTo(xL + rTL, yT);
    if (rTR > 0.05) ctx.arcTo(xR, yT, xR, yB, rTR);
    else ctx.lineTo(xR, yT);
    if (rBR > 0.05) ctx.arcTo(xR, yB, xL, yB, rBR);
    else ctx.lineTo(xR, yB);
    if (rBL > 0.05) ctx.arcTo(xL, yB, xL, yT, rBL);
    else ctx.lineTo(xL, yB);
    if (rTL > 0.05) ctx.arcTo(xL, yT, xR, yT, rTL);
    else ctx.lineTo(xL, yT);
    ctx.closePath();
  }

  private traceConcaveCornerFilletSubpath(
    ctx: CanvasRenderingContext2D,
    kx: number,
    ky: number,
    dxA: number,
    dyA: number,
    dxB: number,
    dyB: number,
    r: number,
    bleed = 0,
  ): void {
    if (r <= 0.05) return;
    // Enforce clockwise (+1) winding so separate sub-paths union cleanly under nonzero fill rule.
    let axDir = dxA;
    let ayDir = dyA;
    let bxDir = dxB;
    let byDir = dyB;
    if (axDir * byDir - ayDir * bxDir < 0) {
      axDir = dxB;
      ayDir = dyB;
      bxDir = dxA;
      byDir = dyA;
    }
    const ox = kx + (axDir + bxDir) * r;
    const oy = ky + (ayDir + byDir) * r;
    const ax = kx + axDir * r;
    const ay = ky + ayDir * r;
    const bx = kx + bxDir * r;
    const by = ky + byDir * r;
    const startAngle = Math.atan2(ay - oy, ax - ox);
    const endAngle = Math.atan2(by - oy, bx - ox);
    const ccw = (ax - ox) * (by - oy) - (ay - oy) * (bx - ox) < 0;
    if (bleed > 0) {
      ctx.moveTo(kx - (axDir + bxDir) * bleed, ky - (ayDir + byDir) * bleed);
      ctx.lineTo(ax - bxDir * bleed, ay - byDir * bleed);
      ctx.lineTo(ax, ay);
      ctx.arc(ox, oy, r, startAngle, endAngle, ccw);
      ctx.lineTo(bx - axDir * bleed, by - ayDir * bleed);
      ctx.closePath();
    } else {
      ctx.moveTo(kx, ky);
      ctx.lineTo(ax, ay);
      ctx.arc(ox, oy, r, startAngle, endAngle, ccw);
      ctx.closePath();
    }
  }

  private drawConcaveCornerFillet(
    ctx: CanvasRenderingContext2D,
    kx: number,
    ky: number,
    dxA: number,
    dyA: number,
    dxB: number,
    dyB: number,
    r: number,
    bleed = 0,
  ): void {
    if (r <= 0.05) return;
    ctx.beginPath();
    this.traceConcaveCornerFilletSubpath(ctx, kx, ky, dxA, dyA, dxB, dyB, r, bleed);
    ctx.fill();
  }

  private renderCleanParametricFlags(args: {
    ctx: CanvasRenderingContext2D;
    data: BoardRenderData;
    palette: ResolvedBoardPalette;
    s: number;
    frameW: number;
    rFlagConvex: number;
    rFlagConcave: number;
    flagPresence: Float32Array;
    flagKind: Uint8Array;
    hasLockedFlag: boolean;
    visMinX: number;
    visMaxX: number;
    visMinY: number;
    visMaxY: number;
    mineSet: Set<number> | null;
    finish: ReturnType<BoardAnimationController['getRoundFinish']>;
  }): void {
    const {
      ctx,
      data,
      palette,
      s,
      frameW,
      rFlagConvex,
      rFlagConcave,
      flagPresence,
      flagKind,
      hasLockedFlag,
      visMinX,
      visMaxX,
      visMinY,
      visMaxY,
      mineSet,
      finish,
    } = args;

    const w = data.width;
    const h = data.height;
    const padMinX = Math.max(0, visMinX - 1);
    const padMaxX = Math.min(w - 1, visMaxX + 1);
    const padMinY = Math.max(0, visMinY - 1);
    const padMaxY = Math.min(h - 1, visMaxY + 1);

    const getP = (cx: number, cy: number): number => {
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) return 0;
      return flagPresence[cy * w + cx]!;
    };
    const getSettledP = (cx: number, cy: number): number =>
      getP(cx, cy) >= 0.995 ? 1 : 0;
    const getFill = (k: number): string =>
      k === 2 ? palette.cleanLockedFlagBg : palette.cleanFlaggedBg;

    const supportsGradient = hasLockedFlag && typeof ctx.createLinearGradient === 'function';
    const normalRgb = hasLockedFlag ? parseHexColor(palette.cleanFlaggedBg) : null;
    const lockedRgb = hasLockedFlag ? parseHexColor(palette.cleanLockedFlagBg) : null;
    const midFlagHex = hasLockedFlag ? mixHex(palette.cleanLockedFlagBg, palette.cleanFlaggedBg, 0.5) : '';
    const halfSpan = s * 0.34;
    const normalZero = normalRgb
      ? `rgba(${normalRgb.r}, ${normalRgb.g}, ${normalRgb.b}, 0)`
      : palette.cleanFlaggedBg;
    const normalHalf = normalRgb
      ? `rgba(${normalRgb.r}, ${normalRgb.g}, ${normalRgb.b}, 0.5)`
      : midFlagHex;
    const lockedZero = lockedRgb
      ? `rgba(${lockedRgb.r}, ${lockedRgb.g}, ${lockedRgb.b}, 0)`
      : palette.cleanLockedFlagBg;
    const lockedHalf = lockedRgb
      ? `rgba(${lockedRgb.r}, ${lockedRgb.g}, ${lockedRgb.b}, 0.5)`
      : midFlagHex;

    // Cache settled geometries for seam guards without allocating per neighbor check.
    const settledGeoms = new Map<number, ParametricFlagCellGeometry>();
    let anyAnimatingFlag = false;

    // Pass 1: Settled flags (p >= 0.995) rendered strictly against other settled flags at alpha 1.
    for (let y = padMinY; y <= padMaxY; y++) {
      for (let x = padMinX; x <= padMaxX; x++) {
        const idx = y * w + x;
        const p = flagPresence[idx]!;
        if (p > 0.005 && p < 0.995) {
          anyAnimatingFlag = true;
          continue;
        }
        if (p < 0.995) continue;
        const kind = flagKind[idx]!;
        const pL = getSettledP(x - 1, y);
        const pR = getSettledP(x + 1, y);
        const pT = getSettledP(x, y - 1);
        const pB = getSettledP(x, y + 1);
        const kL = x > 0 ? flagKind[idx - 1]! : 0;
        const kR = x + 1 < w ? flagKind[idx + 1]! : 0;
        const kT = y > 0 ? flagKind[idx - w]! : 0;
        const kB = y + 1 < h ? flagKind[idx + w]! : 0;

        const geom = computeParametricFlagCellGeometry({
          x,
          y,
          width: w,
          height: h,
          s,
          frameW,
          rFlagConvex,
          p: 1,
          pL,
          pR,
          pT,
          pB,
          pTL: getSettledP(x - 1, y - 1),
          pTR: getSettledP(x + 1, y - 1),
          pBL: getSettledP(x - 1, y + 1),
          pBR: getSettledP(x + 1, y + 1),
          padSameR: x + 1 < w && pR >= 0.995 && kR === kind,
          padSameB: y + 1 < h && pB >= 0.995 && kB === kind,
        });
        settledGeoms.set(idx, geom);

        this.traceParametricFlagCellPath(ctx, geom);
        ctx.fillStyle = getFill(kind);
        ctx.fill();

        if (hasLockedFlag && supportsGradient) {
          const oppL = x > 0 && pL >= 0.995 && kL !== 0 && kL !== kind;
          const oppR = x + 1 < w && pR >= 0.995 && kR !== 0 && kR !== kind;
          const oppT = y > 0 && pT >= 0.995 && kT !== 0 && kT !== kind;
          const oppB = y + 1 < h && pB >= 0.995 && kB !== 0 && kB !== kind;
          if (oppL || oppR || oppT || oppB) {
            const px = x * s;
            const py = y * s;
            const isLocked = kind === 2;
            const zCol = isLocked ? normalZero : lockedZero;
            const hCol = isLocked ? normalHalf : lockedHalf;
            ctx.save();
            this.traceParametricFlagCellPath(ctx, geom);
            ctx.clip();
            const drawHalf = (
              x0: number,
              y0: number,
              x1: number,
              y1: number,
              rx: number,
              ry: number,
              rw: number,
              rh: number,
            ): void => {
              const g = ctx.createLinearGradient(x0, y0, x1, y1);
              g.addColorStop(0, zCol);
              g.addColorStop(1, hCol);
              ctx.fillStyle = g;
              ctx.fillRect(rx, ry, rw, rh);
            };
            if (oppL) drawHalf(px + halfSpan, py, px, py, px, py, halfSpan, s);
            if (oppR) drawHalf(px + s - halfSpan, py, px + s, py, px + s - halfSpan, py, halfSpan, s);
            if (oppT) drawHalf(px, py + halfSpan, px, py, px, py, s, halfSpan);
            if (oppB) drawHalf(px, py + s - halfSpan, px, py + s, px, py + s - halfSpan, s, halfSpan);
            ctx.restore();
          }
        }
      }
    }

    // Anti-crack 0.5px midpoint guard strictly on settled locked <-> normal shared edges.
    if (hasLockedFlag) {
      ctx.fillStyle = midFlagHex;
      for (let y = padMinY; y <= padMaxY; y++) {
        for (let x = padMinX; x <= padMaxX; x++) {
          const idx = y * w + x;
          const geom = settledGeoms.get(idx);
          if (!geom) continue;
          const kind = flagKind[idx]!;
          if (x + 1 < w && flagPresence[idx + 1]! >= 0.995 && flagKind[idx + 1]! !== kind) {
            const topY = geom.tr.kind === 'notch' ? geom.tr.ny : geom.yT;
            const botY = geom.br.kind === 'notch' ? geom.br.ny : geom.yB;
            if (botY > topY + 0.1) {
              ctx.fillRect((x + 1) * s - 0.25, topY, 0.5, botY - topY);
            }
          }
          if (y + 1 < h && flagPresence[idx + w]! >= 0.995 && flagKind[idx + w]! !== kind) {
            const leftX = geom.bl.kind === 'notch' ? geom.bl.nx : geom.xL;
            const rightX = geom.br.kind === 'notch' ? geom.br.nx : geom.xR;
            if (rightX > leftX + 0.1) {
              ctx.fillRect(leftX, (y + 1) * s - 0.25, rightX - leftX, 0.5);
            }
          }
        }
      }
    }

    // Settled interior L-shape concave fillets (3 settled cells, 4th not settled).
    const vMinX = Math.max(1, visMinX);
    const vMaxX = Math.min(w - 1, visMaxX + 1);
    const vMinY = Math.max(1, visMinY);
    const vMaxY = Math.min(h - 1, visMaxY + 1);

    for (let gy = vMinY; gy <= vMaxY; gy++) {
      for (let gx = vMinX; gx <= vMaxX; gx++) {
        const iTL = (gy - 1) * w + (gx - 1);
        const iTR = (gy - 1) * w + gx;
        const iBL = gy * w + (gx - 1);
        const iBR = gy * w + gx;
        const sTL = flagPresence[iTL]! >= 0.995;
        const sTR = flagPresence[iTR]! >= 0.995;
        const sBL = flagPresence[iBL]! >= 0.995;
        const sBR = flagPresence[iBR]! >= 0.995;
        const vx = gx * s;
        const vy = gy * s;
        const drawSettledL = (
          a: boolean,
          corner: boolean,
          b: boolean,
          empty: boolean,
          kA: number,
          kCorner: number,
          kB: number,
          sxSign: number,
          sySign: number,
          dxA: number,
          dyA: number,
          dxB: number,
          dyB: number,
        ): void => {
          if (!a || !corner || !b || empty) return;
          const allLocked = kA === 2 && kCorner === 2 && kB === 2;
          const allNormal = kA === 1 && kCorner === 1 && kB === 1;
          ctx.fillStyle = allLocked
            ? palette.cleanLockedFlagBg
            : allNormal
              ? palette.cleanFlaggedBg
              : midFlagHex;
          this.drawConcaveCornerFillet(
            ctx,
            vx + sxSign * frameW,
            vy + sySign * frameW,
            dxA,
            dyA,
            dxB,
            dyB,
            rFlagConcave,
            0.35,
          );
        };
        const kTL = flagKind[iTL]!;
        const kTR = flagKind[iTR]!;
        const kBL = flagKind[iBL]!;
        const kBR = flagKind[iBR]!;
        drawSettledL(sTR, sTL, sBL, sBR, kTR, kTL, kBL, -1, -1, 1, 0, 0, 1);
        drawSettledL(sTL, sTR, sBR, sBL, kTL, kTR, kBR, 1, -1, -1, 0, 0, 1);
        drawSettledL(sTL, sBL, sBR, sTR, kTL, kBL, kBR, -1, 1, 1, 0, 0, -1);
        drawSettledL(sTR, sBR, sBL, sTL, kTR, kBR, kBL, 1, 1, -1, 0, 0, -1);
      }
    }

    // Pass 2: Animating flags + animating L-shape concave fillets batched by (color, alphaBucket)
    // into single clockwise nonzero union fills (zero vertical seams, zero horizontal fillet notches).
    if (anyAnimatingFlag) {
      const tuckAmount = frameW + rFlagConvex;
      const bucketOf = (alpha: number): number => Math.round(alpha * 256);
      const unionBuckets = new Map<string, { color: string; alpha: number; draw: Array<() => void> }>();
      const enqueueFlag = (color: string, alpha: number, draw: () => void): void => {
        if (alpha <= 0.005) return;
        const key = `${color}|${bucketOf(alpha)}`;
        let bucket = unionBuckets.get(key);
        if (!bucket) {
          bucket = { color, alpha, draw: [] };
          unionBuckets.set(key, bucket);
        }
        bucket.draw.push(draw);
      };

      const animGeoms = new Map<number, ParametricFlagCellGeometry>();
      const animOppEdges: Array<{
        dir: 'L' | 'R' | 'T' | 'B';
        px: number;
        py: number;
        geom: ParametricFlagCellGeometry;
        kind: number;
        alpha: number;
      }> = [];

      for (let y = padMinY; y <= padMaxY; y++) {
        for (let x = padMinX; x <= padMaxX; x++) {
          const idx = y * w + x;
          const p = flagPresence[idx]!;
          if (p <= 0.005 || p >= 0.995) continue;
          const kind = flagKind[idx]!;
          const myBucket = bucketOf(p);

          const sideInfo = (nx: number, ny: number) => {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
              return { pEff: 0, tuck: 0, settledOpp: false, sameBucket: false, nKind: 0 };
            }
            const ni = ny * w + nx;
            const pN = flagPresence[ni]!;
            const kN = flagKind[ni]!;
            if (pN >= 0.995) {
              return {
                pEff: 1,
                tuck: kN === kind ? tuckAmount : 0,
                settledOpp: kN !== kind,
                sameBucket: false,
                nKind: kN,
              };
            }
            const sameBucket = pN > 0.005 && kN === kind && bucketOf(pN) === myBucket;
            return {
              pEff: sameBucket ? 1 : pN,
              tuck: 0,
              settledOpp: false,
              sameBucket,
              nKind: kN,
            };
          };
          const diagEff = (nx: number, ny: number): number => {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) return 0;
            const ni = ny * w + nx;
            const pN = flagPresence[ni]!;
            if (pN >= 0.995) return 1;
            return pN > 0.005 && flagKind[ni] === kind && bucketOf(pN) === myBucket ? 1 : 0;
          };

          const sL = sideInfo(x - 1, y);
          const sR = sideInfo(x + 1, y);
          const sT = sideInfo(x, y - 1);
          const sB = sideInfo(x, y + 1);

          const geom = computeParametricFlagCellGeometry({
            x,
            y,
            width: w,
            height: h,
            s,
            frameW,
            rFlagConvex,
            p,
            pL: sL.pEff,
            pR: sR.pEff,
            pT: sT.pEff,
            pB: sB.pEff,
            pTL: diagEff(x - 1, y - 1),
            pTR: diagEff(x + 1, y - 1),
            pBL: diagEff(x - 1, y + 1),
            pBR: diagEff(x + 1, y + 1),
            padSameR: sR.sameBucket,
            padSameB: sB.sameBucket,
            snapAttached: true,
            tuckL: sL.tuck,
            tuckR: sR.tuck,
            tuckT: sT.tuck,
            tuckB: sB.tuck,
          });
          animGeoms.set(idx, geom);

          enqueueFlag(getFill(kind), p, () => {
            this.traceParametricFlagCellSubpath(ctx, geom);
          });

          const px = x * s;
          const py = y * s;
          if (sL.settledOpp) {
            const topY = geom.tl.kind === 'notch' ? geom.tl.ny : py + frameW;
            const botY = geom.bl.kind === 'notch' ? geom.bl.ny : py + s - frameW;
            enqueueFlag(getFill(sL.nKind), p, () => {
              this.traceRoundedRectSubpath(ctx, px - tuckAmount, topY, tuckAmount + 0.4, botY - topY, 0);
            });
            animOppEdges.push({ dir: 'L', px, py, geom, kind, alpha: p });
          }
          if (sR.settledOpp) {
            const topY = geom.tr.kind === 'notch' ? geom.tr.ny : py + frameW;
            const botY = geom.br.kind === 'notch' ? geom.br.ny : py + s - frameW;
            enqueueFlag(getFill(sR.nKind), p, () => {
              this.traceRoundedRectSubpath(ctx, px + s - 0.4, topY, tuckAmount + 0.4, botY - topY, 0);
            });
            animOppEdges.push({ dir: 'R', px, py, geom, kind, alpha: p });
          }
          if (sT.settledOpp) {
            const leftX = geom.tl.kind === 'notch' ? geom.tl.nx : px + frameW;
            const rightX = geom.tr.kind === 'notch' ? geom.tr.nx : px + s - frameW;
            enqueueFlag(getFill(sT.nKind), p, () => {
              this.traceRoundedRectSubpath(ctx, leftX, py - tuckAmount, rightX - leftX, tuckAmount + 0.4, 0);
            });
            animOppEdges.push({ dir: 'T', px, py, geom, kind, alpha: p });
          }
          if (sB.settledOpp) {
            const leftX = geom.bl.kind === 'notch' ? geom.bl.nx : px + frameW;
            const rightX = geom.br.kind === 'notch' ? geom.br.nx : px + s - frameW;
            enqueueFlag(getFill(sB.nKind), p, () => {
              this.traceRoundedRectSubpath(ctx, leftX, py + s - 0.4, rightX - leftX, tuckAmount + 0.4, 0);
            });
            animOppEdges.push({ dir: 'B', px, py, geom, kind, alpha: p });
          }
        }
      }

      // Animating L-shape concave fillets join the exact same (color, alphaBucket) union fill.
      for (let gy = vMinY; gy <= vMaxY; gy++) {
        for (let gx = vMinX; gx <= vMaxX; gx++) {
          const iTL = (gy - 1) * w + (gx - 1);
          const iTR = (gy - 1) * w + gx;
          const iBL = gy * w + (gx - 1);
          const iBR = gy * w + gx;
          const pTL = flagPresence[iTL]!;
          const pTR = flagPresence[iTR]!;
          const pBL = flagPresence[iBL]!;
          const pBR = flagPresence[iBR]!;
          const kTL = flagKind[iTL]!;
          const kTR = flagKind[iTR]!;
          const kBL = flagKind[iBL]!;
          const kBR = flagKind[iBR]!;
          const vx = gx * s;
          const vy = gy * s;

          const queueAnimL = (
            iA: number,
            iB: number,
            pA: number,
            pCorner: number,
            pB: number,
            pEmpty: number,
            kA: number,
            kCorner: number,
            kB: number,
            sxSign: number,
            sySign: number,
            dxA: number,
            dyA: number,
            dxB: number,
            dyB: number,
          ): void => {
            if (pA <= 0.005 || pCorner <= 0.005 || pB <= 0.005 || pEmpty >= 0.995) return;
            const m3 = Math.min(pA, pCorner, pB);
            if (m3 >= 0.995) return;
            const kx = vx + sxSign * frameW;
            const ky = vy + sySign * frameW;
            let maxArm = rFlagConcave;
            const checkArm = (cellIdx: number, dx: number, dy: number): void => {
              const g = animGeoms.get(cellIdx);
              if (!g) return;
              if (dx > 0) maxArm = Math.min(maxArm, Math.max(0, g.xR - (g.tr.kind === 'round' ? g.tr.r : 0) - kx));
              if (dx < 0) maxArm = Math.min(maxArm, Math.max(0, kx - (g.xL + (g.tl.kind === 'round' ? g.tl.r : 0))));
              if (dy > 0) maxArm = Math.min(maxArm, Math.max(0, g.yB - (g.bl.kind === 'round' ? g.bl.r : 0) - ky));
              if (dy < 0) maxArm = Math.min(maxArm, Math.max(0, ky - (g.yT + (g.tl.kind === 'round' ? g.tl.r : 0))));
            };
            checkArm(iA, dxA, dyA);
            checkArm(iB, dxB, dyB);
            const r = Math.min(rFlagConcave, maxArm);
            if (r <= 0.15) return;
            const allLocked = kA === 2 && kCorner === 2 && kB === 2;
            const allNormal = kA === 1 && kCorner === 1 && kB === 1;
            const filletColor = allLocked
              ? palette.cleanLockedFlagBg
              : allNormal
                ? palette.cleanFlaggedBg
                : midFlagHex;
            enqueueFlag(filletColor, m3, () => {
              this.traceConcaveCornerFilletSubpath(ctx, kx, ky, dxA, dyA, dxB, dyB, r, 0.5);
            });
          };

          queueAnimL(iTR, iBL, pTR, pTL, pBL, pBR, kTR, kTL, kBL, -1, -1, 1, 0, 0, 1);
          queueAnimL(iTL, iBR, pTL, pTR, pBR, pBL, kTL, kTR, kBR, 1, -1, -1, 0, 0, 1);
          queueAnimL(iBR, iTL, pBR, pBL, pTL, pTR, kBR, kBL, kTL, -1, 1, 1, 0, 0, -1);
          queueAnimL(iBL, iTR, pBL, pBR, pTR, pTL, kBL, kBR, kTR, 1, 1, -1, 0, 0, -1);
        }
      }

      for (const bucket of unionBuckets.values()) {
        ctx.save();
        if (bucket.alpha < 0.999) ctx.globalAlpha = bucket.alpha;
        ctx.fillStyle = bucket.color;
        ctx.beginPath();
        for (const emit of bucket.draw) emit();
        ctx.fill();
        ctx.restore();
      }

      if (hasLockedFlag && supportsGradient && animOppEdges.length > 0) {
        for (const edge of animOppEdges) {
          const { dir, px, py, geom, kind, alpha } = edge;
          const isLocked = kind === 2;
          const zSelf = isLocked ? normalZero : lockedZero;
          const hSelf = isLocked ? normalHalf : lockedHalf;
          const zOpp = isLocked ? lockedZero : normalZero;
          const hOpp = isLocked ? lockedHalf : normalHalf;

          ctx.save();
          if (alpha < 0.999) ctx.globalAlpha = alpha;
          // Self half clipped to animating cell body.
          ctx.save();
          this.traceParametricFlagCellPath(ctx, geom);
          ctx.clip();
          if (dir === 'L') {
            const g = ctx.createLinearGradient(px + halfSpan, py, px, py);
            g.addColorStop(0, zSelf);
            g.addColorStop(1, hSelf);
            ctx.fillStyle = g;
            ctx.fillRect(px, py, halfSpan, s);
          } else if (dir === 'R') {
            const ex = px + s;
            const g = ctx.createLinearGradient(ex - halfSpan, py, ex, py);
            g.addColorStop(0, zSelf);
            g.addColorStop(1, hSelf);
            ctx.fillStyle = g;
            ctx.fillRect(ex - halfSpan, py, halfSpan, s);
          } else if (dir === 'T') {
            const g = ctx.createLinearGradient(px, py + halfSpan, px, py);
            g.addColorStop(0, zSelf);
            g.addColorStop(1, hSelf);
            ctx.fillStyle = g;
            ctx.fillRect(px, py, s, halfSpan);
          } else {
            const ey = py + s;
            const g = ctx.createLinearGradient(px, ey - halfSpan, px, ey);
            g.addColorStop(0, zSelf);
            g.addColorStop(1, hSelf);
            ctx.fillStyle = g;
            ctx.fillRect(px, ey - halfSpan, s, halfSpan);
          }
          ctx.restore();

          // Opposite settled half over shared bridge edge.
          if (dir === 'L') {
            const topY = geom.tl.kind === 'notch' ? geom.tl.ny : py + frameW;
            const botY = geom.bl.kind === 'notch' ? geom.bl.ny : py + s - frameW;
            const g = ctx.createLinearGradient(px - halfSpan, py, px, py);
            g.addColorStop(0, zOpp);
            g.addColorStop(1, hOpp);
            ctx.fillStyle = g;
            ctx.fillRect(px - halfSpan, topY, halfSpan, botY - topY);
            ctx.fillStyle = midFlagHex;
            ctx.fillRect(px - 0.25, topY, 0.5, botY - topY);
          } else if (dir === 'R') {
            const ex = px + s;
            const topY = geom.tr.kind === 'notch' ? geom.tr.ny : py + frameW;
            const botY = geom.br.kind === 'notch' ? geom.br.ny : py + s - frameW;
            const g = ctx.createLinearGradient(ex + halfSpan, py, ex, py);
            g.addColorStop(0, zOpp);
            g.addColorStop(1, hOpp);
            ctx.fillStyle = g;
            ctx.fillRect(ex, topY, halfSpan, botY - topY);
            ctx.fillStyle = midFlagHex;
            ctx.fillRect(ex - 0.25, topY, 0.5, botY - topY);
          } else if (dir === 'T') {
            const leftX = geom.tl.kind === 'notch' ? geom.tl.nx : px + frameW;
            const rightX = geom.tr.kind === 'notch' ? geom.tr.nx : px + s - frameW;
            const g = ctx.createLinearGradient(px, py - halfSpan, px, py);
            g.addColorStop(0, zOpp);
            g.addColorStop(1, hOpp);
            ctx.fillStyle = g;
            ctx.fillRect(leftX, py - halfSpan, rightX - leftX, halfSpan);
            ctx.fillStyle = midFlagHex;
            ctx.fillRect(leftX, py - 0.25, rightX - leftX, 0.5);
          } else {
            const ey = py + s;
            const leftX = geom.bl.kind === 'notch' ? geom.bl.nx : px + frameW;
            const rightX = geom.br.kind === 'notch' ? geom.br.nx : px + s - frameW;
            const g = ctx.createLinearGradient(px, ey + halfSpan, px, ey);
            g.addColorStop(0, zOpp);
            g.addColorStop(1, hOpp);
            ctx.fillStyle = g;
            ctx.fillRect(leftX, ey, rightX - leftX, halfSpan);
            ctx.fillStyle = midFlagHex;
            ctx.fillRect(leftX, ey - 0.25, rightX - leftX, 0.5);
          }
          ctx.restore();
        }
      }
    }

    // Pass 3: Flag icons, padlock badges, & wrong-flag overlays.
    for (let y = visMinY; y <= visMaxY; y++) {
      for (let x = visMinX; x <= visMaxX; x++) {
        const idx = y * w + x;
        const p = flagPresence[idx]!;
        if (p <= 0.01) continue;
        const kind = flagKind[idx]!;
        const px = x * s;
        const py = y * s;
        const scale = 0.5 + 0.5 * p;

        if (p < 0.999) {
          ctx.save();
          ctx.globalAlpha = p;
          ctx.translate(px + s / 2, py + s / 2);
          ctx.scale(scale, scale);
          if (kind === 2) {
            this.drawLockedFlagClean(ctx, -s / 2, -s / 2, s, palette);
          } else {
            this.drawCleanFlag(ctx, -s / 2, -s / 2, s, palette.cleanFlagIcon);
          }
          ctx.restore();
        } else if (kind === 2) {
          this.drawLockedFlagClean(ctx, px, py, s, palette);
        } else {
          this.drawCleanFlag(ctx, px, py, s, palette.cleanFlagIcon);
          if (mineSet && !mineSet.has(idx)) {
            const overlayAlpha = finish
              ? sampleMineSweepCell(finish.mineSweepProgress, x, y, w, h)
              : 1;
            if (overlayAlpha > 0.01) {
              const drawWrongFlag = (ox: number, oy: number) => {
                ctx.strokeStyle = '#ca3431';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(ox + 4, oy + 4);
                ctx.lineTo(ox + s - 4, oy + s - 4);
                ctx.moveTo(ox + s - 4, oy + 4);
                ctx.lineTo(ox + 4, oy + s - 4);
                ctx.stroke();
              };
              if (overlayAlpha < 0.999) {
                const wScale = 0.86 + 0.14 * overlayAlpha;
                ctx.save();
                ctx.globalAlpha = overlayAlpha;
                ctx.translate(px + s / 2, py + s / 2);
                ctx.scale(wScale, wScale);
                drawWrongFlag(-s / 2, -s / 2);
                ctx.restore();
              } else {
                drawWrongFlag(px, py);
              }
            }
          }
        }
      }
    }
  }

  private drawCleanFlag(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    color: string,
  ): void {
    const cx = px + s * 0.44;
    const lw = Math.max(1.3, s * 0.068);
    const r = lw * 0.5;
    ctx.fillStyle = color;
    ctx.beginPath();
    // All 3 sub-paths wind clockwise so one nonzero fill avoids pole/base/pennant overlap brightening.
    this.traceRoundedRectSubpath(ctx, cx - r, py + s * 0.29 - r, lw, s * 0.42 + lw, r);
    this.traceRoundedRectSubpath(ctx, px + s * 0.34 - r, py + s * 0.71 - r, s * 0.26 + lw, lw, r);
    ctx.moveTo(cx, py + s * 0.28);
    ctx.lineTo(px + s * 0.71, py + s * 0.40);
    ctx.lineTo(cx, py + s * 0.52);
    ctx.closePath();
    ctx.fill();
  }

  private drawPadlockBadge(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    color: string,
    cutoutColor: string,
  ): void {
    const cx = px + s * 0.72;
    const cy = py + s * 0.72;
    const bodyW = Math.max(4, s * 0.25);
    const bodyH = Math.max(3.5, s * 0.20);
    const bodyX = cx - bodyW / 2;
    const bodyY = cy - bodyH * 0.28;
    const bodyR = Math.max(0.8, bodyW * 0.16);
    const shackleR = bodyW * 0.3;
    const shackleCy = bodyY - bodyH * 0.12;
    const shackleLineW = Math.max(1.1, s * 0.052);

    ctx.strokeStyle = color;
    ctx.lineWidth = shackleLineW;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, shackleCy, shackleR, Math.PI, 0, false);
    ctx.moveTo(cx - shackleR, shackleCy);
    ctx.lineTo(cx - shackleR, bodyY);
    ctx.moveTo(cx + shackleR, shackleCy);
    ctx.lineTo(cx + shackleR, bodyY);
    ctx.stroke();

    ctx.fillStyle = color;
    this.drawRoundedRectPath(ctx, bodyX, bodyY, bodyW, bodyH, bodyR);
    ctx.fill();

    const holeR = Math.max(0.65, bodyW * 0.13);
    const holeCy = bodyY + bodyH * 0.42;
    ctx.fillStyle = cutoutColor;
    ctx.beginPath();
    ctx.arc(cx, holeCy, holeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - holeR * 0.48, holeCy, holeR * 0.96, bodyH * 0.34);
  }

  private drawLockedFlagClean(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    palette: ResolvedBoardPalette,
  ): void {
    const scale = 0.84;
    ctx.save();
    ctx.translate(px + s * 0.42, py + s * 0.44);
    ctx.scale(scale, scale);
    this.drawCleanFlag(ctx, -s / 2, -s / 2, s, palette.cleanLockedFlagIcon);
    ctx.restore();
    this.drawPadlockBadge(
      ctx,
      px,
      py,
      s,
      palette.cleanLockedPadlockColor,
      palette.cleanLockedFlagBg,
    );
  }

  private drawLockedFlagClassic(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    palette: ResolvedBoardPalette,
  ): void {
    const scale = 0.82;
    ctx.save();
    ctx.translate(px + s * 0.43, py + s * 0.45);
    ctx.scale(scale, scale);
    this.drawFlag(ctx, -s / 2, -s / 2, s, palette.classicLockedFlagPole, palette.classicLockedFlagCloth);
    ctx.restore();
    this.drawPadlockBadge(
      ctx,
      px,
      py,
      s,
      palette.classicLockedPadlockColor,
      palette.classicLockedFlagBg,
    );
  }

  private drawFlag(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    poleColor = '#f0f0ed',
    clothColor = '#ca3431',
  ): void {
    const cx = px + s * 0.44;
    ctx.strokeStyle = poleColor;
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    ctx.beginPath();
    ctx.moveTo(cx, py + s * 0.22);
    ctx.lineTo(cx, py + s * 0.78);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px + s * 0.28, py + s * 0.78);
    ctx.lineTo(px + s * 0.68, py + s * 0.78);
    ctx.stroke();
    ctx.fillStyle = clothColor;
    ctx.beginPath();
    ctx.moveTo(cx, py + s * 0.22);
    ctx.lineTo(px + s * 0.78, py + s * 0.36);
    ctx.lineTo(cx, py + s * 0.51);
    ctx.closePath();
    ctx.fill();
  }

  private drawMine(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    s: number,
    color: string,
  ): void {
    const cx = px + s / 2;
    const cy = py + s / 2;
    const r = Math.max(3, s * 0.22);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.2, s * 0.06);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    const spike = s * 0.33;
    ctx.beginPath();
    ctx.moveTo(cx - spike, cy);
    ctx.lineTo(cx + spike, cy);
    ctx.moveTo(cx, cy - spike);
    ctx.lineTo(cx, cy + spike);
    const d = spike * 0.7;
    ctx.moveTo(cx - d, cy - d);
    ctx.lineTo(cx + d, cy + d);
    ctx.moveTo(cx + d, cy - d);
    ctx.lineTo(cx - d, cy + d);
    ctx.stroke();
  }
}
