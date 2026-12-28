import type { GameMode, RoundEndReason } from '@minesweeper/protocol';

export function formatTimeMs(ms: number | null | undefined, digits = 2): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const clamped = Math.max(0, ms);
  const totalSec = clamped / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(digits)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(digits)}`;
}

export function formatLockoutCountdown(remainingMs: number): string {
  const clamped = Math.max(0, Number.isFinite(remainingMs) ? remainingMs : 0);
  if (clamped > 5000) {
    return String(Math.floor(clamped / 1000));
  }
  const totalCenti = Math.floor(clamped / 10);
  const secs = Math.floor(totalCenti / 100);
  const centi = totalCenti % 100;
  return `${secs}.${String(centi).padStart(2, '0')}`;
}

export function formatQueueClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function formatQueueEta(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 15_000) return 'Est. wait < 15s';
  const roundedSec = Math.max(15, Math.round(ms / 5000) * 5);
  if (roundedSec < 60) {
    return `Est. wait ~${roundedSec}s`;
  }
  const mins = Math.floor(roundedSec / 60);
  const rem = roundedSec % 60;
  return rem > 0 ? `Est. wait ~${mins}m ${rem}s` : `Est. wait ~${mins}m`;
}

export function modeLabel(mode: GameMode): string {
  return mode === 'no_guess' ? 'No-Guess' : 'Classic (50/50)';
}

export function reasonLabel(reason: RoundEndReason): string {
  switch (reason) {
    case 'SOLVED_FIRST':
      return 'Solved First';
    case 'OPPONENT_HIT_MINE':
      return 'Opponent Hit Mine';
    case 'LOWER_FINAL_TIME':
      return 'Lower Final Time';
    case 'OPPONENT_EXCEEDED_TIME':
      return 'Opponent Exceeded Time';
    case 'FORFEIT':
      return 'Forfeit';
    case 'DRAW':
      return 'Draw';
  }
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
