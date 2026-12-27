import type { SoundEngine } from './soundEngine';

/** Fixed independent interval for the crisp 90%+ upper clock/hi-hat layer (decoupled from BPM curve). */
export const HIGH_TENSION_TICK_INTERVAL_MS = 165;

export interface SuddenDeathGrooveParams {
  readonly stepMs: number;
  readonly gainScale: number;
  readonly filterScale: number;
  readonly tickGainScale: number;
  readonly highTensionTick: boolean;
  readonly highLayerGainScale?: number;
}

export interface SuddenDeathVoiceTrigger {
  readonly pitchScale: number;
  readonly gain: number;
}

export interface SuddenDeathGrooveStepSpec {
  readonly bass?: SuddenDeathVoiceTrigger;
  readonly highTensionBass?: SuddenDeathVoiceTrigger;
  readonly tick?: SuddenDeathVoiceTrigger;
  readonly accent?: SuddenDeathVoiceTrigger;
}

export interface SuddenDeathGrooveOptions {
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  readonly onFinishChime?: () => void;
  readonly onHighTick?: (tickIndex: number, params: SuddenDeathGrooveParams) => void;
  readonly highTickIntervalMs?: number;
}

/**
 * 8-step (eighth-note) playful countdown groove inspired by crisp game-show timers.
 * Alternates bouncy staccato bass intervals, dry woodblock/hi-hat ticks, and light marimba accents.
 */
export const SUDDEN_DEATH_GROOVE_STEPS: readonly SuddenDeathGrooveStepSpec[] = Object.freeze([
  { bass: { pitchScale: 1.0, gain: 1.08 }, accent: { pitchScale: 1.0, gain: 1.0 }, tick: { pitchScale: 0.95, gain: 0.65 } },
  { tick: { pitchScale: 1.0, gain: 0.64 } },
  { bass: { pitchScale: 1.498, gain: 0.9 }, tick: { pitchScale: 0.92, gain: 0.72 } },
  { tick: { pitchScale: 1.08, gain: 0.74 }, accent: { pitchScale: 1.189, gain: 0.68 } },
  { bass: { pitchScale: 1.189, gain: 0.95 }, tick: { pitchScale: 0.88, gain: 0.76 } },
  { tick: { pitchScale: 1.0, gain: 0.66 } },
  { bass: { pitchScale: 1.335, gain: 0.92 }, accent: { pitchScale: 1.335, gain: 0.78 } },
  { tick: { pitchScale: 1.16, gain: 0.9 }, highTensionBass: { pitchScale: 1.498, gain: 0.72 } },
]);

export function playSuddenDeathGrooveStep(
  sound: SoundEngine | undefined,
  stepIndex: number,
  params: SuddenDeathGrooveParams,
  rng: () => number = Math.random,
): void {
  if (!sound) return;
  const spec =
    SUDDEN_DEATH_GROOVE_STEPS[
      ((stepIndex % SUDDEN_DEATH_GROOVE_STEPS.length) + SUDDEN_DEATH_GROOVE_STEPS.length) %
        SUDDEN_DEATH_GROOVE_STEPS.length
    ]!;
  const velJitter = 1 + (rng() * 2 - 1) * 0.06;
  const tickPitchJitter = 1 + (rng() * 2 - 1) * 0.02;

  if (spec.bass) {
    sound.play('suddenDeathBass', {
      force: true,
      gainScale: params.gainScale * spec.bass.gain * velJitter,
      pitchScale: spec.bass.pitchScale,
      filterScale: params.filterScale,
    });
  } else if (params.highTensionTick && spec.highTensionBass) {
    sound.play('suddenDeathBass', {
      force: true,
      gainScale: params.gainScale * spec.highTensionBass.gain * velJitter,
      pitchScale: spec.highTensionBass.pitchScale,
      filterScale: params.filterScale,
    });
  }

  if (spec.tick) {
    sound.play('suddenDeathTick', {
      force: true,
      gainScale: params.gainScale * params.tickGainScale * spec.tick.gain * velJitter,
      pitchScale: spec.tick.pitchScale * tickPitchJitter,
      filterScale: params.filterScale,
    });
  }

  if (spec.accent) {
    sound.play('suddenDeathAccent', {
      force: true,
      gainScale: params.gainScale * spec.accent.gain * velJitter,
      pitchScale: spec.accent.pitchScale,
      filterScale: params.filterScale,
    });
  }
}

export function playSuddenDeathHighTick(
  sound: SoundEngine | undefined,
  tickIndex: number,
  params: SuddenDeathGrooveParams,
  rng: () => number = Math.random,
): void {
  if (!sound) return;
  const highScale = params.highLayerGainScale ?? 1;
  if (highScale <= 0) return;

  const mod4 = ((tickIndex % 4) + 4) % 4;
  const accentGain = mod4 === 0 ? 1.08 : mod4 === 2 ? 0.94 : 0.84;
  const accentPitch = mod4 === 0 ? 1.06 : mod4 === 2 ? 1.0 : 0.98;
  const velJitter = 1 + (rng() * 2 - 1) * 0.04;
  const pitchJitter = 1 + (rng() * 2 - 1) * 0.015;

  sound.play('suddenDeathHighTick', {
    force: true,
    gainScale: params.gainScale * highScale * accentGain * velJitter,
    pitchScale: accentPitch * pitchJitter,
    filterScale: params.filterScale,
  });
}

const DEFAULT_GROOVE_PARAMS: SuddenDeathGrooveParams = {
  stepMs: 263,
  gainScale: 0.78,
  filterScale: 0.92,
  tickGainScale: 0.68,
  highTensionTick: false,
  highLayerGainScale: 0,
};

/**
 * Phase-continuous 8-step Sudden Death groove scheduler with an independent fixed-interval
 * timer for the crisp 90%+ upper clock/hi-hat layer.
 */
export class SuddenDeathGrooveController {
  private active = false;
  private stepIndex = 0;
  private highTickActive = false;
  private highTickIndex = 0;
  private params: SuddenDeathGrooveParams = { ...DEFAULT_GROOVE_PARAMS };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private highTickTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly onFinishChime?: () => void;
  private readonly onHighTick?: (tickIndex: number, params: SuddenDeathGrooveParams) => void;
  private readonly highTickIntervalMs: number;

  constructor(
    private readonly playStep: (stepIndex: number, params: SuddenDeathGrooveParams) => void,
    options: SuddenDeathGrooveOptions = {},
  ) {
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
    this.onFinishChime = options.onFinishChime;
    this.onHighTick = options.onHighTick;
    this.highTickIntervalMs = Math.max(
      120,
      Math.min(400, Math.round(options.highTickIntervalMs ?? HIGH_TENSION_TICK_INTERVAL_MS)),
    );
  }

  isActive(): boolean {
    return this.active;
  }

  isHighTickActive(): boolean {
    return this.highTickActive;
  }

  getHighTickIntervalMs(): number {
    return this.highTickIntervalMs;
  }

  getStepIndex(): number {
    return this.stepIndex;
  }

  getParams(): SuddenDeathGrooveParams {
    return this.params;
  }

  update(active: boolean, params: SuddenDeathGrooveParams): void {
    if (!active) {
      this.stop();
      return;
    }
    this.params = {
      stepMs: Math.max(150, Math.min(400, Math.round(params.stepMs))),
      gainScale: Math.max(0.2, Math.min(2.0, params.gainScale)),
      filterScale: Math.max(0.5, Math.min(2.0, params.filterScale)),
      tickGainScale: Math.max(0.2, Math.min(2.0, params.tickGainScale)),
      highTensionTick: params.highTensionTick,
      highLayerGainScale: Math.max(0, Math.min(2.0, params.highLayerGainScale ?? 0)),
    };

    const wantHighTick =
      this.onHighTick !== undefined &&
      this.params.highTensionTick &&
      (this.params.highLayerGainScale ?? 0) > 0;
    if (!wantHighTick) {
      this.stopHighTick();
    } else if (!this.highTickActive) {
      this.highTickActive = true;
      this.highTickIndex = 0;
      this.scheduleNextHighTick(this.highTickIntervalMs);
    }

    if (this.active) {
      return;
    }
    this.active = true;
    this.stepIndex = 0;
    // Slight lead-in lets the rising suddenDeathEntry triad land straight into bar 1 step 0.
    this.scheduleNext(Math.round(this.params.stepMs * 1.15));
  }

  private scheduleNext(delayMs: number): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (!this.active) return;
      const idx = this.stepIndex;
      this.stepIndex = (this.stepIndex + 1) % SUDDEN_DEATH_GROOVE_STEPS.length;
      this.playStep(idx, this.params);
      if (this.active) {
        this.scheduleNext(this.params.stepMs);
      }
    }, Math.max(120, delayMs));
  }

  private scheduleNextHighTick(delayMs: number): void {
    if (this.highTickTimer !== null) {
      this.clearTimer(this.highTickTimer);
      this.highTickTimer = null;
    }
    this.highTickTimer = this.setTimer(() => {
      this.highTickTimer = null;
      if (!this.highTickActive) return;
      const idx = this.highTickIndex;
      this.highTickIndex = (this.highTickIndex + 1) % 4;
      this.onHighTick?.(idx, this.params);
      if (this.highTickActive) {
        this.scheduleNextHighTick(this.highTickIntervalMs);
      }
    }, Math.max(120, delayMs));
  }

  private stopHighTick(): void {
    this.highTickActive = false;
    this.highTickIndex = 0;
    if (this.highTickTimer !== null) {
      this.clearTimer(this.highTickTimer);
      this.highTickTimer = null;
    }
  }

  stop(options?: { playFinishChime?: boolean }): void {
    const wasActive = this.active;
    this.active = false;
    this.stepIndex = 0;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.stopHighTick();
    if (wasActive && options?.playFinishChime) {
      this.onFinishChime?.();
    }
  }
}
