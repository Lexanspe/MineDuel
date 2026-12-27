export interface HeartbeatAudioOptions {
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

/**
 * Smooth, phase-continuous low-frequency pulse scheduler for latched Sudden Death (>70% & gap <= 10%).
 * Tempo, gainScale, and highTensionTick updates apply to the next scheduled beat without resetting or
 * double-triggering the active cycle.
 */
export class HeartbeatAudioController {
  private active = false;
  private periodMs = 732;
  private gainScale = 0.76;
  private highTensionTick = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  constructor(
    private readonly playBeat: (gainScale: number, highTensionTick: boolean) => void,
    options: HeartbeatAudioOptions = {},
  ) {
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
  }

  isActive(): boolean {
    return this.active;
  }

  getPeriodMs(): number {
    return this.periodMs;
  }

  getGainScale(): number {
    return this.gainScale;
  }

  getHighTensionTick(): boolean {
    return this.highTensionTick;
  }

  update(active: boolean, periodMs: number, gainScale: number, highTensionTick = false): void {
    if (!active) {
      this.stop();
      return;
    }
    this.periodMs = Math.max(380, Math.min(1200, Math.round(periodMs)));
    this.gainScale = Math.max(0.2, Math.min(2.0, gainScale));
    this.highTensionTick = highTensionTick;
    if (this.active) {
      return;
    }
    this.active = true;
    // Slight lead-in lets the one-shot suddenDeathEntry hit settle naturally before pulse 1.
    this.scheduleNext(Math.round(this.periodMs * 0.65));
  }

  private scheduleNext(delayMs: number): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (!this.active) return;
      this.playBeat(this.gainScale, this.highTensionTick);
      if (this.active) {
        this.scheduleNext(this.periodMs);
      }
    }, Math.max(250, delayMs));
  }

  stop(): void {
    this.active = false;
    this.highTensionTick = false;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }
}
