import type { PublicCellState } from '@minesweeper/protocol';
import type { BoardInputMode } from '../settings/preferences';

export type BoardAction = 'reveal' | 'flag' | 'chord' | 'none';

export const TOUCH_LONG_PRESS_MS = 210;
export const TOUCH_DRAG_THRESHOLD_PX = 10;
export const BOARD_MIN_ZOOM = 1;
export const BOARD_MAX_ZOOM = 3.5;

/**
 * Resolves the primary action (Tap / Left-click) according to input mode.
 * Already-revealed numbers still chord when `leftClickChord` is enabled.
 */
export function resolvePrimaryAction(
  cellState: PublicCellState,
  cellValue: number,
  inputMode: BoardInputMode,
  leftClickChord: boolean,
): BoardAction {
  if (cellState === 'revealed' && leftClickChord && cellValue > 0) {
    return 'chord';
  }
  if (inputMode === 'flag') {
    return cellState === 'hidden' || cellState === 'flagged' ? 'flag' : 'none';
  }
  return cellState === 'hidden' ? 'reveal' : 'none';
}

/**
 * Resolves the secondary action (Long-press / Right-click) according to input mode.
 */
export function resolveSecondaryAction(
  cellState: PublicCellState,
  cellValue: number,
  inputMode: BoardInputMode,
  leftClickChord: boolean,
): BoardAction {
  if (inputMode === 'flag') {
    if (cellState === 'revealed' && leftClickChord && cellValue > 0) {
      return 'chord';
    }
    return cellState === 'hidden' ? 'reveal' : 'none';
  }
  return cellState === 'hidden' || cellState === 'flagged' ? 'flag' : 'none';
}

export function isTouchDrag(dx: number, dy: number, threshold = TOUCH_DRAG_THRESHOLD_PX): boolean {
  return dx * dx + dy * dy >= threshold * threshold;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(BOARD_MIN_ZOOM, Math.min(BOARD_MAX_ZOOM, Math.round(zoom * 100) / 100));
}

export function computePinchZoom(startZoom: number, startDist: number, currentDist: number): number {
  if (startDist <= 0 || currentDist <= 0) return clampZoom(startZoom);
  return clampZoom(startZoom * (currentDist / startDist));
}
