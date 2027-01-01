import { randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  CUSTOM_BOARD_LIMITS,
  isGameMode,
  PROTOCOL_VERSION,
  validateCustomBoardConfig,
  type DailySubmitRequest,
  type GameMode,
  type LeaderboardEntry,
  type MatchProgressDisplay,
  type SoloPresetId,
  type SoloRunRecord,
  type UserProfile,
  type UserSettings,
  type UserSoundPresetId,
} from '@minesweeper/protocol';
import { AuthError, type AuthService } from '../auth/authService';
import type { ServerConfig } from '../config';
import type { DailyService } from '../daily/dailyService';
import type { MatchManager } from '../game/matchManager';
import {
  parseModeFilter,
  parseProfileScope,
  parseQueueFilter,
  ProfileService,
} from '../profile/profileService';
import type { RoomManager } from '../rooms/roomManager';
import type { TournamentManager } from '../tournaments/tournamentManager';
import {
  resolveUserSettings,
  toPublicUser,
  type FeedbackBreadcrumb,
  type FeedbackBreadcrumbCategory,
  type FeedbackEntry,
  type StorageRepository,
} from '../storage/repository';
import {
  HttpRateLimiter,
  parseTrustedProxies,
  resolveClientIp,
  type RateLimitRule,
} from './rateLimit';

const FEEDBACK_MAX_LENGTH = 2000;
const FEEDBACK_AUTH_RULE: RateLimitRule = { maxRequests: 5, windowMs: 10 * 60_000 };
const FEEDBACK_AUTH_IP_RULE: RateLimitRule = { maxRequests: 15, windowMs: 15 * 60_000 };
const FEEDBACK_ANON_RULE: RateLimitRule = { maxRequests: 3, windowMs: 15 * 60_000 };
const FEEDBACK_BURST_RULE: RateLimitRule = { maxRequests: 20, windowMs: 60_000 };
const REGISTER_IP_RULE: RateLimitRule = { maxRequests: 5, windowMs: 60 * 60_000 };
const GLOBAL_API_WRITE_RULE: RateLimitRule = { maxRequests: 120, windowMs: 60_000 };
const FEEDBACK_MAX_BREADCRUMBS = 50;
const VALID_BREADCRUMB_CATS = new Set<FeedbackBreadcrumbCategory>([
  'nav',
  'modal',
  'action',
  'game',
  'error',
  'network',
]);
const BREADCRUMB_REDACT_BEARER = /bearer\s+[a-z0-9._~+/-]+/gi;
const BREADCRUMB_REDACT_KV =
  /(password|passwd|pwd|token|secret|authorization|auth|apikey|api_key)\s*[:=]\s*["']?[^\s,"';&}]+/gi;
const BREADCRUMB_REDACT_JWT = /\beyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{6,}\b/g;

function sanitizeFeedbackText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  let cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  cleaned = cleaned.replace(BREADCRUMB_REDACT_BEARER, 'Bearer [redacted]');
  cleaned = cleaned.replace(BREADCRUMB_REDACT_KV, '$1=[redacted]');
  cleaned = cleaned.replace(BREADCRUMB_REDACT_JWT, '[redacted-jwt]');
  return cleaned.slice(0, maxLen);
}

function sanitizeFeedbackBreadcrumbs(raw: unknown, fallbackTs: number): FeedbackBreadcrumb[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const tail = raw.length > FEEDBACK_MAX_BREADCRUMBS ? raw.slice(-FEEDBACK_MAX_BREADCRUMBS) : raw;
  const out: FeedbackBreadcrumb[] = [];
  for (const item of tail) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const cat = typeof rec.cat === 'string' && VALID_BREADCRUMB_CATS.has(rec.cat as FeedbackBreadcrumbCategory)
      ? (rec.cat as FeedbackBreadcrumbCategory)
      : null;
    const type = sanitizeFeedbackText(rec.type, 48);
    if (!cat || !type) continue;
    const ts = typeof rec.ts === 'number' && Number.isFinite(rec.ts) && rec.ts > 0 ? Math.round(rec.ts) : fallbackTs;
    const detail = sanitizeFeedbackText(rec.detail, 120);
    out.push(detail ? { ts, cat, type, detail } : { ts, cat, type });
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeFeedbackField(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return 'unknown';
  const cleaned = value.trim().slice(0, maxLen);
  return cleaned || 'unknown';
}

const VALID_SOUND_PRESETS = new Set<UserSoundPresetId>([
  'off',
  'mat_tok',
  'thock',
  'soft_drop',
  'muted_retro',
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

function sendJson(
  res: ServerResponse,
  statusCode: number,
  data: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendRateLimited(res: ServerResponse, retryAfterSec: number, message: string): void {
  const safeRetryAfter = Math.max(1, Math.ceil(retryAfterSec));
  sendJson(
    res,
    429,
    {
      code: 'RATE_LIMITED',
      message,
      retryAfterSec: safeRetryAfter,
    },
    { 'Retry-After': String(safeRetryAfter) },
  );
}

async function readJsonBody(req: IncomingMessage, maxBytes = 32768): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new AuthError('INVALID_PAYLOAD', 'Request body too large', 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Not an object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new AuthError('INVALID_PAYLOAD', 'Malformed JSON body', 400);
  }
}

interface ResolvedAndroidRelease {
  readonly versionCode: number;
  readonly versionName: string;
  readonly downloadUrl: string;
  readonly minSupportedVersionCode: number;
  readonly changelog?: string;
  readonly apkFileName: string;
  readonly apkPath: string;
  readonly apkSizeBytes: number;
}

const SAFE_APK_FILENAME_RE = /^[a-zA-Z0-9._-]+\.apk$/i;

function resolveSafeApkPath(releaseDir: string, rawFileName: string): string | null {
  if (!rawFileName || rawFileName.includes('..') || rawFileName.includes('/') || rawFileName.includes('\\')) {
    return null;
  }
  if (!SAFE_APK_FILENAME_RE.test(rawFileName)) {
    return null;
  }
  const baseDir = path.resolve(releaseDir);
  const candidate = path.resolve(baseDir, rawFileName);
  if (!candidate.startsWith(baseDir + path.sep)) {
    return null;
  }
  return candidate;
}

async function readAndroidRelease(appReleaseDir: string): Promise<ResolvedAndroidRelease | null> {
  const metaPath = path.join(appReleaseDir, 'version.json');
  let parsed: Record<string, unknown>;
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const obj = JSON.parse(raw);
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return null;
    parsed = obj as Record<string, unknown>;
  } catch {
    return null;
  }

  const versionCode =
    typeof parsed.versionCode === 'number' && Number.isInteger(parsed.versionCode) && parsed.versionCode > 0
      ? parsed.versionCode
      : null;
  const versionName =
    typeof parsed.versionName === 'string' && parsed.versionName.trim().length > 0
      ? parsed.versionName.trim().slice(0, 32)
      : null;
  if (versionCode === null || versionName === null) {
    return null;
  }

  const apkFileName =
    typeof parsed.apkFileName === 'string' && parsed.apkFileName.trim().length > 0
      ? parsed.apkFileName.trim()
      : 'app-release.apk';
  const apkPath = resolveSafeApkPath(appReleaseDir, apkFileName);
  if (!apkPath) return null;

  let apkSizeBytes: number;
  try {
    const stat = await fs.stat(apkPath);
    if (!stat.isFile()) return null;
    apkSizeBytes = stat.size;
  } catch {
    return null;
  }

  const rawMin =
    typeof parsed.minSupportedVersionCode === 'number' &&
    Number.isInteger(parsed.minSupportedVersionCode) &&
    parsed.minSupportedVersionCode > 0
      ? parsed.minSupportedVersionCode
      : 1;
  const minSupportedVersionCode = Math.min(rawMin, versionCode);

  const rawDownloadUrl =
    typeof parsed.downloadUrl === 'string' && parsed.downloadUrl.trim().length > 0
      ? parsed.downloadUrl.trim()
      : '/api/app-download';
  const downloadUrl =
    rawDownloadUrl.startsWith('/') ||
    rawDownloadUrl.startsWith('https://') ||
    rawDownloadUrl.startsWith('http://')
      ? rawDownloadUrl
      : '/api/app-download';

  const changelog =
    typeof parsed.changelog === 'string' && parsed.changelog.trim().length > 0
      ? parsed.changelog.trim().slice(0, 300)
      : undefined;

  return {
    versionCode,
    versionName,
    downloadUrl,
    minSupportedVersionCode,
    ...(changelog ? { changelog } : {}),
    apkFileName,
    apkPath,
    apkSizeBytes,
  };
}

async function resolveFallbackApkFile(appReleaseDir: string): Promise<{ apkPath: string; apkSizeBytes: number } | null> {
  const apkPath = resolveSafeApkPath(appReleaseDir, 'app-release.apk');
  if (!apkPath) return null;
  try {
    const stat = await fs.stat(apkPath);
    if (!stat.isFile()) return null;
    return { apkPath, apkSizeBytes: stat.size };
  } catch {
    return null;
  }
}

export interface ApiDeps {
  readonly config: ServerConfig;
  readonly storage: StorageRepository;
  readonly authService: AuthService;
  readonly dailyService?: DailyService;
  readonly matchManager: MatchManager;
  readonly roomManager: RoomManager;
  readonly tournamentManager?: TournamentManager;
  readonly isUserOnline?: (userId: string) => boolean;
  readonly getOnlineCount?: () => number;
}

export type ApiHandler = ((req: IncomingMessage, res: ServerResponse) => Promise<void>) & {
  dispose(): void;
};

export function createApiHandler(deps: ApiDeps): ApiHandler {
  const profileService = new ProfileService(
    deps.storage,
    deps.isUserOnline ?? (() => false),
    deps.config.clockNowMs,
  );
  const trustedProxies = parseTrustedProxies(deps.config.trustProxy);
  const bypassUsers = new Set(
    deps.config.rateLimitBypassUsers.map((u) => u.trim().toLowerCase()).filter(Boolean),
  );
  const httpRateLimiter = new HttpRateLimiter();
  httpRateLimiter.startCleanup(deps.config.clockNowMs);

  const isBypassed = (user: UserProfile | null): boolean =>
    Boolean(user && !user.isGuest && bypassUsers.has(user.username.trim().toLowerCase()));

  const resolveBearerUser = async (req: IncomingMessage) => {
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return { hasToken: false, user: null };
    const user = await deps.authService.resolveToken(token);
    return { hasToken: true, user };
  };

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    // Minimal CORS support for local Vite dev proxy or future app clients.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      const isApiWrite =
        pathname.startsWith('/api/') &&
        (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE');
      const nowMs = deps.config.clockNowMs();
      const clientIp = isApiWrite ? resolveClientIp(req, trustedProxies) : '';
      let mutatingUser: UserProfile | null = null;
      let bypassed = false;
      if (isApiWrite) {
        const authResult = await resolveBearerUser(req);
        mutatingUser = authResult.user;
        bypassed = isBypassed(mutatingUser);
        if (!bypassed) {
          const globalRes = httpRateLimiter.consume(
            `api-write:ip:${clientIp}`,
            GLOBAL_API_WRITE_RULE,
            nowMs,
          );
          if (!globalRes.allowed) {
            sendRateLimited(
              res,
              globalRes.retryAfterSec,
              'Too many requests. Please slow down and try again shortly.',
            );
            return;
          }
        }
      }
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          protocolVersion: PROTOCOL_VERSION,
          serverNowMs: deps.config.clockNowMs(),
          activeMatches: deps.matchManager.activeCount,
          activeRooms: deps.roomManager.activeCount,
          onlinePlayers: deps.getOnlineCount?.() ?? 0,
        });
        return;
      }

      if (method === 'GET' && (pathname === '/api/app-version' || pathname === '/api/mobile/version')) {
        const release = await readAndroidRelease(deps.config.appReleaseDir);
        if (!release) {
          sendJson(res, 200, { available: false });
          return;
        }
        sendJson(res, 200, {
          available: true,
          versionCode: release.versionCode,
          versionName: release.versionName,
          downloadUrl: release.downloadUrl,
          apkSizeBytes: release.apkSizeBytes,
          minSupportedVersionCode: release.minSupportedVersionCode,
          ...(release.changelog ? { changelog: release.changelog } : {}),
        });
        return;
      }

      if (
        (method === 'GET' || method === 'HEAD') &&
        (pathname === '/api/app-download' || pathname === '/downloads/mineduel-latest.apk')
      ) {
        const release = await readAndroidRelease(deps.config.appReleaseDir);
        const fallback = release ? null : await resolveFallbackApkFile(deps.config.appReleaseDir);
        const apkPath = release?.apkPath ?? fallback?.apkPath ?? null;
        const apkSizeBytes = release?.apkSizeBytes ?? fallback?.apkSizeBytes ?? null;
        if (!apkPath || apkSizeBytes === null) {
          sendJson(res, 404, {
            code: 'NOT_FOUND',
            message: 'No Android APK release is currently available.',
          });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="MineDuel-latest.apk"',
          'Content-Length': String(apkSizeBytes),
          'Cache-Control': 'no-store',
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const stream = createReadStream(apkPath);
        stream.on('error', () => {
          if (!res.headersSent) {
            sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Failed to stream APK file.' });
          } else {
            res.destroy();
          }
        });
        res.on('close', () => {
          stream.destroy();
        });
        stream.pipe(res);
        return;
      }

      if (method === 'POST' && pathname === '/api/feedback') {
        if (!bypassed) {
          const burstRes = httpRateLimiter.consume(
            `feedback-burst:ip:${clientIp}`,
            FEEDBACK_BURST_RULE,
            nowMs,
          );
          if (!burstRes.allowed) {
            sendRateLimited(
              res,
              burstRes.retryAfterSec,
              'Too many feedback attempts. Please wait a moment and try again.',
            );
            return;
          }
          if (mutatingUser) {
            const userLimit = httpRateLimiter.check(
              `feedback:user:${mutatingUser.userId}`,
              FEEDBACK_AUTH_RULE,
              nowMs,
            );
            if (!userLimit.allowed) {
              sendRateLimited(
                res,
                userLimit.retryAfterSec,
                'Too many feedback submissions. Please wait a few minutes and try again.',
              );
              return;
            }
            const authIpLimit = httpRateLimiter.check(
              `feedback-auth:ip:${clientIp}`,
              FEEDBACK_AUTH_IP_RULE,
              nowMs,
            );
            if (!authIpLimit.allowed) {
              sendRateLimited(
                res,
                authIpLimit.retryAfterSec,
                'Too many feedback submissions from this network. Please try again later.',
              );
              return;
            }
          } else {
            const anonLimit = httpRateLimiter.check(
              `feedback:ip:${clientIp}`,
              FEEDBACK_ANON_RULE,
              nowMs,
            );
            if (!anonLimit.allowed) {
              sendRateLimited(
                res,
                anonLimit.retryAfterSec,
                'Too many feedback submissions. Please wait a few minutes and try again.',
              );
              return;
            }
          }
        }
        const body = await readJsonBody(req, 32768);
        if (typeof body.message !== 'string') {
          sendJson(res, 400, {
            code: 'INVALID_PAYLOAD',
            message: 'Feedback message is required.',
          });
          return;
        }
        const message = body.message.trim();
        if (message.length === 0) {
          sendJson(res, 400, {
            code: 'INVALID_PAYLOAD',
            message: 'Feedback message cannot be empty.',
          });
          return;
        }
        if (message.length > FEEDBACK_MAX_LENGTH) {
          sendJson(res, 400, {
            code: 'INVALID_PAYLOAD',
            message: `Feedback message must be ${FEEDBACK_MAX_LENGTH} characters or fewer.`,
          });
          return;
        }
        const breadcrumbs = sanitizeFeedbackBreadcrumbs(body.breadcrumbs, nowMs);
        const includeUsername = body.includeUsername === true;
        const authUser =
          includeUsername && mutatingUser
            ? { userId: mutatingUser.userId, username: mutatingUser.username }
            : null;
        const entry: FeedbackEntry = {
          id: `fb_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
          timestamp: new Date(nowMs).toISOString(),
          message,
          theme: sanitizeFeedbackField(body.theme, 32),
          mode: sanitizeFeedbackField(body.mode, 32),
          viewport: sanitizeFeedbackField(body.viewport, 64),
          platform: sanitizeFeedbackField(body.platform, 64),
          ...(authUser ? { userId: authUser.userId, username: authUser.username } : {}),
          ...(breadcrumbs ? { breadcrumbs } : {}),
        };
        if (!bypassed) {
          if (mutatingUser) {
            httpRateLimiter.record(`feedback:user:${mutatingUser.userId}`, FEEDBACK_AUTH_RULE, nowMs);
            httpRateLimiter.record(`feedback-auth:ip:${clientIp}`, FEEDBACK_AUTH_IP_RULE, nowMs);
          } else {
            httpRateLimiter.record(`feedback:ip:${clientIp}`, FEEDBACK_ANON_RULE, nowMs);
          }
        }
        await deps.storage.appendFeedback(entry);
        sendJson(res, 201, { ok: true, id: entry.id, timestamp: entry.timestamp });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/guest') {
        const body = await readJsonBody(req);
        const result = await deps.authService.createGuest(
          typeof body.displayName === 'string' ? body.displayName : undefined,
        );
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        if (!bypassed) {
          const regLimit = httpRateLimiter.consume(
            `register:ip:${clientIp}`,
            REGISTER_IP_RULE,
            nowMs,
          );
          if (!regLimit.allowed) {
            sendRateLimited(
              res,
              regLimit.retryAfterSec,
              'Too many accounts registered from this network. Please try again later.',
            );
            return;
          }
        }
        const body = await readJsonBody(req);
        const result = await deps.authService.register(body.username, body.password);
        sendJson(res, 201, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const result = await deps.authService.login(body.username, body.password);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Missing bearer token' });
          return;
        }
        if (!user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Invalid session token' });
          return;
        }
        sendJson(res, 200, { user });
        return;
      }

      if (method === 'GET' && pathname === '/api/leaderboard') {
        const modeParam = url.searchParams.get('mode') ?? 'no_guess';
        const mode: GameMode = isGameMode(modeParam) ? modeParam : 'no_guess';
        const users = await deps.storage.listUsers();
        const registeredUsers = users.filter((u) => !u.isGuest);
        const sorted = [...registeredUsers].sort((a, b) =>
          mode === 'no_guess' ? b.noGuessElo - a.noGuessElo : b.classicElo - a.classicElo,
        );
        const entries: LeaderboardEntry[] = sorted.slice(0, 50).map((u, idx) => ({
          rank: idx + 1,
          userId: u.userId,
          username: u.username,
          isGuest: u.isGuest,
          elo: mode === 'no_guess' ? u.noGuessElo : u.classicElo,
          wins: mode === 'no_guess' ? u.noGuessWins : u.classicWins,
          losses: mode === 'no_guess' ? u.noGuessLosses : u.classicLosses,
          draws: mode === 'no_guess' ? u.noGuessDraws : u.classicDraws,
        }));
        sendJson(res, 200, { mode, entries });
        return;
      }

      if (method === 'GET' && pathname === '/api/matches/recent') {
        const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? 20) || 20));
        const { user } = await resolveBearerUser(req);
        if (!user) {
          sendJson(res, 200, { matches: [] });
          return;
        }
        const matches = await deps.storage.listRecentMatches(limit, user.userId);
        sendJson(res, 200, { matches });
        return;
      }

      if (method === 'GET' && pathname === '/api/settings') {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        if (user.isGuest) {
          sendJson(res, 403, {
            code: 'GUEST_RANKED_FORBIDDEN',
            message: 'Registered account required for synced settings',
          });
          return;
        }
        const stored = await deps.storage.getUserById(user.userId);
        if (!stored) {
          sendJson(res, 404, { code: 'NOT_FOUND', message: 'User not found' });
          return;
        }
        sendJson(res, 200, { settings: resolveUserSettings(stored) });
        return;
      }

      if ((method === 'PATCH' || method === 'PUT') && pathname === '/api/settings') {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        if (user.isGuest) {
          sendJson(res, 403, {
            code: 'GUEST_RANKED_FORBIDDEN',
            message: 'Registered account required for synced settings',
          });
          return;
        }
        const stored = await deps.storage.getUserById(user.userId);
        if (!stored) {
          sendJson(res, 404, { code: 'NOT_FOUND', message: 'User not found' });
          return;
        }
        const body = await readJsonBody(req);
        const current = resolveUserSettings(stored);
        let soundPreset = current.soundPreset;
        let soundVolume = current.soundVolume;
        let enableAnimations = current.enableAnimations;
        let leftClickChord = current.leftClickChord;
        let matchProgressDisplay = current.matchProgressDisplay;
        let dangerAlertEnabled = current.dangerAlertEnabled;
        let isProfilePublic = current.isProfilePublic;
        let dailyDefaultPublic = current.dailyDefaultPublic;
        let lastLobbyMode = current.lastLobbyMode;
        let lastLobbyRanked = current.lastLobbyRanked;
        let lastSoloMode = current.lastSoloMode;
        let lastSoloPreset = current.lastSoloPreset;
        let lastSoloCustomWidth = current.lastSoloCustomWidth;
        let lastSoloCustomHeight = current.lastSoloCustomHeight;
        let lastSoloCustomMines = current.lastSoloCustomMines;

        if ('soundPreset' in body) {
          if (typeof body.soundPreset !== 'string' || !VALID_SOUND_PRESETS.has(body.soundPreset as UserSoundPresetId)) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid soundPreset' });
            return;
          }
          soundPreset = body.soundPreset as UserSoundPresetId;
        }
        if ('soundVolume' in body) {
          if (typeof body.soundVolume !== 'number' || !Number.isFinite(body.soundVolume) || body.soundVolume < 0 || body.soundVolume > 1) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'soundVolume must be a finite number between 0 and 1' });
            return;
          }
          soundVolume = body.soundVolume;
        }
        if ('enableAnimations' in body) {
          if (typeof body.enableAnimations !== 'boolean') {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'enableAnimations must be a boolean' });
            return;
          }
          enableAnimations = body.enableAnimations;
        }
        if ('leftClickChord' in body) {
          if (typeof body.leftClickChord !== 'boolean') {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'leftClickChord must be a boolean' });
            return;
          }
          leftClickChord = body.leftClickChord;
        }
        if ('matchProgressDisplay' in body) {
          if (
            body.matchProgressDisplay !== 'both' &&
            body.matchProgressDisplay !== 'opponent' &&
            body.matchProgressDisplay !== 'self'
          ) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid matchProgressDisplay' });
            return;
          }
          matchProgressDisplay = body.matchProgressDisplay as MatchProgressDisplay;
        }
        if ('dangerAlertEnabled' in body) {
          if (typeof body.dangerAlertEnabled !== 'boolean') {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'dangerAlertEnabled must be a boolean' });
            return;
          }
          dangerAlertEnabled = body.dangerAlertEnabled;
        }
        if ('isProfilePublic' in body) {
          if (typeof body.isProfilePublic !== 'boolean') {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'isProfilePublic must be a boolean' });
            return;
          }
          isProfilePublic = body.isProfilePublic;
        }
        if ('dailyDefaultPublic' in body) {
          if (typeof body.dailyDefaultPublic !== 'boolean') {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'dailyDefaultPublic must be a boolean' });
            return;
          }
          dailyDefaultPublic = body.dailyDefaultPublic;
        }
        if ('lastLobbyMode' in body) {
          if (typeof body.lastLobbyMode !== 'string' || !isGameMode(body.lastLobbyMode)) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid lastLobbyMode' });
            return;
          }
          lastLobbyMode = body.lastLobbyMode;
        }
        if ('lastLobbyRanked' in body) {
          if (typeof body.lastLobbyRanked !== 'boolean' && body.lastLobbyRanked !== null) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'lastLobbyRanked must be a boolean or null' });
            return;
          }
          lastLobbyRanked = body.lastLobbyRanked;
        }
        if ('lastSoloMode' in body) {
          if (typeof body.lastSoloMode !== 'string' || !isGameMode(body.lastSoloMode)) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid lastSoloMode' });
            return;
          }
          lastSoloMode = body.lastSoloMode;
        }
        if ('lastSoloPreset' in body) {
          if (
            body.lastSoloPreset !== 'beginner' &&
            body.lastSoloPreset !== 'intermediate' &&
            body.lastSoloPreset !== 'expert' &&
            body.lastSoloPreset !== 'custom'
          ) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid lastSoloPreset' });
            return;
          }
          lastSoloPreset = body.lastSoloPreset as SoloPresetId;
        }
        if ('lastSoloCustomWidth' in body) {
          if (
            typeof body.lastSoloCustomWidth !== 'number' ||
            !Number.isInteger(body.lastSoloCustomWidth) ||
            body.lastSoloCustomWidth < CUSTOM_BOARD_LIMITS.minWidth ||
            body.lastSoloCustomWidth > CUSTOM_BOARD_LIMITS.maxWidth
          ) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid lastSoloCustomWidth' });
            return;
          }
          lastSoloCustomWidth = body.lastSoloCustomWidth;
        }
        if ('lastSoloCustomHeight' in body) {
          if (
            typeof body.lastSoloCustomHeight !== 'number' ||
            !Number.isInteger(body.lastSoloCustomHeight) ||
            body.lastSoloCustomHeight < CUSTOM_BOARD_LIMITS.minHeight ||
            body.lastSoloCustomHeight > CUSTOM_BOARD_LIMITS.maxHeight
          ) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid lastSoloCustomHeight' });
            return;
          }
          lastSoloCustomHeight = body.lastSoloCustomHeight;
        }
        if ('lastSoloCustomMines' in body) {
          const maxMinesTotal = CUSTOM_BOARD_LIMITS.maxWidth * CUSTOM_BOARD_LIMITS.maxHeight;
          if (
            typeof body.lastSoloCustomMines !== 'number' ||
            !Number.isInteger(body.lastSoloCustomMines) ||
            body.lastSoloCustomMines < CUSTOM_BOARD_LIMITS.minMines ||
            body.lastSoloCustomMines > maxMinesTotal
          ) {
            sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid lastSoloCustomMines' });
            return;
          }
          lastSoloCustomMines = body.lastSoloCustomMines;
        }

        const nextSettings: UserSettings = {
          soundPreset,
          soundVolume,
          enableAnimations,
          leftClickChord,
          matchProgressDisplay,
          dangerAlertEnabled,
          isProfilePublic,
          dailyDefaultPublic,
          ...(lastLobbyMode !== undefined ? { lastLobbyMode } : {}),
          ...(lastLobbyRanked !== undefined ? { lastLobbyRanked } : {}),
          ...(lastSoloMode !== undefined ? { lastSoloMode } : {}),
          ...(lastSoloPreset !== undefined ? { lastSoloPreset } : {}),
          ...(lastSoloCustomWidth !== undefined ? { lastSoloCustomWidth } : {}),
          ...(lastSoloCustomHeight !== undefined ? { lastSoloCustomHeight } : {}),
          ...(lastSoloCustomMines !== undefined ? { lastSoloCustomMines } : {}),
        };
        const updated = {
          ...stored,
          isProfilePublic,
          settings: nextSettings,
        };
        await deps.storage.saveUser(updated);
        sendJson(res, 200, { settings: nextSettings, user: toPublicUser(updated) });
        return;
      }

      if (method === 'POST' && pathname === '/api/profile/visibility') {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        if (user.isGuest) {
          sendJson(res, 403, {
            code: 'GUEST_RANKED_FORBIDDEN',
            message: 'Registered account required for profile settings',
          });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.isProfilePublic !== 'boolean') {
          sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'isProfilePublic must be a boolean' });
          return;
        }
        const updated = await profileService.updateVisibility(user.userId, body.isProfilePublic);
        if (!updated) {
          sendJson(res, 404, { code: 'NOT_FOUND', message: 'Profile not found' });
          return;
        }
        sendJson(res, 200, updated);
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/profile/')) {
        const rest = pathname.slice('/api/profile/'.length);
        const { user: viewer } = await resolveBearerUser(req);
        const viewerId = viewer?.userId ?? null;

        if (rest.endsWith('/matches')) {
          const usernameOrId = decodeURIComponent(rest.slice(0, -'/matches'.length));
          const queue = parseQueueFilter(url.searchParams.get('queue'));
          const mode = parseModeFilter(url.searchParams.get('mode'));
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50));
          const matchesRes = await profileService.getProfileMatches(usernameOrId, viewerId, queue, mode, limit);
          if (!matchesRes) {
            sendJson(res, 404, { code: 'NOT_FOUND', message: 'Profile not found' });
            return;
          }
          sendJson(res, 200, matchesRes);
          return;
        }

        const usernameOrId = decodeURIComponent(rest);
        const scope = parseProfileScope(url.searchParams.get('scope'));
        const profile = await profileService.getProfile(usernameOrId, viewerId, scope);
        if (!profile) {
          sendJson(res, 404, { code: 'NOT_FOUND', message: 'Profile not found' });
          return;
        }
        sendJson(res, 200, profile);
        return;
      }

      if (method === 'GET' && pathname === '/api/daily') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { user } = await resolveBearerUser(req);
        const dateParam = url.searchParams.get('date') ?? undefined;
        const overview = await deps.dailyService.getOverview(user, dateParam);
        sendJson(res, 200, overview);
        return;
      }

      if (method === 'GET' && pathname === '/api/daily/history') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { user } = await resolveBearerUser(req);
        const history = await deps.dailyService.getHistory(user);
        sendJson(res, 200, history);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/start') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req);
        const requestedDate = typeof body.date === 'string' ? body.date : undefined;
        const started = await deps.dailyService.startDaily(user, requestedDate);
        sendJson(res, 200, started);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/submit') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req, 262144);
        const result = await deps.dailyService.submitAttempt(user, body as unknown as DailySubmitRequest);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/share') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req);
        const result = await deps.dailyService.shareReplay(user, {
          date: typeof body.date === 'string' ? body.date : undefined,
          replayId: typeof body.replayId === 'string' ? body.replayId : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/visibility') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.isPublic !== 'boolean') {
          sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'isPublic must be a boolean' });
          return;
        }
        const result = await deps.dailyService.setPlayVisibility(user, {
          date: typeof body.date === 'string' ? body.date : undefined,
          replayId: typeof body.replayId === 'string' ? body.replayId : undefined,
          isPublic: body.isPublic,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/visibility/default') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.isPublic !== 'boolean') {
          sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'isPublic must be a boolean' });
          return;
        }
        const result = await deps.dailyService.setDefaultVisibility(user, body.isPublic);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/visibility/bulk') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.isPublic !== 'boolean') {
          sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'isPublic must be a boolean' });
          return;
        }
        const result = await deps.dailyService.setAllVisibility(user, body.isPublic);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/daily/activity') {
        if (!deps.dailyService) {
          sendJson(res, 503, { code: 'UNAVAILABLE', message: 'Daily service unavailable' });
          return;
        }
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const result = await deps.dailyService.recordActivity(user);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/solo/runs') {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const runs = await deps.storage.listSoloRuns(user.userId);
        sendJson(res, 200, { runs });
        return;
      }

      if (method === 'POST' && pathname === '/api/solo/runs') {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const body = await readJsonBody(req, 262144);
        const validPresets = new Set<SoloPresetId>(['beginner', 'intermediate', 'expert', 'custom']);
        const validatedMode: GameMode | null = isGameMode(body.mode) ? body.mode : null;
        const boardRes = validateCustomBoardConfig(body.boardConfig, validatedMode ?? 'classic');
        const startCell = body.startCell as { x?: unknown; y?: unknown } | undefined;
        const clicks = body.clicks as { left?: unknown; right?: unknown; chord?: unknown; wasted?: unknown } | undefined;
        if (
          typeof body.id !== 'string' ||
          !/^[a-zA-Z0-9_-]{4,80}$/.test(body.id) ||
          validatedMode === null ||
          typeof body.preset !== 'string' ||
          !validPresets.has(body.preset as SoloPresetId) ||
          !boardRes.ok ||
          typeof body.seed !== 'string' ||
          body.seed.length === 0 ||
          body.seed.length > 64 ||
          !Array.isArray(body.mines) ||
          body.mines.length !== boardRes.value.mines ||
          !body.mines.every((idx) => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < boardRes.value.width * boardRes.value.height) ||
          !startCell ||
          typeof startCell.x !== 'number' ||
          typeof startCell.y !== 'number' ||
          typeof body.threeBv !== 'number' ||
          !Number.isFinite(body.threeBv) ||
          typeof body.won !== 'boolean' ||
          typeof body.elapsedMs !== 'number' ||
          !Number.isFinite(body.elapsedMs) ||
          typeof body.penaltyMs !== 'number' ||
          !Number.isFinite(body.penaltyMs) ||
          typeof body.finalTimeMs !== 'number' ||
          !Number.isFinite(body.finalTimeMs) ||
          typeof body.mistakeCount !== 'number' ||
          !Number.isFinite(body.mistakeCount) ||
          !clicks ||
          typeof clicks.left !== 'number' ||
          typeof clicks.right !== 'number' ||
          typeof clicks.chord !== 'number' ||
          typeof clicks.wasted !== 'number' ||
          typeof body.flagCount !== 'number' ||
          typeof body.threeBvPerSec !== 'number' ||
          typeof body.efficiency !== 'number' ||
          !Array.isArray(body.moves) ||
          body.moves.length > 5000 ||
          typeof body.createdAtMs !== 'number' ||
          !Number.isFinite(body.createdAtMs)
        ) {
          sendJson(res, 400, { code: 'INVALID_PAYLOAD', message: 'Invalid solo run payload' });
          return;
        }
        const run: SoloRunRecord = {
          id: body.id,
          mode: validatedMode,
          preset: body.preset as SoloPresetId,
          boardConfig: boardRes.value,
          seed: body.seed,
          mines: body.mines as number[],
          startCell: { x: startCell.x, y: startCell.y },
          threeBv: body.threeBv,
          noGuessFallback: Boolean(body.noGuessFallback),
          won: body.won,
          elapsedMs: Math.max(0, body.elapsedMs),
          penaltyMs: Math.max(0, body.penaltyMs),
          finalTimeMs: Math.max(0, body.finalTimeMs),
          mistakeCount: Math.max(0, Math.floor(body.mistakeCount)),
          clicks: {
            left: Math.max(0, Math.floor(clicks.left)),
            right: Math.max(0, Math.floor(clicks.right)),
            chord: Math.max(0, Math.floor(clicks.chord)),
            wasted: Math.max(0, Math.floor(clicks.wasted)),
          },
          flagCount: Math.max(0, Math.floor(body.flagCount)),
          threeBvPerSec: body.threeBvPerSec,
          efficiency: body.efficiency,
          moves: body.moves as SoloRunRecord['moves'],
          createdAtMs: body.createdAtMs,
        };
        await deps.storage.saveSoloRun(user.userId, run);
        if (deps.dailyService) {
          void deps.dailyService.recordLoginActivity(user.userId);
        }
        sendJson(res, 201, { run });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/solo/runs/')) {
        const { hasToken, user } = await resolveBearerUser(req);
        if (!hasToken || !user) {
          sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });
          return;
        }
        const runId = decodeURIComponent(pathname.slice('/api/solo/runs/'.length));
        const deleted = await deps.storage.deleteSoloRun(user.userId, runId);
        sendJson(res, 200, { ok: true, deleted });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/replays/')) {
        const replayId = decodeURIComponent(pathname.slice('/api/replays/'.length));
        const replay = await deps.storage.getReplay(replayId);
        if (!replay) {
          sendJson(res, 404, { code: 'NOT_FOUND', message: 'Replay not found' });
          return;
        }
        if (replay.isDaily === true && replay.isPublic !== true) {
          const { user } = await resolveBearerUser(req);
          const isOwner = Boolean(user && replay.players.some((p) => p.userId === user.userId));
          if (!isOwner) {
            sendJson(res, 403, {
              code: 'REPLAY_PRIVATE',
              message: 'This daily replay is private.',
            });
            return;
          }
        } else if (replay.tournament && replay.isPublic === false) {
          const { user } = await resolveBearerUser(req);
          const viewerId = user?.userId ?? null;
          const isPlayer = Boolean(viewerId && replay.players.some((p) => p.userId === viewerId));
          const allowedInTournament = Boolean(
            deps.tournamentManager?.canUserViewPrivateReplay(replay.tournament.tournamentId, viewerId),
          );
          if (!isPlayer && !allowedInTournament) {
            sendJson(res, 403, {
              code: 'REPLAY_PRIVATE',
              message: 'This tournament replay is private.',
            });
            return;
          }
        }
        sendJson(res, 200, replay);
        return;
      }

      if (method === 'GET' && pathname === '/api/tournaments') {
        const { user } = await resolveBearerUser(req);
        const tournaments = deps.tournamentManager?.listVisibleTournaments(user?.userId ?? null) ?? [];
        sendJson(res, 200, { tournaments });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/tournaments/')) {
        const codeOrId = decodeURIComponent(pathname.slice('/api/tournaments/'.length));
        const { user } = await resolveBearerUser(req);
        const tournament = deps.tournamentManager?.getSnapshot(codeOrId, user?.userId ?? null) ?? null;
        if (!tournament) {
          sendJson(res, 404, { code: 'TOURNAMENT_NOT_FOUND', message: 'Tournament not found' });
          return;
        }
        if (!tournament.config.isPublic) {
          const viewerId = user?.userId ?? null;
          const isMember = Boolean(
            viewerId &&
              (tournament.hostUserId === viewerId ||
                tournament.participants.some((p) => p.userId === viewerId)),
          );
          if (!isMember) {
            sendJson(res, 403, { code: 'UNAUTHORIZED', message: 'This tournament is private.' });
            return;
          }
        }
        sendJson(res, 200, { tournament });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/rooms/')) {
        const code = decodeURIComponent(pathname.slice('/api/rooms/'.length));
        const room = deps.roomManager.getRoomSnapshot(code);
        if (!room) {
          sendJson(res, 404, { code: 'ROOM_NOT_FOUND', message: 'Room not found' });
          return;
        }
        sendJson(res, 200, { room });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: 'Endpoint not found' });
        return;
      }

      // Serve built web app static files if configured.
      if (deps.config.staticDir && (method === 'GET' || method === 'HEAD')) {
        const resolvedRoot = path.resolve(deps.config.staticDir);
        const safeRel = path.normalize(pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
        let target = path.resolve(resolvedRoot, safeRel);
        if (!target.startsWith(resolvedRoot)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const reqHasExt = path.extname(pathname) !== '';
        try {
          const stat = await fs.stat(target);
          if (stat.isDirectory()) target = path.join(target, 'index.html');
        } catch {
          if (reqHasExt) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          target = path.join(resolvedRoot, 'index.html');
        }
        try {
          const content = await fs.readFile(target);
          const ext = path.extname(target).toLowerCase();
          const relFromRoot = path.relative(resolvedRoot, target).replace(/\\/g, '/');
          const cacheControl =
            relFromRoot === 'index.html' || relFromRoot === 'sw.js'
              ? 'no-cache'
              : relFromRoot.startsWith('assets/')
                ? 'public, max-age=31536000, immutable'
                : 'public, max-age=3600';
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
            'Cache-Control': cacheControl,
          });
          res.end(method === 'HEAD' ? undefined : content);
          return;
        } catch {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
      }

      res.writeHead(404);
      res.end('Not found');
    } catch (err) {
      if (err instanceof AuthError) {
        sendJson(res, err.statusCode, { code: err.code, message: err.message });
        return;
      }
      console.error('[http] Unhandled error:', err);
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Internal server error' });
    }
  };

  return Object.assign(handler, {
    dispose: () => {
      httpRateLimiter.dispose();
    },
  });
}
