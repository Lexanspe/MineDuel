/**
 * Sliding-window per-user rate limiter for WebSocket game/lobby actions.
 */
export class ActionRateLimiter {
  private readonly timestamps = new Map<string, number[]>();

  constructor(
    private readonly maxActionsPerSec: number,
    private readonly windowMs = 1000,
  ) {}

  allow(userId: string, nowMs: number): { allowed: boolean; countInWindow: number } {
    let arr = this.timestamps.get(userId);
    if (!arr) {
      arr = [];
      this.timestamps.set(userId, arr);
    }
    const cutoff = nowMs - this.windowMs;
    let drop = 0;
    while (drop < arr.length && arr[drop]! <= cutoff) {
      drop++;
    }
    if (drop > 0) arr.splice(0, drop);

    if (arr.length >= this.maxActionsPerSec) {
      return { allowed: false, countInWindow: arr.length };
    }
    arr.push(nowMs);
    return { allowed: true, countInWindow: arr.length };
  }

  forget(userId: string): void {
    this.timestamps.delete(userId);
  }
}
