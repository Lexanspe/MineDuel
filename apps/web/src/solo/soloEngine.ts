import {
  applyChord,
  applyFlag,
  applyInitialPuzzleState,
  applyReveal,
  buildBoardFromMines,
  calculate3BV,
  calculatePlayerMetrics,
  calculatePuzzle3BV,
  calculateSolved3BV,
  convertExplodedMinesToLockedFlags,
  createInitialPlayerState,
  generateClassicBoard,
  generateNoGuessBoard,
  getMineIndices,
  lockoutDurationForMistakeMs,
  type MineBoard,
  type PlayerBoardState,
} from '@minesweeper/core';
import {
  BOARD_PRESETS,
  type BoardConfig,
  type ClickCounts,
  type GameMode,
  type PlayerRoundStatus,
  type Point,
  type PublicCellState,
  type ReplayMove,
  type SoloPresetId,
  type SoloRunRecord,
  type StoredReplay,
} from '@minesweeper/protocol';
import type { BoardRenderData } from '../canvas/boardRenderer';

export function generateSoloSeed(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`.slice(0, 16);
}

function generateRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `solo_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  }
  return `solo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function resolvePresetId(config: BoardConfig): SoloPresetId {
  const match = BOARD_PRESETS.find(
    (p) => p.width === config.width && p.height === config.height && p.mines === config.mines,
  );
  return (match?.id as SoloPresetId | undefined) ?? 'custom';
}

export interface SoloGameSnapshot {
  readonly runId: string;
  readonly mode: GameMode;
  readonly preset: SoloPresetId;
  readonly boardConfig: BoardConfig;
  readonly seed: string;
  readonly noGuessFallback: boolean;
  readonly isSeedReplay: boolean;
  readonly threeBv: number;
  readonly status: PlayerRoundStatus;
  readonly revealedSafeCount: number;
  readonly totalSafeCells: number;
  readonly flagCount: number;
  readonly remainingMinesEstimate: number;
  readonly mistakeCount: number;
  readonly penaltyMs: number;
  readonly lockoutRemainingMs: number;
  readonly clicks: ClickCounts;
  readonly elapsedMs: number;
  readonly finalTimeMs: number | null;
  readonly threeBvPerSec: number;
  readonly efficiency: number;
}

export interface SoloActionOutcome {
  readonly changed: boolean;
  readonly event: 'reveal' | 'cascade' | 'flag' | 'unflag' | 'chord' | 'mineHit' | null;
  readonly fatalMineHit: boolean;
  readonly won: boolean;
}

export const ACTIVE_SOLO_RUN_VERSION = 1;

export interface SavedActiveSoloRun {
  readonly version: typeof ACTIVE_SOLO_RUN_VERSION;
  readonly runId: string;
  readonly mode: GameMode;
  readonly preset: SoloPresetId;
  readonly boardConfig: BoardConfig;
  readonly seed: string;
  readonly noGuessFallback: boolean;
  readonly isSeedReplay: boolean;
  readonly startCell: Point;
  readonly mines: readonly number[];
  readonly revealed: readonly number[];
  readonly flagged: readonly number[];
  readonly lockedFlags?: readonly number[];
  readonly explodedMines: readonly number[];
  readonly mistakeCount: number;
  readonly penaltyMs: number;
  readonly lockoutRemainingMs?: number;
  readonly clicks: ClickCounts;
  readonly moves: readonly ReplayMove[];
  readonly elapsedMs: number;
  readonly timerStarted: boolean;
  readonly savedAtMs: number;
}

export function formatSavedRunClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export interface SoloStartOptions {
  readonly mode: GameMode;
  readonly boardConfig: BoardConfig;
  readonly seed?: string;
  readonly startCell?: Point;
  readonly isSeedReplay?: boolean;
  readonly pregeneratedBoard?: {
    readonly seed: string;
    readonly mines: readonly number[];
    readonly startCell: Point;
    readonly initialRevealed?: readonly number[];
    readonly initialFlagged?: readonly number[];
    readonly threeBv?: number;
  };
  readonly startTimerImmediately?: boolean;
}

/**
 * 100% client-side offline Minesweeper session powered directly by @minesweeper/core.
 * Zero WebSocket or server dependencies during gameplay.
 */
export class SoloGameSession {
  readonly runId: string;
  readonly mode: GameMode;
  readonly preset: SoloPresetId;
  readonly boardConfig: BoardConfig;
  readonly isSeedReplay: boolean;

  private _seed: string;
  private _noGuessFallback = false;
  private _board: MineBoard | null = null;
  private _threeBv = 0;
  private _mines: readonly number[] = [];
  private state: PlayerBoardState | null = null;
  private readonly moves: ReplayMove[] = [];
  private timerStartedAtMs: number | null = null;
  private pausedAtMs: number | null = null;
  private totalPausedMs = 0;
  private lockoutEndsAtMs: number | null = null;
  private finalized = false;

  constructor(opts: SoloStartOptions, skipInitialBoard = false) {
    this.runId = generateRunId();
    this.mode = opts.mode;
    this.boardConfig = { ...opts.boardConfig };
    this.preset = resolvePresetId(this.boardConfig);
    this.isSeedReplay = Boolean(opts.isSeedReplay);

    const explicitSeed = opts.pregeneratedBoard?.seed ?? (opts.seed?.trim().slice(0, 64) ?? '');
    this._seed = explicitSeed;

    if (opts.pregeneratedBoard && !skipInitialBoard) {
      this.initializePregeneratedBoard(
        opts.pregeneratedBoard,
        opts.startTimerImmediately ? performance.now() : null,
      );
    } else if (explicitSeed && !skipInitialBoard) {
      // Explicit seed (e.g., Replay this Seed) generates deterministically immediately.
      // Normal solo play defers seed & mine generation until the player's first tap/click.
      this.initializeBoard(explicitSeed, opts.startCell, null);
    }
  }

  static fromActiveSnapshot(saved: SavedActiveSoloRun, nowMs = performance.now()): SoloGameSession {
    const session = new SoloGameSession(
      {
        mode: saved.mode,
        boardConfig: saved.boardConfig,
        seed: saved.seed,
        isSeedReplay: saved.isSeedReplay,
      },
      true,
    );
    (session as { runId: string }).runId = saved.runId;
    (session as { preset: SoloPresetId }).preset = resolvePresetId(saved.boardConfig);
    session._seed = saved.seed;
    session._noGuessFallback = saved.noGuessFallback;

    const board = buildBoardFromMines(
      saved.boardConfig,
      saved.seed,
      saved.mines,
      saved.startCell,
    );
    session._board = board;
    session._mines = getMineIndices(board);
    session._threeBv = calculate3BV(board);

    const state = createInitialPlayerState(board);
    let revealedSafeCount = 0;
    for (const idx of saved.revealed) {
      if (idx >= 0 && idx < board.totalCells && board.mines[idx] !== 1 && state.revealed[idx] !== 1) {
        state.revealed[idx] = 1;
        revealedSafeCount++;
      }
    }
    let flagCount = 0;
    for (const idx of saved.flagged) {
      if (idx >= 0 && idx < board.totalCells && state.revealed[idx] !== 1 && state.flagged[idx] !== 1) {
        state.flagged[idx] = 1;
        flagCount++;
      }
    }
    let lockedFlagCount = 0;
    if (saved.lockedFlags) {
      for (const idx of saved.lockedFlags) {
        if (idx >= 0 && idx < board.totalCells && state.lockedFlags[idx] !== 1) {
          state.lockedFlags[idx] = 1;
          if (state.flagged[idx] === 1) {
            state.flagged[idx] = 0;
          } else {
            flagCount++;
          }
          lockedFlagCount++;
        }
      }
    }
    for (const idx of saved.explodedMines) {
      if (
        idx >= 0 &&
        idx < board.totalCells &&
        board.mines[idx] === 1 &&
        state.lockedFlags[idx] !== 1
      ) {
        state.explodedMines[idx] = 1;
      }
    }
    state.revealedSafeCount = revealedSafeCount;
    state.flagCount = flagCount;
    state.lockedFlagCount = lockedFlagCount;
    state.mistakeCount = Math.max(0, saved.mistakeCount);
    state.penaltyMs = Math.max(0, saved.penaltyMs);
    state.clicks = {
      left: Math.max(0, saved.clicks.left),
      right: Math.max(0, saved.clicks.right),
      chord: Math.max(0, saved.clicks.chord),
      wasted: Math.max(0, saved.clicks.wasted),
    };
    state.status = 'PLAYING';
    state.finishedAtMs = null;
    state.finalTimeMs = null;
    session.state = state;

    session.moves.push(...saved.moves);
    const clampedElapsed = Math.max(0, Math.round(saved.elapsedMs));
    if (saved.timerStarted) {
      session.timerStartedAtMs = nowMs - clampedElapsed;
      session.pausedAtMs = nowMs;
      session.totalPausedMs = 0;
    } else {
      session.timerStartedAtMs = null;
      session.pausedAtMs = null;
      session.totalPausedMs = 0;
    }
    const savedLockout =
      typeof saved.lockoutRemainingMs === 'number' && saved.lockoutRemainingMs > 0
        ? saved.lockoutRemainingMs
        : 0;
    if (savedLockout > 0 && saved.mode === 'classic') {
      session.lockoutEndsAtMs = nowMs + savedLockout;
    } else if (saved.mode === 'classic') {
      convertExplodedMinesToLockedFlags(board, state);
      session.lockoutEndsAtMs = null;
    }
    session.finalized = false;
    return session;
  }

  toActiveSnapshot(nowMs = performance.now(), savedAtMs = Date.now()): SavedActiveSoloRun | null {
    if (!this._board || !this.state || this.isFinished()) {
      return null;
    }
    this.syncLockout(nowMs);
    const revealed: number[] = [];
    const flagged: number[] = [];
    const lockedFlags: number[] = [];
    const explodedMines: number[] = [];
    for (let i = 0; i < this._board.totalCells; i++) {
      if (this.state.revealed[i] === 1) revealed.push(i);
      if (this.state.flagged[i] === 1) flagged.push(i);
      if (this.state.lockedFlags[i] === 1) lockedFlags.push(i);
      if (this.state.explodedMines[i] === 1) explodedMines.push(i);
    }
    return {
      version: ACTIVE_SOLO_RUN_VERSION,
      runId: this.runId,
      mode: this.mode,
      preset: this.preset,
      boardConfig: { ...this.boardConfig },
      seed: this._seed,
      noGuessFallback: this._noGuessFallback,
      isSeedReplay: this.isSeedReplay,
      startCell: { ...this._board.startCell },
      mines: [...this._mines],
      revealed,
      flagged,
      lockedFlags,
      explodedMines,
      mistakeCount: this.state.mistakeCount,
      penaltyMs: this.state.penaltyMs,
      lockoutRemainingMs: this.getLockoutRemainingMs(nowMs),
      clicks: { ...this.state.clicks },
      moves: [...this.moves],
      elapsedMs: this.getElapsedMs(nowMs),
      timerStarted: this.timerStartedAtMs !== null,
      savedAtMs,
    };
  }

  get seed(): string {
    return this._seed;
  }

  get noGuessFallback(): boolean {
    return this._noGuessFallback;
  }

  get board(): MineBoard {
    if (!this._board) {
      throw new Error('Solo board has not been generated yet (awaiting first click)');
    }
    return this._board;
  }

  get threeBv(): number {
    return this._threeBv;
  }

  get mines(): readonly number[] {
    return this._mines;
  }

  isAwaitingFirstClick(): boolean {
    return this._board === null;
  }

  getMoves(): readonly ReplayMove[] {
    return [...this.moves];
  }

  hasUserMoves(): boolean {
    return this.moves.some((m) => m.type !== 'auto_start');
  }

  private initializePregeneratedBoard(
    pre: {
      readonly seed: string;
      readonly mines: readonly number[];
      readonly startCell: Point;
      readonly initialRevealed?: readonly number[];
      readonly initialFlagged?: readonly number[];
      readonly threeBv?: number;
    },
    startTimerAtMs: number | null,
  ): number {
    this._seed = pre.seed;
    this._board = buildBoardFromMines(this.boardConfig, pre.seed, pre.mines, pre.startCell);
    this._noGuessFallback = false;
    this._mines = getMineIndices(this._board);
    this.state = createInitialPlayerState(this._board);

    if (startTimerAtMs !== null) {
      this.timerStartedAtMs = startTimerAtMs;
      this.pausedAtMs = null;
      this.totalPausedMs = 0;
    }

    const hasPuzzleInit = Array.isArray(pre.initialRevealed) && pre.initialRevealed.length > 0;
    if (hasPuzzleInit) {
      applyInitialPuzzleState(
        this._board,
        this.state,
        pre.initialRevealed!,
        pre.initialFlagged ?? [],
      );
      this._threeBv = pre.threeBv ?? calculatePuzzle3BV(this._board, pre.initialRevealed!);
      if (this.state.status !== 'PLAYING') {
        this.state.finishedAtMs = 1;
        this.state.finalTimeMs = 1;
        this.finalized = true;
      }
      return pre.initialRevealed!.length;
    }

    this._threeBv = calculate3BV(this._board);
    const res = applyReveal(
      this._board,
      this.state,
      this._board.startCell.x,
      this._board.startCell.y,
      this.mode,
      0,
      { isAutoStart: true },
    );
    this.moves.push({
      userId: 'solo',
      offsetMs: 0,
      type: 'auto_start',
      x: this._board.startCell.x,
      y: this._board.startCell.y,
    });
    if (this.state.status !== 'PLAYING') {
      this.state.finishedAtMs = 1;
      this.state.finalTimeMs = 1;
      this.finalized = true;
    }
    return res.deltas.filter((d) => d.state === 'revealed').length;
  }

  private initializeBoard(seed: string, explicitStart?: Point, startTimerAtMs: number | null = null): number {
    this._seed = seed;
    if (this.mode === 'no_guess') {
      const res = generateNoGuessBoard(this.boardConfig, seed, {
        ...(explicitStart ? { startCell: explicitStart } : {}),
        timeoutMs: 2500,
        maxAttempts: 400,
      });
      this._board = res.board;
      this._noGuessFallback = res.fallbackUsed;
    } else {
      this._board = generateClassicBoard(this.boardConfig, seed, explicitStart);
      this._noGuessFallback = false;
    }

    this._mines = getMineIndices(this._board);
    this._threeBv = calculate3BV(this._board);
    this.state = createInitialPlayerState(this._board);

    if (startTimerAtMs !== null) {
      this.timerStartedAtMs = startTimerAtMs;
      this.pausedAtMs = null;
      this.totalPausedMs = 0;
    }

    const res = applyReveal(
      this._board,
      this.state,
      this._board.startCell.x,
      this._board.startCell.y,
      this.mode,
      0,
      { isAutoStart: true },
    );
    this.moves.push({
      userId: 'solo',
      offsetMs: 0,
      type: 'auto_start',
      x: this._board.startCell.x,
      y: this._board.startCell.y,
    });
    if (this.state.status !== 'PLAYING') {
      this.state.finishedAtMs = 1;
      this.state.finalTimeMs = 1;
      this.finalized = true;
    }
    return res.deltas.filter((d) => d.state === 'revealed').length;
  }

  isTimerPaused(): boolean {
    return this.pausedAtMs !== null;
  }

  pauseTimer(nowMs = performance.now()): void {
    if (this.finalized || this.timerStartedAtMs === null || this.pausedAtMs !== null) return;
    this.pausedAtMs = nowMs;
  }

  resumeTimer(nowMs = performance.now()): void {
    if (this.pausedAtMs === null) return;
    const delta = Math.max(0, nowMs - this.pausedAtMs);
    this.totalPausedMs += delta;
    if (this.lockoutEndsAtMs !== null) {
      this.lockoutEndsAtMs += delta;
    }
    this.pausedAtMs = null;
  }

  getLockoutRemainingMs(nowMs = performance.now()): number {
    if (this.lockoutEndsAtMs === null || this.finalized || this.mode !== 'classic') return 0;
    const effectiveNow = this.pausedAtMs ?? nowMs;
    return Math.max(0, this.lockoutEndsAtMs - effectiveNow);
  }

  isLockedOut(nowMs = performance.now()): boolean {
    return this.getLockoutRemainingMs(nowMs) > 0;
  }

  syncLockout(nowMs = performance.now()): boolean {
    if (this.lockoutEndsAtMs === null || this.mode !== 'classic' || !this._board || !this.state) {
      return false;
    }
    const effectiveNow = this.pausedAtMs ?? nowMs;
    if (effectiveNow < this.lockoutEndsAtMs) return false;
    this.lockoutEndsAtMs = null;
    const deltas = convertExplodedMinesToLockedFlags(this._board, this.state);
    return deltas.length > 0;
  }

  private getActionOffsetMs(nowMs: number): number {
    if (this.timerStartedAtMs === null) {
      this.timerStartedAtMs = nowMs;
      this.pausedAtMs = null;
      this.totalPausedMs = 0;
      return 0;
    }
    if (this.pausedAtMs !== null) {
      this.resumeTimer(nowMs);
    }
    return Math.max(0, Math.round(nowMs - this.timerStartedAtMs - this.totalPausedMs));
  }

  getElapsedMs(nowMs = performance.now()): number {
    if (this.state?.finishedAtMs !== null && this.state?.finishedAtMs !== undefined) {
      return this.state.finishedAtMs;
    }
    if (this.timerStartedAtMs === null) {
      return 0;
    }
    const effectiveNow = this.pausedAtMs ?? nowMs;
    return Math.max(0, Math.round(effectiveNow - this.timerStartedAtMs - this.totalPausedMs));
  }

  isFinished(): boolean {
    return this.state !== null && this.state.status !== 'PLAYING';
  }

  reveal(x: number, y: number, nowMs = performance.now()): SoloActionOutcome {
    if (this.finalized) return { changed: false, event: null, fatalMineHit: false, won: false };
    if (x < 0 || y < 0 || x >= this.boardConfig.width || y >= this.boardConfig.height) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    if (!this._board || !this.state) {
      const revealedCount = this.initializeBoard(generateSoloSeed(), { x, y }, nowMs);
      const won = this.state!.status === 'FINISHED';
      return {
        changed: true,
        event: revealedCount >= 2 ? 'cascade' : 'reveal',
        fatalMineHit: false,
        won,
      };
    }
    this.syncLockout(nowMs);
    if (this.isLockedOut(nowMs)) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    const offsetMs = this.getActionOffsetMs(nowMs);
    const res = applyReveal(this._board, this.state, x, y, this.mode, offsetMs);
    if (res.changed) {
      this.moves.push({ userId: 'solo', offsetMs, type: 'reveal', x, y });
    }
    const won = this.state.status === 'FINISHED';
    if (this.state.status !== 'PLAYING') {
      this.finalized = true;
      this.lockoutEndsAtMs = null;
    } else if (this.mode === 'classic' && res.hitMine) {
      this.lockoutEndsAtMs = nowMs + lockoutDurationForMistakeMs(this.state.mistakeCount);
    }
    if (!res.changed) {
      return { changed: false, event: null, fatalMineHit: false, won };
    }
    if (res.hitMine) {
      return {
        changed: true,
        event: 'mineHit',
        fatalMineHit: this.mode === 'no_guess',
        won,
      };
    }
    const revealedCount = res.deltas.filter((d) => d.state === 'revealed').length;
    return {
      changed: true,
      event: revealedCount >= 2 ? 'cascade' : 'reveal',
      fatalMineHit: false,
      won,
    };
  }

  toggleFlag(x: number, y: number, nowMs = performance.now()): SoloActionOutcome {
    if (this.finalized || !this._board || !this.state) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    const idx = y * this._board.width + x;
    if (x < 0 || y < 0 || x >= this._board.width || y >= this._board.height) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    this.syncLockout(nowMs);
    if (this.isLockedOut(nowMs)) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    if (
      this.state.revealed[idx] === 1 ||
      this.state.lockedFlags[idx] === 1 ||
      this.state.explodedMines[idx] === 1
    ) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }

    const nextFlagged = this.state.flagged[idx] !== 1;
    const offsetMs = this.getActionOffsetMs(nowMs);
    const res = applyFlag(this._board, this.state, x, y, nextFlagged);
    if (res.changed) {
      this.moves.push({ userId: 'solo', offsetMs, type: 'flag', x, y, flagged: nextFlagged });
      return { changed: true, event: nextFlagged ? 'flag' : 'unflag', fatalMineHit: false, won: false };
    }
    return { changed: false, event: null, fatalMineHit: false, won: false };
  }

  chord(x: number, y: number, nowMs = performance.now()): SoloActionOutcome {
    if (this.finalized || !this._board || !this.state) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    this.syncLockout(nowMs);
    if (this.isLockedOut(nowMs)) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    const offsetMs = this.getActionOffsetMs(nowMs);
    const res = applyChord(this._board, this.state, x, y, this.mode, offsetMs);
    if (res.changed) {
      this.moves.push({ userId: 'solo', offsetMs, type: 'chord', x, y });
    }
    const won = this.state.status === 'FINISHED';
    if (this.state.status !== 'PLAYING') {
      this.finalized = true;
      this.lockoutEndsAtMs = null;
    } else if (this.mode === 'classic' && res.hitMine) {
      this.lockoutEndsAtMs = nowMs + lockoutDurationForMistakeMs(this.state.mistakeCount);
    }
    if (!res.changed) {
      return { changed: false, event: null, fatalMineHit: false, won };
    }
    if (res.hitMine) {
      return {
        changed: true,
        event: 'mineHit',
        fatalMineHit: this.mode === 'no_guess',
        won,
      };
    }
    return { changed: true, event: 'chord', fatalMineHit: false, won };
  }

  getRenderData(showMinesAfterEnd: boolean, nowMs = performance.now()): BoardRenderData {
    if (!this._board || !this.state) {
      const total = this.boardConfig.width * this.boardConfig.height;
      return {
        boardKey: this.runId,
        mode: this.mode,
        width: this.boardConfig.width,
        height: this.boardConfig.height,
        cells: new Array<PublicCellState>(total).fill('hidden'),
        values: new Int8Array(total).fill(-1),
        isCountdown: false,
        nowMs,
      };
    }

    this.syncLockout(nowMs);
    const total = this._board.totalCells;
    const cells = new Array<PublicCellState>(total);
    const values = new Int8Array(total).fill(-1);
    for (let i = 0; i < total; i++) {
      if (this.state.explodedMines[i] === 1) {
        cells[i] = 'mine_hit';
      } else if (this.state.lockedFlags[i] === 1) {
        cells[i] = 'locked_flag';
      } else if (this.state.revealed[i] === 1) {
        cells[i] = 'revealed';
        values[i] = this._board.adjCounts[i]!;
      } else if (this.state.flagged[i] === 1) {
        cells[i] = 'flagged';
      } else {
        cells[i] = 'hidden';
      }
    }

    const isWon = this.state.status === 'FINISHED';
    return {
      boardKey: this.runId,
      mode: this.mode,
      width: this._board.width,
      height: this._board.height,
      cells,
      values,
      startCell: this._board.startCell,
      isCountdown: false,
      autoFlagMines: isWon ? this._mines : undefined,
      minesOverlay: this.isFinished() && !isWon && showMinesAfterEnd ? this._mines : undefined,
      nowMs,
    };
  }

  getSnapshot(nowMs = performance.now()): SoloGameSnapshot {
    const elapsedMs = this.getElapsedMs(nowMs);
    if (!this._board || !this.state) {
      const totalSafeCells = this.boardConfig.width * this.boardConfig.height - this.boardConfig.mines;
      return {
        runId: this.runId,
        mode: this.mode,
        preset: this.preset,
        boardConfig: this.boardConfig,
        seed: this._seed,
        noGuessFallback: false,
        isSeedReplay: this.isSeedReplay,
        threeBv: 0,
        status: 'PLAYING',
        revealedSafeCount: 0,
        totalSafeCells,
        flagCount: 0,
        remainingMinesEstimate: this.boardConfig.mines,
        mistakeCount: 0,
        penaltyMs: 0,
        lockoutRemainingMs: 0,
        clicks: { left: 0, right: 0, chord: 0, wasted: 0 },
        elapsedMs: 0,
        finalTimeMs: null,
        threeBvPerSec: 0,
        efficiency: 0,
      };
    }

    const isWon = this.state.status === 'FINISHED';
    const effective3Bv = isWon
      ? this._threeBv
      : calculateSolved3BV(this._board, this.state.revealed);
    const metrics = calculatePlayerMetrics(
      effective3Bv,
      elapsedMs,
      this.state.penaltyMs,
      this.state.clicks,
      this.isFinished(),
    );

    return {
      runId: this.runId,
      mode: this.mode,
      preset: this.preset,
      boardConfig: this.boardConfig,
      seed: this._seed,
      noGuessFallback: this._noGuessFallback,
      isSeedReplay: this.isSeedReplay,
      threeBv: this._threeBv,
      status: this.state.status,
      revealedSafeCount: this.state.revealedSafeCount,
      totalSafeCells: this._board.totalSafeCells,
      flagCount: this.state.flagCount,
      remainingMinesEstimate: isWon
        ? 0
        : Math.max(
            0,
            this._board.mineCount -
              this.state.flagCount -
              (this.state.mistakeCount - this.state.lockedFlagCount),
          ),
      mistakeCount: this.state.mistakeCount,
      penaltyMs: this.state.penaltyMs,
      lockoutRemainingMs: this.getLockoutRemainingMs(nowMs),
      clicks: { ...this.state.clicks },
      elapsedMs,
      finalTimeMs: metrics.finalTimeMs,
      threeBvPerSec: metrics.threeBvPerSec,
      efficiency: metrics.efficiency,
    };
  }

  toRunRecord(createdAtMs = Date.now()): SoloRunRecord {
    const snap = this.getSnapshot();
    const won = snap.status === 'FINISHED';
    return {
      id: this.runId,
      mode: this.mode,
      preset: this.preset,
      boardConfig: { ...this.boardConfig },
      seed: this._seed,
      mines: [...this._mines],
      startCell: this._board ? { ...this._board.startCell } : { x: 0, y: 0 },
      threeBv: this._threeBv,
      noGuessFallback: this._noGuessFallback,
      won,
      elapsedMs: snap.elapsedMs,
      penaltyMs: snap.penaltyMs,
      finalTimeMs: snap.elapsedMs + snap.penaltyMs,
      mistakeCount: snap.mistakeCount,
      clicks: { ...snap.clicks },
      flagCount: snap.flagCount,
      threeBvPerSec: snap.threeBvPerSec,
      efficiency: snap.efficiency,
      moves: [...this.moves],
      createdAtMs,
    };
  }
}

export function soloRunToStoredReplay(run: SoloRunRecord, playerName = 'Solo'): StoredReplay {
  const totalSafeCells = run.boardConfig.width * run.boardConfig.height - run.boardConfig.mines;
  return {
    replayId: run.id,
    matchId: run.id,
    roundNumber: 1,
    mode: run.mode,
    isRanked: false,
    boardConfig: { ...run.boardConfig },
    seed: run.seed,
    mines: [...run.mines],
    startCell: { ...run.startCell },
    threeBv: run.threeBv,
    noGuessFallback: run.noGuessFallback,
    createdAtMs: run.createdAtMs,
    players: [
      {
        userId: 'solo',
        username: playerName,
        isGuest: true,
        connected: true,
      },
    ],
    winnerUserId: run.won ? 'solo' : null,
    reason: run.won ? 'SOLVED_FIRST' : 'OPPONENT_HIT_MINE',
    stats: [
      {
        userId: 'solo',
        username: playerName,
        status: run.won ? 'FINISHED' : 'LOST_MINE',
        completionTimeMs: run.won ? run.elapsedMs : null,
        elapsedMs: run.elapsedMs,
        penaltyMs: run.penaltyMs,
        finalTimeMs: run.finalTimeMs,
        threeBv: run.threeBv,
        threeBvPerSec: run.threeBvPerSec,
        efficiency: run.efficiency,
        clicks: { ...run.clicks },
        flagCount: run.flagCount,
        mistakeCount: run.mistakeCount,
        revealedSafeCount: run.won ? totalSafeCells : 0,
        totalSafeCells,
      },
    ],
    moves: [...run.moves],
  };
}
