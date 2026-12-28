import type { ActiveMatchView } from '@minesweeper/client-sdk';
import type { ClickCounts, GameMode, MatchPhase, PlayerRoundStatus } from '@minesweeper/protocol';
import { flashTextIfChanged, triggerAnimClass } from './animUtils';
import { escapeHtml } from './format';

export interface ProgressPanelData {
  role: 'self' | 'opponent';
  title: string;
  username: string;
  elo: number | null;
  mode: GameMode;
  phase: MatchPhase;
  status: PlayerRoundStatus;
  connected: boolean;
  percentCleared: number;
  revealedSafeCount: number;
  totalSafeCells: number;
  remainingMinesEstimate: number;
  flagCount: number;
  clicks: ClickCounts;
  mistakeCount: number;
  penaltyMs: number;
  isLockedOut?: boolean;
}

export function formatStatusBadge(
  status: PlayerRoundStatus,
  phase: MatchPhase,
  connected: boolean,
  isLockedOut = false,
): { label: string; pillClass: string } {
  if (!connected && status === 'PLAYING') {
    return { label: 'DC', pillClass: 'offline' };
  }
  switch (status) {
    case 'WON':
      return { label: 'WON', pillClass: 'online status-pill-win' };
    case 'FINISHED':
      return { label: 'FINISHED', pillClass: 'online status-pill-win' };
    case 'LOST_MINE':
      return { label: 'LOST MINE', pillClass: 'offline status-pill-loss' };
    case 'FORFEITED':
      return { label: 'FORFEIT', pillClass: 'offline status-pill-loss' };
    case 'ENDED':
      return { label: 'ENDED', pillClass: '' };
    case 'PLAYING':
      if (isLockedOut) {
        return { label: 'LOCKED', pillClass: 'reconnecting' };
      }
      return phase === 'COUNTDOWN'
        ? { label: 'READY', pillClass: 'reconnecting' }
        : { label: 'LIVE', pillClass: 'online' };
  }
}

function progressFillClass(status: PlayerRoundStatus, mode: GameMode): string {
  if (status === 'LOST_MINE' || status === 'FORFEITED') return 'lost';
  if (status === 'FINISHED' || status === 'WON') return 'done';
  if (mode === 'classic') return 'classic';
  return '';
}

function formatClicksLine(clicks: ClickCounts): string {
  return `Clicks — L:${clicks.left} R:${clicks.right} Ch:${clicks.chord} W:${clicks.wasted}`;
}

export function formatMinesLeft(count: number): string {
  return count === 1 ? '1 mine left' : `${count} mines left`;
}

export function buildProgressPanelPair(
  match: ActiveMatchView,
  myUserId: string,
  selfConnected: boolean,
  nowServerMs?: number,
): { self: ProgressPanelData; opponent: ProgressPanelData } {
  const meInfo = match.players.find((p) => p.userId === myUserId);
  const oppInfo = match.players.find((p) => p.userId !== myUserId);
  const totalSafe = Math.max(1, match.totalSafeCells);
  const myPct = Number(((match.revealedSafeCount / totalSafe) * 100).toFixed(1));
  const opp = match.opponent;
  const checkNow = nowServerMs ?? Date.now();
  const selfLocked =
    match.phase === 'ACTIVE' &&
    match.status === 'PLAYING' &&
    typeof match.lockoutEndsAtMs === 'number' &&
    checkNow < match.lockoutEndsAtMs;
  const oppLocked =
    match.phase === 'ACTIVE' &&
    (opp?.status ?? 'PLAYING') === 'PLAYING' &&
    typeof opp?.lockoutEndsAtMs === 'number' &&
    checkNow < opp.lockoutEndsAtMs;

  const self: ProgressPanelData = {
    role: 'self',
    title: 'Your Progress',
    username: meInfo?.username ?? 'You',
    elo: match.isRanked && typeof meInfo?.elo === 'number' ? meInfo.elo : null,
    mode: match.mode,
    phase: match.phase,
    status: match.status,
    connected: selfConnected,
    percentCleared: myPct,
    revealedSafeCount: match.revealedSafeCount,
    totalSafeCells: match.totalSafeCells,
    remainingMinesEstimate: match.remainingMinesEstimate,
    flagCount: match.flagCount,
    clicks: match.clicks,
    mistakeCount: match.mistakeCount,
    penaltyMs: match.penaltyMs,
    isLockedOut: selfLocked,
  };

  const opponent: ProgressPanelData = {
    role: 'opponent',
    title: 'Opponent Progress',
    username: oppInfo?.username ?? 'Opponent',
    elo: match.isRanked && typeof oppInfo?.elo === 'number' ? oppInfo.elo : null,
    mode: match.mode,
    phase: match.phase,
    status: opp?.status ?? 'PLAYING',
    connected: opp?.connected ?? oppInfo?.connected ?? true,
    percentCleared: opp?.percentCleared ?? 0,
    revealedSafeCount: opp?.revealedSafeCount ?? 0,
    totalSafeCells: opp?.totalSafeCells ?? match.totalSafeCells,
    remainingMinesEstimate: opp?.remainingMinesEstimate ?? match.boardConfig.mines,
    flagCount: opp?.flagCount ?? 0,
    clicks: opp?.clicks ?? { left: 0, right: 0, chord: 0, wasted: 0 },
    mistakeCount: opp?.mistakeCount ?? 0,
    penaltyMs: opp?.penaltyMs ?? 0,
    isLockedOut: oppLocked,
  };

  return { self, opponent };
}

export function renderProgressCard(data: ProgressPanelData): string {
  const badge = formatStatusBadge(data.status, data.phase, data.connected, Boolean(data.isLockedOut));
  const fillCls = progressFillClass(data.status, data.mode);
  const classicMeta =
    data.mode === 'classic'
      ? `<div class="muted mono" data-field="classic-meta" style="font-size:12px;margin-top:8px">Mistakes: ${data.mistakeCount}${data.isLockedOut ? ' · Locked' : ''}</div>`
      : '';

  return `
    <div class="card progress-card" data-role="${data.role}">
      <div class="card-title">
        <span data-field="title">${escapeHtml(data.title)}</span>
        <span class="pill ${badge.pillClass}" data-field="status-badge" style="padding:2px 8px;font-size:11px">
          <span class="dot"></span>${escapeHtml(badge.label)}
        </span>
      </div>
      <div class="progress-player-name" data-field="username">${escapeHtml(data.username)}</div>
      ${data.elo !== null ? `<div class="muted mono" data-field="elo" style="font-size:12px">${data.elo} Elo</div>` : ''}

      <div class="progress-track">
        <div class="progress-fill ${fillCls}" data-field="progress-fill" style="width:${data.percentCleared}%"></div>
      </div>

      <div class="row" style="justify-content:space-between;font-size:13px">
        <span class="mono" data-field="pct-cleared"><strong>${data.percentCleared.toFixed(1)}%</strong> cleared</span>
        <span class="mono muted" data-field="mines-left">${formatMinesLeft(data.remainingMinesEstimate)}</span>
      </div>

      <div class="row" style="justify-content:space-between;font-size:12.5px;margin-top:6px">
        <span class="mono" data-field="safe-count">${data.revealedSafeCount}/${data.totalSafeCells} safe</span>
        <span class="mono muted" data-field="flag-count">Flags: ${data.flagCount}</span>
      </div>

      <div class="muted mono" data-field="clicks" style="font-size:11.5px;margin-top:8px">${formatClicksLine(data.clicks)}</div>
      ${classicMeta}
    </div>
  `;
}

export function patchProgressCard(root: HTMLElement, data: ProgressPanelData, animate = false): void {
  const card = root.querySelector(`.progress-card[data-role="${data.role}"]`);
  if (!card) return;

  const badge = formatStatusBadge(data.status, data.phase, data.connected, Boolean(data.isLockedOut));
  const badgeEl = card.querySelector('[data-field="status-badge"]');
  if (badgeEl) {
    const prevBadgeText = (badgeEl.textContent ?? '').trim();
    const nextClass = `pill ${badge.pillClass}`;
    if (badgeEl.className !== nextClass || prevBadgeText !== badge.label) {
      badgeEl.className = nextClass;
      badgeEl.innerHTML = `<span class="dot"></span>${escapeHtml(badge.label)}`;
      if (prevBadgeText !== '' && prevBadgeText !== badge.label && animate) {
        triggerAnimClass(badgeEl, 'badge-snap', true);
      }
    }
  }

  const fillEl = card.querySelector('[data-field="progress-fill"]') as HTMLElement | null;
  if (fillEl) {
    fillEl.style.width = `${data.percentCleared}%`;
    const fillCls = progressFillClass(data.status, data.mode);
    fillEl.className = fillCls ? `progress-fill ${fillCls}` : 'progress-fill';
  }

  const pctEl = card.querySelector('[data-field="pct-cleared"]');
  if (pctEl) {
    const nextPctText = `${data.percentCleared.toFixed(1)}% cleared`;
    const prevPctText = (pctEl.textContent ?? '').trim();
    if (prevPctText !== nextPctText) {
      pctEl.innerHTML = `<strong>${data.percentCleared.toFixed(1)}%</strong> cleared`;
      if (prevPctText !== '' && animate) {
        triggerAnimClass(pctEl, 'num-tick', true);
      }
    }
  }

  const setText = (field: string, value: string) => {
    const el = card.querySelector(`[data-field="${field}"]`);
    if (el) el.textContent = value;
  };
  flashTextIfChanged(card.querySelector('[data-field="mines-left"]'), formatMinesLeft(data.remainingMinesEstimate), 'num-tick', animate);
  setText('safe-count', `${data.revealedSafeCount}/${data.totalSafeCells} safe`);
  flashTextIfChanged(card.querySelector('[data-field="flag-count"]'), `Flags: ${data.flagCount}`, 'num-tick', animate);
  setText('clicks', formatClicksLine(data.clicks));
  if (data.mode === 'classic') {
    flashTextIfChanged(
      card.querySelector('[data-field="classic-meta"]'),
      `Mistakes: ${data.mistakeCount}${data.isLockedOut ? ' · Locked' : ''}`,
      'num-tick-danger',
      animate,
    );
  }
}
