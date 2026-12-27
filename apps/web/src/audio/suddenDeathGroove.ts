import type { SoundEngine } from './soundEngine';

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
  readonly highTick?: SuddenDeathVoiceTrigger;
  readonly accent?: SuddenDeathVoiceTrigger;
}

export interface SuddenDeathGrooveOptions {
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  readonly onFinishChime?: () => void;
}

/**
 * 8-step (eighth-note) playful countdown groove inspired by crisp game-show timers.
 * Alternates bouncy staccato bass intervals, dry woodblock/hi-hat ticks, and light marimba accents.
 */
export const SUDDEN_DEATH_GROOVE_STEPS: readonly SuddenDeathGrooveStepSpec[] = Object.freeze([
  { bass: { pitchScale: 1.0, gain: 1.08 }, accent: { pitchScale: 1.0, gain: 1.0 }, tick: { pitchScale: 0.95, gain: 0.65 }, highTick: { pitchScale: 1.08, gain: 0.9 } },
  { tick: { pitchScale: 1.0, gain: 0.64 }, highTick: { pitchScale: 0.98, gain: 0.65 } },
  { bass: { pitchScale: 1.498, gain: 0.9 }, tick: { pitchScale: 0.92, gain: 0.72 }, highTick: { pitchScale: 1.0, gain: 0.8 } },
  { tick: { pitchScale: 1.08, gain: 0.74 }, accent: { pitchScale: 1.189, gain: 0.68 }, highTick: { pitchScale: 1.04, gain: 0.72 } },
  { bass: { pitchScale: 1.189, gain: 0.95 }, tick: { pitchScale: 0.88, gain: 0.76 }, highTick: { pitchScale: 1.02, gain: 0.85 } },
  { tick: { pitchScale: 1.0, gain: 0.66 }, highTick: { pitchScale: 0.98, gain: 0.65 } },
  { bass: { pitchScale: 1.335, gain: 0.92 }, accent: { pitchScale: 1.335, gain: 0.78 }, highTick: { pitchScale: 1.06, gain: 0.82 } },
  { tick: { pitchScale: 1.16, gain: 0.9 }, highTensionBass: { pitchScale: 1.498, gain: 0.72 }, highTick: { pitchScale: 1.12, gain: 1.0 } },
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

  if (params.highTensionTick && spec.highTick) {
    const highScale = params.highLayerGainScale ?? 1;
    if (highScale > 0) {
      sound.play('suddenDeathHighTick', {
        force: true,
        gainScale: params.gainScale * highScale * spec.highTick.gain * velJitter,
        pitchScale: spec.highTick.pitchScale * tickPitchJitter,
        filterScale: params.filterScale,
      });
    }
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

const DEFAULT_GROOVE_PARAMS: SuddenDeathGrooveParams = {
  stepMs: 263,
  gainScale: 0.78,
  filterScale: 0.92,
  tickGainScale: 0.68,
  highTensionTick: false,
  highLayerGainScale: 0,
};

/**
 * Phase-continuous 8-step Sudden Death groove scheduler.
 * Tempo and brightness updates apply to upcoming steps without cancelling or double-triggering
 * the in-flight timer.
 */
export class SuddenDeathGrooveController {
  private active = false;
  private stepIndex = 0;
  private params: SuddenDeathGrooveParams = { ...DEFAULT_GROOVE_PARAMS };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly onFinishChime?: () => void;

  constructor(
    private readonly playStep: (stepIndex: number, params: SuddenDeathGrooveParams) => void,
    options: SuddenDeathGrooveOptions = {},
  ) {
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
    this.onFinishChime = options.onFinishChime;
  }

  isActive(): boolean {
    return this.active;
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

  stop(options?: { playFinishChime?: boolean }): void {
    const wasActive = this.active;
    this.active = false;
    this.stepIndex = 0;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (wasActive && options?.playFinishChime) {
      this.onFinishChime?.();
    }
  }
}
