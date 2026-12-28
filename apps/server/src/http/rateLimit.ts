import type { IncomingMessage } from 'node:http';
import { isIP, isIPv4 } from 'node:net';

export interface RateLimitRule {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly retryAfterSec: number;
  readonly remaining: number;
  readonly limit: number;
}

interface RateLimitBucket {
  timestamps: number[];
  maxWindowMs: number;
}

const LOOPBACK_IPS = ['127.0.0.1', '::1'] as const;
const MAX_BUCKETS_BEFORE_PRUNE = 10_000;

export function normalizeIp(raw: string | undefined): string {
  if (!raw) return 'unknown';
  let trimmed = raw.trim();
  if (!trimmed) return 'unknown';
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) return 'unknown';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const suffix = trimmed.slice(7);
    if (isIPv4(suffix)) {
      return suffix;
    }
  }
  return trimmed;
}

export function parseTrustedProxies(spec: string | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  const raw = (spec ?? '').trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'false') {
    return out;
  }
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === 'loopback') {
      for (const ip of LOOPBACK_IPS) {
        out.add(ip);
      }
      continue;
    }
    const normalized = normalizeIp(token);
    if (isIP(normalized) !== 0) {
      out.add(normalized);
    }
  }
  return out;
}

/**
 * Resolves the real client IP while blocking X-Forwarded-For spoofing.
 * Only trusts X-Forwarded-For when the direct socket address belongs to trustedProxies,
 * and scans right-to-left to return the first valid untrusted proxy-appended IP.
 */
export function resolveClientIp(
  req: Pick<IncomingMessage, 'headers' | 'socket'>,
  trustedProxies: ReadonlySet<string>,
): string {
  const socketIp = normalizeIp(req.socket?.remoteAddress);
  if (trustedProxies.size === 0 || !trustedProxies.has(socketIp)) {
    return socketIp;
  }

  const forwarded = req.headers['x-forwarded-for'];
  const combined = Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '');
  if (!combined) {
    return socketIp;
  }

  const parts = combined.split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const candidate = normalizeIp(parts[i]);
    if (isIP(candidate) === 0) continue;
    if (trustedProxies.has(candidate)) continue;
    return candidate;
  }

  return socketIp;
}

/**
 * Sliding-window in-memory HTTP rate limiter with periodic expiration pruning.
 */
export class HttpRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  private pruneBucket(bucket: RateLimitBucket, windowMs: number, nowMs: number): number[] {
    const cutoff = nowMs - windowMs;
    const arr = bucket.timestamps;
    let drop = 0;
    while (drop < arr.length && arr[drop]! <= cutoff) {
      drop++;
    }
    if (drop > 0) {
      arr.splice(0, drop);
    }
    return arr;
  }

  check(key: string, rule: RateLimitRule, nowMs: number): RateLimitResult {
    const bucket = this.buckets.get(key);
    if (!bucket) {
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: rule.maxRequests,
        limit: rule.maxRequests,
      };
    }

    const effectiveWindow = Math.max(bucket.maxWindowMs, rule.windowMs);
    this.pruneBucket(bucket, effectiveWindow, nowMs);
    if (bucket.timestamps.length === 0) {
      this.buckets.delete(key);
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: rule.maxRequests,
        limit: rule.maxRequests,
      };
    }

    const ruleCutoff = nowMs - rule.windowMs;
    let activeCount = 0;
    let oldestInRule: number | null = null;
    for (let i = 0; i < bucket.timestamps.length; i++) {
      const ts = bucket.timestamps[i]!;
      if (ts > ruleCutoff) {
        activeCount++;
        if (oldestInRule === null) oldestInRule = ts;
      }
    }

    if (activeCount >= rule.maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil(((oldestInRule ?? nowMs) + rule.windowMs - nowMs) / 1000),
      );
      return {
        allowed: false,
        retryAfterSec,
        remaining: 0,
        limit: rule.maxRequests,
      };
    }

    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, rule.maxRequests - activeCount),
      limit: rule.maxRequests,
    };
  }

  record(key: string, rule: RateLimitRule, nowMs: number): void {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= MAX_BUCKETS_BEFORE_PRUNE) {
        this.prune(nowMs);
      }
      bucket = { timestamps: [], maxWindowMs: rule.windowMs };
      this.buckets.set(key, bucket);
    } else if (rule.windowMs > bucket.maxWindowMs) {
      bucket.maxWindowMs = rule.windowMs;
    }
    this.pruneBucket(bucket, bucket.maxWindowMs, nowMs);
    bucket.timestamps.push(nowMs);
  }

  consume(key: string, rule: RateLimitRule, nowMs: number): RateLimitResult {
    const checkResult = this.check(key, rule, nowMs);
    if (!checkResult.allowed) {
      return checkResult;
    }
    this.record(key, rule, nowMs);
    return {
      ...checkResult,
      remaining: Math.max(0, checkResult.remaining - 1),
    };
  }

  prune(nowMs: number): number {
    let removed = 0;
    for (const [key, bucket] of this.buckets.entries()) {
      this.pruneBucket(bucket, bucket.maxWindowMs, nowMs);
      if (bucket.timestamps.length === 0) {
        this.buckets.delete(key);
        removed++;
      }
    }
    return removed;
  }

  size(): number {
    return this.buckets.size;
  }

  startCleanup(getNowMs: () => number, intervalMs = 5 * 60_000): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      this.prune(getNowMs());
    }, intervalMs);
    this.cleanupTimer.unref?.();
  }

  dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.buckets.clear();
  }
}
