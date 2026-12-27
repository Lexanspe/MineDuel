import { escapeHtml } from './format';

export const WIPE_LAYER_MS = 330;
export const WIPE_STAGGER_MS = 70;
export const WIPE_ENTER_MS = WIPE_LAYER_MS + WIPE_STAGGER_MS;
export const WIPE_HOLD_MS = 500;
export const WIPE_EXIT_MS = WIPE_LAYER_MS + WIPE_STAGGER_MS;
export const WIPE_COVER_LEAD_MS = WIPE_ENTER_MS + WIPE_HOLD_MS;
export const WIPE_REDUCED_COVER_MS = 60;
export const WIPE_REDUCED_EXIT_MS = 90;

export type MatchWipePhase = 'idle' | 'entering' | 'holding' | 'exiting';

export interface MatchWipeTimings {
  readonly enterMs: number;
  readonly holdMs: number;
  readonly exitMs: number;
  readonly layerMs: number;
  readonly staggerMs: number;
}

export function computeWipeTimings(speed = 1.0): MatchWipeTimings {
  const safeSpeed = Number.isFinite(speed) ? Math.max(0.5, Math.min(2.0, speed)) : 1.0;
  const layerMs = Math.max(40, Math.round(WIPE_LAYER_MS / safeSpeed));
  const staggerMs = Math.max(0, Math.round(WIPE_STAGGER_MS / safeSpeed));
  const holdMs = Math.max(40, Math.round(WIPE_HOLD_MS / safeSpeed));
  return {
    enterMs: layerMs + staggerMs,
    holdMs,
    exitMs: layerMs + staggerMs,
    layerMs,
    staggerMs,
  };
}

export interface MatchWipeTransitionOptions {
  readonly animate: boolean;
  readonly subtitle?: string;
  readonly speed?: number;
  readonly force?: boolean;
  readonly onCovered?: () => void;
  readonly onComplete?: () => void;
}

export class MatchWipeTransitionController {
  private phase: MatchWipePhase = 'idle';
  private runToken = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly getSpeed?: () => number,
  ) {}

  isActive(): boolean {
    return this.phase !== 'idle';
  }

  getPhase(): MatchWipePhase {
    return this.phase;
  }

  run(options: MatchWipeTransitionOptions): boolean {
    if (this.isActive() && !options.force) {
      return false;
    }
    this.play(options);
    return true;
  }

  play(options: MatchWipeTransitionOptions): void {
    this.cancel();
    const token = ++this.runToken;
    const timings = computeWipeTimings(options.speed ?? this.getSpeed?.() ?? 1.0);
    const subtitleHtml = options.subtitle
      ? `<span class="match-wipe-sub">${escapeHtml(options.subtitle)}</span>`
      : '';

    this.container.style?.setProperty('--wipe-layer-ms', `${timings.layerMs}ms`);
    this.container.style?.setProperty('--wipe-stagger-ms', `${timings.staggerMs}ms`);

    this.container.innerHTML = `
      <div class="match-wipe-layer match-wipe-lead" aria-hidden="true"></div>
      <div class="match-wipe-layer match-wipe-curtain" aria-hidden="true">
        <div class="match-wipe-brand">
          <span class="match-wipe-mark">M</span>
          <span class="match-wipe-title">MineDuel</span>
          ${subtitleHtml}
        </div>
      </div>
    `;

    const baseClasses = options.animate
      ? 'match-wipe-root is-active is-blocking'
      : 'match-wipe-root is-active is-blocking is-reduced';

    this.container.className = baseClasses;
    // Force initial transform/opacity style computation before switching to phase-enter.
    void this.container.offsetWidth;
    this.container.className = `${baseClasses} phase-enter`;
    this.phase = 'entering';

    const schedule = (delayMs: number, fn: () => void): void => {
      const id = setTimeout(() => {
        if (token !== this.runToken) return;
        fn();
      }, delayMs);
      this.timers.push(id);
    };

    if (!options.animate) {
      schedule(WIPE_REDUCED_COVER_MS, () => {
        this.phase = 'holding';
        this.container.className = 'match-wipe-root is-active is-blocking is-reduced phase-hold';
        options.onCovered?.();
        if (token !== this.runToken) return;
        this.phase = 'exiting';
        this.container.className = 'match-wipe-root is-active is-blocking is-reduced phase-exit';
        schedule(WIPE_REDUCED_EXIT_MS, () => {
          this.resetDom();
          options.onComplete?.();
        });
      });
      return;
    }

    schedule(timings.enterMs, () => {
      this.phase = 'holding';
      this.container.className = 'match-wipe-root is-active is-blocking phase-hold';
      options.onCovered?.();
      if (token !== this.runToken) return;
      schedule(timings.holdMs, () => {
        this.phase = 'exiting';
        // Keep pointer blocking until exit finishes so taps never leak during curtain exit.
        this.container.className = 'match-wipe-root is-active is-blocking phase-exit';
        schedule(timings.exitMs, () => {
          this.resetDom();
          options.onComplete?.();
        });
      });
    });
  }

  cancel(): void {
    this.runToken++;
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers = [];
    this.resetDom();
  }

  private resetDom(): void {
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers = [];
    this.phase = 'idle';
    this.container.className = 'match-wipe-root';
    this.container.innerHTML = '';
    this.container.style?.removeProperty('--wipe-layer-ms');
    this.container.style?.removeProperty('--wipe-stagger-ms');
  }
}

let coreWipeController: MatchWipeTransitionController | null = null;

export function registerCoreWipeTransition(controller: MatchWipeTransitionController | null): void {
  coreWipeController = controller;
}

export function runWipeTransition(options: MatchWipeTransitionOptions): boolean {
  if (!coreWipeController) {
    options.onCovered?.();
    options.onComplete?.();
    return false;
  }
  return coreWipeController.run(options);
}
