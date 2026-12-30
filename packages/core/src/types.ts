export type CoreGameMode = 'no_guess' | 'classic';

export interface CoreBoardConfig {
  readonly width: number;
  readonly height: number;
  readonly mines: number;
}

export interface CorePoint {
  readonly x: number;
  readonly y: number;
}

export interface MineBoard {
  readonly width: number;
  readonly height: number;
  readonly mineCount: number;
  readonly totalCells: number;
  readonly totalSafeCells: number;
  readonly seed: string;
  readonly startCell: CorePoint;
  /** 1 if mine, 0 if safe. Length = width * height. */
  readonly mines: Uint8Array;
  /** Adjacent mine count (0..8) for safe cells, 9 for mines. */
  readonly adjCounts: Uint8Array;
}

export type CoreDeltaCellState = 'revealed' | 'flagged' | 'unflagged' | 'locked_flag' | 'mine_hit';

export interface CoreCellDelta {
  readonly x: number;
  readonly y: number;
  readonly state: CoreDeltaCellState;
  readonly value?: number;
}

export interface CoreClickCounts {
  left: number;
  right: number;
  chord: number;
  wasted: number;
}

export type CorePlayerStatus = 'PLAYING' | 'FINISHED' | 'WON' | 'LOST_MINE' | 'FORFEITED' | 'ENDED';

export interface PlayerBoardState {
  readonly revealed: Uint8Array;
  readonly flagged: Uint8Array;
  readonly lockedFlags: Uint8Array;
  readonly explodedMines: Uint8Array;
  revealedSafeCount: number;
  flagCount: number;
  lockedFlagCount: number;
  mistakeCount: number;
  penaltyMs: number;
  clicks: CoreClickCounts;
  status: CorePlayerStatus;
  finishedAtMs: number | null;
  finalTimeMs: number | null;
}

export interface ActionResult {
  readonly changed: boolean;
  readonly deltas: CoreCellDelta[];
  readonly hitMine: boolean;
  readonly reason?: string;
}

export interface CoreReplayMove {
  readonly userId: string;
  readonly offsetMs: number;
  readonly type: 'auto_start' | 'reveal' | 'flag' | 'chord' | 'forfeit';
  readonly x: number;
  readonly y: number;
  readonly flagged?: boolean;
}

export type DailyPuzzleTechnique = 'minecount' | 'tank' | 'subset';

export interface DailyPuzzleFocusRegion {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface CoreReplayData {
  readonly mode: CoreGameMode;
  readonly boardConfig: CoreBoardConfig;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: CorePoint;
  readonly moves: readonly CoreReplayMove[];
  readonly initialRevealed?: readonly number[];
  readonly initialFlagged?: readonly number[];
}

export interface CorePlayerRoundStats {
  readonly threeBv: number;
  readonly threeBvPerSec: number;
  readonly efficiency: number;
  readonly finalTimeMs: number | null;
}

export interface EloResult {
  readonly newRatingA: number;
  readonly newRatingB: number;
  readonly deltaA: number;
  readonly deltaB: number;
}
