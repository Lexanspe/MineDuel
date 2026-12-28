import type { Point, PublicCellState } from '@minesweeper/protocol';
import {
  DEFAULT_SOLO_WIN_CURVE,
  type SoloAnimationCurveConfig,
  type UiTheme,
} from '../settings/preferences';

export type CellAnimationType = 'reveal' | 'flag_place' | 'flag_remove' | 'mine_hit';
export type BoardFinishOutcome = 'win' | 'loss' | 'draw';
export type AnimationPacing = 'default' | 'solo';

export interface ActiveCellAnimation {
  readonly type: CellAnimationType;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly delayMs?: number;
  readonly easing?: 'out' | 'opening' | 'soloWin' | 'soft';
  readonly fromAlpha?: number;
  readonly toAlpha?: number;
}

export interface SampledCellAnimation {
  readonly type: CellAnimationType;
  /** Eased progress in [0, 1]. */
  readonly progress: number;
  /** Linear progress in [0, 1]. */
  readonly raw: number;
  /** Interpolated opacity in [0, 1] for reversible flag fade animations. */
  readonly alpha?: number;
  /** True while waiting out a brief multi-cell wave lead-in before animating. */
  readonly waiting?: boolean;
}

export interface BoardEffectSample {
  readonly shakeX: number;
  readonly shakeY: number;
  readonly flashAlpha: number;
}

export interface MineBlastSample {
  readonly cellIndex: number;
  readonly progress: number;
  readonly raw: number;
}

export interface BoardFinishSample {
  readonly outcome: BoardFinishOutcome;
  readonly frameAlpha: number;
  readonly mineSweepProgress: number;
}

export interface LongPressCueSample {
  readonly cellIndex: number;
  readonly action: 'reveal' | 'flag' | 'chord';
  readonly progress: number;
}

const REVEAL_DURATION_MS = 100;
const FLAG_PLACE_DURATION_MS = 110;
const FLAG_REMOVE_DURATION_MS = 90;
const CLEAN_TILE_ANIM_DURATION_MS = 180;
const CLEAN_REVEAL_DURATION_MS = CLEAN_TILE_ANIM_DURATION_MS;
const CLEAN_FLAG_PLACE_DURATION_MS = CLEAN_TILE_ANIM_DURATION_MS;
const CLEAN_FLAG_REMOVE_DURATION_MS = CLEAN_TILE_ANIM_DURATION_MS;
export const FLOOD_FILL_MIN_CELLS = 4;
const FLOOD_FILL_REVEAL_DURATION_MS = 220;
const FLOOD_FILL_DIST_MS = 22;
const FLOOD_FILL_MAX_DELAY_MS = 180;
const SMALL_MULTI_REVEAL_DIST_MS = 8;
const SMALL_MULTI_REVEAL_MAX_DELAY_MS = 28;
const FIRST_WAVE_REVEAL_DURATION_MS = 220;
const FIRST_WAVE_MAX_DELAY_MS = 140;
const FIRST_WAVE_DIST_MS = 16;
const SOLO_FIRST_WAVE_REVEAL_DURATION_MS = 460;
const SOLO_FIRST_WAVE_MAX_DELAY_MS = 520;
const SOLO_FIRST_WAVE_DIST_MS = 58;
const MINE_CELL_DURATION_MS = 260;
const MINE_SHAKE_DURATION_MS = 180;
const MINE_FLASH_DURATION_MS = 220;
const MINE_BLAST_DURATION_MS = 340;
const START_SNAP_DURATION_MS = 140;
const FINISH_WIN_FRAME_MS = 360;
const FINISH_LOSS_FRAME_MS = 320;
const FINISH_DRAW_FRAME_MS = 300;
const MINE_OVERLAY_SWEEP_MS = 340;
const MINE_OVERLAY_LOSS_DELAY_MS = 110;
const LONG_PRESS_CUE_MS = 220;

// Shared smooth win auto-flag wave (~1.3s total across both Solo and Multiplayer).
export const WIN_AUTO_FLAG_TOTAL_MS = 1300;
const SOLO_AUTO_FLAG_CURVE: SoloAnimationCurveConfig = {
  aggressiveness: 2.2,
  peakPositionPct: 50,
  durationMs: WIN_AUTO_FLAG_TOTAL_MS,
};
const WIN_AUTO_FLAG_MIN_DURATION_MS = 260;
const WIN_AUTO_FLAG_MAX_DURATION_MS = 440;
const WIN_AUTO_FLAG_SINGLE_DELAY_MS = 80;

// Solo-only extended end-of-game animation timings (~1.5–1.85s total; MP loss stays on defaults above).
const SOLO_FINISH_WIN_FRAME_MS = 1750;
const SOLO_FINISH_LOSS_FRAME_MS = 1800;
const SOLO_FINISH_DRAW_FRAME_MS = 1500;
const SOLO_WIN_REVEAL_DURATION_MS = 420;
const SOLO_WIN_REVEAL_MAX_DELAY_MS = 950;
const SOLO_LOSS_MINE_CELL_MS = 950;
const SOLO_LOSS_MINE_SHAKE_MS = 520;
const SOLO_LOSS_MINE_FLASH_MS = 680;
const SOLO_LOSS_MINE_BLAST_MS = 1150;
const SOLO_LOSS_MINE_OVERLAY_DELAY_MS = 380;
const SOLO_LOSS_MINE_OVERLAY_SWEEP_MS = 1450;

export const CHASE_URGENCY_MS = 5000;

/**
 * Clamped remaining-time ratio in [0, 1] for the Classic chase drain bar.
 */
export function computeChaseDrainRatio(remainingMs: number, totalMs: number): number {
  if (totalMs <= 0 || remainingMs <= 0) return 0;
  if (remainingMs >= totalMs) return 1;
  return remainingMs / totalMs;
}

/**
 * Returns restrained urgency cue metadata when the chasing player is under 5s left.
 */
export function getChaseUrgency(
  remainingMs: number,
  amChasing: boolean,
): { readonly isUrgent: boolean; readonly tickSecond: number } {
  const tickSecond = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  const isUrgent = amChasing && remainingMs > 0 && remainingMs <= CHASE_URGENCY_MS;
  return { isUrgent, tickSecond };
}

function easeOutCubic(t: number): number {
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

function easeInOutQuad(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5 ? 2 * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
}

export function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

export function easeInOutExpo(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped === 0) return 0;
  if (clamped === 1) return 1;
  return clamped < 0.5
    ? Math.pow(2, 20 * clamped - 10) / 2
    : (2 - Math.pow(2, -20 * clamped + 10)) / 2;
}

/**
 * C1-continuous piecewise-power curve shared by Solo Win Auto-Flag and Solo Opening Reveal.
 * `aggressiveness` (k in [1, 8]) controls sharpness (~2.2 gives a balanced ~30/60/30 feel).
 * `peakPositionPct` (0..100, default 50%) shifts where velocity peaks along the timeline.
 */
export function evalSoloCurve(
  t: number,
  curve: SoloAnimationCurveConfig = DEFAULT_SOLO_WIN_CURVE,
): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped === 0) return 0;
  if (clamped === 1) return 1;
  const k = Math.max(1, Math.min(8, curve.aggressiveness));
  const p = Math.max(0, Math.min(1, curve.peakPositionPct / 100));
  if (p <= 0) {
    return 1 - Math.pow(1 - clamped, k);
  }
  if (p >= 1) {
    return Math.pow(clamped, k);
  }
  if (clamped <= p) {
    return p * Math.pow(clamped / p, k);
  }
  return 1 - (1 - p) * Math.pow((1 - clamped) / (1 - p), k);
}

/**
 * Exact normalized analytical velocity f'(t) / k in [0, 1] for rendering the live speed graph.
 * Peaks at exactly 1.0 when t === peakPositionPct / 100.
 */
export function evalSoloCurveVelocity(
  t: number,
  curve: SoloAnimationCurveConfig = DEFAULT_SOLO_WIN_CURVE,
): number {
  const clamped = Math.max(0, Math.min(1, t));
  const k = Math.max(1, Math.min(8, curve.aggressiveness));
  if (k <= 1) return 1;
  const p = Math.max(0, Math.min(1, curve.peakPositionPct / 100));
  if (p <= 0) {
    return Math.pow(1 - clamped, k - 1);
  }
  if (p >= 1) {
    return Math.pow(clamped, k - 1);
  }
  if (clamped <= p) {
    return Math.pow(clamped / p, k - 1);
  }
  return Math.pow((1 - clamped) / (1 - p), k - 1);
}

/**
 * Exact closed-form inverse of evalSoloCurve on [0, 1].
 * Maps uniform element index fraction u in [0, 1] to normalized trigger time t in [0, 1].
 */
export function inverseSoloCurve(
  u: number,
  curve: SoloAnimationCurveConfig = DEFAULT_SOLO_WIN_CURVE,
): number {
  const clamped = Math.max(0, Math.min(1, u));
  if (clamped <= 0) return 0;
  if (clamped >= 1) return 1;
  const k = Math.max(1, Math.min(8, curve.aggressiveness));
  const p = Math.max(0, Math.min(1, curve.peakPositionPct / 100));
  if (p <= 0) {
    return 1 - Math.pow(1 - clamped, 1 / k);
  }
  if (p >= 1) {
    return Math.pow(clamped, 1 / k);
  }
  if (clamped <= p) {
    return p * Math.pow(clamped / p, 1 / k);
  }
  return 1 - (1 - p) * Math.pow((1 - clamped) / (1 - p), 1 / k);
}

export function formatSoloCurveSummary(curve: SoloAnimationCurveConfig): string {
  const k = Math.max(1, Math.min(8, Math.round(curve.aggressiveness * 10) / 10));
  const peakPct = Math.max(0, Math.min(100, Math.round(curve.peakPositionPct)));
  const durMs = Math.max(250, Math.min(3000, Math.round(curve.durationMs / 10) * 10));
  const shift = peakPct / 100 - 0.5;
  const x1 = Math.max(0, Math.min(1, 1 - 1 / k + shift * 0.8));
  const x2 = Math.max(0, Math.min(1, 1 / k + shift * 0.8));
  return `k=${k.toFixed(1)} · peak ${peakPct}% · ${durMs}ms · ~cubic-bezier(${x1.toFixed(2)}, 0.00, ${x2.toFixed(2)}, 1.00)`;
}

export const evalSoloWinCurve = evalSoloCurve;
export const inverseSoloWinCurve = inverseSoloCurve;
export const formatSoloWinCurveSummary = formatSoloCurveSummary;

/**
 * Diagonal reveal sweep factor in [0, 1] for post-round mine overlays.
 */
export function sampleMineSweepCell(
  progress: number,
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const diagSpan = width + height - 2;
  const diag = diagSpan > 0 ? (x + y) / diagSpan : 0;
  const window = 0.45;
  const start = diag * (1 - window);
  const local = Math.max(0, Math.min(1, (progress - start) / window));
  return easeOutCubic(local);
}

/**
 * Tabular Elo count-up/down tick interpolation clamped to [before, after].
 */
export function sampleEloTick(
  before: number,
  after: number,
  elapsedMs: number,
  durationMs = 380,
): number {
  if (elapsedMs <= 0) return before;
  if (durationMs <= 0 || elapsedMs >= durationMs) return after;
  return Math.round(before + (after - before) * easeOutCubic(elapsedMs / durationMs));
}

export interface ConfettiPieceSpec {
  readonly xPct: number;
  readonly dxPx: number;
  readonly dyPx: number;
  readonly rotDeg: number;
  readonly delayMs: number;
  readonly durationMs: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly color: string;
}

const CONFETTI_PALETTE = ['#81b64c', '#93c55f', '#5c9ce6', '#d6a64f', '#f0f0ed'] as const;

/**
 * Deterministic, restrained flat-palette confetti burst (~1.05–1.38s) for round/match wins.
 */
export function createConfettiSpecs(count = 28): ConfettiPieceSpec[] {
  const n = Math.max(0, Math.floor(count));
  const out: ConfettiPieceSpec[] = [];
  for (let i = 0; i < n; i++) {
    const frac = n <= 1 ? 0.5 : i / (n - 1);
    const wave = Math.sin(i * 2.39996 + 0.4);
    const alt = Math.cos(i * 1.61803 + 0.9);
    out.push({
      xPct: Number((8 + frac * 84 + wave * 3.5).toFixed(1)),
      dxPx: Math.round(wave * 58),
      dyPx: Math.round(130 + ((alt + 1) / 2) * 145),
      rotDeg: Math.round((wave >= 0 ? 1 : -1) * (160 + ((i * 53) % 240))),
      delayMs: (i * 29) % 165,
      durationMs: 1050 + ((i * 67) % 331),
      widthPx: i % 3 === 0 ? 7 : 5,
      heightPx: i % 2 === 0 ? 4 : 7,
      color: CONFETTI_PALETTE[i % CONFETTI_PALETTE.length]!,
    });
  }
  return out;
}

/**
 * Pure, DOM-free cosmetic animation state tracker for BoardRenderer.
 * Never blocks input or mutates authoritative board state.
 */
export class BoardAnimationController {
  private readonly pacing: AnimationPacing;
  private enabled = true;
  private style: UiTheme = 'classic';
  private boardKey: string | null = null;
  private lastBoardWidth = 0;
  private prevCells: PublicCellState[] | null = null;
  private cellAnims = new Map<number, ActiveCellAnimation>();
  private mineEffectStartedAtMs: number | null = null;
  private mineShakeDurationMs = MINE_SHAKE_DURATION_MS;
  private mineFlashDurationMs = MINE_FLASH_DURATION_MS;
  private mineBlast: { cellIndex: number; startedAtMs: number; durationMs: number } | null = null;
  private startSnapStartedAtMs: number | null = null;
  private roundFinish: { outcome: BoardFinishOutcome; startedAtMs: number } | null = null;
  private longPressCue: { cellIndex: number; action: 'reveal' | 'flag' | 'chord'; startedAtMs: number } | null = null;
  private pendingRevealOrigin: Point | null = null;
  private hasManualRevealWave = false;

  constructor(options?: { pacing?: AnimationPacing }) {
    this.pacing = options?.pacing ?? 'default';
  }

  setStyle(style: UiTheme): void {
    this.style = style;
  }

  getStyle(): UiTheme {
    return this.style;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearActive();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  clearActive(): void {
    this.cellAnims.clear();
    this.mineEffectStartedAtMs = null;
    this.mineShakeDurationMs = MINE_SHAKE_DURATION_MS;
    this.mineFlashDurationMs = MINE_FLASH_DURATION_MS;
    this.mineBlast = null;
    this.startSnapStartedAtMs = null;
    this.roundFinish = null;
    this.longPressCue = null;
    this.pendingRevealOrigin = null;
  }

  setNextRevealOrigin(origin: Point): void {
    if (!this.enabled) return;
    this.pendingRevealOrigin = { x: origin.x, y: origin.y };
  }

  triggerOpeningWave(
    boardKey: string,
    cells: readonly PublicCellState[],
    width: number,
    origin: Point,
    nowMs: number,
    leadDelayMs = 70,
  ): void {
    this.boardKey = boardKey;
    this.prevCells = cells.slice();
    this.clearActive();
    this.hasManualRevealWave = false;
    if (!this.enabled || width <= 0) return;

    const isSolo = this.pacing === 'solo';
    const maxDelay = isSolo ? SOLO_FIRST_WAVE_MAX_DELAY_MS : FIRST_WAVE_MAX_DELAY_MS;
    const distMs = isSolo ? SOLO_FIRST_WAVE_DIST_MS : FIRST_WAVE_DIST_MS;
    const durationMs = isSolo ? SOLO_FIRST_WAVE_REVEAL_DURATION_MS : FIRST_WAVE_REVEAL_DURATION_MS;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== 'revealed') continue;
      const x = i % width;
      const y = Math.floor(i / width);
      const dist = Math.hypot(x - origin.x, y - origin.y);
      const delayMs = leadDelayMs + Math.min(maxDelay, Math.round(dist * distMs));
      this.cellAnims.set(i, {
        type: 'reveal',
        startedAtMs: nowMs,
        durationMs,
        delayMs,
        easing: isSolo ? 'opening' : 'out',
      });
    }
  }

  triggerLongPressCue(cellIndex: number, action: 'reveal' | 'flag' | 'chord', nowMs: number): void {
    if (!this.enabled) return;
    this.longPressCue = { cellIndex, action, startedAtMs: nowMs };
  }

  getLongPressCue(nowMs: number): LongPressCueSample | null {
    if (!this.enabled || !this.longPressCue) return null;
    const elapsed = nowMs - this.longPressCue.startedAtMs;
    if (elapsed < 0 || elapsed >= LONG_PRESS_CUE_MS) {
      this.longPressCue = null;
      return null;
    }
    return {
      cellIndex: this.longPressCue.cellIndex,
      action: this.longPressCue.action,
      progress: easeOutCubic(elapsed / LONG_PRESS_CUE_MS),
    };
  }

  private applyWinFlagStagger(flagIndices: readonly number[], nowMs: number): void {
    const count = flagIndices.length;
    if (count === 0) return;
    const isSolo = this.pacing === 'solo';
    if (count === 1) {
      this.cellAnims.set(flagIndices[0]!, {
        type: 'flag_place',
        startedAtMs: nowMs,
        durationMs: WIN_AUTO_FLAG_MAX_DURATION_MS,
        delayMs: WIN_AUTO_FLAG_SINGLE_DELAY_MS,
        easing: isSolo ? 'soloWin' : 'out',
      });
      return;
    }

    const width = this.lastBoardWidth;
    const sorted = [...flagIndices];
    if (width > 0) {
      sorted.sort((a, b) => {
        const da = (a % width) + Math.floor(a / width);
        const db = (b % width) + Math.floor(b / width);
        if (da !== db) return da - db;
        return (a % width) - (b % width);
      });
    }

    const flagDurationMs = Math.max(
      WIN_AUTO_FLAG_MIN_DURATION_MS,
      Math.min(WIN_AUTO_FLAG_MAX_DURATION_MS, Math.round(480 - count * 3)),
    );
    const maxDelayMs = Math.max(400, WIN_AUTO_FLAG_TOTAL_MS - flagDurationMs);
    for (let i = 0; i < count; i++) {
      const idx = sorted[i]!;
      const frac = i / (count - 1);
      const delayMs = Math.round(
        (isSolo ? inverseSoloCurve(frac, SOLO_AUTO_FLAG_CURVE) : frac) * maxDelayMs,
      );
      this.cellAnims.set(idx, {
        type: 'flag_place',
        startedAtMs: nowMs,
        durationMs: flagDurationMs,
        delayMs,
        easing: isSolo ? 'soloWin' : 'out',
      });
    }
  }

  private applySoloWinRevealStagger(revealIndices: readonly number[], nowMs: number): void {
    const count = revealIndices.length;
    if (this.pacing !== 'solo' || count === 0) return;
    for (let i = 0; i < count; i++) {
      const idx = revealIndices[i]!;
      const existing = this.cellAnims.get(idx);
      const scaledDelay =
        count <= 1
          ? 0
          : Math.min(
              SOLO_WIN_REVEAL_MAX_DELAY_MS,
              existing?.delayMs
                ? Math.round(existing.delayMs * 3.5)
                : Math.round((i / (count - 1)) * Math.min(SOLO_WIN_REVEAL_MAX_DELAY_MS, count * 28)),
            );
      this.cellAnims.set(idx, {
        type: 'reveal',
        startedAtMs: nowMs,
        durationMs: Math.max(existing?.durationMs ?? 0, SOLO_WIN_REVEAL_DURATION_MS),
        delayMs: scaledDelay,
      });
    }
  }

  triggerRoundFinish(outcome: BoardFinishOutcome, nowMs: number): void {
    if (!this.enabled) return;
    this.roundFinish = { outcome, startedAtMs: nowMs };

    if (outcome === 'win') {
      const flagIndices: number[] = [];
      const revealIndices: number[] = [];
      for (const [idx, anim] of this.cellAnims.entries()) {
        if (anim.type === 'flag_place') flagIndices.push(idx);
        else if (anim.type === 'reveal') revealIndices.push(idx);
      }

      // Smooth ~1.3s staggered auto-flag wave applies to BOTH Solo and Multiplayer wins.
      if (flagIndices.length > 0) {
        this.applyWinFlagStagger(flagIndices, nowMs);
      }

      if (this.pacing === 'solo' && revealIndices.length > 0) {
        this.applySoloWinRevealStagger(revealIndices, nowMs);
      }
      return;
    }

    if (this.pacing !== 'solo') return;

    if (outcome === 'loss') {
      for (const [idx, anim] of this.cellAnims.entries()) {
        if (anim.type === 'mine_hit') {
          this.cellAnims.set(idx, {
            ...anim,
            durationMs: SOLO_LOSS_MINE_CELL_MS,
          });
        }
      }
      if (this.mineBlast) {
        this.mineBlast = {
          ...this.mineBlast,
          durationMs: SOLO_LOSS_MINE_BLAST_MS,
        };
      }
      if (this.mineEffectStartedAtMs !== null) {
        this.mineShakeDurationMs = SOLO_LOSS_MINE_SHAKE_MS;
        this.mineFlashDurationMs = SOLO_LOSS_MINE_FLASH_MS;
      }
    }
  }

  private finishFrameDuration(outcome: BoardFinishOutcome): number {
    if (this.pacing === 'solo') {
      if (outcome === 'win') return SOLO_FINISH_WIN_FRAME_MS;
      if (outcome === 'loss') return SOLO_FINISH_LOSS_FRAME_MS;
      return SOLO_FINISH_DRAW_FRAME_MS;
    }
    if (outcome === 'win') return FINISH_WIN_FRAME_MS;
    if (outcome === 'loss') return FINISH_LOSS_FRAME_MS;
    return FINISH_DRAW_FRAME_MS;
  }

  private mineOverlayDelay(outcome: BoardFinishOutcome): number {
    if (outcome !== 'loss') return 0;
    return this.pacing === 'solo' ? SOLO_LOSS_MINE_OVERLAY_DELAY_MS : MINE_OVERLAY_LOSS_DELAY_MS;
  }

  private mineOverlaySweepDuration(): number {
    return this.pacing === 'solo' ? SOLO_LOSS_MINE_OVERLAY_SWEEP_MS : MINE_OVERLAY_SWEEP_MS;
  }

  getRoundFinish(nowMs: number): BoardFinishSample | null {
    if (!this.enabled || !this.roundFinish) return null;
    const { outcome, startedAtMs } = this.roundFinish;
    const elapsed = nowMs - startedAtMs;
    if (elapsed < 0) {
      return { outcome, frameAlpha: 0, mineSweepProgress: 0 };
    }
    const frameDur = this.finishFrameDuration(outcome);
    const delay = this.mineOverlayDelay(outcome);
    const sweepDur = this.mineOverlaySweepDuration();
    const totalDur = Math.max(frameDur, delay + sweepDur);
    if (elapsed >= totalDur) {
      this.roundFinish = null;
      return null;
    }

    let frameAlpha = 0;
    if (elapsed < frameDur) {
      const t = elapsed / frameDur;
      frameAlpha = t < 0.18 ? t / 0.18 : 1 - easeOutCubic((t - 0.18) / 0.82);
    }

    const mineSweepProgress =
      elapsed <= delay ? 0 : Math.min(1, (elapsed - delay) / sweepDur);
    return { outcome, frameAlpha, mineSweepProgress };
  }

  triggerStartSnap(nowMs: number): void {
    if (!this.enabled) return;
    this.startSnapStartedAtMs = nowMs;
  }

  getStartSnapProgress(nowMs: number): number | null {
    if (!this.enabled || this.startSnapStartedAtMs === null) return null;
    const elapsed = nowMs - this.startSnapStartedAtMs;
    if (elapsed < 0 || elapsed >= START_SNAP_DURATION_MS) {
      this.startSnapStartedAtMs = null;
      return null;
    }
    return easeOutCubic(elapsed / START_SNAP_DURATION_MS);
  }

  reset(): void {
    this.boardKey = null;
    this.prevCells = null;
    this.hasManualRevealWave = false;
    this.clearActive();
  }

  syncBoard(boardKey: string, cells: readonly PublicCellState[], nowMs: number, width?: number): void {
    if (width && width > 0) {
      this.lastBoardWidth = width;
    }
    if (this.boardKey !== boardKey || !this.prevCells || this.prevCells.length !== cells.length) {
      this.boardKey = boardKey;
      this.prevCells = cells.slice();
      this.hasManualRevealWave = false;
      this.clearActive();
      return;
    }

    if (this.enabled) {
      const isClean = this.style === 'clean';
      const revealDuration = isClean ? CLEAN_REVEAL_DURATION_MS : REVEAL_DURATION_MS;
      const flagPlaceDuration = isClean ? CLEAN_FLAG_PLACE_DURATION_MS : FLAG_PLACE_DURATION_MS;
      const flagRemoveDuration = isClean ? CLEAN_FLAG_REMOVE_DURATION_MS : FLAG_REMOVE_DURATION_MS;
      const newlyRevealed: number[] = [];
      const newlyFlagged: number[] = [];
      let triggeredMine = false;

      for (let i = 0; i < cells.length; i++) {
        const prev = this.prevCells[i]!;
        const next = cells[i]!;
        if (prev === next) continue;

        if (next === 'mine_hit') {
          const isSoloLoss = this.pacing === 'solo' && this.roundFinish?.outcome === 'loss';
          this.cellAnims.set(i, {
            type: 'mine_hit',
            startedAtMs: nowMs,
            durationMs: isSoloLoss ? SOLO_LOSS_MINE_CELL_MS : MINE_CELL_DURATION_MS,
          });
          this.mineBlast = {
            cellIndex: i,
            startedAtMs: nowMs,
            durationMs: isSoloLoss ? SOLO_LOSS_MINE_BLAST_MS : MINE_BLAST_DURATION_MS,
          };
          this.mineShakeDurationMs = isSoloLoss ? SOLO_LOSS_MINE_SHAKE_MS : MINE_SHAKE_DURATION_MS;
          this.mineFlashDurationMs = isSoloLoss ? SOLO_LOSS_MINE_FLASH_MS : MINE_FLASH_DURATION_MS;
          triggeredMine = true;
        } else if (next === 'revealed' && (prev === 'hidden' || prev === 'flagged')) {
          newlyRevealed.push(i);
          this.cellAnims.set(i, {
            type: 'reveal',
            startedAtMs: nowMs,
            durationMs: revealDuration,
            delayMs: 0,
          });
        } else if (next === 'flagged' && prev === 'hidden') {
          newlyFlagged.push(i);
          const startAlpha = this.getFlagAlpha(i, nowMs, 0);
          const dur =
            startAlpha > 0.01
              ? Math.max(40, Math.round(flagPlaceDuration * (1 - startAlpha)))
              : flagPlaceDuration;
          this.cellAnims.set(i, {
            type: 'flag_place',
            startedAtMs: nowMs,
            durationMs: dur,
            fromAlpha: startAlpha,
            toAlpha: 1,
          });
        } else if (next === 'locked_flag' && (prev === 'mine_hit' || prev === 'hidden')) {
          this.cellAnims.set(i, {
            type: 'flag_place',
            startedAtMs: nowMs,
            durationMs: flagPlaceDuration,
            fromAlpha: 0,
            toAlpha: 1,
          });
        } else if (next === 'hidden' && prev === 'flagged') {
          const startAlpha = this.getFlagAlpha(i, nowMs, 1);
          const dur =
            startAlpha < 0.99
              ? Math.max(40, Math.round(flagRemoveDuration * startAlpha))
              : flagRemoveDuration;
          this.cellAnims.set(i, {
            type: 'flag_remove',
            startedAtMs: nowMs,
            durationMs: dur,
            fromAlpha: startAlpha,
            toAlpha: 0,
          });
        }
      }

      if (newlyRevealed.length > 1 && width && width > 0) {
        const origin = this.pendingRevealOrigin;
        this.pendingRevealOrigin = null;
        if (!this.hasManualRevealWave && origin !== null) {
          this.hasManualRevealWave = true;
          const isSolo = this.pacing === 'solo';
          const maxDelay = isSolo ? SOLO_FIRST_WAVE_MAX_DELAY_MS : FIRST_WAVE_MAX_DELAY_MS;
          const distMs = isSolo ? SOLO_FIRST_WAVE_DIST_MS : FIRST_WAVE_DIST_MS;
          const durationMs = isSolo ? SOLO_FIRST_WAVE_REVEAL_DURATION_MS : FIRST_WAVE_REVEAL_DURATION_MS;
          for (const idx of newlyRevealed) {
            const x = idx % width;
            const y = Math.floor(idx / width);
            const delayMs = Math.min(maxDelay, Math.round(Math.hypot(x - origin.x, y - origin.y) * distMs));
            this.cellAnims.set(idx, {
              type: 'reveal',
              startedAtMs: nowMs,
              durationMs,
              delayMs,
              easing: isSolo ? 'opening' : 'out',
            });
          }
        } else {
          let cx = 0;
          let cy = 0;
          if (origin !== null) {
            cx = origin.x;
            cy = origin.y;
          } else {
            let sumX = 0;
            let sumY = 0;
            for (const idx of newlyRevealed) {
              sumX += idx % width;
              sumY += Math.floor(idx / width);
            }
            cx = sumX / newlyRevealed.length;
            cy = sumY / newlyRevealed.length;
          }

          let minDist = Infinity;
          const dists = new Array<number>(newlyRevealed.length);
          for (let i = 0; i < newlyRevealed.length; i++) {
            const idx = newlyRevealed[i]!;
            const d = Math.hypot((idx % width) - cx, Math.floor(idx / width) - cy);
            dists[i] = d;
            if (d < minDist) minDist = d;
          }

          const isFloodFill = newlyRevealed.length >= FLOOD_FILL_MIN_CELLS;
          const durMs = isFloodFill ? FLOOD_FILL_REVEAL_DURATION_MS : revealDuration;
          const distMs = isFloodFill ? FLOOD_FILL_DIST_MS : SMALL_MULTI_REVEAL_DIST_MS;
          const maxDelayMs = isFloodFill ? FLOOD_FILL_MAX_DELAY_MS : SMALL_MULTI_REVEAL_MAX_DELAY_MS;
          const easing = isFloodFill ? 'soft' : 'out';

          for (let i = 0; i < newlyRevealed.length; i++) {
            const idx = newlyRevealed[i]!;
            const delayMs = Math.min(maxDelayMs, Math.round((dists[i]! - minDist) * distMs));
            this.cellAnims.set(idx, {
              type: 'reveal',
              startedAtMs: nowMs,
              durationMs: durMs,
              delayMs,
              easing,
            });
          }
        }
      } else if (newlyRevealed.length > 0) {
        this.pendingRevealOrigin = null;
      }

      if (newlyRevealed.length > 0 && this.pacing === 'solo' && this.roundFinish?.outcome === 'win') {
        this.applySoloWinRevealStagger(newlyRevealed, nowMs);
      }

      if (newlyFlagged.length > 0 && this.roundFinish?.outcome === 'win') {
        this.applyWinFlagStagger(newlyFlagged, nowMs);
      }

      if (triggeredMine) {
        this.mineEffectStartedAtMs = nowMs;
      }
    }

    for (let i = 0; i < cells.length; i++) {
      this.prevCells[i] = cells[i]!;
    }
    this.prune(nowMs);
  }

  private prune(nowMs: number): void {
    for (const [idx, anim] of this.cellAnims.entries()) {
      if (nowMs - anim.startedAtMs >= (anim.delayMs ?? 0) + anim.durationMs) {
        this.cellAnims.delete(idx);
      }
    }
    if (
      this.mineEffectStartedAtMs !== null &&
      nowMs - this.mineEffectStartedAtMs >= Math.max(this.mineShakeDurationMs, this.mineFlashDurationMs)
    ) {
      this.mineEffectStartedAtMs = null;
    }
    if (this.mineBlast !== null && nowMs - this.mineBlast.startedAtMs >= this.mineBlast.durationMs) {
      this.mineBlast = null;
    }
    if (
      this.startSnapStartedAtMs !== null &&
      nowMs - this.startSnapStartedAtMs >= START_SNAP_DURATION_MS
    ) {
      this.startSnapStartedAtMs = null;
    }
    if (this.roundFinish !== null) {
      const frameDur = this.finishFrameDuration(this.roundFinish.outcome);
      const delay = this.mineOverlayDelay(this.roundFinish.outcome);
      const totalDur = Math.max(frameDur, delay + this.mineOverlaySweepDuration());
      if (nowMs - this.roundFinish.startedAtMs >= totalDur) {
        this.roundFinish = null;
      }
    }
    if (this.longPressCue !== null && nowMs - this.longPressCue.startedAtMs >= LONG_PRESS_CUE_MS) {
      this.longPressCue = null;
    }
  }

  private getFlagAlpha(idx: number, nowMs: number, fallback: number): number {
    if (!this.enabled) return fallback;
    const anim = this.cellAnims.get(idx);
    if (!anim || (anim.type !== 'flag_place' && anim.type !== 'flag_remove')) {
      return fallback;
    }
    const from = anim.fromAlpha ?? (anim.type === 'flag_place' ? 0 : 1);
    const to = anim.toAlpha ?? (anim.type === 'flag_place' ? 1 : 0);
    const delay = anim.delayMs ?? 0;
    const elapsed = nowMs - anim.startedAtMs;
    if (elapsed < delay) return Math.max(0, Math.min(1, from));
    if (elapsed >= delay + anim.durationMs) return Math.max(0, Math.min(1, to));
    const raw = (elapsed - delay) / anim.durationMs;
    const progress =
      anim.easing === 'opening'
        ? easeInOutCubic(raw)
        : anim.easing === 'soloWin'
          ? evalSoloCurve(raw, SOLO_AUTO_FLAG_CURVE)
          : anim.easing === 'soft'
            ? easeInOutQuad(raw)
            : easeOutCubic(raw);
    return Math.max(0, Math.min(1, from + (to - from) * progress));
  }

  getCellAnim(idx: number, nowMs: number): SampledCellAnimation | null {
    if (!this.enabled) return null;
    const anim = this.cellAnims.get(idx);
    if (!anim) return null;
    const delay = anim.delayMs ?? 0;
    const elapsed = nowMs - anim.startedAtMs;
    const hasAlpha = anim.fromAlpha !== undefined && anim.toAlpha !== undefined;
    if (elapsed < 0) {
      return {
        type: anim.type,
        raw: 0,
        progress: 0,
        ...(hasAlpha ? { alpha: anim.fromAlpha! } : {}),
        waiting: true,
      };
    }
    if (elapsed >= delay + anim.durationMs) {
      this.cellAnims.delete(idx);
      return null;
    }
    if (elapsed < delay) {
      return {
        type: anim.type,
        raw: 0,
        progress: 0,
        ...(hasAlpha ? { alpha: anim.fromAlpha! } : {}),
        waiting: true,
      };
    }
    const raw = (elapsed - delay) / anim.durationMs;
    const progress =
      anim.easing === 'opening'
        ? easeInOutCubic(raw)
        : anim.easing === 'soloWin'
          ? evalSoloCurve(raw, SOLO_AUTO_FLAG_CURVE)
          : anim.easing === 'soft'
            ? easeInOutQuad(raw)
            : easeOutCubic(raw);
    return {
      type: anim.type,
      raw,
      progress,
      ...(hasAlpha
        ? {
            alpha: Math.max(
              0,
              Math.min(1, anim.fromAlpha! + (anim.toAlpha! - anim.fromAlpha!) * progress),
            ),
          }
        : {}),
    };
  }

  getBoardEffect(nowMs: number): BoardEffectSample {
    if (!this.enabled || this.mineEffectStartedAtMs === null) {
      return { shakeX: 0, shakeY: 0, flashAlpha: 0 };
    }
    const elapsed = nowMs - this.mineEffectStartedAtMs;
    if (elapsed < 0) {
      return { shakeX: 0, shakeY: 0, flashAlpha: 0 };
    }

    let shakeX = 0;
    let shakeY = 0;
    if (elapsed < this.mineShakeDurationMs) {
      const t = elapsed / this.mineShakeDurationMs;
      const damp = 1 - t;
      shakeX = Math.sin(elapsed * 0.14) * 3.5 * damp;
      shakeY = Math.cos(elapsed * 0.19) * 2.2 * damp;
    }

    let flashAlpha = 0;
    if (elapsed < this.mineFlashDurationMs) {
      const t = elapsed / this.mineFlashDurationMs;
      flashAlpha = 0.22 * (1 - t);
    }

    if (elapsed >= Math.max(this.mineShakeDurationMs, this.mineFlashDurationMs)) {
      this.mineEffectStartedAtMs = null;
    }

    return { shakeX, shakeY, flashAlpha };
  }

  getMineBlast(nowMs: number): MineBlastSample | null {
    if (!this.enabled || !this.mineBlast) return null;
    const elapsed = nowMs - this.mineBlast.startedAtMs;
    if (elapsed < 0 || elapsed >= this.mineBlast.durationMs) {
      this.mineBlast = null;
      return null;
    }
    const raw = elapsed / this.mineBlast.durationMs;
    return {
      cellIndex: this.mineBlast.cellIndex,
      raw,
      progress: easeOutCubic(raw),
    };
  }

  /** Cheap check so renderers can skip per-cell animation scans when nothing is queued. */
  hasCellAnims(): boolean {
    return this.enabled && this.cellAnims.size > 0;
  }

  hasActive(nowMs: number): boolean {
    if (!this.enabled) return false;
    this.prune(nowMs);
    return (
      this.cellAnims.size > 0 ||
      this.mineEffectStartedAtMs !== null ||
      this.mineBlast !== null ||
      this.startSnapStartedAtMs !== null ||
      this.roundFinish !== null ||
      this.longPressCue !== null
    );
  }
}
