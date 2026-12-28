import path from 'node:path';
import { DEFAULT_DAILY_SALT } from '@minesweeper/core';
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
  readonly rateLimitBypassUsers: readonly string[];
  readonly trustProxy: string;
  readonly dailySeedSalt: string;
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

export function parseRateLimitBypassUsers(raw: string | undefined): readonly string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter((u) => u.length > 0);
}

export function createDefaultConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const dataDir = overrides.dataDir ?? process.env.DATA_DIR ?? 'data';
  const matchFoundDelayMs =
    overrides.matchFoundDelayMs ??
    (overrides.countdownMs !== undefined && overrides.countdownMs < 1000
      ? 0
      : DEFAULT_MATCH_FOUND_DELAY_MS);
  const rawBypass = overrides.rateLimitBypassUsers;
  const rateLimitBypassUsers =
    rawBypass !== undefined
      ? rawBypass.map((u) => u.trim().toLowerCase()).filter((u) => u.length > 0)
      : parseRateLimitBypassUsers(process.env.RATE_LIMIT_BYPASS_USERS);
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
    rateLimitBypassUsers,
    trustProxy: overrides.trustProxy ?? process.env.TRUST_PROXY ?? 'loopback',
    dailySeedSalt: overrides.dailySeedSalt ?? process.env.DAILY_SEED_SALT ?? DEFAULT_DAILY_SALT,
  };
}
