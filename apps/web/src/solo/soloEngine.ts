import {
  applyChord,
  applyFlag,
  applyReveal,
  calculate3BV,
  calculatePlayerMetrics,
  calculateSolved3BV,
  createInitialPlayerState,
  generateClassicBoard,
  generateNoGuessBoard,
  getMineIndices,
  type MineBoard,
  type PlayerBoardState,
} from '@minesweeper/core';
import {
  BOARD_PRESETS,
  type BoardConfig,
  type ClickCounts,
  type GameMode,
  type PlayerRoundStatus,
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

export interface SoloStartOptions {
  readonly mode: GameMode;
  readonly boardConfig: BoardConfig;
  readonly seed?: string;
  readonly isSeedReplay?: boolean;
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
  readonly seed: string;
  readonly noGuessFallback: boolean;
  readonly isSeedReplay: boolean;
  readonly board: MineBoard;
  readonly threeBv: number;
  readonly mines: readonly number[];

  private readonly state: PlayerBoardState;
  private readonly moves: ReplayMove[] = [];
  private timerStartedAtMs: number | null = null;
  private pausedAtMs: number | null = null;
  private totalPausedMs = 0;
  private finalized = false;

  constructor(opts: SoloStartOptions) {
    this.runId = generateRunId();
    this.mode = opts.mode;
    this.boardConfig = { ...opts.boardConfig };
    this.preset = resolvePresetId(this.boardConfig);
    this.seed = (opts.seed?.trim() || generateSoloSeed()).slice(0, 64);
    this.isSeedReplay = Boolean(opts.isSeedReplay);

    if (opts.mode === 'no_guess') {
      const res = generateNoGuessBoard(this.boardConfig, this.seed, {
        timeoutMs: 2500,
        maxAttempts: 400,
      });
      this.board = res.board;
      this.noGuessFallback = res.fallbackUsed;
    } else {
      this.board = generateClassicBoard(this.boardConfig, this.seed);
      this.noGuessFallback = false;
    }

    this.mines = getMineIndices(this.board);
    this.threeBv = calculate3BV(this.board);
    this.state = createInitialPlayerState(this.board);

    // Match multiplayer start semantics: auto-open guaranteed 3x3 safe center.
    applyReveal(
      this.board,
      this.state,
      this.board.startCell.x,
      this.board.startCell.y,
      this.mode,
      0,
      { isAutoStart: true },
    );
    this.moves.push({
      userId: 'solo',
      offsetMs: 0,
      type: 'auto_start',
      x: this.board.startCell.x,
      y: this.board.startCell.y,
    });
    if (this.state.status !== 'PLAYING') {
      this.state.finishedAtMs = 1;
      this.state.finalTimeMs = 1;
      this.finalized = true;
    }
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
    this.totalPausedMs += Math.max(0, nowMs - this.pausedAtMs);
    this.pausedAtMs = null;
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
    if (this.state.finishedAtMs !== null) {
      return this.state.finishedAtMs;
    }
    if (this.timerStartedAtMs === null) {
      return 0;
    }
    const effectiveNow = this.pausedAtMs ?? nowMs;
    return Math.max(0, Math.round(effectiveNow - this.timerStartedAtMs - this.totalPausedMs));
  }

  isFinished(): boolean {
    return this.state.status !== 'PLAYING';
  }

  reveal(x: number, y: number, nowMs = performance.now()): SoloActionOutcome {
    if (this.finalized) return { changed: false, event: null, fatalMineHit: false, won: false };
    const offsetMs = this.getActionOffsetMs(nowMs);
    const res = applyReveal(this.board, this.state, x, y, this.mode, offsetMs);
    if (res.changed) {
      this.moves.push({ userId: 'solo', offsetMs, type: 'reveal', x, y });
    }
    const won = this.state.status === 'FINISHED';
    if (this.state.status !== 'PLAYING') {
      this.finalized = true;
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
    if (this.finalized) return { changed: false, event: null, fatalMineHit: false, won: false };
    const idx = y * this.board.width + x;
    if (x < 0 || y < 0 || x >= this.board.width || y >= this.board.height) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }
    if (this.state.revealed[idx] === 1 || this.state.explodedMines[idx] === 1) {
      return { changed: false, event: null, fatalMineHit: false, won: false };
    }

    const nextFlagged = this.state.flagged[idx] !== 1;
    const offsetMs = this.getActionOffsetMs(nowMs);
    const res = applyFlag(this.board, this.state, x, y, nextFlagged);
    if (res.changed) {
      this.moves.push({ userId: 'solo', offsetMs, type: 'flag', x, y, flagged: nextFlagged });
      return { changed: true, event: nextFlagged ? 'flag' : 'unflag', fatalMineHit: false, won: false };
    }
    return { changed: false, event: null, fatalMineHit: false, won: false };
  }

  chord(x: number, y: number, nowMs = performance.now()): SoloActionOutcome {
    if (this.finalized) return { changed: false, event: null, fatalMineHit: false, won: false };
    const offsetMs = this.getActionOffsetMs(nowMs);
    const res = applyChord(this.board, this.state, x, y, this.mode, offsetMs);
    if (res.changed) {
      this.moves.push({ userId: 'solo', offsetMs, type: 'chord', x, y });
    }
    const won = this.state.status === 'FINISHED';
    if (this.state.status !== 'PLAYING') {
      this.finalized = true;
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
    const total = this.board.totalCells;
    const cells = new Array<PublicCellState>(total);
    const values = new Int8Array(total).fill(-1);
    for (let i = 0; i < total; i++) {
      if (this.state.explodedMines[i] === 1) {
        cells[i] = 'mine_hit';
      } else if (this.state.revealed[i] === 1) {
        cells[i] = 'revealed';
        values[i] = this.board.adjCounts[i]!;
      } else if (this.state.flagged[i] === 1) {
        cells[i] = 'flagged';
      } else {
        cells[i] = 'hidden';
      }
    }

    const isWon = this.state.status === 'FINISHED';
    return {
      boardKey: this.runId,
      width: this.board.width,
      height: this.board.height,
      cells,
      values,
      startCell: this.board.startCell,
      isCountdown: false,
      autoFlagMines: isWon ? this.mines : undefined,
      minesOverlay: this.isFinished() && !isWon && showMinesAfterEnd ? this.mines : undefined,
      nowMs,
    };
  }

  getSnapshot(nowMs = performance.now()): SoloGameSnapshot {
    const elapsedMs = this.getElapsedMs(nowMs);
    const isWon = this.state.status === 'FINISHED';
    const effective3Bv = isWon
      ? this.threeBv
      : calculateSolved3BV(this.board, this.state.revealed);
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
      seed: this.seed,
      noGuessFallback: this.noGuessFallback,
      isSeedReplay: this.isSeedReplay,
      threeBv: this.threeBv,
      status: this.state.status,
      revealedSafeCount: this.state.revealedSafeCount,
      totalSafeCells: this.board.totalSafeCells,
      flagCount: this.state.flagCount,
      remainingMinesEstimate: isWon
        ? 0
        : this.board.mineCount - this.state.flagCount - this.state.mistakeCount,
      mistakeCount: this.state.mistakeCount,
      penaltyMs: this.state.penaltyMs,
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
      seed: this.seed,
      mines: [...this.mines],
      startCell: { ...this.board.startCell },
      threeBv: this.threeBv,
      noGuessFallback: this.noGuessFallback,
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
