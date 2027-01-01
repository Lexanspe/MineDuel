import { parseHexColor } from '../canvas/boardColors';
import type { ResolvedWinterTheme, WinterSnowEffectId } from './winterTypes';

interface SnowParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  depth: number;
  phase: number;
  spin: number;
  rot: number;
  isSecondary: boolean;
  twinkleRate: number;
  edgeSide: -1 | 1;
}

function rgbTuple(hex: string): string {
  const rgb = parseHexColor(hex);
  return rgb ? `${rgb.r}, ${rgb.g}, ${rgb.b}` : '235, 245, 255';
}

function baseParticleCount(effect: WinterSnowEffectId): number {
  switch (effect) {
    case 'none':
      return 0;
    case 'gentle_flurries':
    case 'card_snow_caps':
      return 58;
    case 'diagonal_blizzard':
      return 120;
    case 'wind_gusts':
      return 96;
    case 'bokeh_flakes':
      return 28;
    case 'rising_frost_motes':
      return 48;
    case 'crystalline_stars':
      return 44;
    case 'edge_frost_only':
      return 34;
    case 'drifting_mist':
      return 14;
    case 'cursor_wind_push':
      return 74;
    case 'diamond_dust':
      return 88;
  }
}

export class WinterSnowCanvasController {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private rafId: number | null = null;
  private lastTickMs = 0;
  private elapsedSec = 0;
  private width = 1;
  private height = 1;
  private particles: SnowParticle[] = [];
  private activeTheme: ResolvedWinterTheme | null = null;
  private primaryRgb = '235, 245, 255';
  private secondaryRgb = '120, 200, 255';
  private inGameplay = false;
  private hiddenPaused = false;
  private pointerActive = false;
  private pointerX = -9999;
  private pointerY = -9999;
  private pointerListenersAttached = false;
  private resizeListenerAttached = false;
  private visibilityListenerAttached = false;

  private readonly onResize = (): void => {
    this.resizeCanvas();
  };

  private readonly onVisibilityChange = (): void => {
    this.hiddenPaused = typeof document !== 'undefined' && Boolean(document.hidden);
    if (this.hiddenPaused) {
      this.stopLoop();
    } else if (this.shouldRun()) {
      this.startLoop();
    }
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    this.pointerActive = true;
    this.pointerX = ev.clientX;
    this.pointerY = ev.clientY;
  };

  private readonly onTouchMove = (ev: TouchEvent): void => {
    const touch = ev.touches[0];
    if (!touch) return;
    this.pointerActive = true;
    this.pointerX = touch.clientX;
    this.pointerY = touch.clientY;
  };

  private readonly onPointerLeave = (): void => {
    this.pointerActive = false;
    this.pointerX = -9999;
    this.pointerY = -9999;
  };

  attach(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas && this.ctx) return;
    this.canvas = canvas;
    try {
      this.ctx = canvas.getContext('2d');
    } catch {
      this.ctx = null;
    }
    this.attachCoreListeners();
    this.resizeCanvas();
  }

  private attachCoreListeners(): void {
    if (typeof window !== 'undefined' && !this.resizeListenerAttached) {
      window.addEventListener('resize', this.onResize, { passive: true });
      this.resizeListenerAttached = true;
    }
    if (typeof document !== 'undefined' && !this.visibilityListenerAttached) {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      this.visibilityListenerAttached = true;
      this.hiddenPaused = Boolean(document.hidden);
    }
  }

  private syncPointerListeners(enabled: boolean): void {
    if (typeof window === 'undefined') return;
    if (enabled && !this.pointerListenersAttached) {
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
      window.addEventListener('touchmove', this.onTouchMove, { passive: true });
      window.addEventListener('pointerleave', this.onPointerLeave, { passive: true });
      this.pointerListenersAttached = true;
    } else if (!enabled && this.pointerListenersAttached) {
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('touchmove', this.onTouchMove);
      window.removeEventListener('pointerleave', this.onPointerLeave);
      this.pointerListenersAttached = false;
      this.onPointerLeave();
    }
  }

  private shouldRun(): boolean {
    if (!this.canvas || !this.ctx || !this.activeTheme || !this.activeTheme.enabled) return false;
    if (this.activeTheme.snowEffect === 'none') return false;
    if (this.activeTheme.intensity.snowDensity <= 0.01) return false;
    if (this.hiddenPaused) return false;
    return true;
  }

  private resizeCanvas(): void {
    if (!this.canvas || !this.ctx || typeof window === 'undefined') return;
    const w = Math.max(1, window.innerWidth || 1280);
    const h = Math.max(1, window.innerHeight || 720);
    const reduced = Boolean(this.activeTheme?.intensity.reducedMotion);
    const dpr = Math.min(window.devicePixelRatio || 1, reduced ? 1 : 2);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setInGameplay(inGameplay: boolean): void {
    this.inGameplay = inGameplay;
  }

  apply(theme: ResolvedWinterTheme | null): void {
    const prevEffect = this.activeTheme?.snowEffect ?? 'none';
    const prevDensity = this.activeTheme?.intensity.snowDensity ?? -1;
    const prevReduced = this.activeTheme?.intensity.reducedMotion ?? false;
    this.activeTheme = theme;

    if (!theme || !theme.enabled || theme.snowEffect === 'none' || theme.intensity.snowDensity <= 0.01) {
      this.syncPointerListeners(false);
      this.stopLoop();
      this.particles = [];
      this.clearCanvas();
      return;
    }

    this.primaryRgb = rgbTuple(theme.palette.particlePrimary);
    this.secondaryRgb = rgbTuple(theme.palette.particleSecondary);
    this.syncPointerListeners(theme.snowEffect === 'cursor_wind_push');
    if (prevReduced !== theme.intensity.reducedMotion) {
      this.resizeCanvas();
    }

    const base = baseParticleCount(theme.snowEffect);
    const reducedMul = theme.intensity.reducedMotion ? 0.5 : 1;
    const targetCount = Math.max(
      theme.snowEffect === 'drifting_mist' ? 4 : 8,
      Math.round(base * theme.intensity.snowDensity * reducedMul),
    );
    if (
      prevEffect !== theme.snowEffect ||
      Math.abs(prevDensity - theme.intensity.snowDensity) > 0.02 ||
      prevReduced !== theme.intensity.reducedMotion ||
      this.particles.length !== targetCount
    ) {
      this.seedParticles(theme.snowEffect, targetCount);
    }

    if (this.shouldRun()) {
      this.startLoop();
    } else {
      this.stopLoop();
      this.clearCanvas();
    }
  }

  private seedParticles(effect: WinterSnowEffectId, count: number): void {
    const list: SnowParticle[] = [];
    for (let i = 0; i < count; i++) {
      list.push(this.createParticle(effect, i, count, true));
    }
    this.particles = list;
  }

  private createParticle(
    effect: WinterSnowEffectId,
    index: number,
    total: number,
    randomY: boolean,
  ): SnowParticle {
    const depth = 0.35 + Math.random() * 0.85;
    const edgeSide: -1 | 1 = index % 2 === 0 ? -1 : 1;
    let x = Math.random() * this.width;
    if (effect === 'edge_frost_only') {
      const margin = Math.max(48, Math.min(180, this.width * 0.14));
      x = edgeSide === -1 ? Math.random() * margin : this.width - Math.random() * margin;
    }
    const y = randomY
      ? Math.random() * this.height
      : effect === 'rising_frost_motes'
        ? this.height + 16
        : -16 - Math.random() * 40;

    let size = 1.4 + depth * 2.2;
    let vx = (Math.random() - 0.5) * 14 * depth;
    let vy = (24 + Math.random() * 28) * depth;
    let alpha = 0.25 + depth * 0.45;
    let isSecondary = Math.random() < 0.22;

    if (effect === 'diagonal_blizzard') {
      vx = 135 + Math.random() * 140 * depth;
      vy = 85 + Math.random() * 110 * depth;
      size = 1.5 + depth * 2.8;
      alpha = 0.32 + depth * 0.45;
    } else if (effect === 'wind_gusts') {
      vx = 35 + Math.random() * 40 * depth;
      vy = 32 + Math.random() * 34 * depth;
    } else if (effect === 'bokeh_flakes') {
      size = 10 + Math.random() * 22 * depth;
      alpha = 0.05 + Math.random() * 0.09;
      vy = (12 + Math.random() * 16) * depth;
      vx = (Math.random() - 0.5) * 10;
    } else if (effect === 'rising_frost_motes') {
      size = 1.2 + depth * 2.1;
      vy = -(14 + Math.random() * 20) * depth;
      vx = (Math.random() - 0.5) * 12;
      alpha = 0.2 + depth * 0.48;
      isSecondary = Math.random() < 0.45;
    } else if (effect === 'crystalline_stars') {
      size = 4 + Math.random() * 5.5 * depth;
      vy = (18 + Math.random() * 22) * depth;
      vx = (Math.random() - 0.5) * 10;
      alpha = 0.3 + depth * 0.45;
    } else if (effect === 'drifting_mist') {
      size = 150 + Math.random() * 220;
      vx = (12 + Math.random() * 14) * (index % 2 === 0 ? 1 : -1);
      vy = (Math.random() - 0.5) * 3;
      alpha = 0.045 + (index / Math.max(1, total)) * 0.035;
    } else if (effect === 'diamond_dust') {
      size = 0.9 + Math.random() * 1.9;
      vy = (6 + Math.random() * 12) * depth;
      vx = (Math.random() - 0.5) * 10;
      alpha = 0.18 + Math.random() * 0.5;
      isSecondary = Math.random() < 0.38;
    }

    return {
      x,
      y: effect === 'drifting_mist' ? this.height * (0.68 + Math.random() * 0.34) : y,
      vx,
      vy,
      size,
      alpha,
      depth,
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 1.2,
      rot: Math.random() * Math.PI,
      isSecondary,
      twinkleRate: 1.5 + Math.random() * 2.8,
      edgeSide,
    };
  }

  private clearCanvas(): void {
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  private startLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== 'function') return;
    this.lastTickMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (nowMs: number) => {
      if (!this.shouldRun()) {
        this.rafId = null;
        return;
      }
      const rawDt = (nowMs - this.lastTickMs) / 1000;
      this.lastTickMs = nowMs;
      const dt = Math.max(0.001, Math.min(0.05, rawDt));
      this.stepAndDraw(dt);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private stepAndDraw(dt: number): void {
    const ctx = this.ctx;
    const theme = this.activeTheme;
    if (!ctx || !theme) return;
    const effect = theme.snowEffect;
    const speedMul = theme.intensity.snowSpeed * (theme.intensity.reducedMotion ? 0.55 : 1);
    const glowMul = Math.max(0.25, Math.min(1.5, theme.intensity.glowStrength));
    const gameplayMul = this.inGameplay ? 0.42 : 1;

    this.elapsedSec += dt * speedMul;
    ctx.clearRect(0, 0, this.width, this.height);

    const gust =
      effect === 'wind_gusts'
        ? Math.sin(this.elapsedSec * 0.65) * 90 + Math.sin(this.elapsedSec * 1.9) * 35
        : 0;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i]!;
      const sway = Math.sin(this.elapsedSec * (0.9 + p.depth * 0.5) + p.phase) * (effect === 'diagonal_blizzard' ? 12 : 16);

      if (effect === 'cursor_wind_push' && this.pointerActive) {
        const dx = p.x - this.pointerX;
        const dy = p.y - this.pointerY;
        const distSq = dx * dx + dy * dy;
        const radius = 135;
        if (distSq > 1 && distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          const force = (1 - dist / radius) * 240 * dt;
          p.x += (dx / dist) * force;
          p.y += (dy / dist) * force * 0.6;
        }
      }

      p.x += (p.vx + sway + gust * p.depth) * dt * speedMul;
      p.y += p.vy * dt * speedMul;
      p.rot += p.spin * dt * speedMul;

      if (effect === 'edge_frost_only') {
        const margin = Math.max(48, Math.min(180, this.width * 0.14));
        if (p.edgeSide === -1 && p.x > margin) p.x = Math.random() * 14;
        if (p.edgeSide === -1 && p.x < -12) p.x = margin - 4;
        if (p.edgeSide === 1 && p.x < this.width - margin) p.x = this.width - Math.random() * 14;
        if (p.edgeSide === 1 && p.x > this.width + 12) p.x = this.width - margin + 4;
      } else if (effect === 'drifting_mist') {
        if (p.x > this.width + p.size) p.x = -p.size;
        if (p.x < -p.size) p.x = this.width + p.size;
      } else {
        if (p.x > this.width + 24) p.x = -20;
        if (p.x < -24) p.x = this.width + 20;
      }

      if (effect === 'rising_frost_motes') {
        if (p.y < -20) {
          p.y = this.height + 16;
          p.x = Math.random() * this.width;
        }
      } else if (effect !== 'drifting_mist' && p.y > this.height + 24) {
        p.y = -18;
        if (effect === 'edge_frost_only') {
          const margin = Math.max(48, Math.min(180, this.width * 0.14));
          p.x = p.edgeSide === -1 ? Math.random() * margin : this.width - Math.random() * margin;
        } else {
          p.x = Math.random() * this.width;
        }
      }

      const rgb = p.isSecondary ? this.secondaryRgb : this.primaryRgb;
      let alpha = p.alpha * gameplayMul * (0.65 + 0.35 * glowMul);
      if (effect === 'diamond_dust') {
        alpha *= 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this.elapsedSec * p.twinkleRate + p.phase));
      }
      if (alpha <= 0.006) continue;

      if (effect === 'diagonal_blizzard') {
        ctx.strokeStyle = `rgba(${rgb}, ${Math.min(0.85, alpha).toFixed(3)})`;
        ctx.lineWidth = Math.max(1, p.size * 0.55);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.size * 3.8, p.y - p.size * 2.4);
        ctx.stroke();
      } else if (effect === 'crystalline_stars') {
        this.drawCrystalStar(ctx, p.x, p.y, p.size, p.rot, rgb, Math.min(0.85, alpha));
      } else if (effect === 'drifting_mist') {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
        g.addColorStop(0, `rgba(${rgb}, ${Math.min(0.14, alpha).toFixed(3)})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (effect === 'bokeh_flakes') {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
        g.addColorStop(0, `rgba(${rgb}, ${Math.min(0.24, alpha).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${rgb}, ${(Math.min(0.24, alpha) * 0.45).toFixed(3)})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (effect === 'diamond_dust') {
        ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.95, alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - p.size * 1.4);
        ctx.lineTo(p.x + p.size * 1.1, p.y);
        ctx.lineTo(p.x, p.y + p.size * 1.4);
        ctx.lineTo(p.x - p.size * 1.1, p.y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.85, alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawCrystalStar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    rot: number,
    rgb: string,
    alpha: number,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(0.8, r * 0.14);
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const ang = (k * Math.PI) / 3;
      const dx = Math.cos(ang) * r;
      const dy = Math.sin(ang) * r;
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
    }
    ctx.stroke();
    ctx.restore();
  }

  destroy(): void {
    this.stopLoop();
    this.syncPointerListeners(false);
    if (typeof window !== 'undefined' && this.resizeListenerAttached) {
      window.removeEventListener('resize', this.onResize);
      this.resizeListenerAttached = false;
    }
    if (typeof document !== 'undefined' && this.visibilityListenerAttached) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.visibilityListenerAttached = false;
    }
    this.particles = [];
    this.clearCanvas();
    this.canvas = null;
    this.ctx = null;
    this.activeTheme = null;
  }
}
