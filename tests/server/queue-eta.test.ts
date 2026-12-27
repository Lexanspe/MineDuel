import { afterEach, describe, expect, it } from 'vitest';
import { S2C_EVENTS, type QueueStatusPayload } from '@minesweeper/protocol';
import { AuthService } from '../../apps/server/src/auth/authService';
import { createDefaultConfig } from '../../apps/server/src/config';
import { MatchManager } from '../../apps/server/src/game/matchManager';
import {
  computeMedianWaitMs,
  QueueManager,
} from '../../apps/server/src/matchmaking/queueManager';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import { AnomalyLogger } from '../../apps/server/src/telemetry/anomalyLogger';

describe('Threshold-gated matchmaking ETA', () => {
  const disposables: Array<() => void> = [];

  afterEach(() => {
    while (disposables.length > 0) disposables.pop()!();
  });

  it('computes clamped median wait times accurately', () => {
    expect(computeMedianWaitMs([])).toBeNull();
    expect(computeMedianWaitMs([10_000, 40_000, 20_000])).toBe(20_000);
    expect(computeMedianWaitMs([10_000, 20_000, 30_000, 40_000])).toBe(25_000);
    expect(computeMedianWaitMs([1000])).toBe(5_000);
    expect(computeMedianWaitMs([999_999])).toBe(300_000);
  });

  it('keeps ETA hidden below match-count or active-player thresholds and surfaces it once crossed', async () => {
    let nowMs = 1_000_000;
    let onlinePlayers = 2;
    const storage = new InMemoryStorage();
    const config = createDefaultConfig({
      clockNowMs: () => nowMs,
      queueTickMs: 60_000,
      queueEtaThresholds: {
        windowMs: 10 * 60_000,
        minRecentMatches: 3,
        minActivePlayers: 6,
      },
    });
    const authService = new AuthService(storage, () => nowMs);
    const anomalyLogger = new AnomalyLogger(storage, config);
    const sent: Array<{ userId: string; event: string; payload: unknown }> = [];
    const sendToUser = (userId: string, event: string, payload: unknown) => {
      sent.push({ userId, event, payload });
    };
    const matchManager = new MatchManager(config, storage, authService, anomalyLogger, sendToUser as never);
    const queueManager = new QueueManager(
      config,
      authService,
      matchManager,
      sendToUser as never,
      () => onlinePlayers,
    );
    disposables.push(() => {
      queueManager.dispose();
      matchManager.disposeAll();
    });

    const user = (await authService.createGuest('EtaPlayer')).user;
    const stored = (await authService.getStoredUser(user.userId))!;

    // Below both thresholds -> null.
    queueManager.recordWaitSample('no_guess', false, 18_000, nowMs);
    queueManager.recordWaitSample('no_guess', false, 24_000, nowMs);
    expect(queueManager.getEstimatedWaitMs('no_guess', false, nowMs)).toBeNull();

    // Enough samples (3), but active players (2) still below threshold (6) -> still null.
    queueManager.recordWaitSample('no_guess', false, 30_000, nowMs);
    expect(queueManager.getEstimatedWaitMs('no_guess', false, nowMs)).toBeNull();

    // Both thresholds met -> median (24_000ms).
    onlinePlayers = 6;
    expect(queueManager.getEstimatedWaitMs('no_guess', false, nowMs)).toBe(24_000);

    // Other mode/pool stays independently gated.
    expect(queueManager.getEstimatedWaitMs('classic', false, nowMs)).toBeNull();

    // Enqueue delivers estimatedWaitMs in QUEUE_STATUS.
    const res = queueManager.enqueue(stored, 'no_guess', false);
    expect(res.ok).toBe(true);
    const qMsg = sent.find((m) => m.userId === stored.userId && m.event === S2C_EVENTS.QUEUE_STATUS);
    expect((qMsg?.payload as QueueStatusPayload).estimatedWaitMs).toBe(24_000);

    // Samples expiring past rolling window return ETA to null.
    nowMs += 11 * 60_000;
    expect(queueManager.getEstimatedWaitMs('no_guess', false, nowMs)).toBeNull();
  });

  it('switches queues atomically across different modes/tiers while preserving duplicate same-pool guard', async () => {
    const nowMs = 2_000_000;
    const storage = new InMemoryStorage();
    const config = createDefaultConfig({
      clockNowMs: () => nowMs,
      queueTickMs: 60_000,
    });
    const authService = new AuthService(storage, () => nowMs);
    const anomalyLogger = new AnomalyLogger(storage, config);
    const sent: Array<{ userId: string; event: string; payload: unknown }> = [];
    const sendToUser = (userId: string, event: string, payload: unknown) => {
      sent.push({ userId, event, payload });
    };
    const matchManager = new MatchManager(config, storage, authService, anomalyLogger, sendToUser as never);
    const queueManager = new QueueManager(config, authService, matchManager, sendToUser as never);
    disposables.push(() => {
      queueManager.dispose();
      matchManager.disposeAll();
    });

    const reg = (await authService.register('SwitcherUser', 'password123')).user;
    const regStored = (await authService.getStoredUser(reg.userId))!;
    expect(queueManager.enqueue(regStored, 'no_guess', true)).toEqual({ ok: true });
    expect(queueManager.getQueueState(reg.userId)).toEqual({ mode: 'no_guess', isRanked: true });

    // Same exact pool still returns ALREADY_IN_QUEUE.
    const dup = queueManager.enqueue(regStored, 'no_guess', true);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe('ALREADY_IN_QUEUE');

    // Switching mode/tier succeeds atomically and replaces the old queue entry.
    expect(queueManager.enqueue(regStored, 'classic', false)).toEqual({ ok: true });
    expect(queueManager.getQueueState(reg.userId)).toEqual({ mode: 'classic', isRanked: false });
    const lastStatus = sent
      .filter((m) => m.userId === reg.userId && m.event === S2C_EVENTS.QUEUE_STATUS)
      .pop()?.payload as QueueStatusPayload;
    expect(lastStatus.mode).toBe('classic');
    expect(lastStatus.isRanked).toBe(false);
    expect(lastStatus.status).toBe('QUEUED');

    // Guest switching from Unranked to Ranked is rejected without dropping their Unranked queue.
    const guest = (await authService.createGuest('SwitchGuest')).user;
    const guestStored = (await authService.getStoredUser(guest.userId))!;
    expect(queueManager.enqueue(guestStored, 'no_guess', false)).toEqual({ ok: true });
    const denied = queueManager.enqueue(guestStored, 'no_guess', true);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('GUEST_RANKED_FORBIDDEN');
    expect(queueManager.getQueueState(guest.userId)).toEqual({ mode: 'no_guess', isRanked: false });
  });
});
