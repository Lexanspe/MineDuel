import type {
  DailyAttemptRecord,
  MatchSummaryRecord,
  SoloRunRecord,
  StoredDailyPuzzle,
  StoredReplay,
} from '@minesweeper/protocol';
import type { AnomalyLogEntry, FeedbackEntry, StorageRepository, StoredSession, StoredUser } from './repository';

export class InMemoryStorage implements StorageRepository {
  private readonly users = new Map<string, StoredUser>();
  private readonly usernameIndex = new Map<string, string>();
  private readonly sessions = new Map<string, StoredSession>();
  private readonly matches: MatchSummaryRecord[] = [];
  private readonly replays = new Map<string, StoredReplay>();
  private readonly dailyAttempts = new Map<string, DailyAttemptRecord[]>();
  private readonly dailyPuzzles = new Map<string, StoredDailyPuzzle>();
  private dailyEpochVersion = 0;
  private dailyMinDate: string | null = null;
  private readonly anomalies: AnomalyLogEntry[] = [];
  private readonly feedback: FeedbackEntry[] = [];
  private readonly soloRuns = new Map<string, SoloRunRecord[]>();

  async getUserById(userId: string): Promise<StoredUser | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async getUserByUsername(username: string): Promise<StoredUser | null> {
    const id = this.usernameIndex.get(username.toLowerCase());
    if (!id) return null;
    return this.getUserById(id);
  }

  async saveUser(user: StoredUser): Promise<void> {
    const prev = this.users.get(user.userId);
    if (prev && prev.username.toLowerCase() !== user.username.toLowerCase()) {
      this.usernameIndex.delete(prev.username.toLowerCase());
    }
    this.users.set(user.userId, { ...user });
    this.usernameIndex.set(user.username.toLowerCase(), user.userId);
  }

  async listUsers(): Promise<StoredUser[]> {
    return Array.from(this.users.values(), (u) => ({ ...u }));
  }

  async saveSession(session: StoredSession): Promise<void> {
    this.sessions.set(session.token, { ...session });
  }

  async getSession(token: string): Promise<StoredSession | null> {
    const s = this.sessions.get(token);
    return s ? { ...s } : null;
  }

  async deleteSession(token: string): Promise<void> {
    this.sessions.delete(token);
  }

  async saveMatch(match: MatchSummaryRecord): Promise<void> {
    this.matches.unshift(structuredClone(match));
    if (this.matches.length > 500) {
      this.matches.length = 500;
    }
  }

  async listRecentMatches(limit: number, userId?: string): Promise<MatchSummaryRecord[]> {
    const source = userId
      ? this.matches.filter((m) => m.players.some((p) => p.userId === userId))
      : this.matches;
    return source.slice(0, Math.max(0, limit)).map((m) => structuredClone(m));
  }

  async saveReplay(replay: StoredReplay): Promise<void> {
    this.replays.set(replay.replayId, structuredClone(replay));
  }

  async getReplay(replayId: string): Promise<StoredReplay | null> {
    const r = this.replays.get(replayId);
    return r ? structuredClone(r) : null;
  }

  async updateReplayPublic(replayId: string, isPublic: boolean): Promise<boolean> {
    const r = this.replays.get(replayId);
    if (!r) return false;
    this.replays.set(replayId, { ...structuredClone(r), isPublic });
    return true;
  }

  async getDailyAttempts(date: string): Promise<DailyAttemptRecord[]> {
    const list = this.dailyAttempts.get(date) ?? [];
    return list.map((a) => structuredClone(a));
  }

  async getDailyAttempt(date: string, userId: string): Promise<DailyAttemptRecord | null> {
    const list = this.dailyAttempts.get(date) ?? [];
    const found = list.find((a) => a.userId === userId);
    return found ? structuredClone(found) : null;
  }

  async saveDailyAttempt(record: DailyAttemptRecord): Promise<void> {
    const existing = this.dailyAttempts.get(record.date) ?? [];
    const next = [...existing.filter((a) => a.userId !== record.userId), structuredClone(record)];
    this.dailyAttempts.set(record.date, next);
  }

  async deleteDailyAttemptsForDate(date: string): Promise<void> {
    this.dailyAttempts.delete(date);
  }

  async getDailyPuzzle(date: string): Promise<StoredDailyPuzzle | null> {
    const puzzle = this.dailyPuzzles.get(date);
    return puzzle ? structuredClone(puzzle) : null;
  }

  async saveDailyPuzzle(puzzle: StoredDailyPuzzle): Promise<void> {
    this.dailyPuzzles.set(puzzle.date, structuredClone(puzzle));
  }

  async resetLegacyDailyData(minDate: string, epochVersion: number): Promise<void> {
    if (this.dailyEpochVersion >= epochVersion && this.dailyMinDate === minDate) {
      return;
    }
    this.dailyAttempts.clear();
    this.dailyPuzzles.clear();
    for (const [replayId, replay] of this.replays.entries()) {
      if (replay.isDaily === true || replayId.startsWith('daily_')) {
        this.replays.delete(replayId);
      }
    }
    for (const [id, user] of this.users.entries()) {
      const ds = user.dailyStreaks;
      if (!ds) continue;
      if (
        ds.boardCurrent !== 0 ||
        ds.boardMax !== 0 ||
        ds.lastBoardSolvedDate !== null ||
        ds.bestDailyTimeMs !== null ||
        ds.totalDailySolved !== 0
      ) {
        this.users.set(id, {
          ...user,
          dailyStreaks: {
            ...ds,
            boardCurrent: 0,
            boardMax: 0,
            lastBoardSolvedDate: null,
            bestDailyTimeMs: null,
            totalDailySolved: 0,
          },
        });
      }
    }
    this.dailyEpochVersion = epochVersion;
    this.dailyMinDate = minDate;
  }

  async updateDailyAttemptReplayPublic(
    date: string,
    userId: string,
    isPublic: boolean,
  ): Promise<DailyAttemptRecord | null> {
    const existing = this.dailyAttempts.get(date);
    if (!existing) return null;
    const idx = existing.findIndex((a) => a.userId === userId);
    if (idx === -1) return null;
    const nextRec: DailyAttemptRecord = { ...existing[idx]!, isReplayPublic: isPublic };
    const next = [...existing];
    next[idx] = nextRec;
    this.dailyAttempts.set(date, next);
    return structuredClone(nextRec);
  }

  async listUserDailyAttempts(userId: string): Promise<DailyAttemptRecord[]> {
    const out: DailyAttemptRecord[] = [];
    for (const list of this.dailyAttempts.values()) {
      const found = list.find((a) => a.userId === userId);
      if (found) out.push(structuredClone(found));
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }

  async setAllUserDailyVisibility(
    userId: string,
    isPublic: boolean,
  ): Promise<{ updatedDays: number; updatedReplays: number }> {
    let updatedDays = 0;
    const replayIds = new Set<string>();
    for (const [date, list] of this.dailyAttempts.entries()) {
      const idx = list.findIndex((a) => a.userId === userId);
      if (idx === -1) continue;
      const cur = list[idx]!;
      const nextRec: DailyAttemptRecord = { ...cur, isReplayPublic: isPublic };
      const nextList = [...list];
      nextList[idx] = nextRec;
      this.dailyAttempts.set(date, nextList);
      updatedDays += 1;
      replayIds.add(cur.replayId);
      for (const rid of cur.retryReplayIds ?? []) {
        replayIds.add(rid);
      }
    }
    for (const replay of this.replays.values()) {
      if (replay.isDaily === true && replay.players[0]?.userId === userId) {
        replayIds.add(replay.replayId);
      }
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
    this.anomalies.push({ ...entry });
  }

  async listAnomalies(limit: number): Promise<AnomalyLogEntry[]> {
    return this.anomalies.slice(-Math.max(0, limit)).reverse().map((a) => ({ ...a }));
  }

  async appendFeedback(entry: FeedbackEntry): Promise<void> {
    this.feedback.push({ ...entry });
  }

  async listFeedback(): Promise<FeedbackEntry[]> {
    return this.feedback.map((f) => ({ ...f }));
  }

  async saveSoloRun(userId: string, run: SoloRunRecord): Promise<void> {
    const existing = this.soloRuns.get(userId) ?? [];
    const next = [structuredClone(run), ...existing.filter((r) => r.id !== run.id)]
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 200);
    this.soloRuns.set(userId, next);
  }

  async listSoloRuns(userId: string): Promise<SoloRunRecord[]> {
    const existing = this.soloRuns.get(userId) ?? [];
    return existing.map((r) => structuredClone(r));
  }

  async deleteSoloRun(userId: string, runId: string): Promise<boolean> {
    const existing = this.soloRuns.get(userId);
    if (!existing) return false;
    const next = existing.filter((r) => r.id !== runId);
    if (next.length === existing.length) return false;
    this.soloRuns.set(userId, next);
    return true;
  }
}
