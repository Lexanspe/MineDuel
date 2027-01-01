import type { Point } from '@minesweeper/protocol';
import type { SoundEngine } from '../audio/soundEngine';
import { BoardAnimationController } from '../canvas/boardAnimations';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { SoloGameSession, type SoloActionOutcome } from '../solo/soloEngine';
import { winterThemeEngine } from './winterThemeEngine';

export const WINTER_AUTOPLAY_BOARD_CONFIG = Object.freeze({ width: 9, height: 9, mines: 10 });
export const WINTER_AUTOPLAY_FINISH_HOLD_MS = 3000;

const INITIAL_OPEN_DELAY_MS = 450;
const STEP_DELAY_CASCADE_MS = 640;
const STEP_DELAY_CHORD_MS = 620;
const STEP_DELAY_FLAG_MS = 460;
const STEP_DELAY_REVEAL_MS = 480;
const MANUAL_GRACE_DELAY_MS = 1600;

const START_CELLS: readonly Point[] = Object.freeze([
  Object.freeze({ x: 4, y: 4 }),
  Object.freeze({ x: 3, y: 4 }),
  Object.freeze({ x: 4, y: 3 }),
  Object.freeze({ x: 5, y: 4 }),
  Object.freeze({ x: 4, y: 5 }),
]);

export interface AutoPlayMove {
  readonly type: 'reveal' | 'flag' | 'chord';
  readonly x: number;
  readonly y: number;
}

export interface AutoPlayStepResult {
  readonly moved: boolean;
  readonly move: AutoPlayMove | null;
  readonly outcome: SoloActionOutcome | null;
}

export interface WinterAutoPlayBoardOptions {
  readonly interactive: boolean;
  readonly maxWidthPx?: number;
  readonly maxHeightPx?: number;
  readonly isAnimationsEnabled: () => boolean;
  readonly sound?: SoundEngine;
  readonly getUiTheme?: () => UiTheme;
  readonly getBoardColors?: () => BoardColors;
  readonly getNumberColorMode?: () => NumberColorMode;
}

function forEachNeighbor(
  x: number,
  y: number,
  width: number,
  height: number,
  cb: (nx: number, ny: number, nIdx: number) => void,
): void {
  const minY = Math.max(0, y - 1);
  const maxY = Math.min(height - 1, y + 1);
  const minX = Math.max(0, x - 1);
  const maxX = Math.min(width - 1, x + 1);
  for (let ny = minY; ny <= maxY; ny++) {
    const rowOff = ny * width;
    for (let nx = minX; nx <= maxX; nx++) {
      if (nx === x && ny === y) continue;
      cb(nx, ny, rowOff + nx);
    }
  }
}

export function pickNextAutoPlayMove(
  session: SoloGameSession,
  startPoint: Point = START_CELLS[0]!,
): AutoPlayMove | null {
  if (session.isFinished()) return null;
  if (session.isAwaitingFirstClick()) {
    return { type: 'reveal', x: startPoint.x, y: startPoint.y };
  }

  const data = session.getRenderData(false);
  const { width, height, cells, values } = data;
  const mineSet = new Set(session.mines);

  // Priority 1: Satisfied chord with zero unflagged mines (prefer largest cascade).
  let bestChord: { x: number; y: number; hiddenCount: number } | null = null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (cells[idx] !== 'revealed') continue;
      const val = values[idx]!;
      if (val <= 0) continue;

      let flaggedCount = 0;
      let hiddenCount = 0;
      let hiddenHasMine = false;
      forEachNeighbor(x, y, width, height, (_nx, _ny, nIdx) => {
        const state = cells[nIdx];
        if (state === 'flagged' || state === 'locked_flag') {
          flaggedCount++;
        } else if (state === 'hidden') {
          hiddenCount++;
          if (mineSet.has(nIdx)) hiddenHasMine = true;
        }
      });
      if (flaggedCount === val && hiddenCount > 0 && !hiddenHasMine) {
        if (!bestChord || hiddenCount > bestChord.hiddenCount) {
          bestChord = { x, y, hiddenCount };
        }
      }
    }
  }
  if (bestChord) {
    return { type: 'chord', x: bestChord.x, y: bestChord.y };
  }

  // Priority 2: Flag a frontier mine (obvious deduction first, then chord-enabling mine, then any frontier mine).
  let chordSetupFlag: Point | null = null;
  let anyFrontierFlag: Point | null = null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (cells[idx] !== 'revealed') continue;
      const val = values[idx]!;
      if (val <= 0) continue;

      let flaggedCount = 0;
      let hiddenCount = 0;
      let unflaggedMine: Point | null = null;
      let hasSafeHidden = false;
      const minY = Math.max(0, y - 1);
      const maxY = Math.min(height - 1, y + 1);
      const minX = Math.max(0, x - 1);
      const maxX = Math.min(width - 1, x + 1);
      for (let ny = minY; ny <= maxY; ny++) {
        const rowOff = ny * width;
        for (let nx = minX; nx <= maxX; nx++) {
          if (nx === x && ny === y) continue;
          const nIdx = rowOff + nx;
          const state = cells[nIdx];
          if (state === 'flagged' || state === 'locked_flag') {
            flaggedCount++;
          } else if (state === 'hidden') {
            hiddenCount++;
            if (mineSet.has(nIdx)) {
              if (!unflaggedMine) unflaggedMine = { x: nx, y: ny };
            } else {
              hasSafeHidden = true;
            }
          }
        }
      }

      if (!unflaggedMine) continue;
      if (hiddenCount + flaggedCount === val) {
        return { type: 'flag', x: unflaggedMine.x, y: unflaggedMine.y };
      }
      if (hasSafeHidden && !chordSetupFlag) {
        chordSetupFlag = unflaggedMine;
      } else if (!anyFrontierFlag) {
        anyFrontierFlag = unflaggedMine;
      }
    }
  }
  if (chordSetupFlag) {
    return { type: 'flag', x: chordSetupFlag.x, y: chordSetupFlag.y };
  }
  if (anyFrontierFlag) {
    return { type: 'flag', x: anyFrontierFlag.x, y: anyFrontierFlag.y };
  }

  // Priority 3: Safe reveal along the revealed frontier.
  let fallbackSafe: Point | null = null;
  let misflaggedSafe: Point | null = null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const state = cells[idx];
      if (state === 'flagged' && !mineSet.has(idx)) {
        if (!misflaggedSafe) misflaggedSafe = { x, y };
        continue;
      }
      if (state !== 'hidden' || mineSet.has(idx)) continue;
      let touchesRevealed = false;
      forEachNeighbor(x, y, width, height, (_nx, _ny, nIdx) => {
        if (cells[nIdx] === 'revealed') touchesRevealed = true;
      });
      if (touchesRevealed) {
        return { type: 'reveal', x, y };
      }
      if (!fallbackSafe) {
        fallbackSafe = { x, y };
      }
    }
  }

  // Priority 4: Unflag any misflagged safe cell (e.g. after manual Debug Lab click), else reveal remaining safe cell.
  if (misflaggedSafe) {
    return { type: 'flag', x: misflaggedSafe.x, y: misflaggedSafe.y };
  }
  if (fallbackSafe) {
    return { type: 'reveal', x: fallbackSafe.x, y: fallbackSafe.y };
  }

  return null;
}

export class WinterAutoPlayBoardController {
  private session: SoloGameSession | null = null;
  private renderer: BoardRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private stepTimer: ReturnType<typeof setTimeout> | null = null;
  private resetTimer: ReturnType<typeof setTimeout> | null = null;
  private startCellCursor = 0;
  private paused = false;
  private destroyed = false;
  private visibilityListener: (() => void) | null = null;

  constructor(private readonly opts: WinterAutoPlayBoardOptions) {}

  private isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && Boolean(document.hidden);
  }

  private getCurrentStartCell(): Point {
    return START_CELLS[this.startCellCursor % START_CELLS.length]!;
  }

  private ensureSession(): SoloGameSession {
    if (!this.session) {
      this.session = new SoloGameSession({
        mode: 'no_guess',
        boardConfig: { ...WINTER_AUTOPLAY_BOARD_CONFIG },
        startTimerImmediately: false,
      });
    }
    return this.session;
  }

  private clearTimers(): void {
    if (this.stepTimer !== null) {
      clearTimeout(this.stepTimer);
      this.stepTimer = null;
    }
    if (this.resetTimer !== null) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
  }

  private stopRaf(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private needsAmbientPulse(): boolean {
    if (!winterThemeEngine.isEnabled()) return false;
    const resolved = winterThemeEngine.getResolved();
    if (resolved.intensity.reducedMotion) return false;
    return (
      resolved.boardPattern === 'aurora_border_pulse' ||
      resolved.boardPattern === 'micro_sparkle_hover'
    );
  }

  private startRaf(): void {
    if (this.destroyed || this.paused || this.isDocumentHidden()) return;
    if (this.rafId !== null || typeof requestAnimationFrame !== 'function' || !this.renderer) {
      return;
    }
    const tick = () => {
      if (this.destroyed || this.paused || this.isDocumentHidden() || !this.renderer) {
        this.rafId = null;
        return;
      }
      this.paint();
      const stillAnimating = this.renderer.hasActiveAnimations(performance.now());
      if (!stillAnimating && !this.needsAmbientPulse()) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private scheduleNextStep(delayMs: number): void {
    if (this.stepTimer !== null) {
      clearTimeout(this.stepTimer);
      this.stepTimer = null;
    }
    if (this.resetTimer !== null) return;
    if (this.destroyed || this.paused || this.isDocumentHidden() || !this.renderer) return;
    this.stepTimer = setTimeout(() => {
      this.stepTimer = null;
      this.stepOnce();
    }, delayMs);
  }

  private scheduleBoardReset(delayMs = WINTER_AUTOPLAY_FINISH_HOLD_MS): void {
    if (this.stepTimer !== null) {
      clearTimeout(this.stepTimer);
      this.stepTimer = null;
    }
    if (this.resetTimer !== null) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
    if (this.destroyed || this.paused || this.isDocumentHidden() || !this.renderer) return;
    this.resetTimer = setTimeout(() => {
      this.resetTimer = null;
      this.resetBoard();
    }, delayMs);
  }

  private resumeLoop(): void {
    if (this.destroyed || this.paused || this.isDocumentHidden() || !this.renderer) return;
    const session = this.ensureSession();
    this.paint();
    if (this.needsAmbientPulse() || this.renderer.hasActiveAnimations(performance.now())) {
      this.startRaf();
    }
    if (session.isFinished()) {
      this.scheduleBoardReset(WINTER_AUTOPLAY_FINISH_HOLD_MS);
    } else {
      this.scheduleNextStep(INITIAL_OPEN_DELAY_MS);
    }
  }

  private bindVisibilityListener(): void {
    if (this.visibilityListener || typeof document === 'undefined') return;
    if (typeof document.addEventListener !== 'function') return;
    this.visibilityListener = () => {
      if (this.isDocumentHidden()) {
        this.clearTimers();
        this.stopRaf();
      } else {
        this.resumeLoop();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private handleManualAction(out: SoloActionOutcome): void {
    if (!out.changed) return;
    if (out.event) {
      this.opts.sound?.play(out.event, { fatal: out.fatalMineHit });
    }
    if (out.won) {
      this.opts.sound?.play('win');
      this.renderer?.triggerRoundFinish('win', performance.now());
      this.paint();
      this.startRaf();
      this.scheduleBoardReset(WINTER_AUTOPLAY_FINISH_HOLD_MS);
      return;
    }
    this.paint();
    this.startRaf();
    const session = this.ensureSession();
    if (session.isFinished()) {
      this.scheduleBoardReset(WINTER_AUTOPLAY_FINISH_HOLD_MS);
    } else {
      this.scheduleNextStep(MANUAL_GRACE_DELAY_MS);
    }
  }

  attach(canvas: HTMLCanvasElement): boolean {
    if (this.destroyed) return false;
    if (this.renderer && this.canvas === canvas) {
      this.paint();
      if (!this.paused && !this.isDocumentHidden() && this.stepTimer === null && this.resetTimer === null) {
        this.resumeLoop();
      }
      return true;
    }

    this.clearTimers();
    this.stopRaf();
    this.renderer?.destroy();
    this.renderer = null;
    this.canvas = null;

    if (typeof canvas.getContext !== 'function') return false;

    const maxW = this.opts.maxWidthPx ?? 252;
    const maxH = this.opts.maxHeightPx ?? 252;

    try {
      this.renderer = new BoardRenderer(canvas, {
        interactive: this.opts.interactive,
        maxWidthPx: maxW,
        maxHeightPx: maxH,
        anim: new BoardAnimationController({ pacing: 'default' }),
        callbacks: this.opts.interactive
          ? {
              onReveal: (x, y) => {
                const session = this.ensureSession();
                this.opts.sound?.unlock();
                this.handleManualAction(session.reveal(x, y));
              },
              onFlag: (x, y) => {
                const session = this.ensureSession();
                this.opts.sound?.unlock();
                this.handleManualAction(session.toggleFlag(x, y));
              },
              onChord: (x, y) => {
                const session = this.ensureSession();
                this.opts.sound?.unlock();
                this.handleManualAction(session.chord(x, y));
              },
              isInputEnabled: () => true,
              isAnimationsEnabled: () => this.opts.isAnimationsEnabled(),
              getUiTheme: () => this.opts.getUiTheme?.() ?? 'classic',
              getBoardColors: () => this.opts.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
              getNumberColorMode: () => this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
            }
          : {
              isAnimationsEnabled: () => this.opts.isAnimationsEnabled(),
              getUiTheme: () => this.opts.getUiTheme?.() ?? 'classic',
              getBoardColors: () => this.opts.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
              getNumberColorMode: () => this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
            },
      });
    } catch {
      this.renderer = null;
      this.canvas = null;
      return false;
    }

    this.canvas = canvas;
    this.ensureSession();
    this.bindVisibilityListener();
    this.paint();
    if (!this.paused && !this.isDocumentHidden()) {
      this.resumeLoop();
    }
    return true;
  }

  paint(): void {
    if (!this.renderer) return;
    const session = this.ensureSession();
    const snap = session.getSnapshot();
    this.renderer.render(session.getRenderData(snap.status !== 'PLAYING', performance.now()));
  }

  stepOnce(): AutoPlayStepResult {
    if (this.destroyed || this.paused || this.isDocumentHidden()) {
      return { moved: false, move: null, outcome: null };
    }
    const session = this.ensureSession();
    if (session.isFinished()) {
      this.scheduleBoardReset(WINTER_AUTOPLAY_FINISH_HOLD_MS);
      return { moved: false, move: null, outcome: null };
    }

    const move = pickNextAutoPlayMove(session, this.getCurrentStartCell());
    if (!move) {
      this.scheduleBoardReset(WINTER_AUTOPLAY_FINISH_HOLD_MS);
      return { moved: false, move: null, outcome: null };
    }

    const nowMs = performance.now();
    let outcome: SoloActionOutcome;
    if (move.type === 'reveal') {
      outcome = session.reveal(move.x, move.y, nowMs);
    } else if (move.type === 'flag') {
      outcome = session.toggleFlag(move.x, move.y, nowMs);
    } else {
      outcome = session.chord(move.x, move.y, nowMs);
    }

    if (outcome.won || session.isFinished()) {
      this.renderer?.triggerRoundFinish(outcome.won ? 'win' : 'loss', nowMs);
      this.paint();
      this.startRaf();
      this.scheduleBoardReset(WINTER_AUTOPLAY_FINISH_HOLD_MS);
      return { moved: outcome.changed, move, outcome };
    }

    this.paint();
    this.startRaf();
    const nextDelay =
      move.type === 'chord'
        ? STEP_DELAY_CHORD_MS
        : move.type === 'flag'
          ? STEP_DELAY_FLAG_MS
          : outcome.event === 'cascade'
            ? STEP_DELAY_CASCADE_MS
            : STEP_DELAY_REVEAL_MS;
    this.scheduleNextStep(nextDelay);
    return { moved: outcome.changed, move, outcome };
  }

  resetBoard(): void {
    this.clearTimers();
    this.startCellCursor = (this.startCellCursor + 1) % START_CELLS.length;
    this.session = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { ...WINTER_AUTOPLAY_BOARD_CONFIG },
      startTimerImmediately: false,
    });
    this.renderer?.resetAnimations();
    this.paint();
    if (!this.destroyed && !this.paused && !this.isDocumentHidden()) {
      if (this.needsAmbientPulse()) {
        this.startRaf();
      }
      this.scheduleNextStep(INITIAL_OPEN_DELAY_MS);
    }
  }

  triggerTestEffect(fx: 'reveal' | 'chord' | 'flag' | 'win' | 'fail'): void {
    this.renderer?.triggerWinterTestEffect(fx);
    this.startRaf();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.clearTimers();
      this.stopRaf();
    } else {
      this.resumeLoop();
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  setUiTheme(theme: UiTheme): void {
    this.renderer?.setUiTheme(theme);
    this.paint();
  }

  setBoardColors(colors: BoardColors): void {
    this.renderer?.setBoardColors(colors);
    this.paint();
  }

  setNumberColorMode(mode: NumberColorMode): void {
    this.renderer?.setNumberColorMode(mode);
    this.paint();
  }

  setAnimationsEnabled(enabled: boolean): void {
    this.renderer?.setAnimationsEnabled(enabled);
    this.paint();
  }

  refreshTheme(): void {
    this.renderer?.refreshTheme();
    this.paint();
    if (this.needsAmbientPulse() && !this.paused && !this.isDocumentHidden()) {
      this.startRaf();
    }
  }

  getSession(): SoloGameSession | null {
    return this.session;
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimers();
    this.stopRaf();
    if (this.visibilityListener && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
    }
    this.visibilityListener = null;
    this.renderer?.destroy();
    this.renderer = null;
    this.canvas = null;
    this.session = null;
  }
}
