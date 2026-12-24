import type { KeyValueStorage } from '@minesweeper/client-sdk';
import type { BoardConfig, GameMode, SoloPresetId, SoloRunRecord } from '@minesweeper/protocol';

const MAX_LOCAL_RUNS = 200;

interface PendingSyncState {
  upsertIds: string[];
  deleteIds: string[];
}

export interface SoloCloudApi {
  fetchSoloRuns(): Promise<{ runs: readonly SoloRunRecord[] }>;
  saveSoloRun(run: SoloRunRecord): Promise<SoloRunRecord>;
  deleteSoloRun(runId: string): Promise<void>;
}

function runsKey(scopeKey: string): string {
  return `ms_comp_solo_runs_${scopeKey}`;
}

function pendingKey(scopeKey: string): string {
  return `ms_comp_solo_pending_${scopeKey}`;
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function filterPersonalLeaderboard(
  runs: readonly SoloRunRecord[],
  preset: SoloPresetId,
  mode: GameMode,
  customConfig?: BoardConfig,
): SoloRunRecord[] {
  return runs
    .filter((r) => {
      if (!r.won) return false;
      if (r.mode !== mode) return false;
      if (r.preset !== preset) return false;
      if (preset === 'custom' && customConfig) {
        return (
          r.boardConfig.width === customConfig.width &&
          r.boardConfig.height === customConfig.height &&
          r.boardConfig.mines === customConfig.mines
        );
      }
      return true;
    })
    .sort((a, b) => a.finalTimeMs - b.finalTimeMs || a.createdAtMs - b.createdAtMs);
}

/**
 * Local-first solo run persistence with an offline retry queue for authenticated cloud sync.
 * Strictly isolated per user scope and completely separate from multiplayer match history.
 */
export class SoloRunStore {
  constructor(private readonly storage: KeyValueStorage) {}

  listRuns(scopeKey: string): SoloRunRecord[] {
    const parsed = safeParseJson<SoloRunRecord[]>(this.storage.getItem(runsKey(scopeKey)), []);
    return Array.isArray(parsed) ? parsed : [];
  }

  private writeRuns(scopeKey: string, runs: readonly SoloRunRecord[]): void {
    const sorted = [...runs]
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, MAX_LOCAL_RUNS);
    try {
      this.storage.setItem(runsKey(scopeKey), JSON.stringify(sorted));
    } catch {
      // ignore quota errors
    }
  }

  private getPending(scopeKey: string): PendingSyncState {
    const parsed = safeParseJson<Partial<PendingSyncState>>(this.storage.getItem(pendingKey(scopeKey)), {});
    return {
      upsertIds: Array.isArray(parsed.upsertIds) ? parsed.upsertIds : [],
      deleteIds: Array.isArray(parsed.deleteIds) ? parsed.deleteIds : [],
    };
  }

  private writePending(scopeKey: string, pending: PendingSyncState): void {
    try {
      this.storage.setItem(pendingKey(scopeKey), JSON.stringify(pending));
    } catch {
      // ignore quota errors
    }
  }

  saveLocalAndQueue(scopeKey: string, run: SoloRunRecord): SoloRunRecord[] {
    const existing = this.listRuns(scopeKey);
    const next = [run, ...existing.filter((r) => r.id !== run.id)];
    this.writeRuns(scopeKey, next);

    const pending = this.getPending(scopeKey);
    pending.deleteIds = pending.deleteIds.filter((id) => id !== run.id);
    if (!pending.upsertIds.includes(run.id)) {
      pending.upsertIds.push(run.id);
    }
    this.writePending(scopeKey, pending);
    return this.listRuns(scopeKey);
  }

  discardLocalAndQueue(scopeKey: string, runId: string): SoloRunRecord[] {
    const existing = this.listRuns(scopeKey);
    const next = existing.filter((r) => r.id !== runId);
    this.writeRuns(scopeKey, next);

    const pending = this.getPending(scopeKey);
    pending.upsertIds = pending.upsertIds.filter((id) => id !== runId);
    if (!pending.deleteIds.includes(runId)) {
      pending.deleteIds.push(runId);
    }
    this.writePending(scopeKey, pending);
    return next;
  }

  getRunById(scopeKey: string, runId: string): SoloRunRecord | null {
    return this.listRuns(scopeKey).find((r) => r.id === runId) ?? null;
  }

  async syncWithCloud(scopeKey: string, api: SoloCloudApi): Promise<SoloRunRecord[]> {
    const pending = this.getPending(scopeKey);

    // 1. Flush pending deletes first so discarded runs are never revived.
    const remainingDeletes: string[] = [];
    for (const delId of pending.deleteIds) {
      try {
        await api.deleteSoloRun(delId);
      } catch {
        remainingDeletes.push(delId);
      }
    }

    // 2. Flush pending upserts (re-read latest local list).
    const localMap = new Map(this.listRuns(scopeKey).map((r) => [r.id, r]));
    const remainingUpserts: string[] = [];
    for (const upId of pending.upsertIds) {
      const run = localMap.get(upId);
      if (!run) continue;
      try {
        await api.saveSoloRun(run);
      } catch {
        remainingUpserts.push(upId);
      }
    }

    this.writePending(scopeKey, {
      upsertIds: remainingUpserts,
      deleteIds: remainingDeletes,
    });

    // 3. Pull cloud runs and merge safely, honoring any still-pending deletes.
    try {
      const cloud = await api.fetchSoloRuns();
      const deletedSet = new Set(remainingDeletes);
      const merged = new Map<string, SoloRunRecord>();
      for (const r of cloud.runs) {
        if (!deletedSet.has(r.id)) merged.set(r.id, r);
      }
      for (const r of localMap.values()) {
        if (!deletedSet.has(r.id)) merged.set(r.id, r);
      }
      const list = Array.from(merged.values());
      this.writeRuns(scopeKey, list);
      return this.listRuns(scopeKey);
    } catch {
      return this.listRuns(scopeKey);
    }
  }
}
