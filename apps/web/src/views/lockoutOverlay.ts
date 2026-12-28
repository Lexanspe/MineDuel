import { getContrastRatio, isLightColor, mixHex } from '../canvas/boardColors';
import { normalizeHexColor } from '../settings/preferences';

export const LOCKOUT_FLOAT_ENTER_START_MS = 7000;
export const LOCKOUT_FLOAT_ENTER_END_MS = 5000;
export const LOCKOUT_FLOAT_MAX_OFFSET_EM = 0.65;
export const LOCKOUT_EXIT_DURATION_MS = 210;

export interface LockoutCountdownState {
  readonly phase: 'integer' | 'sliding' | 'decimal';
  readonly intText: string;
  readonly fracText: string;
  readonly fullText: string;
  readonly rawProgress: number;
  readonly easedProgress: number;
  readonly fracOpacity: number;
  readonly fracOffsetEm: number;
  readonly fracWidthFactor: number;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function computeLockoutCountdownState(remainingMs: number): LockoutCountdownState {
  const clamped = Math.max(0, Number.isFinite(remainingMs) ? remainingMs : 0);

  if (clamped > LOCKOUT_FLOAT_ENTER_START_MS) {
    const intText = String(Math.floor(clamped / 1000));
    return {
      phase: 'integer',
      intText,
      fracText: '',
      fullText: intText,
      rawProgress: 0,
      easedProgress: 0,
      fracOpacity: 0,
      fracOffsetEm: LOCKOUT_FLOAT_MAX_OFFSET_EM,
      fracWidthFactor: 0,
    };
  }

  const totalCenti = Math.floor(clamped / 10);
  const intText = String(Math.floor(totalCenti / 100));
  const fracText = `.${String(totalCenti % 100).padStart(2, '0')}`;

  if (clamped > LOCKOUT_FLOAT_ENTER_END_MS) {
    const span = LOCKOUT_FLOAT_ENTER_START_MS - LOCKOUT_FLOAT_ENTER_END_MS;
    const rawProgress = Math.max(0, Math.min(1, (LOCKOUT_FLOAT_ENTER_START_MS - clamped) / span));
    const easedProgress = easeInOutCubic(rawProgress);
    return {
      phase: 'sliding',
      intText,
      fracText,
      fullText: `${intText}${fracText}`,
      rawProgress,
      easedProgress,
      fracOpacity: easedProgress,
      fracOffsetEm: (1 - easedProgress) * LOCKOUT_FLOAT_MAX_OFFSET_EM,
      fracWidthFactor: easedProgress,
    };
  }

  return {
    phase: 'decimal',
    intText,
    fracText,
    fullText: `${intText}${fracText}`,
    rawProgress: 1,
    easedProgress: 1,
    fracOpacity: 1,
    fracOffsetEm: 0,
    fracWidthFactor: 1,
  };
}

export function resolveLockoutCountdownColor(
  revealedHex: string,
  accentHex: string | null,
): { color: string; isLightBoard: boolean } {
  const isLightBoard = isLightColor(revealedHex);
  const accent = normalizeHexColor(accentHex) ?? '#81b64c';
  const targetInk = isLightBoard ? '#141413' : '#f4f5f7';
  const steps = isLightBoard ? [0.35, 0.62, 0.84, 1] : [0.28, 0.55, 0.78, 1];

  for (const t of steps) {
    const candidate = mixHex(accent, targetInk, t);
    if (getContrastRatio(candidate, revealedHex) >= 4.5) {
      return { color: candidate, isLightBoard };
    }
  }
  return { color: targetInk, isLightBoard };
}

export function readActiveAccentHex(): string | null {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return null;
  }
  const value = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return value || null;
}

export function renderLockoutOverlayHtml(prefix: 'match' | 'solo'): string {
  return `<div class="board-lockout-overlay is-hidden" id="${prefix}-lockout-overlay" aria-hidden="true">
            <div class="board-lockout-countdown mono" id="${prefix}-lockout-countdown">
              <span class="lockout-int" data-lockout-int></span><span class="lockout-frac" data-lockout-frac><span class="lockout-frac-inner" data-lockout-frac-inner></span></span>
            </div>
          </div>`;
}

export interface LockoutOverlayUpdateOptions {
  readonly locked: boolean;
  readonly remainingMs: number;
  readonly revealedBoardHex: string;
  readonly accentHex?: string | null;
  readonly animationsEnabled: boolean;
}

export class LockoutOverlayController {
  private phase: 'hidden' | 'active' | 'exiting' = 'hidden';
  private exitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastIntText = '';
  private lastFracText = '';
  private lastColor = '';

  update(overlayEl: HTMLElement | null, opts: LockoutOverlayUpdateOptions): void {
    if (!overlayEl) return;
    const countdownEl = overlayEl.querySelector('.board-lockout-countdown') as HTMLElement | null;
    const intEl = overlayEl.querySelector('[data-lockout-int]') as HTMLElement | null;
    const fracWrapEl = overlayEl.querySelector('[data-lockout-frac]') as HTMLElement | null;
    const fracInnerEl = overlayEl.querySelector('[data-lockout-frac-inner]') as HTMLElement | null;

    if (opts.locked) {
      if (this.exitTimer !== null) {
        clearTimeout(this.exitTimer);
        this.exitTimer = null;
      }

      const resolved = resolveLockoutCountdownColor(
        opts.revealedBoardHex,
        opts.accentHex !== undefined ? opts.accentHex : readActiveAccentHex(),
      );
      overlayEl.classList.toggle('is-light-board', resolved.isLightBoard);
      overlayEl.classList.toggle('is-dark-board', !resolved.isLightBoard);
      if (countdownEl && resolved.color !== this.lastColor) {
        this.lastColor = resolved.color;
        countdownEl.style.color = resolved.color;
      }

      if (this.phase === 'hidden' || this.phase === 'exiting') {
        this.phase = 'active';
        overlayEl.classList.remove('is-hidden', 'is-exiting');
        overlayEl.classList.add('is-active');
        if (opts.animationsEnabled) {
          overlayEl.classList.remove('is-entering');
          if (typeof overlayEl.offsetWidth === 'number') {
            void overlayEl.offsetWidth;
          }
          overlayEl.classList.add('is-entering');
        } else {
          overlayEl.classList.remove('is-entering');
        }
      }

      const state = computeLockoutCountdownState(opts.remainingMs);
      if (intEl && state.intText !== this.lastIntText) {
        this.lastIntText = state.intText;
        intEl.textContent = state.intText;
      }
      if (fracInnerEl && state.fracText !== this.lastFracText) {
        this.lastFracText = state.fracText;
        fracInnerEl.textContent = state.fracText;
      }

      if (fracWrapEl && fracInnerEl) {
        if (state.phase === 'integer') {
          fracWrapEl.style.width = '0px';
          fracInnerEl.style.opacity = '0';
          fracInnerEl.style.transform = `translate3d(${LOCKOUT_FLOAT_MAX_OFFSET_EM}em, 0, 0)`;
        } else if (state.phase === 'sliding') {
          if (opts.animationsEnabled) {
            const naturalW = fracInnerEl.offsetWidth;
            fracWrapEl.style.width =
              naturalW > 0
                ? `${(naturalW * state.fracWidthFactor).toFixed(2)}px`
                : `${(state.fracWidthFactor * 3).toFixed(4)}ch`;
            fracInnerEl.style.opacity = state.fracOpacity.toFixed(4);
            fracInnerEl.style.transform = `translate3d(${state.fracOffsetEm.toFixed(4)}em, 0, 0)`;
          } else {
            fracWrapEl.style.width = '0px';
            fracInnerEl.style.opacity = '0';
            fracInnerEl.style.transform = 'translate3d(0, 0, 0)';
          }
        } else {
          fracWrapEl.style.width = '';
          fracInnerEl.style.opacity = '1';
          fracInnerEl.style.transform = 'translate3d(0, 0, 0)';
        }
      }
      return;
    }

    if (this.phase === 'active') {
      if (opts.animationsEnabled) {
        if (intEl) {
          this.lastIntText = '0';
          intEl.textContent = '0';
        }
        if (fracInnerEl) {
          this.lastFracText = '.00';
          fracInnerEl.textContent = '.00';
          fracInnerEl.style.opacity = '1';
          fracInnerEl.style.transform = 'translate3d(0, 0, 0)';
        }
        if (fracWrapEl) {
          fracWrapEl.style.width = '';
        }
        this.phase = 'exiting';
        overlayEl.classList.remove('is-active', 'is-entering');
        overlayEl.classList.add('is-exiting');
        this.exitTimer = setTimeout(() => {
          this.exitTimer = null;
          this.phase = 'hidden';
          overlayEl.classList.remove('is-exiting');
          overlayEl.classList.add('is-hidden');
        }, LOCKOUT_EXIT_DURATION_MS);
      } else {
        this.reset(overlayEl);
      }
    } else if (this.phase === 'hidden') {
      overlayEl.classList.add('is-hidden');
    }
  }

  reset(overlayEl?: HTMLElement | null): void {
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    this.phase = 'hidden';
    this.lastIntText = '';
    this.lastFracText = '';
    this.lastColor = '';
    if (overlayEl) {
      overlayEl.classList.remove('is-active', 'is-entering', 'is-exiting');
      overlayEl.classList.add('is-hidden');
    }
  }

  destroy(): void {
    this.reset();
  }
}
