export interface HeartbeatAudioOptions {
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

/**
 * Smooth, phase-continuous low-frequency heartbeat scheduler for Both 90+ (Sudden Death).
 * Tempo and gainScale updates apply to the next scheduled beat without resetting or
 * double-triggering the active beat cycle.
 */
export class HeartbeatAudioController {
  private active = false;
  private periodMs = 833;
  private gainScale = 0.78;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  constructor(
    private readonly playBeat: (gainScale: number) => void,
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

  update(active: boolean, periodMs: number, gainScale: number): void {
    if (!active) {
      this.stop();
      return;
    }
    this.periodMs = Math.max(420, Math.min(1200, Math.round(periodMs)));
    this.gainScale = Math.max(0.2, Math.min(2.0, gainScale));
    if (this.active) {
      return;
    }
    this.active = true;
    // Slight lead-in lets the one-shot both90Drop settle naturally before beat 1.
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
      this.playBeat(this.gainScale);
      if (this.active) {
        this.scheduleNext(this.periodMs);
      }
    }, Math.max(250, delayMs));
  }

  stop(): void {
    this.active = false;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }
}
