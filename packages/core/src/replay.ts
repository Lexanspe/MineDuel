import { buildBoardFromMines, createInitialPlayerState } from './board';
import { applyChord } from './chord';
import { applyFlag, applyReveal } from './floodFill';
import type { CoreReplayData, MineBoard, PlayerBoardState } from './types';

export interface ReplayPlayerSnapshot {
  readonly userId: string;
  readonly state: PlayerBoardState;
  readonly appliedMoveCount: number;
}

export function reconstructReplayBoard(replay: CoreReplayData): MineBoard {
  return buildBoardFromMines(replay.boardConfig, replay.seed, replay.mines, replay.startCell);
}

/**
 * Pure deterministic replay playback to any timestamp offsetMs.
 * Replays every recorded move for userId with offsetMs <= targetOffsetMs.
 */
export function replayPlayerAtOffset(
  board: MineBoard,
  replay: CoreReplayData,
  userId: string,
  targetOffsetMs: number,
): ReplayPlayerSnapshot {
  const state = createInitialPlayerState(board);
  let appliedMoveCount = 0;

  for (const move of replay.moves) {
    if (move.userId !== userId) continue;
    if (move.offsetMs > targetOffsetMs) break;
    appliedMoveCount++;
    switch (move.type) {
      case 'auto_start':
        applyReveal(board, state, move.x, move.y, replay.mode, move.offsetMs, { isAutoStart: true });
        break;
      case 'reveal':
        applyReveal(board, state, move.x, move.y, replay.mode, move.offsetMs);
        break;
      case 'flag':
        applyFlag(board, state, move.x, move.y, Boolean(move.flagged));
        break;
      case 'chord':
        applyChord(board, state, move.x, move.y, replay.mode, move.offsetMs);
        break;
      case 'forfeit':
        if (state.status === 'PLAYING') {
          state.status = 'FORFEITED';
          state.finishedAtMs = Math.max(0, move.offsetMs);
          state.finalTimeMs = null;
        }
        break;
    }
  }

  return { userId, state, appliedMoveCount };
}

export function getReplayDurationMs(replay: CoreReplayData): number {
  let maxMs = 0;
  for (const move of replay.moves) {
    if (move.offsetMs > maxMs) maxMs = move.offsetMs;
  }
  return maxMs;
}
