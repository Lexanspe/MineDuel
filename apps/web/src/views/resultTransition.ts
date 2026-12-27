import type { BoardRenderer } from '../canvas/boardRenderer';

export const RESULT_TRANSITION_MS = 520;
export const RESULT_CARD_ENTER_MS = 480;

const RESULT_EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)';

// Matches CSS cubic-bezier(0.22, 1, 0.36, 1) via Newton-Raphson with safe clamping.
const BEZIER_X1 = 0.22;
const BEZIER_Y1 = 1;
const BEZIER_X2 = 0.36;
const BEZIER_Y2 = 1;

function sampleCubicBezier(t: number, p1: number, p2: number): number {
  const inv = 1 - t;
  return 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t;
}

function sampleCubicBezierDeriv(t: number, p1: number, p2: number): number {
  const inv = 1 - t;
  return 3 * inv * inv * p1 + 6 * inv * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

/**
 * Smooth ease-out curve matching CSS `cubic-bezier(0.22, 1, 0.36, 1)`.
 */
export function easeOutResultCurve(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  let u = t;
  for (let i = 0; i < 6; i++) {
    const xErr = sampleCubicBezier(u, BEZIER_X1, BEZIER_X2) - t;
    if (Math.abs(xErr) < 1e-5) break;
    const dx = sampleCubicBezierDeriv(u, BEZIER_X1, BEZIER_X2);
    if (Math.abs(dx) < 1e-6) break;
    u = Math.max(0, Math.min(1, u - xErr / dx));
  }
  return Math.max(0, Math.min(1, sampleCubicBezier(u, BEZIER_Y1, BEZIER_Y2)));
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function shouldAnimateResultTransition(animationsEnabled: boolean): boolean {
  return animationsEnabled && !prefersReducedMotion();
}

/**
 * Computes a gentle post-game fit scale so tall or wide boards shrink smoothly
 * to stay comfortably visible above the result card without dipping below minScale.
 */
export function computePostGameFitScale(
  boardWidth: number,
  boardHeight: number,
  availWidth: number,
  availHeight: number,
  minScale = 0.62,
): number {
  if (boardWidth <= 0 || boardHeight <= 0 || availWidth <= 0 || availHeight <= 0) {
    return 1;
  }
  const pad = 12;
  const usableW = Math.max(1, availWidth - pad);
  const usableH = Math.max(1, availHeight - pad);
  const raw = Math.min(1, usableH / boardHeight, usableW / boardWidth);
  if (raw >= 0.99) return 1;
  return Math.max(minScale, raw);
}

export interface ResultTransitionSnapshot {
  readonly viewportTop: number | null;
  readonly controlsTop: number | null;
}

export function captureResultTransitionBefore(root: HTMLElement): ResultTransitionSnapshot {
  const vpEl = root.querySelector('.board-viewport') as HTMLElement | null;
  const controlsEl = root.querySelector('.board-controls-bar') as HTMLElement | null;
  const vpRect = vpEl ? vpEl.getBoundingClientRect() : null;
  const controlsRect = controlsEl ? controlsEl.getBoundingClientRect() : null;
  return {
    viewportTop: vpRect && vpRect.height > 0 ? vpRect.top : null,
    controlsTop: controlsRect && controlsRect.height > 0 ? controlsRect.top : null,
  };
}

export function playResultTransition(options: {
  appShell: HTMLElement | null;
  root: HTMLElement;
  before: ResultTransitionSnapshot;
  renderer: BoardRenderer | null;
  animate: boolean;
  fitBoard: boolean;
  targetZoom?: number;
  durationMs?: number;
}): () => void {
  const { appShell, root, before, renderer, animate, fitBoard, targetZoom } = options;

  let fitScale = 1;
  if (fitBoard && renderer) {
    const base = renderer.getBaseBoardSize();
    const vpEl = root.querySelector('.board-viewport') as HTMLElement | null;
    if (vpEl) {
      fitScale = computePostGameFitScale(base.width, base.height, vpEl.clientWidth, vpEl.clientHeight);
    }
  }

  if (!animate) {
    appShell?.classList.remove('result-transitioning');
    renderer?.syncViewportLayout({ animateMs: 0, fitScale, targetZoom, lockInput: false });
    return () => {};
  }

  const dur = options.durationMs ?? RESULT_TRANSITION_MS;
  appShell?.classList.add('result-transitioning');

  renderer?.syncViewportLayout({
    animateMs: dur,
    fitScale,
    targetZoom,
    prevViewportTop: before.viewportTop ?? undefined,
    lockInput: true,
  });

  const controlsBar = root.querySelector('.board-controls-bar') as HTMLElement | null;
  let animatedControls = false;
  if (controlsBar && before.controlsTop !== null) {
    const afterRect = controlsBar.getBoundingClientRect();
    if (afterRect.height > 0) {
      const dy = before.controlsTop - afterRect.top;
      if (Math.abs(dy) > 1) {
        controlsBar.style.transition = 'none';
        controlsBar.style.transform = `translate3d(0, ${dy.toFixed(2)}px, 0)`;
        void controlsBar.getBoundingClientRect();
        controlsBar.style.transition = `transform ${dur}ms ${RESULT_EASE_CSS}`;
        controlsBar.style.transform = 'translate3d(0, 0, 0)';
        animatedControls = true;
      }
    }
  }

  let cleaned = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    appShell?.classList.remove('result-transitioning');
    if (animatedControls && controlsBar) {
      controlsBar.style.transition = '';
      controlsBar.style.transform = '';
    }
  };
  timer = setTimeout(cleanup, dur + 40);
  return cleanup;
}

export {
  MatchWipeTransitionController,
  registerCoreWipeTransition,
  runWipeTransition,
  type MatchWipeTransitionOptions,
} from './matchWipeTransition';
