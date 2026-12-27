import path from 'node:path';
import { DEFAULT_COUNTDOWN_MS, DEFAULT_MATCH_FOUND_DELAY_MS } from '@minesweeper/protocol';

export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly dataDir: string;
  readonly appReleaseDir: string;
  readonly staticDir: string | null;
  readonly matchFoundDelayMs: number;
  readonly countdownMs: number;
  readonly intermissionMs: number;
  readonly queueTickMs: number;
  readonly rateLimitMaxActionsPerSec: number;
  readonly anomalyClickRatePerSec: number;
  readonly anomalyMinIntervalMs: number;
  readonly anomalyMinIntervalStreak: number;
  readonly anomalyHigh3BvPerSec: number;
  readonly anomalyMin3BvForCheck: number;
  readonly noGuessTimeoutMs: number;
  readonly noGuessMaxAttempts: number;
  readonly queueEtaThresholds?: Partial<{
    readonly windowMs: number;
    readonly maxSamplesPerPool: number;
    readonly minRecentMatches: number;
    readonly minActivePlayers: number;
    readonly minEtaMs: number;
    readonly maxEtaMs: number;
  }>;
  readonly clockNowMs: () => number;
}

export function createDefaultConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const dataDir = overrides.dataDir ?? process.env.DATA_DIR ?? 'data';
  const matchFoundDelayMs =
    overrides.matchFoundDelayMs ??
    (overrides.countdownMs !== undefined && overrides.countdownMs < 1000
      ? 0
      : DEFAULT_MATCH_FOUND_DELAY_MS);
  return {
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? '0.0.0.0',
    dataDir,
    appReleaseDir: process.env.APP_RELEASE_DIR ?? path.join(dataDir, 'releases'),
    staticDir: null,
    matchFoundDelayMs,
    countdownMs: DEFAULT_COUNTDOWN_MS,
    intermissionMs: 10_000,
    queueTickMs: 250,
    rateLimitMaxActionsPerSec: 60,
    anomalyClickRatePerSec: 22,
    anomalyMinIntervalMs: 15,
    anomalyMinIntervalStreak: 5,
    anomalyHigh3BvPerSec: 5.5,
    anomalyMin3BvForCheck: 20,
    noGuessTimeoutMs: 450,
    noGuessMaxAttempts: 200,
    clockNowMs: () => Date.now(),
    ...overrides,
  };
}
