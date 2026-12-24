import { randomUUID } from 'node:crypto';
import type { ServerConfig } from '../config';
import type { AnomalyLogEntry, StorageRepository } from '../storage/repository';

interface ClickState {
  timestamps: number[];
  lastClickMs: number;
  lowIntervalStreak: number;
  lastHighRateLogMs: number;
}

export class AnomalyLogger {
  private readonly clickStates = new Map<string, ClickState>();

  constructor(
    private readonly storage: StorageRepository,
    private readonly config: ServerConfig,
    private readonly logFn: (entry: AnomalyLogEntry) => void = (entry) => {
      console.warn(`[anomaly] ${entry.type} user=${entry.username} (${entry.userId}): ${entry.detail}`);
    },
  ) {}

  private record(entry: Omit<AnomalyLogEntry, 'id'>): void {
    const full: AnomalyLogEntry = { id: `an_${randomUUID()}`, ...entry };
    this.logFn(full);
    void this.storage.appendAnomaly(full);
  }

  recordRateLimited(userId: string, username: string, countInWindow: number, nowMs: number): void {
    this.record({
      type: 'RATE_LIMITED',
      userId,
      username,
      value: countInWindow,
      threshold: this.config.rateLimitMaxActionsPerSec,
      detail: `Blocked action burst: ${countInWindow} actions/s (limit ${this.config.rateLimitMaxActionsPerSec})`,
      timestampMs: nowMs,
    });
  }

  recordGameClick(
    userId: string,
    username: string,
    matchId: string,
    roundNumber: number,
    nowMs: number,
  ): void {
    let st = this.clickStates.get(userId);
    if (!st) {
      st = { timestamps: [], lastClickMs: 0, lowIntervalStreak: 0, lastHighRateLogMs: 0 };
      this.clickStates.set(userId, st);
    }

    const cutoff = nowMs - 1000;
    let drop = 0;
    while (drop < st.timestamps.length && st.timestamps[drop]! <= cutoff) {
      drop++;
    }
    if (drop > 0) st.timestamps.splice(0, drop);
    st.timestamps.push(nowMs);

    if (
      st.timestamps.length > this.config.anomalyClickRatePerSec &&
      nowMs - st.lastHighRateLogMs > 1000
    ) {
      st.lastHighRateLogMs = nowMs;
      this.record({
        type: 'HIGH_CLICK_RATE',
        userId,
        username,
        matchId,
        roundNumber,
        value: st.timestamps.length,
        threshold: this.config.anomalyClickRatePerSec,
        detail: `Abnormal click rate: ${st.timestamps.length} clicks/s`,
        timestampMs: nowMs,
      });
    }

    if (st.lastClickMs > 0) {
      const interval = nowMs - st.lastClickMs;
      if (interval >= 0 && interval < this.config.anomalyMinIntervalMs) {
        st.lowIntervalStreak++;
        if (st.lowIntervalStreak === this.config.anomalyMinIntervalStreak) {
          this.record({
            type: 'ULTRA_LOW_CLICK_INTERVAL',
            userId,
            username,
            matchId,
            roundNumber,
            value: interval,
            threshold: this.config.anomalyMinIntervalMs,
            detail: `${st.lowIntervalStreak} consecutive clicks under ${this.config.anomalyMinIntervalMs}ms (last=${interval}ms)`,
            timestampMs: nowMs,
          });
        }
      } else {
        st.lowIntervalStreak = 0;
      }
    }
    st.lastClickMs = nowMs;
  }

  recordRoundMetrics(
    userId: string,
    username: string,
    matchId: string,
    roundNumber: number,
    threeBv: number,
    threeBvPerSec: number,
    nowMs: number,
  ): void {
    if (threeBv >= this.config.anomalyMin3BvForCheck && threeBvPerSec > this.config.anomalyHigh3BvPerSec) {
      this.record({
        type: 'HIGH_3BV_PER_SEC',
        userId,
        username,
        matchId,
        roundNumber,
        value: threeBvPerSec,
        threshold: this.config.anomalyHigh3BvPerSec,
        detail: `Unusually high 3BV/s: ${threeBvPerSec.toFixed(3)} on 3BV=${threeBv}`,
        timestampMs: nowMs,
      });
    }
  }

  forgetUser(userId: string): void {
    this.clickStates.delete(userId);
  }
}
