import { buildBoardFromMines, createInitialPlayerState } from './board';
import { applyChord } from './chord';
import { applyFlag, applyInitialPuzzleState, applyReveal, convertExplodedMinesToLockedFlags } from './floodFill';
import { lockoutDurationForMistakeMs } from './penalty';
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
 * Replays every recorded move for userId with offsetMs <= targetOffsetMs,
 * and transitions Classic exploded mines from red X to locked flags after lockout expires.
 */
export function replayPlayerAtOffset(
  board: MineBoard,
  replay: CoreReplayData,
  userId: string,
  targetOffsetMs: number,
): ReplayPlayerSnapshot {
  const state = createInitialPlayerState(board);
  const hasPuzzleInit = Array.isArray(replay.initialRevealed) && replay.initialRevealed.length > 0;
  if (hasPuzzleInit) {
    applyInitialPuzzleState(board, state, replay.initialRevealed!, replay.initialFlagged ?? []);
  }
  let appliedMoveCount = 0;
  let lockoutEndsAtOffsetMs: number | null = null;

  for (const move of replay.moves) {
    if (move.userId !== userId) continue;
    if (move.offsetMs > targetOffsetMs) break;
    if (
      replay.mode === 'classic' &&
      lockoutEndsAtOffsetMs !== null &&
      move.offsetMs >= lockoutEndsAtOffsetMs
    ) {
      convertExplodedMinesToLockedFlags(board, state);
      lockoutEndsAtOffsetMs = null;
    }
    appliedMoveCount++;
    switch (move.type) {
      case 'auto_start':
        if (!hasPuzzleInit) {
          applyReveal(board, state, move.x, move.y, replay.mode, move.offsetMs, { isAutoStart: true });
        }
        break;
      case 'reveal': {
        const res = applyReveal(board, state, move.x, move.y, replay.mode, move.offsetMs);
        if (replay.mode === 'classic' && res.hitMine && state.status === 'PLAYING') {
          lockoutEndsAtOffsetMs = move.offsetMs + lockoutDurationForMistakeMs(state.mistakeCount);
        }
        break;
      }
      case 'flag':
        applyFlag(board, state, move.x, move.y, Boolean(move.flagged));
        break;
      case 'chord': {
        const res = applyChord(board, state, move.x, move.y, replay.mode, move.offsetMs);
        if (replay.mode === 'classic' && res.hitMine && state.status === 'PLAYING') {
          lockoutEndsAtOffsetMs = move.offsetMs + lockoutDurationForMistakeMs(state.mistakeCount);
        }
        break;
      }
      case 'forfeit':
        if (state.status === 'PLAYING') {
          state.status = 'FORFEITED';
          state.finishedAtMs = Math.max(0, move.offsetMs);
          state.finalTimeMs = null;
        }
        break;
    }
  }

  if (
    replay.mode === 'classic' &&
    lockoutEndsAtOffsetMs !== null &&
    targetOffsetMs >= lockoutEndsAtOffsetMs
  ) {
    convertExplodedMinesToLockedFlags(board, state);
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
