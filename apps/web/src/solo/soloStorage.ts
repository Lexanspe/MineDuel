import type { KeyValueStorage } from '@minesweeper/client-sdk';
import {
  CUSTOM_BOARD_LIMITS,
  type BoardConfig,
  type GameMode,
  type SoloPresetId,
  type SoloRunRecord,
} from '@minesweeper/protocol';
import { ACTIVE_SOLO_RUN_VERSION, type SavedActiveSoloRun } from './soloEngine';

const MAX_LOCAL_RUNS = 200;
export const ACTIVE_SOLO_RUN_STORAGE_KEY = 'mineduel.solo.activeRun.v1';

function isValidIndexArray(arr: unknown, totalCells: number): arr is number[] {
  if (!Array.isArray(arr)) return false;
  for (const v of arr) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= totalCells) {
      return false;
    }
  }
  return true;
}

function parseActiveSoloRun(raw: string | null): SavedActiveSoloRun | null {
  if (!raw) return null;
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  if (obj.version !== ACTIVE_SOLO_RUN_VERSION) return null;
  if (typeof obj.runId !== 'string' || !obj.runId.trim()) return null;
  if (typeof obj.seed !== 'string' || !obj.seed.trim()) return null;
  if (obj.mode !== 'no_guess' && obj.mode !== 'classic') return null;

  const cfg = obj.boardConfig as Record<string, unknown> | undefined;
  if (!cfg || typeof cfg !== 'object') return null;
  const width = cfg.width;
  const height = cfg.height;
  const minesCount = cfg.mines;
  if (
    typeof width !== 'number' ||
    !Number.isInteger(width) ||
    width < CUSTOM_BOARD_LIMITS.minWidth ||
    width > CUSTOM_BOARD_LIMITS.maxWidth ||
    typeof height !== 'number' ||
    !Number.isInteger(height) ||
    height < CUSTOM_BOARD_LIMITS.minHeight ||
    height > CUSTOM_BOARD_LIMITS.maxHeight
  ) {
    return null;
  }
  const totalCells = width * height;
  const maxMines = totalCells - CUSTOM_BOARD_LIMITS.reservedStartSafeCells;
  if (
    typeof minesCount !== 'number' ||
    !Number.isInteger(minesCount) ||
    minesCount < CUSTOM_BOARD_LIMITS.minMines ||
    minesCount > maxMines
  ) {
    return null;
  }

  const startCell = obj.startCell as Record<string, unknown> | undefined;
  if (
    !startCell ||
    typeof startCell.x !== 'number' ||
    !Number.isInteger(startCell.x) ||
    startCell.x < 0 ||
    startCell.x >= width ||
    typeof startCell.y !== 'number' ||
    !Number.isInteger(startCell.y) ||
    startCell.y < 0 ||
    startCell.y >= height
  ) {
    return null;
  }

  if (!isValidIndexArray(obj.mines, totalCells)) return null;
  if (obj.mines.length !== minesCount) return null;
  const mineSet = new Set(obj.mines);
  if (mineSet.size !== minesCount) return null;

  if (!isValidIndexArray(obj.revealed, totalCells)) return null;
  if (!isValidIndexArray(obj.flagged, totalCells)) return null;
  if (obj.lockedFlags !== undefined && !isValidIndexArray(obj.lockedFlags, totalCells)) return null;
  if (!isValidIndexArray(obj.explodedMines, totalCells)) return null;

  // Ensure the saved board is genuinely unfinished.
  const revealedSafe = new Set(obj.revealed.filter((idx) => !mineSet.has(idx)));
  const totalSafe = totalCells - minesCount;
  if (revealedSafe.size >= totalSafe) return null;
  if (obj.mode === 'no_guess' && obj.explodedMines.length > 0) return null;

  if (typeof obj.elapsedMs !== 'number' || !Number.isFinite(obj.elapsedMs) || obj.elapsedMs < 0) {
    return null;
  }
  if (typeof obj.mistakeCount !== 'number' || !Number.isFinite(obj.mistakeCount) || obj.mistakeCount < 0) {
    return null;
  }
  if (typeof obj.penaltyMs !== 'number' || !Number.isFinite(obj.penaltyMs) || obj.penaltyMs < 0) {
    return null;
  }
  if (typeof obj.timerStarted !== 'boolean') return null;
  if (!Array.isArray(obj.moves)) return null;

  const clicks = obj.clicks as Record<string, unknown> | undefined;
  if (
    !clicks ||
    typeof clicks.left !== 'number' || !Number.isFinite(clicks.left) || clicks.left < 0 ||
    typeof clicks.right !== 'number' || !Number.isFinite(clicks.right) || clicks.right < 0 ||
    typeof clicks.chord !== 'number' || !Number.isFinite(clicks.chord) || clicks.chord < 0 ||
    typeof clicks.wasted !== 'number' || !Number.isFinite(clicks.wasted) || clicks.wasted < 0
  ) {
    return null;
  }

  return obj as unknown as SavedActiveSoloRun;
}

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

  saveActiveRun(snapshot: SavedActiveSoloRun): void {
    try {
      this.storage.setItem(ACTIVE_SOLO_RUN_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore quota errors
    }
  }

  loadActiveRun(): SavedActiveSoloRun | null {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(ACTIVE_SOLO_RUN_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    const parsed = parseActiveSoloRun(raw);
    if (!parsed) {
      this.clearActiveRun();
      return null;
    }
    return parsed;
  }

  clearActiveRun(): void {
    try {
      this.storage.removeItem(ACTIVE_SOLO_RUN_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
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
