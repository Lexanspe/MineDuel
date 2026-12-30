import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  DailyAttemptRecord,
  MatchSummaryRecord,
  SoloRunRecord,
  StoredReplay,
} from '@minesweeper/protocol';
import type { AnomalyLogEntry, FeedbackEntry, StorageRepository, StoredSession, StoredUser } from './repository';

/**
 * Zero-native-dependency persistent storage using atomic temp-file + rename JSON writes
 * and append-only JSONL for anomaly telemetry.
 */
export class FileStorage implements StorageRepository {
  private readonly usersPath: string;
  private readonly sessionsPath: string;
  private readonly matchesPath: string;
  private readonly anomaliesPath: string;
  private readonly feedbackPath: string;
  private readonly replaysDir: string;
  private readonly soloDir: string;
  private readonly dailyDir: string;

  private users = new Map<string, StoredUser>();
  private usernameIndex = new Map<string, string>();
  private sessions = new Map<string, StoredSession>();
  private matches: MatchSummaryRecord[] = [];
  private loaded = false;
  private dailyCache = new Map<string, DailyAttemptRecord[]>();
  private dailyLoadPromise: Promise<void> | null = null;
  private writeChains = new Map<string, Promise<void>>();

  constructor(private readonly dataDir: string) {
    this.usersPath = path.join(dataDir, 'users.json');
    this.sessionsPath = path.join(dataDir, 'sessions.json');
    this.matchesPath = path.join(dataDir, 'matches.json');
    this.anomaliesPath = path.join(dataDir, 'anomalies.jsonl');
    this.feedbackPath = path.join(dataDir, 'feedback.jsonl');
    this.replaysDir = path.join(dataDir, 'replays');
    this.soloDir = path.join(dataDir, 'solo-runs');
    this.dailyDir = path.join(dataDir, 'daily');
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(this.replaysDir, { recursive: true });
    await fs.mkdir(this.soloDir, { recursive: true });
    await fs.mkdir(this.dailyDir, { recursive: true });

    const loadJson = async <T>(filePath: string, fallback: T): Promise<T> => {
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        return JSON.parse(raw) as T;
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return fallback;
        throw err;
      }
    };

    const userList = await loadJson<StoredUser[]>(this.usersPath, []);
    this.users = new Map();
    this.usernameIndex = new Map();
    for (const u of userList) {
      this.users.set(u.userId, u);
      this.usernameIndex.set(u.username.toLowerCase(), u.userId);
    }

    const sessionList = await loadJson<StoredSession[]>(this.sessionsPath, []);
    this.sessions = new Map();
    for (const s of sessionList) {
      this.sessions.set(s.token, s);
    }

    this.matches = await loadJson<MatchSummaryRecord[]>(this.matchesPath, []);
    this.loaded = true;
  }

  private enqueueWrite(key: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.writeChains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.writeChains.set(key, next);
    return next;
  }

  private async atomicWriteJson(filePath: string, data: unknown): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data), 'utf8');
    await fs.rename(tmp, filePath);
  }

  async getUserById(userId: string): Promise<StoredUser | null> {
    await this.ensureLoaded();
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async getUserByUsername(username: string): Promise<StoredUser | null> {
    await this.ensureLoaded();
    const id = this.usernameIndex.get(username.toLowerCase());
    if (!id) return null;
    return this.getUserById(id);
  }

  async saveUser(user: StoredUser): Promise<void> {
    await this.ensureLoaded();
    const prev = this.users.get(user.userId);
    if (prev && prev.username.toLowerCase() !== user.username.toLowerCase()) {
      this.usernameIndex.delete(prev.username.toLowerCase());
    }
    this.users.set(user.userId, { ...user });
    this.usernameIndex.set(user.username.toLowerCase(), user.userId);
    await this.enqueueWrite('users', () => this.atomicWriteJson(this.usersPath, Array.from(this.users.values())));
  }

  async listUsers(): Promise<StoredUser[]> {
    await this.ensureLoaded();
    return Array.from(this.users.values(), (u) => ({ ...u }));
  }

  async saveSession(session: StoredSession): Promise<void> {
    await this.ensureLoaded();
    this.sessions.set(session.token, { ...session });
    await this.enqueueWrite('sessions', () =>
      this.atomicWriteJson(this.sessionsPath, Array.from(this.sessions.values())),
    );
  }

  async getSession(token: string): Promise<StoredSession | null> {
    await this.ensureLoaded();
    const s = this.sessions.get(token);
    return s ? { ...s } : null;
  }

  async deleteSession(token: string): Promise<void> {
    await this.ensureLoaded();
    this.sessions.delete(token);
    await this.enqueueWrite('sessions', () =>
      this.atomicWriteJson(this.sessionsPath, Array.from(this.sessions.values())),
    );
  }

  async saveMatch(match: MatchSummaryRecord): Promise<void> {
    await this.ensureLoaded();
    this.matches.unshift(structuredClone(match));
    if (this.matches.length > 500) {
      this.matches.length = 500;
    }
    await this.enqueueWrite('matches', () => this.atomicWriteJson(this.matchesPath, this.matches));
  }

  async listRecentMatches(limit: number, userId?: string): Promise<MatchSummaryRecord[]> {
    await this.ensureLoaded();
    const source = userId
      ? this.matches.filter((m) => m.players.some((p) => p.userId === userId))
      : this.matches;
    return source.slice(0, Math.max(0, limit)).map((m) => structuredClone(m));
  }

  private replayFilePath(replayId: string): string {
    const safe = replayId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.replaysDir, `${safe}.json`);
  }

  async saveReplay(replay: StoredReplay): Promise<void> {
    await this.ensureLoaded();
    const filePath = this.replayFilePath(replay.replayId);
    await this.enqueueWrite(`replay:${replay.replayId}`, () => this.atomicWriteJson(filePath, replay));
  }

  async getReplay(replayId: string): Promise<StoredReplay | null> {
    await this.ensureLoaded();
    try {
      const raw = await fs.readFile(this.replayFilePath(replayId), 'utf8');
      return JSON.parse(raw) as StoredReplay;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw err;
    }
  }

  async updateReplayPublic(replayId: string, isPublic: boolean): Promise<boolean> {
    await this.ensureLoaded();
    const filePath = this.replayFilePath(replayId);
    let updated = false;
    await this.enqueueWrite(`replay:${replayId}`, async () => {
      let existing: StoredReplay;
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        existing = JSON.parse(raw) as StoredReplay;
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
        throw err;
      }
      const next: StoredReplay = { ...existing, isPublic };
      await this.atomicWriteJson(filePath, next);
      updated = true;
    });
    return updated;
  }

  private dailyFilePath(date: string): string {
    const safe = date.replace(/[^0-9-]/g, '');
    return path.join(this.dailyDir, `${safe}.json`);
  }

  private async ensureDailyLoaded(): Promise<void> {
    await this.ensureLoaded();
    if (!this.dailyLoadPromise) {
      this.dailyLoadPromise = (async () => {
        const nextCache = new Map<string, DailyAttemptRecord[]>();
        let files: string[] = [];
        try {
          files = await fs.readdir(this.dailyDir);
        } catch (err: unknown) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        }
        const dateFileRe = /^(\d{4}-\d{2}-\d{2})\.json$/;
        for (const name of files) {
          const match = dateFileRe.exec(name);
          if (!match) continue;
          const date = match[1]!;
          try {
            const raw = await fs.readFile(path.join(this.dailyDir, name), 'utf8');
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              nextCache.set(date, parsed as DailyAttemptRecord[]);
            }
          } catch (err: unknown) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
          }
        }
        this.dailyCache = nextCache;
      })().catch((err) => {
        this.dailyLoadPromise = null;
        throw err;
      });
    }
    await this.dailyLoadPromise;
  }

  async getDailyAttempts(date: string): Promise<DailyAttemptRecord[]> {
    await this.ensureDailyLoaded();
    const list = this.dailyCache.get(date) ?? [];
    return list.map((a) => structuredClone(a));
  }

  async getDailyAttempt(date: string, userId: string): Promise<DailyAttemptRecord | null> {
    const attempts = await this.getDailyAttempts(date);
    return attempts.find((a) => a.userId === userId) ?? null;
  }

  async saveDailyAttempt(record: DailyAttemptRecord): Promise<void> {
    await this.ensureDailyLoaded();
    const filePath = this.dailyFilePath(record.date);
    await this.enqueueWrite(`daily:${record.date}`, async () => {
      const existing = this.dailyCache.get(record.date) ?? [];
      const next = [...existing.filter((a) => a.userId !== record.userId), structuredClone(record)];
      this.dailyCache.set(record.date, next);
      await this.atomicWriteJson(filePath, next);
    });
  }

  async updateDailyAttemptReplayPublic(
    date: string,
    userId: string,
    isPublic: boolean,
  ): Promise<DailyAttemptRecord | null> {
    await this.ensureDailyLoaded();
    const filePath = this.dailyFilePath(date);
    let result: DailyAttemptRecord | null = null;
    await this.enqueueWrite(`daily:${date}`, async () => {
      const existing = this.dailyCache.get(date);
      if (!existing) return;
      const idx = existing.findIndex((a) => a.userId === userId);
      if (idx === -1) return;
      const nextRec: DailyAttemptRecord = {
        ...existing[idx]!,
        isReplayPublic: isPublic,
      };
      const next = [...existing];
      next[idx] = nextRec;
      this.dailyCache.set(date, next);
      await this.atomicWriteJson(filePath, next);
      result = structuredClone(nextRec);
    });
    return result;
  }

  async listUserDailyAttempts(userId: string): Promise<DailyAttemptRecord[]> {
    await this.ensureDailyLoaded();
    const out: DailyAttemptRecord[] = [];
    for (const list of this.dailyCache.values()) {
      const found = list.find((a) => a.userId === userId);
      if (found) out.push(structuredClone(found));
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }

  async setAllUserDailyVisibility(
    userId: string,
    isPublic: boolean,
  ): Promise<{ updatedDays: number; updatedReplays: number }> {
    await this.ensureDailyLoaded();
    const targetDates: string[] = [];
    for (const [date, list] of this.dailyCache.entries()) {
      if (list.some((a) => a.userId === userId)) {
        targetDates.push(date);
      }
    }
    let updatedDays = 0;
    const replayIds = new Set<string>();
    for (const date of targetDates) {
      const filePath = this.dailyFilePath(date);
      await this.enqueueWrite(`daily:${date}`, async () => {
        const existing = this.dailyCache.get(date);
        if (!existing) return;
        const idx = existing.findIndex((a) => a.userId === userId);
        if (idx === -1) return;
        const cur = existing[idx]!;
        const nextRec: DailyAttemptRecord = { ...cur, isReplayPublic: isPublic };
        const next = [...existing];
        next[idx] = nextRec;
        this.dailyCache.set(date, next);
        await this.atomicWriteJson(filePath, next);
        updatedDays += 1;
        replayIds.add(cur.replayId);
        for (const rid of cur.retryReplayIds ?? []) {
          replayIds.add(rid);
        }
      });
    }
    let updatedReplays = 0;
    for (const replayId of replayIds) {
      if (await this.updateReplayPublic(replayId, isPublic)) {
        updatedReplays += 1;
      }
    }
    return { updatedDays, updatedReplays };
  }

  async appendAnomaly(entry: AnomalyLogEntry): Promise<void> {
    await this.ensureLoaded();
    await this.enqueueWrite('anomalies', async () => {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.appendFile(this.anomaliesPath, `${JSON.stringify(entry)}\n`, 'utf8');
    });
  }

  async appendFeedback(entry: FeedbackEntry): Promise<void> {
    await this.ensureLoaded();
    await this.enqueueWrite('feedback', async () => {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.appendFile(this.feedbackPath, `${JSON.stringify(entry)}\n`, 'utf8');
    });
  }

  async listAnomalies(limit: number): Promise<AnomalyLogEntry[]> {
    await this.ensureLoaded();
    try {
      const raw = await fs.readFile(this.anomaliesPath, 'utf8');
      const lines = raw.trim().split('\n').filter(Boolean);
      const slice = lines.slice(-Math.max(0, limit)).reverse();
      return slice.map((line) => JSON.parse(line) as AnomalyLogEntry);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
      throw err;
    }
  }

  private soloFilePath(userId: string): string {
    const safe = userId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.soloDir, `${safe}.json`);
  }

  async listSoloRuns(userId: string): Promise<SoloRunRecord[]> {
    await this.ensureLoaded();
    try {
      const raw = await fs.readFile(this.soloFilePath(userId), 'utf8');
      return JSON.parse(raw) as SoloRunRecord[];
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
      throw err;
    }
  }

  async saveSoloRun(userId: string, run: SoloRunRecord): Promise<void> {
    await this.ensureLoaded();
    const filePath = this.soloFilePath(userId);
    await this.enqueueWrite(`solo:${userId}`, async () => {
      let existing: SoloRunRecord[] = [];
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        existing = JSON.parse(raw) as SoloRunRecord[];
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }
      const next = [structuredClone(run), ...existing.filter((r) => r.id !== run.id)]
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, 200);
      await this.atomicWriteJson(filePath, next);
    });
  }

  async deleteSoloRun(userId: string, runId: string): Promise<boolean> {
    await this.ensureLoaded();
    const filePath = this.soloFilePath(userId);
    let deleted = false;
    await this.enqueueWrite(`solo:${userId}`, async () => {
      let existing: SoloRunRecord[] = [];
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        existing = JSON.parse(raw) as SoloRunRecord[];
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
        throw err;
      }
      const next = existing.filter((r) => r.id !== runId);
      if (next.length !== existing.length) {
        deleted = true;
        await this.atomicWriteJson(filePath, next);
      }
    });
    return deleted;
  }
}
