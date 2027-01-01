import type { Point, PublicCellState } from '@minesweeper/protocol';
import {
  DARK_BG_DIGIT_COLORS,
  getContrastRatio,
  isLightColor,
  LIGHT_BG_DIGIT_COLORS,
  mixHex,
  parseHexColor,
  type ResolvedBoardPalette,
} from '../canvas/boardColors';
import type { BoardFinishOutcome } from '../canvas/boardAnimations';
import {
  normalizeHexColor,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import type { ResolvedWinterTheme } from './winterTypes';

let activeWinterBoardTheme: ResolvedWinterTheme | null = null;

export function setActiveWinterBoardTheme(theme: ResolvedWinterTheme | null): void {
  activeWinterBoardTheme = theme && theme.enabled ? theme : null;
}

export function getActiveWinterBoardTheme(): ResolvedWinterTheme | null {
  return activeWinterBoardTheme;
}

function rgbStr(hex: string): string {
  const rgb = parseHexColor(hex);
  return rgb ? `${rgb.r}, ${rgb.g}, ${rgb.b}` : '180, 225, 255';
}

function hash2d(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) ^ 0x5bd1e995;
  n = Math.imul(n ^ (n >>> 15), 2246822519);
  n = Math.imul(n ^ (n >>> 13), 3266489917);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function resolveWinterBoardPalette(
  _theme: UiTheme,
  numberColorMode: NumberColorMode,
  winter: ResolvedWinterTheme,
  boardColors?: BoardColors,
): ResolvedBoardPalette {
  const p = winter.palette;
  const customUnrev =
    !winter.hasPaletteOverride && boardColors ? normalizeHexColor(boardColors.unrevealed) : null;
  const customRev =
    !winter.hasPaletteOverride && boardColors ? normalizeHexColor(boardColors.revealed) : null;
  const hasCustomBoardColors = customUnrev !== null || customRev !== null;

  const unrevealed = customUnrev ?? p.boardUnrevealed;
  const revealed = customRev ?? p.boardRevealed;
  const isLightUnrevealed = isLightColor(unrevealed);
  const isLightRevealed = isLightColor(revealed);
  const contrastText = isLightRevealed ? '#0f172a' : '#f1f5f9';

  const digitColors: Record<number, string> = {};
  if (numberColorMode === 'monochrome') {
    for (let i = 1; i <= 8; i++) {
      digitColors[i] = contrastText;
    }
  } else if (customRev !== null) {
    const baseDigits = isLightRevealed ? LIGHT_BG_DIGIT_COLORS : DARK_BG_DIGIT_COLORS;
    for (let i = 1; i <= 8; i++) {
      const candidate = baseDigits[i]!;
      digitColors[i] = getContrastRatio(candidate, revealed) >= 3.2 ? candidate : contrastText;
    }
  } else {
    for (let i = 1; i <= 8; i++) {
      const candidate = p.digitColors[i] ?? contrastText;
      digitColors[i] = getContrastRatio(candidate, revealed) >= 3.2 ? candidate : contrastText;
    }
  }

  const classicHiddenBg = unrevealed;
  const classicHiddenHover = mixHex(unrevealed, isLightUnrevealed ? '#000000' : '#ffffff', 0.1);
  const classicBevelLight = mixHex(unrevealed, '#ffffff', isLightUnrevealed ? 0.36 : 0.18);
  const classicBevelDark = mixHex(unrevealed, '#000000', isLightUnrevealed ? 0.24 : 0.34);
  const classicChordBg = mixHex(unrevealed, '#000000', 0.22);
  const classicChordStroke = mixHex(unrevealed, isLightUnrevealed ? '#000000' : '#ffffff', 0.16);
  const classicRevealedBg = revealed;
  const classicRevealedStroke = mixHex(
    revealed,
    isLightRevealed ? '#000000' : '#ffffff',
    isLightRevealed ? 0.15 : 0.11,
  );
  const classicFlagPole = isLightUnrevealed ? '#111827' : '#f1f5f9';
  const classicFlagCloth =
    getContrastRatio(p.flagColor, unrevealed) >= 2.2
      ? p.flagColor
      : isLightUnrevealed
        ? '#c92a2a'
        : '#f87171';
  const classicLockedFlagBg = mixHex(classicHiddenBg, '#000000', isLightUnrevealed ? 0.14 : 0.26);
  const classicLockedFlagPole = mixHex(classicFlagPole, classicLockedFlagBg, 0.18);
  const classicLockedFlagCloth = mixHex(classicFlagCloth, '#000000', 0.22);
  const unrevealedMineColor = hasCustomBoardColors
    ? isLightUnrevealed
      ? '#1e293b'
      : '#dbe7f3'
    : p.mineColor;

  const cleanFlaggedBg = mixHex(unrevealed, isLightUnrevealed ? '#000000' : '#ffffff', 0.16);
  const cleanFlagIcon = isLightColor(cleanFlaggedBg) ? '#111827' : '#f4f8fc';
  const cleanLockedFlagBg = mixHex(
    cleanFlaggedBg,
    '#000000',
    isLightColor(cleanFlaggedBg) ? 0.16 : 0.3,
  );
  const cleanLockedFlagIcon = mixHex(cleanFlagIcon, cleanLockedFlagBg, 0.2);
  const cleanIslandFrame = isLightRevealed
    ? mixHex(revealed, '#000000', 0.38)
    : mixHex(revealed, '#000000', 0.45);
  const cleanEdgeTick = mixHex(cleanIslandFrame, isLightUnrevealed ? '#1e293b' : '#ffffff', 0.28);
  const cleanRevealedDivider = mixHex(
    revealed,
    isLightRevealed ? '#000000' : '#ffffff',
    isLightRevealed ? 0.12 : 0.1,
  );

  return {
    unrevealed,
    revealed,
    isLightUnrevealed,
    isLightRevealed,
    contrastText,
    digitColors,
    classicHiddenBg,
    classicHiddenHover,
    classicBevelLight,
    classicBevelDark,
    classicChordBg,
    classicChordStroke,
    classicRevealedBg,
    classicRevealedStroke,
    classicFlagPole,
    classicFlagCloth,
    classicLockedFlagBg,
    classicLockedFlagPole,
    classicLockedFlagCloth,
    classicLockedPadlockColor: classicFlagPole,
    unrevealedMineColor,
    cleanBoardBg: p.boardBg,
    cleanHiddenBg: unrevealed,
    cleanHiddenHover: classicHiddenHover,
    cleanChordBg: mixHex(unrevealed, '#000000', 0.18),
    cleanRevealedBg: revealed,
    cleanFlaggedBg,
    cleanFlagPole: cleanFlagIcon,
    cleanFlagIcon,
    cleanLockedFlagBg,
    cleanLockedFlagIcon,
    cleanLockedPadlockColor: cleanFlagIcon,
    cleanIslandFrame,
    cleanEdgeTick,
    cleanRevealedDivider,
  };
}

interface FxParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  spin: number;
  startedAtMs: number;
  durationMs: number;
  shape: 'shard' | 'puff' | 'star' | 'ring';
  colorRgb: string;
}

interface FxOverlay {
  kind:
    | 'frost_melt'
    | 'crystalline_pop'
    | 'aurora_flash'
    | 'clean_snap'
    | 'icicle_drop'
    | 'chime_pop'
    | 'snow_stamp'
    | 'minimal_snap'
    | 'ice_crack_spread'
    | 'frost_vignette_flash'
    | 'muted_freeze'
    | 'aurora_sweep'
    | 'icy_thaw_wave'
    | 'crystalline_ripple'
    | 'crisp_frost_frame';
  x: number;
  y: number;
  s: number;
  startedAtMs: number;
  durationMs: number;
  colorRgb: string;
  secondaryRgb: string;
}

const MAX_PARTICLES = 120;
const MAX_OVERLAYS = 48;

export class WinterBoardFxState {
  private lastBoardKey = '';
  private prevCells: PublicCellState[] = [];
  private particles: FxParticle[] = [];
  private overlays: FxOverlay[] = [];
  private shakeStartedAtMs = -1;
  private shakeDurationMs = 0;

  reset(): void {
    this.lastBoardKey = '';
    this.prevCells = [];
    this.particles = [];
    this.overlays = [];
    this.shakeStartedAtMs = -1;
    this.shakeDurationMs = 0;
  }

  hasActive(nowMs: number): boolean {
    this.prune(nowMs);
    if (this.shakeStartedAtMs >= 0 && nowMs - this.shakeStartedAtMs < this.shakeDurationMs) {
      return true;
    }
    return this.particles.length > 0 || this.overlays.length > 0;
  }

  getExtraShake(nowMs: number): { x: number; y: number } {
    if (this.shakeStartedAtMs < 0) return { x: 0, y: 0 };
    const elapsed = nowMs - this.shakeStartedAtMs;
    if (elapsed < 0 || elapsed >= this.shakeDurationMs) return { x: 0, y: 0 };
    const t = elapsed / this.shakeDurationMs;
    const damp = (1 - t) * (1 - t);
    return {
      x: Math.sin(elapsed * 0.085) * 6.5 * damp,
      y: Math.cos(elapsed * 0.072) * 3.8 * damp,
    };
  }

  private prune(nowMs: number): void {
    if (this.particles.length > 0) {
      this.particles = this.particles.filter((p) => nowMs - p.startedAtMs < p.durationMs);
    }
    if (this.overlays.length > 0) {
      this.overlays = this.overlays.filter((o) => nowMs - o.startedAtMs < o.durationMs);
    }
  }

  private pushParticle(p: FxParticle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  private pushOverlay(o: FxOverlay): void {
    if (this.overlays.length >= MAX_OVERLAYS) {
      this.overlays.shift();
    }
    this.overlays.push(o);
  }

  syncCells(
    boardKey: string,
    cells: readonly PublicCellState[],
    width: number,
    cellSize: number,
    nowMs: number,
    winter: ResolvedWinterTheme,
    animEnabled: boolean,
  ): void {
    if (boardKey !== this.lastBoardKey || this.prevCells.length !== cells.length) {
      this.lastBoardKey = boardKey;
      this.prevCells = cells.slice();
      return;
    }
    if (!animEnabled || winter.intensity.reducedMotion) {
      this.prevCells = cells.slice();
      return;
    }

    const revealedIndices: number[] = [];
    const flaggedIndices: number[] = [];
    const mineHitIndices: number[] = [];
    for (let i = 0; i < cells.length; i++) {
      const prev = this.prevCells[i];
      const next = cells[i]!;
      if (prev === next) continue;
      if (next === 'revealed' && prev === 'hidden') {
        revealedIndices.push(i);
      } else if ((next === 'flagged' || next === 'locked_flag') && prev === 'hidden') {
        flaggedIndices.push(i);
      } else if (next === 'mine_hit' && prev !== 'mine_hit') {
        mineHitIndices.push(i);
      }
    }
    this.prevCells = cells.slice();

    const snap = winter.intensity.animSnappiness;
    const revCap = Math.min(revealedIndices.length, 10);
    for (let k = 0; k < revCap; k++) {
      const idx = revealedIndices[k]!;
      this.spawnReveal(idx % width, Math.floor(idx / width), cellSize, nowMs, winter, snap, revealedIndices.length > 4);
    }
    const flagCap = Math.min(flaggedIndices.length, 6);
    for (let k = 0; k < flagCap; k++) {
      const idx = flaggedIndices[k]!;
      this.spawnFlag(idx % width, Math.floor(idx / width), cellSize, nowMs, winter, snap);
    }
    if (mineHitIndices.length > 0) {
      const idx = mineHitIndices[0]!;
      this.spawnFail(idx % width, Math.floor(idx / width), width, Math.ceil(cells.length / width), cellSize, nowMs, winter, snap);
    }
  }

  private spawnReveal(
    gx: number,
    gy: number,
    s: number,
    nowMs: number,
    winter: ResolvedWinterTheme,
    snap: number,
    isBurst: boolean,
  ): void {
    const cx = gx * s + s / 2;
    const cy = gy * s + s / 2;
    const prim = rgbStr(winter.palette.particlePrimary);
    const sec = rgbStr(winter.palette.particleSecondary);
    const durScale = 1 / Math.max(0.5, Math.min(2.0, snap));

    switch (winter.revealAnim) {
      case 'ice_shatter': {
        const count = isBurst ? 3 : 5;
        for (let i = 0; i < count; i++) {
          const ang = (Math.PI * 2 * i) / count + Math.random() * 0.6;
          const spd = 28 + Math.random() * 44;
          this.pushParticle({
            x: cx,
            y: cy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: 2.8 + Math.random() * 2.8,
            rot: Math.random() * Math.PI,
            spin: (Math.random() - 0.5) * 9,
            startedAtMs: nowMs,
            durationMs: 300 * durScale,
            shape: 'shard',
            colorRgb: i % 2 === 0 ? prim : sec,
          });
        }
        break;
      }
      case 'snow_puff': {
        const count = isBurst ? 3 : 5;
        for (let i = 0; i < count; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 12 + Math.random() * 26;
          this.pushParticle({
            x: cx + (Math.random() - 0.5) * s * 0.4,
            y: cy + (Math.random() - 0.5) * s * 0.4,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 10,
            size: 3 + Math.random() * 4,
            rot: 0,
            spin: 0,
            startedAtMs: nowMs,
            durationMs: 360 * durScale,
            shape: 'puff',
            colorRgb: prim,
          });
        }
        break;
      }
      case 'frost_melt':
      case 'crystalline_pop':
      case 'aurora_flash':
      case 'clean_snap': {
        this.pushOverlay({
          kind: winter.revealAnim,
          x: gx * s,
          y: gy * s,
          s,
          startedAtMs: nowMs,
          durationMs: (winter.revealAnim === 'clean_snap' ? 160 : 280) * durScale,
          colorRgb: prim,
          secondaryRgb: sec,
        });
        break;
      }
    }
  }

  private spawnFlag(
    gx: number,
    gy: number,
    s: number,
    nowMs: number,
    winter: ResolvedWinterTheme,
    snap: number,
  ): void {
    const cx = gx * s + s / 2;
    const cy = gy * s + s / 2;
    const prim = rgbStr(winter.palette.particlePrimary);
    const sec = rgbStr(winter.palette.flagColor);
    const durScale = 1 / Math.max(0.5, Math.min(2.0, snap));

    if (winter.flagAnim === 'frost_stake') {
      for (let i = 0; i < 4; i++) {
        const ang = (i < 2 ? Math.PI : 0) + (Math.random() - 0.5) * 0.9;
        this.pushParticle({
          x: cx,
          y: cy + s * 0.25,
          vx: Math.cos(ang) * (20 + Math.random() * 18),
          vy: -14 - Math.random() * 18,
          size: 2.2 + Math.random() * 2,
          rot: 0,
          spin: 0,
          startedAtMs: nowMs,
          durationMs: 280 * durScale,
          shape: 'puff',
          colorRgb: prim,
        });
      }
    } else {
      this.pushOverlay({
        kind: winter.flagAnim,
        x: gx * s,
        y: gy * s,
        s,
        startedAtMs: nowMs,
        durationMs: (winter.flagAnim === 'minimal_snap' ? 150 : 290) * durScale,
        colorRgb: prim,
        secondaryRgb: sec,
      });
    }
  }

  private spawnFail(
    gx: number,
    gy: number,
    width: number,
    height: number,
    s: number,
    nowMs: number,
    winter: ResolvedWinterTheme,
    snap: number,
  ): void {
    const cx = gx * s + s / 2;
    const cy = gy * s + s / 2;
    const prim = rgbStr(winter.palette.particlePrimary);
    const sec = rgbStr(winter.palette.danger);
    const durScale = 1 / Math.max(0.5, Math.min(2.0, snap));

    if (winter.failAnim === 'avalanche_shake') {
      this.shakeStartedAtMs = nowMs;
      this.shakeDurationMs = 460 * durScale;
      for (let i = 0; i < 18; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 40 + Math.random() * 90;
        this.pushParticle({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: 3 + Math.random() * 5,
          rot: 0,
          spin: 0,
          startedAtMs: nowMs,
          durationMs: 520 * durScale,
          shape: 'puff',
          colorRgb: prim,
        });
      }
    } else if (winter.failAnim === 'shatter_freeze') {
      for (let i = 0; i < 16; i++) {
        const ang = (Math.PI * 2 * i) / 16 + Math.random() * 0.2;
        const spd = 55 + Math.random() * 110;
        this.pushParticle({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: 3.5 + Math.random() * 4,
          rot: Math.random() * Math.PI,
          spin: (Math.random() - 0.5) * 10,
          startedAtMs: nowMs,
          durationMs: 540 * durScale,
          shape: 'shard',
          colorRgb: i % 3 === 0 ? sec : prim,
        });
      }
      this.pushOverlay({
        kind: 'frost_vignette_flash',
        x: 0,
        y: 0,
        s: Math.max(width, height) * s,
        startedAtMs: nowMs,
        durationMs: 420 * durScale,
        colorRgb: prim,
        secondaryRgb: sec,
      });
    } else {
      this.pushOverlay({
        kind: winter.failAnim,
        x: cx,
        y: cy,
        s,
        startedAtMs: nowMs,
        durationMs: 520 * durScale,
        colorRgb: prim,
        secondaryRgb: sec,
      });
    }
  }

  triggerFinish(
    outcome: BoardFinishOutcome,
    nowMs: number,
    winter: ResolvedWinterTheme,
    width: number,
    height: number,
    cellSize: number,
  ): void {
    const snap = winter.intensity.animSnappiness;
    const durScale = 1 / Math.max(0.5, Math.min(2.0, snap));
    const cssW = width * cellSize;
    const cssH = height * cellSize;
    const prim = rgbStr(winter.palette.accent);
    const sec = rgbStr(winter.palette.secondaryGlow);

    if (outcome === 'win') {
      if (winter.winAnim === 'sparkling_snowburst') {
        const count = winter.intensity.reducedMotion ? 10 : 28;
        for (let i = 0; i < count; i++) {
          const ang = (Math.PI * 2 * i) / count + Math.random() * 0.25;
          const spd = 45 + Math.random() * 145;
          this.pushParticle({
            x: cssW / 2,
            y: cssH / 2,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: 4 + Math.random() * 5,
            rot: Math.random() * Math.PI,
            spin: (Math.random() - 0.5) * 6,
            startedAtMs: nowMs,
            durationMs: 950 * durScale,
            shape: 'star',
            colorRgb: i % 2 === 0 ? prim : rgbStr(winter.palette.particlePrimary),
          });
        }
      } else {
        this.pushOverlay({
          kind: winter.winAnim,
          x: cssW / 2,
          y: cssH / 2,
          s: Math.max(cssW, cssH),
          startedAtMs: nowMs,
          durationMs: 1050 * durScale,
          colorRgb: prim,
          secondaryRgb: sec,
        });
      }
    } else if (outcome === 'loss') {
      this.spawnFail(
        Math.floor(width / 2),
        Math.floor(height / 2),
        width,
        height,
        cellSize,
        nowMs,
        winter,
        snap,
      );
    }
  }

  triggerManualEffect(
    kind: 'reveal' | 'chord' | 'flag' | 'win' | 'fail',
    gx: number,
    gy: number,
    width: number,
    height: number,
    cellSize: number,
    nowMs: number,
    winter: ResolvedWinterTheme,
  ): void {
    const snap = winter.intensity.animSnappiness;
    if (kind === 'reveal') {
      this.spawnReveal(gx, gy, cellSize, nowMs, winter, snap, false);
    } else if (kind === 'chord') {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (dx === 0 && dy === 0) continue;
          this.spawnReveal(nx, ny, cellSize, nowMs, winter, snap, true);
        }
      }
    } else if (kind === 'flag') {
      this.spawnFlag(gx, gy, cellSize, nowMs, winter, snap);
    } else if (kind === 'win') {
      this.triggerFinish('win', nowMs, winter, width, height, cellSize);
    } else if (kind === 'fail') {
      this.spawnFail(gx, gy, width, height, cellSize, nowMs, winter, snap);
    }
  }

  renderBoardPattern(
    ctx: CanvasRenderingContext2D,
    cells: readonly PublicCellState[],
    width: number,
    _height: number,
    palette: ResolvedBoardPalette,
    winter: ResolvedWinterTheme,
    s: number,
    cssW: number,
    cssH: number,
    visMinX: number,
    visMaxX: number,
    visMinY: number,
    visMaxY: number,
    activeHover: Point | null,
    nowMs: number,
  ): void {
    const pattern = winter.boardPattern;
    const isLightUnrev = palette.isLightUnrevealed;
    const hiRgb = isLightUnrev ? '255, 255, 255' : '240, 248, 255';
    const loRgb = isLightUnrev ? '15, 23, 42' : '0, 0, 0';
    const accentRgb = rgbStr(winter.palette.accent);
    const glowScale = Math.max(0.2, Math.min(1.5, winter.intensity.glowStrength));

    if (pattern !== 'crisp_flat_ice') {
      for (let y = visMinY; y <= visMaxY; y++) {
        for (let x = visMinX; x <= visMaxX; x++) {
          const state = cells[y * width + x] ?? 'hidden';
          if (state !== 'hidden') continue;
          const px = x * s;
          const py = y * s;

          switch (pattern) {
            case 'frosted_matte': {
              ctx.fillStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.12' : '0.035'})`;
              ctx.fillRect(px + 1, py + 1, s - 2, Math.max(2, s * 0.25));
              break;
            }
            case 'diagonal_ice_sheen': {
              ctx.save();
              ctx.beginPath();
              ctx.rect(px + 1, py + 1, s - 2, s - 2);
              ctx.clip();
              ctx.fillStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.18' : '0.08'})`;
              ctx.beginPath();
              ctx.moveTo(px - s * 0.1, py + s * 0.65);
              ctx.lineTo(px + s * 0.65, py - s * 0.1);
              ctx.lineTo(px + s * 0.92, py - s * 0.1);
              ctx.lineTo(px - s * 0.1, py + s * 0.92);
              ctx.closePath();
              ctx.fill();
              ctx.restore();
              break;
            }
            case 'crystalline_noise': {
              const h1 = hash2d(x * 3, y * 5);
              const h2 = hash2d(x * 7 + 1, y * 11 + 3);
              ctx.fillStyle = `rgba(${hiRgb}, ${((0.035 + h1 * 0.055) * (isLightUnrev ? 2.2 : 1)).toFixed(3)})`;
              ctx.fillRect(px + 2 + h1 * (s - 6), py + 2 + h2 * (s - 6), 2, 2);
              ctx.fillRect(px + 2 + h2 * (s - 6), py + 2 + (1 - h1) * (s - 6), 1.5, 1.5);
              break;
            }
            case 'etched_slate': {
              ctx.fillStyle = `rgba(${loRgb}, 0.12)`;
              ctx.fillRect(px + 2, py + s * 0.32, s - 4, 1);
              ctx.fillRect(px + 4, py + s * 0.68, s - 8, 1);
              break;
            }
            case 'icy_checkerboard': {
              if ((x + y) % 2 === 0) {
                ctx.fillStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.16' : '0.055'})`;
                ctx.fillRect(px, py, s, s);
              }
              break;
            }
            case 'snow_dusted_bevel': {
              ctx.fillStyle = `rgba(255, 255, 255, ${isLightUnrev ? '0.58' : '0.24'})`;
              ctx.fillRect(px + 1, py + 1, s - 2, Math.max(2, s * 0.13));
              if (hash2d(x, y) > 0.45) {
                ctx.fillRect(px + s * 0.18, py + 1 + s * 0.1, s * 0.34, Math.max(1.5, s * 0.08));
              }
              break;
            }
            case 'frozen_cracks': {
              if (hash2d(x, y) > 0.56) {
                const startX = px + s * (0.15 + hash2d(x + 2, y) * 0.35);
                const startY = py + s * 0.12;
                ctx.strokeStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.32' : '0.16'})`;
                ctx.lineWidth = 0.9;
                ctx.beginPath();
                ctx.moveTo(startX, startY);
                ctx.lineTo(startX + s * 0.18, startY + s * 0.3);
                ctx.lineTo(startX + s * 0.06, startY + s * 0.62);
                ctx.lineTo(startX + s * 0.32, startY + s * 0.78);
                ctx.stroke();
              }
              break;
            }
            case 'glassmorphic_grid': {
              ctx.fillStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.26' : '0.11'})`;
              ctx.fillRect(px + 2, py + 2, s - 4, 2);
              ctx.fillRect(px + 2, py + 2, 2, s - 4);
              ctx.strokeStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.22' : '0.09'})`;
              ctx.lineWidth = 1;
              ctx.strokeRect(px + 1.5, py + 1.5, s - 3, s - 3);
              break;
            }
            case 'honeycomb_frost': {
              const cx = px + s / 2;
              const cy = py + s / 2;
              const r = s * 0.28;
              ctx.strokeStyle = `rgba(${hiRgb}, ${isLightUnrev ? '0.22' : '0.09'})`;
              ctx.lineWidth = 0.9;
              ctx.beginPath();
              for (let k = 0; k < 6; k++) {
                const ang = (Math.PI / 3) * k + Math.PI / 6;
                const vx = cx + Math.cos(ang) * r;
                const vy = cy + Math.sin(ang) * r;
                if (k === 0) ctx.moveTo(vx, vy);
                else ctx.lineTo(vx, vy);
              }
              ctx.closePath();
              ctx.stroke();
              break;
            }
            case 'blueprint_grid': {
              ctx.strokeStyle = `rgba(${accentRgb}, 0.22)`;
              ctx.lineWidth = 0.8;
              const c = 4;
              ctx.beginPath();
              ctx.moveTo(px + 1, py + c);
              ctx.lineTo(px + 1, py + 1);
              ctx.lineTo(px + c, py + 1);
              ctx.moveTo(px + s - c, py + s - 1);
              ctx.lineTo(px + s - 1, py + s - 1);
              ctx.lineTo(px + s - 1, py + s - c);
              ctx.stroke();
              break;
            }
            case 'micro_sparkle_hover': {
              if (hash2d(x + 9, y + 3) > 0.72) {
                const twinkle = winter.intensity.reducedMotion
                  ? 0.5
                  : 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(nowMs * 0.0025 + x * 1.7 + y * 2.3));
                ctx.fillStyle = `rgba(${hiRgb}, ${(0.22 * twinkle).toFixed(3)})`;
                const sx = px + s * 0.74;
                const sy = py + s * 0.28;
                ctx.fillRect(sx - 2, sy - 0.5, 4, 1);
                ctx.fillRect(sx - 0.5, sy - 2, 1, 4);
              }
              break;
            }
            case 'aurora_border_pulse':
              break;
          }
        }
      }
    }

    if (pattern === 'aurora_border_pulse') {
      const pulse = winter.intensity.reducedMotion ? 0.55 : 0.4 + 0.35 * Math.sin(nowMs * 0.0022);
      const secRgb = rgbStr(winter.palette.secondaryGlow);
      ctx.strokeStyle = `rgba(${accentRgb}, ${(pulse * 0.65 * glowScale).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, cssW - 2, cssH - 2);
      ctx.strokeStyle = `rgba(${secRgb}, ${(pulse * 0.35 * glowScale).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(3, 3, cssW - 6, cssH - 6);
    }

    if (activeHover && winter.hoverGlow) {
      const hx = activeHover.x * s;
      const hy = activeHover.y * s;
      ctx.strokeStyle = `rgba(${accentRgb}, ${Math.min(0.9, 0.55 * glowScale).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(hx + 1, hy + 1, s - 2, s - 2);
      if (pattern === 'micro_sparkle_hover') {
        ctx.fillStyle = `rgba(${hiRgb}, 0.85)`;
        ctx.fillRect(hx + s - 7, hy + 4, 5, 1.2);
        ctx.fillRect(hx + s - 5.2, hy + 2, 1.2, 5);
      }
    }
  }

  renderEffects(
    ctx: CanvasRenderingContext2D,
    winter: ResolvedWinterTheme,
    cssW: number,
    cssH: number,
    nowMs: number,
  ): void {
    this.prune(nowMs);
    const glowMul = Math.max(0.25, Math.min(1.5, winter.intensity.glowStrength));

    for (const o of this.overlays) {
      const raw = Math.max(0, Math.min(1, (nowMs - o.startedAtMs) / o.durationMs));
      const inv = 1 - raw;

      switch (o.kind) {
        case 'frost_melt':
          ctx.fillStyle = `rgba(${o.colorRgb}, ${(0.28 * inv * glowMul).toFixed(3)})`;
          ctx.fillRect(o.x, o.y, o.s, o.s);
          break;
        case 'crystalline_pop': {
          const cx = o.x + o.s / 2;
          const cy = o.y + o.s / 2;
          const r = o.s * (0.28 + raw * 0.45);
          ctx.strokeStyle = `rgba(${o.secondaryRgb}, ${(0.72 * inv * glowMul).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r, cy);
          ctx.lineTo(cx, cy + r);
          ctx.lineTo(cx - r, cy);
          ctx.closePath();
          ctx.stroke();
          break;
        }
        case 'aurora_flash':
          ctx.fillStyle = `rgba(${o.secondaryRgb}, ${(0.24 * inv * glowMul).toFixed(3)})`;
          ctx.fillRect(o.x, o.y, o.s, o.s);
          break;
        case 'clean_snap':
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.55 * inv).toFixed(3)})`;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(o.x + 1, o.y + 1, o.s - 2, o.s - 2);
          break;
        case 'icicle_drop': {
          const cx = o.x + o.s / 2;
          const yOff = -o.s * 0.55 * inv;
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.78 * inv).toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx, o.y + yOff);
          ctx.lineTo(cx, o.y + o.s * 0.65 + yOff * 0.4);
          ctx.stroke();
          break;
        }
        case 'chime_pop': {
          const cx = o.x + o.s / 2;
          const cy = o.y + o.s / 2;
          ctx.strokeStyle = `rgba(${o.secondaryRgb}, ${(0.75 * inv * glowMul).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(cx, cy, o.s * (0.2 + raw * 0.4), 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case 'snow_stamp': {
          const pad = raw * 4;
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.7 * inv).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(o.x - pad, o.y - pad, o.s + pad * 2, o.s + pad * 2);
          break;
        }
        case 'minimal_snap':
          ctx.strokeStyle = `rgba(${o.secondaryRgb}, ${(0.6 * inv).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.strokeRect(o.x + 1, o.y + 1, o.s - 2, o.s - 2);
          break;
        case 'ice_crack_spread': {
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.82 * inv).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          const reach = o.s * (0.6 + raw * 2.8);
          for (let k = 0; k < 6; k++) {
            const ang = (Math.PI * 2 * k) / 6 + 0.2;
            const mx = o.x + Math.cos(ang) * reach * 0.52;
            const my = o.y + Math.sin(ang) * reach * 0.52;
            const ex = o.x + Math.cos(ang + (k % 2 === 0 ? 0.18 : -0.18)) * reach;
            const ey = o.y + Math.sin(ang + (k % 2 === 0 ? 0.18 : -0.18)) * reach;
            ctx.beginPath();
            ctx.moveTo(o.x, o.y);
            ctx.lineTo(mx, my);
            ctx.lineTo(ex, ey);
            ctx.stroke();
          }
          break;
        }
        case 'frost_vignette_flash':
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.65 * inv * glowMul).toFixed(3)})`;
          ctx.lineWidth = Math.max(8, Math.min(22, cssW * 0.04));
          ctx.strokeRect(0, 0, cssW, cssH);
          break;
        case 'muted_freeze':
          ctx.fillStyle = `rgba(${o.secondaryRgb}, ${(0.14 * inv).toFixed(3)})`;
          ctx.fillRect(0, 0, cssW, cssH);
          break;
        case 'aurora_sweep': {
          const bandX = -cssW * 0.4 + raw * cssW * 1.8;
          const grad = ctx.createLinearGradient(bandX - 60, 0, bandX + 60, cssH * 0.4);
          grad.addColorStop(0, `rgba(${o.colorRgb}, 0)`);
          grad.addColorStop(0.5, `rgba(${o.colorRgb}, ${(0.28 * inv * glowMul).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${o.secondaryRgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, cssW, cssH);
          break;
        }
        case 'icy_thaw_wave': {
          const rad = o.s * raw * 1.1;
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.55 * inv * glowMul).toFixed(3)})`;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(o.x, o.y, rad, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case 'crystalline_ripple': {
          for (let rIdx = 0; rIdx < 2; rIdx++) {
            const p = Math.max(0, raw - rIdx * 0.2);
            if (p <= 0) continue;
            const r = o.s * p * 0.85;
            ctx.strokeStyle = `rgba(${rIdx === 0 ? o.colorRgb : o.secondaryRgb}, ${(0.65 * (1 - p) * glowMul).toFixed(3)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(o.x, o.y - r);
            ctx.lineTo(o.x + r, o.y);
            ctx.lineTo(o.x, o.y + r);
            ctx.lineTo(o.x - r, o.y);
            ctx.closePath();
            ctx.stroke();
          }
          break;
        }
        case 'crisp_frost_frame':
          ctx.strokeStyle = `rgba(${o.colorRgb}, ${(0.82 * inv).toFixed(3)})`;
          ctx.lineWidth = 2.5;
          ctx.strokeRect(2, 2, cssW - 4, cssH - 4);
          break;
      }
    }

    for (const p of this.particles) {
      const raw = Math.max(0, Math.min(1, (nowMs - p.startedAtMs) / p.durationMs));
      const inv = 1 - raw;
      const t = (nowMs - p.startedAtMs) / 1000;
      const x = p.x + p.vx * t;
      const y = p.y + p.vy * t + 18 * t * t;
      const alpha = Math.max(0, inv * 0.85 * Math.min(1.2, glowMul));

      if (p.shape === 'puff') {
        ctx.fillStyle = `rgba(${p.colorRgb}, ${(alpha * 0.65).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, p.size * (0.8 + raw * 0.6), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'shard') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot + p.spin * t);
        ctx.fillStyle = `rgba(${p.colorRgb}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.7, p.size * 0.7);
        ctx.lineTo(-p.size * 0.6, p.size * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p.shape === 'star') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot + p.spin * t);
        ctx.strokeStyle = `rgba(${p.colorRgb}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const ang = (Math.PI * k) / 3;
          ctx.moveTo(-Math.cos(ang) * p.size, -Math.sin(ang) * p.size);
          ctx.lineTo(Math.cos(ang) * p.size, Math.sin(ang) * p.size);
        }
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}
