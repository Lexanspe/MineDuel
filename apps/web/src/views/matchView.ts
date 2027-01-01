import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { SoundEngine } from '../audio/soundEngine';
import type { EloDelta, GameMode, MatchPhase, PlayerRoundStatus, RoundEndedPayload } from '@minesweeper/protocol';
import {
  BoardAnimationController,
  computeChaseDrainRatio,
  createConfettiSpecs,
  getChaseUrgency,
  sampleEloTick,
  type BoardFinishOutcome,
} from '../canvas/boardAnimations';
import { BOARD_MAX_ZOOM, BOARD_MIN_ZOOM } from '../canvas/boardInput';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEFAULT_DANGER_ALERT_ENABLED,
  DEFAULT_MATCH_PROGRESS_DISPLAY,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  getDefaultBoardColors,
  loadBoardColors,
  loadInputMode,
  loadLeftClickChord,
  saveInputMode,
  type BoardColors,
  type BoardInputMode,
  type MatchProgressDisplay,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { flashTextIfChanged, triggerAnimClass } from './animUtils';
import { escapeHtml, formatTimeMs, modeLabel } from './format';
import { LockoutOverlayController, renderLockoutOverlayHtml } from './lockoutOverlay';
import { buildProgressPanelPair, patchProgressCard, renderProgressCard } from './progressCard';
import type { MatchWipeTransitionController } from './matchWipeTransition';
import {
  captureResultTransitionBefore,
  playResultTransition,
  prefersReducedMotion,
  shouldAnimateResultTransition,
} from './resultTransition';

const CLEAN_ICON_BACK =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const CLEAN_ICON_FORFEIT =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2.5 4.5L16 13H5"/></svg>';
const CLEAN_ICON_MINE_SM =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>';
const CLEAN_ICON_THEME =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>';
const CLEAN_ICON_SETTINGS =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const MODE_ICON_MINE =
  '<svg class="mode-icon-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>';
const MODE_ICON_FLAG =
  '<svg class="mode-icon-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4"/><path d="M6 4h11l-2.5 4.5L17 13H6" fill="currentColor"/></svg>';

export type StatusTone = 'neutral' | 'live' | 'win' | 'loss';

export interface HudStatusBadge {
  readonly text: string;
  readonly tone: StatusTone;
}

export function resolveHudStatusBadge(
  m: ActiveMatchView,
  myId: string,
  nowServerMs?: number,
): HudStatusBadge {
  if (m.status === 'LOST_MINE') return { text: 'MINE!', tone: 'loss' };
  if (m.status === 'FORFEITED') return { text: 'FORFEIT', tone: 'loss' };
  if (m.status === 'WON') return { text: 'WON', tone: 'win' };
  if (m.lastRoundEnded && m.lastRoundEnded.roundNumber === m.roundNumber) {
    if (m.lastRoundEnded.winnerUserId === null) return { text: 'DRAW', tone: 'neutral' };
    return m.lastRoundEnded.winnerUserId === myId
      ? { text: 'WON', tone: 'win' }
      : { text: 'LOST', tone: 'loss' };
  }
  if (m.status === 'FINISHED') return { text: 'SOLVED', tone: 'win' };
  if (m.phase === 'COUNTDOWN') return { text: 'READY', tone: 'neutral' };
  if (
    m.phase === 'ACTIVE' &&
    typeof m.lockoutEndsAtMs === 'number' &&
    (nowServerMs ?? Date.now()) < m.lockoutEndsAtMs
  ) {
    return { text: 'LOCKED', tone: 'loss' };
  }
  return { text: 'LIVE', tone: 'live' };
}

export function formatHumanOutcomeReason(r: RoundEndedPayload, myId: string): string {
  const wonByMe = r.winnerUserId === myId;
  const winnerStats = r.winnerUserId ? r.stats.find((s) => s.userId === r.winnerUserId) : undefined;
  const loserStats = r.winnerUserId ? r.stats.find((s) => s.userId !== r.winnerUserId) : undefined;
  const bothFinished =
    winnerStats !== undefined &&
    loserStats !== undefined &&
    winnerStats.completionTimeMs !== null &&
    loserStats.completionTimeMs !== null &&
    winnerStats.finalTimeMs !== null &&
    loserStats.finalTimeMs !== null;
  const rawDiffMs = bothFinished ? loserStats.finalTimeMs! - winnerStats.finalTimeMs! : 0;
  const formattedDiff = bothFinished && rawDiffMs >= 50 ? (rawDiffMs / 1000).toFixed(1) : null;
  const diffSec = formattedDiff !== null && formattedDiff !== '0.0' ? formattedDiff : null;

  switch (r.reason) {
    case 'OPPONENT_HIT_MINE':
      return wonByMe ? 'Opponent hit a mine' : 'You hit a mine';
    case 'SOLVED_FIRST':
      if (diffSec !== null) {
        return wonByMe ? `Solved ${diffSec}s faster` : `Opponent solved ${diffSec}s faster`;
      }
      return wonByMe ? 'You solved faster than opponent' : 'Opponent solved faster than you';
    case 'LOWER_FINAL_TIME':
      if (
        winnerStats &&
        loserStats &&
        loserStats.penaltyMs > winnerStats.penaltyMs &&
        winnerStats.elapsedMs >= loserStats.elapsedMs
      ) {
        return 'Time penalty decided';
      }
      if (diffSec !== null) {
        return wonByMe ? `Solved ${diffSec}s faster` : `Opponent solved ${diffSec}s faster`;
      }
      return wonByMe ? 'You solved faster than opponent' : 'Opponent solved faster than you';
    case 'OPPONENT_EXCEEDED_TIME':
      if (loserStats && loserStats.penaltyMs > 0) {
        return 'Time penalty decided';
      }
      return wonByMe ? 'Opponent ran out of chase time' : 'Target time exceeded';
    case 'FORFEIT':
      return wonByMe ? 'Opponent forfeited' : 'You forfeited';
    case 'DRAW':
      return 'Both players tied';
  }
}

export interface BoardOutcomeBannerData {
  readonly tone: 'win' | 'loss' | 'draw';
  readonly tag: string;
  readonly detail: string;
}

export function buildBoardOutcomeBanner(
  m: ActiveMatchView,
  myId: string,
): BoardOutcomeBannerData | null {
  const r = m.lastRoundEnded;
  if (!r || r.roundNumber !== m.roundNumber) return null;
  const isMatchEnd = Boolean(m.matchEnded || r.seriesComplete);
  const detail = formatHumanOutcomeReason(r, myId);
  if (r.winnerUserId === null) {
    return {
      tone: 'draw',
      tag: isMatchEnd ? 'DRAW' : 'ROUND DRAW',
      detail,
    };
  }
  if (r.winnerUserId === myId) {
    return {
      tone: 'win',
      tag: isMatchEnd ? 'YOU WON' : 'ROUND WON',
      detail,
    };
  }
  return {
    tone: 'loss',
    tag: isMatchEnd ? 'YOU LOST' : 'ROUND LOST',
    detail,
  };
}

function resolveOppStripStatus(
  opp: ReturnType<typeof buildProgressPanelPair>['opponent'],
  m: ActiveMatchView,
  myId: string,
): { label: string; tone: StatusTone } {
  if (!opp.connected && opp.status === 'PLAYING') return { label: 'DC', tone: 'loss' };
  if (opp.status === 'LOST_MINE') return { label: 'MINE!', tone: 'loss' };
  if (opp.status === 'FORFEITED') return { label: 'FF', tone: 'loss' };
  if (opp.status === 'WON') return { label: 'WON', tone: 'win' };
  if (opp.status === 'FINISHED') return { label: 'SOLVED', tone: 'win' };
  if (m.lastRoundEnded && m.lastRoundEnded.roundNumber === m.roundNumber) {
    if (m.lastRoundEnded.winnerUserId === null) return { label: 'DRAW', tone: 'neutral' };
    return m.lastRoundEnded.winnerUserId !== myId
      ? { label: 'WON', tone: 'win' }
      : { label: 'LOST', tone: 'loss' };
  }
  if (opp.status === 'PLAYING' && opp.phase === 'COUNTDOWN') return { label: 'RDY', tone: 'neutral' };
  if (opp.status === 'PLAYING' && opp.isLockedOut) return { label: 'LOCKED', tone: 'loss' };
  return { label: 'LIVE', tone: 'live' };
}

function renderOutcomeBannerInner(banner: BoardOutcomeBannerData, dismissible = true): string {
  const closeBtn = dismissible
    ? `<button type="button" class="board-outcome-dismiss" id="btn-dismiss-outcome" aria-label="Dismiss outcome banner">×</button>`
    : '';
  return `<span class="board-outcome-copy"><span class="board-outcome-tag">${escapeHtml(banner.tag)}</span><span class="board-outcome-detail">${escapeHtml(banner.detail)}</span></span>${closeBtn}`;
}

function renderPips(
  score: number,
  winsNeeded: number,
  prevScore: number | null,
  animate: boolean,
  role: 'self' | 'opp',
): string {
  const parts: string[] = [];
  for (let i = 0; i < winsNeeded; i++) {
    const filled = i < score;
    const justFilled = animate && prevScore !== null && i >= prevScore && i < score;
    parts.push(`<span class="series-pip is-${role}${filled ? ' is-filled' : ''}${justFilled ? ' pip-pop' : ''}"></span>`);
  }
  return `<span class="series-pips" aria-hidden="true">${parts.join('')}</span>`;
}

function renderSeriesScoreHtml(
  m: ActiveMatchView,
  myId: string,
  prevScores: Record<string, number> | null,
  animate: boolean,
  compact = false,
): string {
  const meInfo = m.players.find((p) => p.userId === myId);
  const oppInfo = m.players.find((p) => p.userId !== myId);
  const oppId = oppInfo?.userId ?? '';
  const myScore = m.scores[myId] ?? 0;
  const oppScore = oppId ? (m.scores[oppId] ?? 0) : 0;
  const prevMy = prevScores ? (prevScores[myId] ?? myScore) : null;
  const prevOpp = prevScores && oppId ? (prevScores[oppId] ?? oppScore) : null;
  const myBump = animate && prevMy !== null && myScore > prevMy;
  const oppBump = animate && prevOpp !== null && oppScore > prevOpp;
  const winsNeeded = Math.ceil(m.bestOf / 2);

  return `
    <span class="series-score${compact ? ' is-compact' : ''}">
      <span class="score-side is-self">
        <span class="score-marker is-self" aria-hidden="true"></span>
        <span class="score-name">${escapeHtml(meInfo?.username ?? 'You')}</span>
        ${compact ? '' : renderPips(myScore, winsNeeded, prevMy, animate, 'self')}
      </span>
      <span class="score-digits">
        <span class="score-num is-self${myBump ? ' score-bump' : ''}">${myScore}</span>
        <span class="score-sep">:</span>
        <span class="score-num is-opp${oppBump ? ' score-bump' : ''}">${oppScore}</span>
      </span>
      <span class="score-side is-opp">
        ${compact ? '' : renderPips(oppScore, winsNeeded, prevOpp, animate, 'opp')}
        <span class="score-name">${escapeHtml(oppInfo?.username ?? 'Opponent')}</span>
        <span class="score-marker is-opp" aria-hidden="true"></span>
      </span>
    </span>
  `;
}

function renderIntroCardHtml(m: ActiveMatchView, myId: string): string {
  const meInfo = m.players.find((p) => p.userId === myId);
  const oppInfo = m.players.find((p) => p.userId !== myId);
  const tierLabel = m.isRanked ? 'Ranked' : m.roomCode ? 'Custom' : 'Unranked';
  const showMeElo = m.isRanked && typeof meInfo?.elo === 'number';
  const showOppElo = m.isRanked && typeof oppInfo?.elo === 'number';
  return `
    <div class="match-intro-card">
      <div class="match-intro-meta">
        ${escapeHtml(modeLabel(m.mode))} · ${m.boardConfig.width}×${m.boardConfig.height} / ${m.boardConfig.mines} · Bo${m.bestOf} · ${tierLabel}
      </div>
      <div class="match-intro-vs">
        <div class="match-intro-side left">
          <div class="match-intro-name">${escapeHtml(meInfo?.username ?? 'You')}</div>
          ${showMeElo ? `<div class="match-intro-elo">${meInfo!.elo} Elo</div>` : ''}
        </div>
        <div class="match-intro-sep">VS</div>
        <div class="match-intro-side right">
          <div class="match-intro-name">${escapeHtml(oppInfo?.username ?? 'Opponent')}</div>
          ${showOppElo ? `<div class="match-intro-elo">${oppInfo!.elo} Elo</div>` : ''}
        </div>
      </div>
    </div>
  `;
}

export type MatchDangerLevel = 'none' | 'sudden_death';

export interface SuddenDeathMetrics {
  readonly leaderProgress: number;
  /** Normalized progress in [0, 1] from 70% to 99%. */
  readonly intensity: number;
  /** Smoothly scaled visual tempo BPM (114 at 70%, ~151 at 85%, ~164 at 90%, 186 at 99%). */
  readonly bpm: number;
  /** Quarter-note beat period in milliseconds matching BPM. */
  readonly periodMs: number;
  /** Two-beat half-bar visual pulse period in ms for steady linear edge pulsing. */
  readonly visualPeriodMs: number;
  /** Edge vignette peak opacity factor in [0.62, 1.0]. */
  readonly vignetteMaxOpacity: number;
  /** Bottom alarm line height in px [2.5, 4.0]. */
  readonly lineHeightPx: number;
  /** Pill ring alpha [0.22, 0.56]. */
  readonly pillRingAlpha: number;
}

export function computeSuddenDeathMetrics(leaderProgress: number): SuddenDeathMetrics {
  const p = Math.max(70, Math.min(99, leaderProgress));
  const intensity = Number(((p - 70) / 29).toFixed(4));
  const bpm = Math.round(114 + intensity * 72);
  const periodMs = Math.round(60000 / bpm);
  const visualPeriodMs = Math.round(3000 - intensity * 1100);
  const vignetteMaxOpacity = Number((0.42 + intensity * 0.22).toFixed(3));
  const lineHeightPx = Number((2.5 + intensity * 1.5).toFixed(2));
  const pillRingAlpha = Number((0.22 + intensity * 0.34).toFixed(3));
  return {
    leaderProgress: p,
    intensity,
    bpm,
    periodMs,
    visualPeriodMs,
    vignetteMaxOpacity,
    lineHeightPx,
    pillRingAlpha,
  };
}

export function formatSuddenDeathStyle(sd: SuddenDeathMetrics | null): string {
  if (!sd) return '';
  return `--sd-period:${sd.visualPeriodMs}ms;--sd-intensity:${sd.intensity};--sd-vignette-max:${sd.vignetteMaxOpacity};--sd-line-height:${sd.lineHeightPx}px;--sd-pill-ring:${sd.pillRingAlpha}`;
}

export type MatchTensionState = 'none' | 'sudden_death' | 'opponent_almost_done';

const DISCRETE_TENSION_METRICS: Readonly<Record<Exclude<MatchTensionState, 'none'>, SuddenDeathMetrics>> = {
  sudden_death: Object.freeze({
    leaderProgress: 75,
    intensity: 0.5,
    bpm: 150,
    periodMs: 400,
    visualPeriodMs: 2800,
    vignetteMaxOpacity: 0.54,
    lineHeightPx: 3,
    pillRingAlpha: 0.34,
  }),
  opponent_almost_done: Object.freeze({
    leaderProgress: 95,
    intensity: 0.9,
    bpm: 179,
    periodMs: 335,
    visualPeriodMs: 2200,
    vignetteMaxOpacity: 1,
    lineHeightPx: 4,
    pillRingAlpha: 0.52,
  }),
};

export function getTensionStateMetrics(state: MatchTensionState): SuddenDeathMetrics | null {
  return state === 'none' ? null : DISCRETE_TENSION_METRICS[state];
}

export function applySuddenDeathStyleVars(
  el: Element | null,
  sd: SuddenDeathMetrics | null,
): void {
  const style = (
    el as {
      style?: {
        getPropertyValue?: (k: string) => string;
        setProperty?: (k: string, v: string) => void;
        removeProperty?: (k: string) => void;
      };
    } | null
  )?.style;
  if (!style || typeof style.setProperty !== 'function' || typeof style.removeProperty !== 'function') {
    return;
  }
  const hasGet = typeof style.getPropertyValue === 'function';
  if (!sd) {
    for (const key of ['--sd-period', '--sd-intensity', '--sd-vignette-max', '--sd-line-height', '--sd-pill-ring']) {
      if (!hasGet || style.getPropertyValue!(key) !== '') {
        style.removeProperty(key);
      }
    }
    return;
  }
  const entries: readonly (readonly [string, string])[] = [
    ['--sd-period', `${sd.visualPeriodMs}ms`],
    ['--sd-intensity', String(sd.intensity)],
    ['--sd-vignette-max', String(sd.vignetteMaxOpacity)],
    ['--sd-line-height', `${sd.lineHeightPx}px`],
    ['--sd-pill-ring', String(sd.pillRingAlpha)],
  ];
  for (const [key, val] of entries) {
    if (!hasGet || style.getPropertyValue!(key) !== val) {
      style.setProperty(key, val);
    }
  }
}

export type SuddenDeathBannerText = "YOU'RE HEAD TO HEAD!" | 'OPPONENT IS ALMOST DONE!';

export interface MatchProgressEvaluation {
  readonly leader: 'self' | 'opponent' | 'none';
  readonly selfLeaderHighlight: boolean;
  readonly oppLeaderHighlight: boolean;
  readonly selfTrailing: boolean;
  readonly oppTrailing: boolean;
  readonly dangerLevel: MatchDangerLevel;
  readonly opponentAlmostDone: boolean;
  readonly tensionState: MatchTensionState;
  readonly suddenDeath: SuddenDeathMetrics | null;
}

export function resolveMatchTensionState(evalState: {
  readonly dangerLevel: MatchDangerLevel;
  readonly opponentAlmostDone: boolean;
}): MatchTensionState {
  if (evalState.dangerLevel !== 'sudden_death') return 'none';
  return evalState.opponentAlmostDone ? 'opponent_almost_done' : 'sudden_death';
}

export function resolveSuddenDeathBannerText(
  evalState: MatchProgressEvaluation,
): SuddenDeathBannerText | null {
  if (evalState.dangerLevel !== 'sudden_death') return null;
  return evalState.opponentAlmostDone ? 'OPPONENT IS ALMOST DONE!' : "YOU'RE HEAD TO HEAD!";
}

const SD_BANNER_FADE_IN_MS = 300;
const SD_BANNER_HOLD_MS = 2200;
const SD_BANNER_SWAP_FADE_OUT_MS = 220;

export function renderSuddenDeathStageFxHtml(opts: {
  readonly fxId: string;
  readonly bannerId: string;
  readonly isSuddenDeath: boolean;
  readonly isAlmostDone: boolean;
  readonly bannerText: SuddenDeathBannerText | null;
  readonly sdStyleAttr?: string;
}): string {
  const cls = `sd-stage-fx${opts.isSuddenDeath ? ' is-sudden-death' : ''}${opts.isAlmostDone ? ' is-almost-done' : ''}`;
  const label = opts.bannerText ?? "YOU'RE HEAD TO HEAD!";
  const topDots = Array.from({ length: 9 }, (_, i) => `<span class="sd-dot edge-top${i >= 6 ? ' is-extra' : ''} t${i + 1}"></span>`).join('');
  const bottomDots = Array.from({ length: 9 }, (_, i) => `<span class="sd-dot edge-bottom${i >= 6 ? ' is-extra' : ''} b${i + 1}"></span>`).join('');
  const leftDots = Array.from({ length: 9 }, (_, i) => `<span class="sd-dot edge-left${i >= 6 ? ' is-extra' : ''} l${i + 1}"></span>`).join('');
  const rightDots = Array.from({ length: 9 }, (_, i) => `<span class="sd-dot edge-right${i >= 6 ? ' is-extra' : ''} r${i + 1}"></span>`).join('');
  return `<div class="${cls}" id="${escapeHtml(opts.fxId)}"${opts.sdStyleAttr ?? ''} aria-hidden="true"><div class="sd-top-wash"></div><div class="sd-dots">${topDots}${bottomDots}${leftDots}${rightDots}</div><div class="sd-banner-wrap"><div class="sd-banner mono" id="${escapeHtml(opts.bannerId)}">${escapeHtml(label)}</div></div></div>`;
}

export class SuddenDeathBannerAnimator {
  private lastShownText: SuddenDeathBannerText | null = null;
  private boundEl: Element | null = null;
  private showToken = 0;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private swapTimer: ReturnType<typeof setTimeout> | null = null;
  private revealRafId: number | null = null;

  private cancelPending(): void {
    this.showToken++;
    if (this.holdTimer !== null) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    if (this.swapTimer !== null) {
      clearTimeout(this.swapTimer);
      this.swapTimer = null;
    }
    if (this.revealRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.revealRafId);
      this.revealRafId = null;
    }
  }

  private scheduleShow(
    bannerEl: Element,
    nextText: SuddenDeathBannerText,
    animate: boolean,
  ): void {
    const token = ++this.showToken;
    const showNow = () => {
      if (token !== this.showToken) return;
      bannerEl.textContent = nextText;
      bannerEl.classList.add('is-visible');
      this.holdTimer = setTimeout(() => {
        if (token !== this.showToken) return;
        this.holdTimer = null;
        bannerEl.classList.remove('is-visible');
      }, (animate ? SD_BANNER_FADE_IN_MS : 0) + SD_BANNER_HOLD_MS);
    };

    bannerEl.textContent = nextText;
    if (animate && typeof requestAnimationFrame === 'function') {
      bannerEl.classList.remove('is-visible');
      this.revealRafId = requestAnimationFrame(() => {
        this.revealRafId = null;
        showNow();
      });
      return;
    }
    showNow();
  }

  clear(bannerEl?: Element | null): void {
    this.cancelPending();
    bannerEl?.classList.remove('is-visible');
    if (this.boundEl && this.boundEl !== bannerEl) {
      this.boundEl.classList.remove('is-visible');
    }
    this.boundEl = null;
    this.lastShownText = null;
  }

  sync(
    bannerEl: Element | null,
    nextText: SuddenDeathBannerText | null,
    animate: boolean,
  ): void {
    if (!bannerEl) {
      this.cancelPending();
      if (this.boundEl) {
        this.boundEl.classList.remove('is-visible');
        this.boundEl = null;
      }
      this.lastShownText = nextText;
      return;
    }
    if (this.boundEl && this.boundEl !== bannerEl) {
      this.boundEl.classList.remove('is-visible');
      this.cancelPending();
      this.lastShownText = null;
    }
    this.boundEl = bannerEl;
    if (nextText === null) {
      this.cancelPending();
      bannerEl.classList.remove('is-visible');
      this.lastShownText = null;
      return;
    }
    if (nextText === this.lastShownText) {
      return;
    }
    const wasVisible = bannerEl.classList.contains('is-visible');
    this.cancelPending();
    this.lastShownText = nextText;
    if (wasVisible && animate) {
      bannerEl.classList.remove('is-visible');
      this.swapTimer = setTimeout(() => {
        this.swapTimer = null;
        this.scheduleShow(bannerEl, nextText, true);
      }, SD_BANNER_SWAP_FADE_OUT_MS);
      return;
    }
    this.scheduleShow(bannerEl, nextText, animate);
  }
}

export function evaluateMatchProgressState(params: {
  readonly myProgress: number;
  readonly opponentProgress: number;
  readonly isLive: boolean;
  readonly dangerAlertEnabled: boolean;
  readonly opponentEliminated?: boolean;
  readonly suddenDeathLatched?: boolean;
}): MatchProgressEvaluation {
  const leader: 'self' | 'opponent' | 'none' =
    params.myProgress > params.opponentProgress
      ? 'self'
      : params.opponentProgress > params.myProgress
        ? 'opponent'
        : 'none';

  let dangerLevel: MatchDangerLevel = 'none';
  if (params.isLive && params.dangerAlertEnabled && !params.opponentEliminated) {
    const leaderProgress = Math.max(params.myProgress, params.opponentProgress);
    const gap = Math.abs(params.myProgress - params.opponentProgress);
    if (Boolean(params.suddenDeathLatched) || (leaderProgress > 70 && gap <= 10)) {
      dangerLevel = 'sudden_death';
    }
  }

  const myDisplayPct = Math.round(params.myProgress);
  const oppDisplayPct = Math.round(params.opponentProgress);
  const opponentAlmostDone =
    dangerLevel === 'sudden_death' &&
    oppDisplayPct >= 90 &&
    oppDisplayPct - myDisplayPct > 5;
  const tensionState = resolveMatchTensionState({ dangerLevel, opponentAlmostDone });
  const suddenDeath = getTensionStateMetrics(tensionState);

  return {
    leader,
    selfLeaderHighlight: leader === 'self',
    oppLeaderHighlight: leader === 'opponent',
    selfTrailing: leader === 'opponent',
    oppTrailing: leader === 'self',
    dangerLevel,
    opponentAlmostDone,
    tensionState,
    suddenDeath,
  };
}

export interface DangerAlertAudioState {
  roundKey: string | null;
  played50Alert: boolean;
  played70Alert: boolean;
  playedSuddenDeathEntry: boolean;
  played90LeadGapAlert: boolean;
  suddenDeathLatched: boolean;
}

export interface RoundAlertStepResult {
  readonly evaluation: MatchProgressEvaluation;
  readonly audioCue: 'warn50' | 'warn70' | 'suddenDeathEntry' | 'warn90LeadGap' | null;
  readonly pillPulse: 'warn50' | 'warn70' | null;
  readonly bannerText: SuddenDeathBannerText | null;
}

export function resolveRoundAlertStep(
  state: DangerAlertAudioState,
  roundKey: string,
  params: {
    readonly myProgress: number;
    readonly opponentProgress: number;
    readonly isLive: boolean;
    readonly dangerAlertEnabled: boolean;
    readonly opponentEliminated?: boolean;
  },
): RoundAlertStepResult {
  if (state.roundKey !== roundKey) {
    state.roundKey = roundKey;
    state.played50Alert = false;
    state.played70Alert = false;
    state.playedSuddenDeathEntry = false;
    state.played90LeadGapAlert = false;
    state.suddenDeathLatched = false;
  }

  const canTrigger =
    params.isLive && params.dangerAlertEnabled && !params.opponentEliminated;
  const leaderProgress = Math.max(params.myProgress, params.opponentProgress);
  const gap = Math.abs(params.myProgress - params.opponentProgress);

  if (canTrigger && leaderProgress > 70 && gap <= 10) {
    state.suddenDeathLatched = true;
  }

  const evaluation = evaluateMatchProgressState({
    ...params,
    suddenDeathLatched: state.suddenDeathLatched,
  });
  const bannerText = resolveSuddenDeathBannerText(evaluation);

  if (!canTrigger) {
    return { evaluation, audioCue: null, pillPulse: null, bannerText };
  }

  let audioCue: 'warn50' | 'warn70' | 'suddenDeathEntry' | 'warn90LeadGap' | null = null;
  let pillPulse: 'warn50' | 'warn70' | null = null;
  const trailing = params.myProgress < params.opponentProgress;

  if (evaluation.dangerLevel === 'sudden_death') {
    if (evaluation.opponentAlmostDone && !state.played90LeadGapAlert) {
      state.played90LeadGapAlert = true;
      state.playedSuddenDeathEntry = true;
      state.played50Alert = true;
      state.played70Alert = true;
      audioCue = 'warn90LeadGap';
    } else if (!state.playedSuddenDeathEntry) {
      state.playedSuddenDeathEntry = true;
      if (params.opponentProgress >= 70) {
        state.played50Alert = true;
        state.played70Alert = true;
      } else if (params.opponentProgress >= 50) {
        state.played50Alert = true;
      }
      audioCue = 'suddenDeathEntry';
    }
    return { evaluation, audioCue, pillPulse, bannerText };
  }

  if (trailing && params.opponentProgress >= 70) {
    if (!state.played70Alert) {
      state.played50Alert = true;
      state.played70Alert = true;
      audioCue = 'warn70';
      pillPulse = 'warn70';
    }
  } else if (trailing && params.opponentProgress >= 50) {
    if (!state.played50Alert) {
      state.played50Alert = true;
      audioCue = 'warn50';
      pillPulse = 'warn50';
    }
  }

  return { evaluation, audioCue, pillPulse, bannerText };
}

function resolveSelfDotTone(
  self: ReturnType<typeof buildProgressPanelPair>['self'],
): 'live' | 'win' | 'loss' | 'idle' {
  if (self.status === 'FINISHED' || self.status === 'WON') return 'win';
  if (self.status === 'LOST_MINE' || self.status === 'FORFEITED' || self.isLockedOut) return 'loss';
  if (self.status === 'PLAYING' && self.phase === 'ACTIVE') return 'live';
  return 'idle';
}

export interface IntermissionReadyUiState {
  readonly selfReady: boolean;
  readonly opponentReady: boolean;
  readonly buttonLabel: string;
  readonly buttonDisabled: boolean;
  readonly statusText: string;
}

export function formatIntermissionCountdownText(
  nextRoundStartsAtMs: number | null,
  serverNowMs: number,
): string {
  if (nextRoundStartsAtMs === null) return 'Starting next round...';
  const remainingMs = Math.max(0, nextRoundStartsAtMs - serverNowMs);
  if (remainingMs <= 0) return 'Starting next round...';
  return `Next round in ${Math.ceil(remainingMs / 1000)}s`;
}

export function resolveIntermissionReadyState(
  readyUserIds: readonly string[],
  myUserId: string,
  opponentUserId: string,
): IntermissionReadyUiState {
  const selfReady = Boolean(myUserId && readyUserIds.includes(myUserId));
  const opponentReady = Boolean(opponentUserId && readyUserIds.includes(opponentUserId));
  const buttonLabel =
    selfReady && opponentReady
      ? 'Starting next round...'
      : selfReady
        ? 'Ready — waiting for opponent...'
        : 'Ready';
  const statusText = !selfReady && opponentReady ? 'Opponent is ready' : '';
  return {
    selfReady,
    opponentReady,
    buttonLabel,
    buttonDisabled: selfReady,
    statusText,
  };
}

export class MatchViewController {
  private readonly boardAnim = new BoardAnimationController();
  private renderer: BoardRenderer | null = null;
  private boundCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private leftClickChord = loadLeftClickChord();
  private showMinesAfterRound = true;
  private endgameMinesRevealedRoundKey: string | null = null;
  private inputMode: BoardInputMode = loadInputMode();
  private boardZoom = 1;
  private mobileDetailsOpen = false;
  private mobileFocusMode = false;

  private introMatchId: string | null = null;
  private introEndsAtMs: number | null = null;
  private prevRoundNumber = 0;
  private prevScores: Record<string, number> = {};
  private lastCountdownLabel: string | null = null;
  private lastChaseKey = '';
  private chaseSpan: { key: string; totalMs: number } | null = null;
  private lastChaseUrgentSec: number | null = null;
  private chaseExitTimer: ReturnType<typeof setTimeout> | null = null;
  private penaltyToastTimer: ReturnType<typeof setTimeout> | null = null;
  private confettiTimer: ReturnType<typeof setTimeout> | null = null;
  private resultRevealTimer: ReturnType<typeof setTimeout> | null = null;
  private delayedResultRoundKey: string | null = null;
  private cleanupResultTransition: (() => void) | null = null;
  private intermissionCountdownTimer: ReturnType<typeof setInterval> | null = null;
  private wipedRoundKey: string | null = null;
  private hiddenCountdownRoundKey: string | null = null;
  private pendingRoundSwap = false;
  private optimisticReadyRoundKey: string | null = null;
  private resultStatsOpen = false;
  private outcomeDismissedKey: string | null = null;
  private winConfettiRoundKey: string | null = null;
  private buzzedMineKey: string | null = null;
  private lastOutcomeBannerKey = '';
  private lastMistakeCount = 0;
  private lastSelfLockedOut = false;
  private lastOppLockedOut = false;
  private lockoutOverlayCtrl = new LockoutOverlayController();
  private lastResultKey = '';
  private lastEloKey = '';
  private finishedRoundKey: string | null = null;
  private animatedResultReplayId: string | null = null;
  private animatedEloMatchId: string | null = null;
  private eloAnim: {
    startedAtMs: number;
    durationMs: number;
    entries: readonly EloDelta[];
  } | null = null;
  private audioRoundKey: string | null = null;
  private prevAudioPhase: MatchPhase | null = null;
  private prevAudioRevealed = 0;
  private prevAudioChords = 0;
  private prevAudioMistakes = 0;
  private prevAudioStatus: PlayerRoundStatus | null = null;
  private winSoundRoundKey: string | null = null;
  private readonly dangerAudioState: DangerAlertAudioState = {
    roundKey: null,
    played50Alert: false,
    played70Alert: false,
    playedSuddenDeathEntry: false,
    played90LeadGapAlert: false,
    suddenDeathLatched: false,
  };
  private readonly sdBannerAnimator = new SuddenDeathBannerAnimator();
  private lastTensionState: MatchTensionState | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onOpenReplay: (
      replayId: string,
      seriesReplayIds?: readonly string[],
      perspectiveUserId?: string,
    ) => void,
    private readonly onBackToLobby: () => void,
    private readonly isAnimationsEnabled: () => boolean,
    private readonly onOpenProfile?: (username: string) => void,
    private readonly sound?: SoundEngine,
    private readonly onNewGame?: (mode: GameMode, isRanked: boolean) => void,
    private readonly getUiTheme?: () => UiTheme,
    private readonly onOpenSettings?: () => void,
    private readonly onToggleUiTheme?: () => void,
    private readonly onRequestExit?: () => void,
    private readonly getNumberColorMode?: () => NumberColorMode,
    private readonly isTouchHoverEnabled?: () => boolean,
    private readonly getMatchProgressDisplay?: () => MatchProgressDisplay,
    private readonly isDangerAlertEnabled?: () => boolean,
    private readonly wipeTransition?: MatchWipeTransitionController,
    private readonly onReturnToRoom?: () => void,
    private readonly onReturnToTournament?: (tournamentCode: string) => void,
  ) {}

  private syncThemeToggleButton(root: HTMLElement, theme: UiTheme): void {
    const btn = root.querySelector('#btn-match-clean-theme');
    if (!btn) return;
    const isClean = theme === 'clean';
    btn.classList.toggle('is-active', isClean);
    btn.setAttribute('aria-pressed', isClean ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isClean ? 'Board style: Clean (switch to Classic)' : 'Board style: Classic (switch to Clean)',
    );
    btn.setAttribute(
      'title',
      isClean ? 'Board style: Clean (click for Classic)' : 'Board style: Classic (click for Clean)',
    );
  }

  setUiTheme(theme: UiTheme, root: HTMLElement): void {
    this.syncThemeToggleButton(root, theme);
    this.renderer?.setUiTheme(theme);
    this.paintFrame(root);
  }

  setBoardColors(colors: BoardColors, root: HTMLElement): void {
    this.renderer?.setBoardColors(colors);
    this.paintFrame(root);
  }

  refreshTheme(root: HTMLElement): void {
    this.renderer?.refreshTheme();
    this.paintFrame(root);
  }

  setNumberColorMode(mode: NumberColorMode, root: HTMLElement): void {
    this.renderer?.setNumberColorMode(mode);
    this.paintFrame(root);
  }

  setTouchHoverEnabled(enabled: boolean): void {
    this.renderer?.setTouchHoverEnabled(enabled);
  }

  setLeftClickChord(enabled: boolean): void {
    this.leftClickChord = enabled;
  }

  private getServerNowMs(): number {
    return typeof this.client.getServerNowMs === 'function'
      ? this.client.getServerNowMs()
      : Date.now();
  }

  syncProgressPreferences(root: HTMLElement): void {
    const snap = this.client.getSnapshot();
    const m = snap.match;
    if (!m) return;
    const myId = snap.user?.userId ?? '';
    const pair = buildProgressPanelPair(
      m,
      myId,
      snap.connectionStatus === 'CONNECTED',
      this.getServerNowMs(),
    );
    this.patchHeaderProgress(root, pair, m, myId, false);
  }

  private isMatchActive(m: ActiveMatchView): boolean {
    return m.matchEnded === null && m.phase !== 'ENDED';
  }

  private shouldShowMinesOverlay(m: ActiveMatchView, _myId: string): boolean {
    const isCleared =
      m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells);
    if (isCleared) return false;
    const roundKey = `${m.matchId}:${m.roundNumber}`;
    if (this.endgameMinesRevealedRoundKey !== roundKey) {
      return false;
    }
    return this.showMinesAfterRound;
  }

  private syncCleanExitButton(root: HTMLElement, m: ActiveMatchView): void {
    const btn = root.querySelector('#btn-match-clean-exit');
    if (!btn) return;
    if (this.isMatchActive(m)) {
      btn.className = 'clean-forfeit-btn';
      btn.setAttribute('aria-label', 'Forfeit match');
      btn.setAttribute('title', 'Forfeit match');
      btn.innerHTML = `${CLEAN_ICON_FORFEIT}<span>Forfeit</span>`;
    } else {
      btn.className = 'clean-icon-btn';
      btn.setAttribute('aria-label', 'Exit match');
      btn.setAttribute('title', 'Return to lobby');
      btn.innerHTML = CLEAN_ICON_BACK;
    }
  }

  private resetAudioBaseline(m: ActiveMatchView): void {
    this.audioRoundKey = `${m.matchId}:${m.roundNumber}`;
    this.prevAudioPhase = m.phase;
    this.prevAudioRevealed = m.revealedSafeCount;
    this.prevAudioChords = m.clicks.chord;
    this.prevAudioMistakes = m.mistakeCount;
    this.prevAudioStatus = m.status;
  }

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    this.renderer?.setAnimationsEnabled(enabled);
    if (!enabled) {
      if (this.introEndsAtMs !== null) {
        this.introEndsAtMs = null;
        root.querySelector('#match-intro-slot')?.classList.add('is-hidden');
      }
      if (this.eloAnim) {
        this.applyEloValues(root, true);
        this.eloAnim = null;
      }
      root.querySelector('.board-stage-frame')?.classList.remove('stage-finish-win', 'stage-finish-loss', 'stage-blast-loss');
      root.querySelector('#board-outcome-banner')?.classList.remove('outcome-banner-in');
      this.clearConfetti(root);
    }
    this.paintFrame(root);
  }

  private clearConfetti(root?: HTMLElement): void {
    if (this.confettiTimer) {
      clearTimeout(this.confettiTimer);
      this.confettiTimer = null;
    }
    if (root) {
      const layer = root.querySelector('#match-confetti-layer');
      if (layer) layer.innerHTML = '';
    }
  }

  private spawnWinConfetti(root: HTMLElement): void {
    if (!this.isAnimationsEnabled() || prefersReducedMotion()) return;
    const layer = root.querySelector('#match-confetti-layer');
    if (!layer) return;
    this.clearConfetti(root);
    const specs = createConfettiSpecs(28);
    layer.innerHTML = specs
      .map(
        (p) =>
          `<span class="confetti-piece" style="left:${p.xPct}%;width:${p.widthPx}px;height:${p.heightPx}px;background:${p.color};--dx:${p.dxPx}px;--dy:${p.dyPx}px;--rot:${p.rotDeg}deg;--delay:${p.delayMs}ms;--dur:${p.durationMs}ms"></span>`,
      )
      .join('');
    this.confettiTimer = setTimeout(() => {
      this.confettiTimer = null;
      const curLayer = root.querySelector('#match-confetti-layer');
      if (curLayer) curLayer.innerHTML = '';
    }, 1550);
  }

  private triggerMineHaptic(key: string): void {
    if (this.buzzedMineKey === key) return;
    this.buzzedMineKey = key;
    try {
      navigator.vibrate?.(40);
    } catch {
      // ignore unsupported vibrate API
    }
  }

  private applyEloValues(root: HTMLElement, snapFinal: boolean, perfNow = 0): void {
    if (!this.eloAnim) return;
    const byId = new Map(this.eloAnim.entries.map((ec) => [ec.userId, ec]));
    const elapsed = snapFinal ? this.eloAnim.durationMs : perfNow - this.eloAnim.startedAtMs;
    root.querySelectorAll<HTMLElement>('[data-elo-user]').forEach((el) => {
      const uid = el.dataset.eloUser;
      const ec = uid ? byId.get(uid) : undefined;
      if (!ec) return;
      el.textContent = String(sampleEloTick(ec.before, ec.after, elapsed, this.eloAnim!.durationMs));
    });
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private clearChaseExitTimer(): void {
    if (this.chaseExitTimer) {
      clearTimeout(this.chaseExitTimer);
      this.chaseExitTimer = null;
    }
  }

  private clearPenaltyToastTimer(): void {
    if (this.penaltyToastTimer) {
      clearTimeout(this.penaltyToastTimer);
      this.penaltyToastTimer = null;
    }
  }

  private clearIntermissionCountdownTimer(): void {
    if (this.intermissionCountdownTimer) {
      clearInterval(this.intermissionCountdownTimer);
      this.intermissionCountdownTimer = null;
    }
  }

  private clearResultRevealTimer(): void {
    if (this.resultRevealTimer) {
      clearTimeout(this.resultRevealTimer);
      this.resultRevealTimer = null;
    }
    this.delayedResultRoundKey = null;
    this.renderer?.setCameraInputLocked(false);
  }

  destroy(): void {
    this.stopLoop();
    this.clearChaseExitTimer();
    this.clearPenaltyToastTimer();
    this.clearResultRevealTimer();
    this.clearIntermissionCountdownTimer();
    if (this.pendingRoundSwap) {
      this.wipeTransition?.cancel();
    }
    this.wipedRoundKey = null;
    this.hiddenCountdownRoundKey = null;
    this.pendingRoundSwap = false;
    this.optimisticReadyRoundKey = null;
    this.cleanupResultTransition?.();
    this.cleanupResultTransition = null;
    this.clearConfetti();
    this.boardAnim.reset();
    this.lockoutOverlayCtrl.destroy();
    if (this.renderer) {
      this.renderer.destroy();
      this.renderer = null;
    }
    this.boundCanvas = null;
    this.boardZoom = 1;
    this.mobileDetailsOpen = false;
    this.mobileFocusMode = false;
    if (typeof document !== 'undefined') {
      document.querySelector('.app-shell')?.classList.remove('focus-mode', 'has-result', 'result-transitioning');
    }
    this.introEndsAtMs = null;
    this.prevRoundNumber = 0;
    this.prevScores = {};
    this.lastCountdownLabel = null;
    this.lastChaseKey = '';
    this.chaseSpan = null;
    this.lastChaseUrgentSec = null;
    this.resultStatsOpen = false;
    this.outcomeDismissedKey = null;
    this.winConfettiRoundKey = null;
    this.buzzedMineKey = null;
    this.lastOutcomeBannerKey = '';
    this.lastMistakeCount = 0;
    this.lastSelfLockedOut = false;
    this.lastOppLockedOut = false;
    this.lastResultKey = '';
    this.lastEloKey = '';
    this.endgameMinesRevealedRoundKey = null;
    this.finishedRoundKey = null;
    this.animatedResultReplayId = null;
    this.animatedEloMatchId = null;
    this.eloAnim = null;
    this.audioRoundKey = null;
    this.prevAudioPhase = null;
    this.prevAudioRevealed = 0;
    this.prevAudioChords = 0;
    this.prevAudioMistakes = 0;
    this.prevAudioStatus = null;
    this.winSoundRoundKey = null;
    this.dangerAudioState.roundKey = null;
    this.dangerAudioState.played50Alert = false;
    this.dangerAudioState.played70Alert = false;
    this.dangerAudioState.playedSuddenDeathEntry = false;
    this.dangerAudioState.played90LeadGapAlert = false;
    this.dangerAudioState.suddenDeathLatched = false;
    this.sdBannerAnimator.clear();
    this.lastTensionState = null;
  }

  private ensureRenderer(canvas: HTMLCanvasElement): void {
    if (this.boundCanvas === canvas && this.renderer) return;
    this.renderer?.destroy();
    this.boundCanvas = canvas;
    this.renderer = new BoardRenderer(canvas, {
      interactive: true,
      desktopCameraControls: true,
      maxWidthPx: 820,
      maxHeightPx: 540,
      anim: this.boardAnim,
      callbacks: {
        onReveal: (x, y) => {
          this.sound?.unlock();
          this.client.revealCell(x, y);
        },
        onFlag: (x, y) => {
          this.sound?.unlock();
          const m = this.client.getSnapshot().match;
          if (!m || m.phase !== 'ACTIVE' || m.status !== 'PLAYING' || m.lastRoundEnded !== null || m.matchEnded !== null) {
            return;
          }
          const idx = y * m.boardConfig.width + x;
          const cell = m.cells[idx];
          if (cell === 'hidden') this.sound?.play('flag');
          else if (cell === 'flagged') this.sound?.play('unflag');
          this.client.toggleFlag(x, y);
        },
        onChord: (x, y) => {
          this.sound?.unlock();
          this.client.chordCell(x, y);
        },
        isLeftClickChordEnabled: () => this.leftClickChord,
        getInputMode: () => this.inputMode,
        onZoomChange: (zoom) => {
          this.boardZoom = zoom;
          const layout = this.boundCanvas?.closest('.match-layout') as HTMLElement | null;
          if (layout) this.syncZoomControls(layout);
        },
        isInputEnabled: () => {
          const m = this.client.getSnapshot().match;
          return Boolean(
            m &&
              m.phase === 'ACTIVE' &&
              m.status === 'PLAYING' &&
              m.lastRoundEnded === null &&
              m.matchEnded === null &&
              !this.client.isSelfLockedOut(),
          );
        },
        isAnimationsEnabled: () => this.isAnimationsEnabled(),
        getUiTheme: () => this.getUiTheme?.() ?? 'classic',
        getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
        isTouchHoverEnabled: () => this.isTouchHoverEnabled?.() ?? DEFAULT_TOUCH_HOVER_HIGHLIGHT,
      },
    });
  }

  private triggerClassAnimation(el: Element | null, cls: string): void {
    triggerAnimClass(el, cls, this.isAnimationsEnabled());
  }

  private patchChaseSlot(root: HTMLElement, m: ActiveMatchView, myId: string): void {
    const chaseKey =
      m.chase && m.phase === 'ACTIVE'
        ? `${m.chase.chasingUserId}:${m.chase.leaderFinalTimeMs}:${m.chase.chasingPenaltyMs}`
        : '';
    if (chaseKey === this.lastChaseKey) return;
    this.lastChaseKey = chaseKey;

    const shell = root.querySelector('#match-chase-shell');
    const slot = root.querySelector('#match-chase-slot');
    if (!slot) return;

    if (!m.chase || m.phase !== 'ACTIVE') {
      shell?.classList.remove('is-open');
      this.chaseSpan = null;
      this.lastChaseUrgentSec = null;
      this.clearChaseExitTimer();
      if (this.isAnimationsEnabled() && slot.innerHTML.trim() !== '') {
        this.chaseExitTimer = setTimeout(() => {
          this.chaseExitTimer = null;
          if (this.lastChaseKey === '') {
            slot.innerHTML = '';
          }
        }, 200);
      } else {
        slot.innerHTML = '';
      }
      return;
    }

    this.clearChaseExitTimer();
    const serverNow = this.client.getServerNowMs();
    const rem = Math.max(0, m.chase.deadlineMs - serverNow);
    const spanKey = `${m.matchId}:${m.roundNumber}`;
    const wasOpen = Boolean(shell?.classList.contains('is-open'));
    if (!this.chaseSpan || this.chaseSpan.key !== spanKey) {
      this.chaseSpan = { key: spanKey, totalMs: Math.max(1000, rem) };
      this.lastChaseUrgentSec = null;
    }
    const ratio = computeChaseDrainRatio(rem, this.chaseSpan.totalMs);
    const amChasing = m.chase.chasingUserId === myId;
    const urgency = getChaseUrgency(rem, amChasing);
    const anim = this.isAnimationsEnabled();

    slot.innerHTML = `
      <div class="chase-banner${amChasing ? ' danger' : ''}${urgency.isUrgent ? ' is-urgent' : ''}${!wasOpen && anim ? ' chase-enter' : ''}">
        <div class="chase-copy">
          <strong>${
            amChasing
              ? 'Beat the Clock!'
              : 'Waiting for Opponent<span class="wait-steps mono" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>'
          }</strong>
          <span class="chase-meta">
            Target Final Time: <span class="mono">${formatTimeMs(m.chase.leaderFinalTimeMs, 2)}</span>
            ${m.chase.chasingPenaltyMs > 0 ? ` · Chaser Penalty: <span class="mono">+${(m.chase.chasingPenaltyMs / 1000).toFixed(0)}s</span>` : ''}
          </span>
        </div>
        <div class="mono chase-timer">
          <span id="chase-remaining">${formatTimeMs(rem, 2)}</span> left
        </div>
        <div class="chase-drain-track" aria-hidden="true">
          <div class="chase-drain-fill" id="chase-drain-fill" style="transform:scaleX(${ratio.toFixed(4)})"></div>
        </div>
      </div>
    `;

    if (shell && !wasOpen) {
      if (anim && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (this.lastChaseKey !== '') shell.classList.add('is-open');
        });
      } else {
        shell.classList.add('is-open');
      }
    }
  }

  private patchEloSlot(root: HTMLElement, m: ActiveMatchView, myId: string): void {
    const eloSlot = root.querySelector('#match-elo-slot');
    if (!eloSlot) return;
    const changes = m.matchEnded?.eloChanges ?? [];
    if (!m.isRanked || !m.matchEnded || changes.length === 0) {
      if (this.lastEloKey !== '') {
        this.lastEloKey = '';
        eloSlot.innerHTML = '';
      }
      return;
    }

    const eloKey = `${m.matchId}|${changes.map((e) => `${e.userId}:${e.after}`).join(',')}`;
    if (eloKey === this.lastEloKey) return;
    this.lastEloKey = eloKey;

    const animateElo = this.isAnimationsEnabled() && this.animatedEloMatchId !== m.matchId;
    if (animateElo) {
      this.animatedEloMatchId = m.matchId;
      this.eloAnim = {
        startedAtMs: performance.now(),
        durationMs: 380,
        entries: changes,
      };
    }

    eloSlot.innerHTML = `
      <div class="elo-strip">
        ${changes
          .map((ec) => {
            const name = m.players.find((p) => p.userId === ec.userId)?.username ?? ec.userId;
            const sign = ec.delta >= 0 ? '+' : '';
            const deltaClass = ec.delta > 0 ? 'is-gain' : ec.delta < 0 ? 'is-loss' : 'is-flat';
            const isSelf = ec.userId === myId;
            const startValue = animateElo ? ec.before : ec.after;
            return `
              <div class="elo-card${isSelf ? ' is-self' : ''}">
                <span class="elo-card-name">${escapeHtml(name)}</span>
                <span class="elo-value mono" data-elo-user="${escapeHtml(ec.userId)}">${startValue}</span>
                <span class="elo-delta mono ${deltaClass}${animateElo ? ' elo-delta-in' : ''}">${sign}${ec.delta}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  private getEffectiveIntermissionReadyIds(m: ActiveMatchView, myId: string): readonly string[] {
    const serverIds = m.intermissionReadyUserIds ?? [];
    const rKey = `${m.matchId}:${m.roundNumber}`;
    if (this.optimisticReadyRoundKey === rKey && myId && !serverIds.includes(myId)) {
      return [...serverIds, myId];
    }
    return serverIds;
  }

  private patchIntermissionReadyUi(root: HTMLElement, m: ActiveMatchView, myId: string): void {
    const oppId = m.players.find((p) => p.userId !== myId)?.userId ?? '';
    const nextRoundStartsAtMs = m.nextRoundStartsAtMs ?? m.lastRoundEnded?.nextRoundStartsAtMs ?? null;
    const countdownEl = root.querySelector('#intermission-countdown');
    if (countdownEl) {
      countdownEl.textContent = formatIntermissionCountdownText(
        nextRoundStartsAtMs,
        this.client.getServerNowMs(),
      );
    }
    const readyState = resolveIntermissionReadyState(
      this.getEffectiveIntermissionReadyIds(m, myId),
      myId,
      oppId,
    );
    const oppReadyEl = root.querySelector('#intermission-opp-ready') as HTMLElement | null;
    if (oppReadyEl) {
      oppReadyEl.textContent = readyState.statusText;
      oppReadyEl.hidden = readyState.statusText === '';
    }
    const nextBtn = root.querySelector('#btn-next-round') as HTMLButtonElement | null;
    if (nextBtn) {
      nextBtn.textContent = readyState.buttonLabel;
      nextBtn.disabled = readyState.buttonDisabled;
    }
  }

  private syncIntermissionCountdownTimer(root: HTMLElement, m: ActiveMatchView, myId: string): void {
    const r = m.lastRoundEnded;
    const isMatchComplete = Boolean(m.matchEnded || r?.seriesComplete);
    const nextRoundStartsAtMs = m.nextRoundStartsAtMs ?? r?.nextRoundStartsAtMs ?? null;
    const shouldTick = Boolean(
      r && !isMatchComplete && m.phase === 'INTERMISSION' && nextRoundStartsAtMs !== null,
    );
    if (!shouldTick) {
      this.clearIntermissionCountdownTimer();
      return;
    }
    if (this.intermissionCountdownTimer !== null) return;
    this.intermissionCountdownTimer = setInterval(() => {
      const cur = this.client.getSnapshot().match;
      if (!cur || cur.phase !== 'INTERMISSION' || cur.matchEnded || cur.lastRoundEnded?.seriesComplete) {
        this.clearIntermissionCountdownTimer();
        return;
      }
      this.patchIntermissionReadyUi(root, cur, myId);
    }, 150);
  }

  private patchResultSlot(root: HTMLElement, snap: ClientSnapshot): void {
    const m = snap.match;
    if (!m) return;
    const myId = snap.user?.userId ?? '';
    const r = m.lastRoundEnded;
    const roundFinKey = r ? `${m.matchId}:${r.roundNumber}` : null;
    const deferringForAutoFlags = Boolean(
      roundFinKey && this.delayedResultRoundKey === roundFinKey && this.resultRevealTimer !== null,
    );
    const appShell = root.closest('.app-shell') as HTMLElement | null;
    const wasHasResult = Boolean(appShell?.classList.contains('has-result'));
    const before = captureResultTransitionBefore(root);
    const showResult = Boolean(r) && !deferringForAutoFlags;
    appShell?.classList.toggle('has-result', showResult);
    if (!showResult || !r) {
      this.clearIntermissionCountdownTimer();
      if (this.lastResultKey !== '') {
        this.lastResultKey = '';
        this.lastEloKey = '';
        const slot = root.querySelector('#match-result-slot');
        if (slot) slot.innerHTML = '';
      }
      if (wasHasResult) {
        this.cleanupResultTransition?.();
        this.cleanupResultTransition = playResultTransition({
          appShell,
          root,
          before,
          renderer: this.renderer,
          animate: false,
          fitBoard: false,
          targetZoom: 1,
        });
      }
      return;
    }

    const isMatchComplete = Boolean(m.matchEnded || r.seriesComplete);
    const resultKey = `${r.replayId}|${isMatchComplete ? 'final' : 'inter'}|${snap.room ? 'room' : 'noroom'}`;
    if (resultKey === this.lastResultKey) {
      this.patchEloSlot(root, m, myId);
      if (!isMatchComplete) {
        this.patchIntermissionReadyUi(root, m, myId);
        this.syncIntermissionCountdownTimer(root, m, myId);
      } else {
        this.clearIntermissionCountdownTimer();
      }
      return;
    }
    this.lastResultKey = resultKey;
    this.lastEloKey = '';

    const slot = root.querySelector('#match-result-slot');
    if (!slot) return;

    const animatePanel =
      shouldAnimateResultTransition(this.isAnimationsEnabled()) &&
      this.animatedResultReplayId !== r.replayId;
    this.animatedResultReplayId = r.replayId;

    const isDraw = r.winnerUserId === null;
    const wonByMe = r.winnerUserId === myId;
    const outcomeTone = isDraw ? 'draw' : wonByMe ? 'win' : 'loss';
    const outcomeTitle = isMatchComplete
      ? isDraw
        ? 'DRAW'
        : wonByMe
          ? 'YOU WON'
          : 'YOU LOST'
      : isDraw
        ? 'ROUND DRAW'
        : wonByMe
          ? 'ROUND WON'
          : 'ROUND LOST';
    const outcomeReason = formatHumanOutcomeReason(r, myId);

    const isClassicMode = m.mode === 'classic';
    const rows = r.stats
      .map((s) => {
        const pInfo = m.players.find((pl) => pl.userId === s.userId);
        const nameHtml =
          isMatchComplete && pInfo && !pInfo.isGuest
            ? `<button type="button" class="player-link" data-profile-username="${escapeHtml(s.username)}">${escapeHtml(s.username)}</button>`
            : `<strong>${escapeHtml(s.username)}</strong>`;
        return `
        <tr>
          <td>${nameHtml}<div class="muted mono" style="font-size:10.5px">${s.status}</div></td>
          <td class="mono">${formatTimeMs(s.elapsedMs, 2)}</td>
          ${isClassicMode ? `<td class="mono" style="color:${s.mistakeCount > 0 ? 'var(--danger)' : 'var(--text-muted)'}">${s.mistakeCount}</td>` : ''}
          <td class="mono"><strong>${formatTimeMs(s.finalTimeMs, 2)}</strong></td>
          <td class="mono">${s.threeBvPerSec.toFixed(2)}</td>
          <td class="mono">${s.efficiency.toFixed(1)}%</td>
          <td class="mono">${s.clicks.left}/${s.clicks.right}/${s.clicks.chord}</td>
          <td class="mono">${s.flagCount}</td>
        </tr>
      `;
      })
      .join('');

    const oppId = m.players.find((p) => p.userId !== myId)?.userId ?? '';
    const nextRoundStartsAtMs = m.nextRoundStartsAtMs ?? r.nextRoundStartsAtMs ?? null;
    const intermissionCountdownText = isMatchComplete
      ? ''
      : formatIntermissionCountdownText(nextRoundStartsAtMs, this.client.getServerNowMs());
    const intermissionReadyState = resolveIntermissionReadyState(
      this.getEffectiveIntermissionReadyIds(m, myId),
      myId,
      oppId,
    );
    const intermissionBarHtml = isMatchComplete
      ? ''
      : `
        <div class="result-intermission-bar" id="match-intermission-bar">
          <span class="result-intermission-countdown mono" id="intermission-countdown">${escapeHtml(intermissionCountdownText)}</span>
          <span class="result-intermission-opp-ready" id="intermission-opp-ready"${intermissionReadyState.statusText ? '' : ' hidden'}>${escapeHtml(intermissionReadyState.statusText)}</span>
        </div>
      `;

    const tournamentMeta = m.tournament ?? m.matchEnded?.tournament;
    const actionsHtml = isMatchComplete
      ? tournamentMeta
        ? `
          <button type="button" class="btn btn-success btn-sm result-primary-btn" id="btn-return-tournament">Return to Bracket</button>
          <button type="button" class="btn btn-sm result-primary-btn" id="btn-watch-replay">Replay</button>
          <button type="button" class="btn btn-sm result-primary-btn" id="btn-back-lobby">Lobby</button>
        `
        : snap.room
          ? `
            <button type="button" class="btn btn-success btn-sm result-primary-btn" id="btn-rematch">Return to Room</button>
            <button type="button" class="btn btn-sm result-primary-btn" id="btn-watch-replay">Replay</button>
            <button type="button" class="btn btn-sm result-primary-btn" id="btn-back-lobby">Lobby</button>
          `
          : `
            <button type="button" class="btn btn-primary btn-sm result-primary-btn" id="btn-new-game">New Game</button>
            <button type="button" class="btn btn-sm result-primary-btn" id="btn-watch-replay">Replay</button>
            <button type="button" class="btn btn-sm result-primary-btn" id="btn-back-lobby">Lobby</button>
          `
      : `
        <button type="button" class="btn btn-primary btn-sm result-primary-btn" id="btn-next-round"${intermissionReadyState.buttonDisabled ? ' disabled' : ''}>${escapeHtml(intermissionReadyState.buttonLabel)}</button>
        <button type="button" class="btn btn-sm result-primary-btn" id="btn-watch-replay">Replay</button>
      `;

    const showMinesChecked = this.shouldShowMinesOverlay(m, myId);
    slot.innerHTML = `
      <div class="card result-card tone-${outcomeTone}${animatePanel ? ' result-animate' : ''}">
        <div class="result-card-head">
          ${tournamentMeta ? `<div class="result-tournament-tag mono">${escapeHtml(tournamentMeta.tournamentName)} · ${escapeHtml(tournamentMeta.roundLabel)}</div>` : ''}
          <div class="result-outcome-title">${outcomeTitle}</div>
          <div class="result-outcome-reason">${escapeHtml(outcomeReason)}</div>
        </div>
        <div id="match-elo-slot"></div>
        ${intermissionBarHtml}
        <div class="result-primary-actions">
          ${actionsHtml}
        </div>
        <div class="result-footer-bar">
          <button type="button" class="btn btn-sm result-stats-toggle" id="btn-toggle-result-stats" aria-controls="result-stats-drawer" aria-expanded="${this.resultStatsOpen ? 'true' : 'false'}">${this.resultStatsOpen ? 'Stats ▴' : 'Stats ▾'}</button>
          ${
            m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells)
              ? ''
              : `<label class="pill toggle-pill${showMinesChecked ? ' is-checked' : ''}" style="font-size:11.5px;font-weight:500;text-transform:none;letter-spacing:0">
                  <input type="checkbox" id="chk-show-mines" ${showMinesChecked ? 'checked' : ''} /> Show Mines
                </label>`
          }
        </div>
        <div class="result-stats-drawer${this.resultStatsOpen ? ' is-open' : ''}" id="result-stats-drawer">
          <div class="result-stats-drawer-inner">
            <div class="result-table-wrap table-scroll">
              <table class="table">
                <thead>
                  <tr>
                    <th>Player</th><th>Time</th>${isClassicMode ? '<th>Mistakes</th>' : ''}<th>Final</th><th>3BV/s</th><th>IOE</th><th>L/R/Ch</th><th>Flags</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
            <div class="result-stats-meta mono muted">
              <span>3BV: ${r.threeBv}</span>
              <span>Seed: ${escapeHtml(r.seed)}</span>
            </div>
          </div>
        </div>
      </div>
    `;

    slot.querySelector('#btn-toggle-result-stats')?.addEventListener('click', () => {
      this.resultStatsOpen = !this.resultStatsOpen;
      const drawer = slot.querySelector('#result-stats-drawer');
      const toggle = slot.querySelector('#btn-toggle-result-stats');
      drawer?.classList.toggle('is-open', this.resultStatsOpen);
      if (toggle) {
        toggle.setAttribute('aria-expanded', this.resultStatsOpen ? 'true' : 'false');
        toggle.textContent = this.resultStatsOpen ? 'Stats ▴' : 'Stats ▾';
      }
    });
    slot.querySelector('#chk-show-mines')?.addEventListener('change', (ev) => {
      const checked = (ev.target as HTMLInputElement).checked;
      this.showMinesAfterRound = checked;
      (ev.target as HTMLElement).closest('.toggle-pill')?.classList.toggle('is-checked', checked);
      this.paintFrame(root);
    });
    slot.querySelector('#btn-next-round')?.addEventListener('click', () => {
      const cur = this.client.getSnapshot().match;
      if (!cur || cur.phase !== 'INTERMISSION' || cur.matchEnded) return;
      const rKey = `${cur.matchId}:${cur.roundNumber}`;
      const readyIds = cur.intermissionReadyUserIds ?? [];
      if (this.optimisticReadyRoundKey === rKey || readyIds.includes(myId)) return;
      this.optimisticReadyRoundKey = rKey;
      this.patchIntermissionReadyUi(root, cur, myId);
      this.client.readyNextRound();
    });
    slot.querySelector('#btn-watch-replay')?.addEventListener('click', () => {
      const cur = this.client.getSnapshot().match;
      const seriesIds = cur?.matchEnded?.replayIds;
      const id = cur?.lastRoundEnded?.replayId ?? seriesIds?.[0];
      if (id) this.onOpenReplay(id, seriesIds, this.client.getSnapshot().user?.userId);
    });

    if (!wasHasResult) {
      this.cleanupResultTransition?.();
      this.cleanupResultTransition = playResultTransition({
        appShell,
        root,
        before,
        renderer: this.renderer,
        animate: animatePanel,
        fitBoard: true,
        targetZoom: 1,
      });
    }
    slot.querySelector('#btn-new-game')?.addEventListener('click', () => {
      const cur = this.client.getSnapshot().match;
      if (!cur) return;
      if (this.onNewGame) {
        this.onNewGame(cur.mode, cur.isRanked);
      } else {
        this.onBackToLobby();
      }
    });
    slot.querySelector('#btn-rematch')?.addEventListener('click', () => {
      if (this.onReturnToRoom) {
        this.onReturnToRoom();
      } else {
        this.client.clearMatchView();
      }
    });
    slot.querySelector('#btn-return-tournament')?.addEventListener('click', () => {
      if (tournamentMeta && this.onReturnToTournament) {
        this.onReturnToTournament(tournamentMeta.tournamentCode);
      } else {
        this.onBackToLobby();
      }
    });
    slot.querySelector('#btn-back-lobby')?.addEventListener('click', () => {
      this.onBackToLobby();
    });
    slot.querySelectorAll<HTMLElement>('[data-profile-username]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile?.(username);
      });
    });

    this.patchEloSlot(root, m, myId);
    this.syncIntermissionCountdownTimer(root, m, myId);
  }

  /** Updates match HUD, series pips, chase slot, result panel, and round swaps without remounting header/panels/canvas. */
  syncMatchState(root: HTMLElement, snap: ClientSnapshot): void {
    const m = snap.match;
    if (!m) return;
    if (this.pendingRoundSwap) return;

    const roundChanged = m.roundNumber !== this.prevRoundNumber;
    const roundKey = `${m.matchId}:${m.roundNumber}`;
    if (roundChanged) {
      this.lockoutOverlayCtrl.reset();
    }
    if (
      roundChanged &&
      m.roundNumber > 1 &&
      m.phase === 'COUNTDOWN' &&
      this.wipeTransition &&
      this.wipedRoundKey !== roundKey
    ) {
      this.wipedRoundKey = roundKey;
      this.pendingRoundSwap = true;
      this.clearIntermissionCountdownTimer();
      this.clearResultRevealTimer();
      this.wipeTransition.run({
        animate: shouldAnimateResultTransition(this.isAnimationsEnabled()),
        subtitle: `ROUND ${m.roundNumber}`,
        force: true,
        onCovered: () => {
          this.pendingRoundSwap = false;
          const latest = this.client.getSnapshot();
          if (latest.match) {
            this.applyMatchSync(root, latest);
          }
        },
      });
      return;
    }

    this.applyMatchSync(root, snap);
  }

  private applyMatchSync(root: HTMLElement, snap: ClientSnapshot): void {
    const m = snap.match;
    if (!m) return;
    const myId = snap.user?.userId ?? '';

    const roundChanged = m.roundNumber !== this.prevRoundNumber;
    const roundKey = `${m.matchId}:${m.roundNumber}`;
    if (roundChanged) {
      this.lockoutOverlayCtrl.reset();
    }

    if (this.sound) {
      if (roundChanged || this.audioRoundKey !== roundKey) {
        this.resetAudioBaseline(m);
      } else {
        const startedNow = this.prevAudioPhase === 'COUNTDOWN' && m.phase === 'ACTIVE';
        const fatalMineNow = this.prevAudioStatus === 'PLAYING' && m.status === 'LOST_MINE';
        const penaltyMineNow = m.mistakeCount > this.prevAudioMistakes && m.status !== 'LOST_MINE';
        const deltaRevealed = m.revealedSafeCount - this.prevAudioRevealed;
        const deltaChords = m.clicks.chord - this.prevAudioChords;
        const wonNow =
          (this.prevAudioStatus === 'PLAYING' && (m.status === 'FINISHED' || m.status === 'WON')) ||
          (this.prevAudioPhase === 'ACTIVE' && m.lastRoundEnded?.winnerUserId === myId);

        if (startedNow) {
          this.sound.play('cascade');
        } else if (fatalMineNow) {
          this.sound.play('mineHit', { fatal: true });
        } else if (penaltyMineNow) {
          this.sound.play('mineHit', { fatal: false });
        } else if (deltaRevealed > 0) {
          if (deltaChords > 0) {
            this.sound.play('chord');
          } else if (deltaRevealed >= 2) {
            this.sound.play('cascade');
          } else {
            this.sound.play('reveal');
          }
        }

        if (wonNow && this.winSoundRoundKey !== roundKey) {
          this.winSoundRoundKey = roundKey;
          this.sound.play('win');
        }

        this.resetAudioBaseline(m);
      }
    }

    const scoresChanged = Object.keys(m.scores).some((uid) => (m.scores[uid] ?? 0) !== (this.prevScores[uid] ?? 0));

    if (scoresChanged) {
      const scoreEl = root.querySelector('#match-series-score');
      if (scoreEl) {
        scoreEl.innerHTML = renderSeriesScoreHtml(m, myId, this.prevScores, this.isAnimationsEnabled());
      }
      const cleanScoreEl = root.querySelector('#match-clean-score');
      if (cleanScoreEl) {
        const oppId = m.players.find((p) => p.userId !== myId)?.userId ?? '';
        cleanScoreEl.textContent = `${m.scores[myId] ?? 0}:${oppId ? (m.scores[oppId] ?? 0) : 0}`;
      }
      this.prevScores = { ...m.scores };
    }

    if (roundChanged) {
      const roundEl = root.querySelector('#match-round-pill');
      if (roundEl) roundEl.textContent = `Round ${m.roundNumber} · Bo${m.bestOf}`;
      const canvas = root.querySelector('#match-board-canvas');
      this.triggerClassAnimation(canvas, 'board-round-swap');
      this.lastCountdownLabel = null;
      this.lastMistakeCount = m.mistakeCount;
      this.lastSelfLockedOut = false;
      this.lastOppLockedOut = false;
      this.outcomeDismissedKey = null;
      this.resultStatsOpen = false;
      this.endgameMinesRevealedRoundKey = null;
      this.optimisticReadyRoundKey = null;
      this.clearIntermissionCountdownTimer();
      this.dangerAudioState.roundKey = roundKey;
      this.dangerAudioState.played50Alert = false;
      this.dangerAudioState.played70Alert = false;
      this.dangerAudioState.playedSuddenDeathEntry = false;
      this.dangerAudioState.played90LeadGapAlert = false;
      this.dangerAudioState.suddenDeathLatched = false;
      this.sdBannerAnimator.clear();
      this.lastTensionState = null;
      this.prevRoundNumber = m.roundNumber;
    }

    const forfeitBtn = root.querySelector('#btn-forfeit') as HTMLElement | null;
    if (forfeitBtn) {
      forfeitBtn.style.display = this.isMatchActive(m) ? '' : 'none';
    }
    this.syncCleanExitButton(root, m);

    const anim = this.isAnimationsEnabled();
    const isCleared =
      m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells);
    const displayMinesLeft = isCleared ? 0 : m.remainingMinesEstimate;
    flashTextIfChanged(root.querySelector('#hud-mines-left'), String(displayMinesLeft), 'num-tick', anim);
    flashTextIfChanged(root.querySelector('#match-clean-mines'), String(displayMinesLeft), 'num-tick', anim);
    const serverNow = this.getServerNowMs();
    const mistakesWrap = root.querySelector('#hud-penalty-wrap');
    if (mistakesWrap) {
      mistakesWrap.classList.toggle('is-penalty', m.mistakeCount > 0);
    }
    const col3El = root.querySelector('#hud-col3');
    if (col3El && m.mode === 'classic') {
      flashTextIfChanged(col3El, String(m.mistakeCount), 'num-tick-danger', anim);
    }

    const elapsed = this.client.getSelfElapsedMs();
    const hudStatus = resolveHudStatusBadge(m, myId, serverNow);
    const selfStatusEl = root.querySelector('#hud-self-status');
    if (selfStatusEl) {
      const prevText = selfStatusEl.textContent ?? '';
      selfStatusEl.className = `status-badge tone-${hudStatus.tone}`;
      selfStatusEl.textContent = hudStatus.text;
      if (prevText !== '' && prevText !== hudStatus.text && anim) {
        triggerAnimClass(selfStatusEl, 'badge-snap', true);
      }
    }
    const elapsedText = formatTimeMs(elapsed, 2);
    const elapsedEl = root.querySelector('#hud-elapsed');
    if (elapsedEl) {
      elapsedEl.textContent = elapsedText;
      elapsedEl.classList.toggle('is-danger', m.status === 'LOST_MINE' || hudStatus.tone === 'loss');
    }
    const cleanElapsedEl = root.querySelector('#match-clean-elapsed');
    if (cleanElapsedEl) {
      cleanElapsedEl.textContent = elapsedText;
      cleanElapsedEl.classList.toggle('is-danger', m.status === 'LOST_MINE' || hudStatus.tone === 'loss');
    }

    const pair = buildProgressPanelPair(m, myId, snap.connectionStatus === 'CONNECTED', serverNow);
    patchProgressCard(root, pair.self, anim);
    patchProgressCard(root, pair.opponent, anim);
    this.patchHeaderProgress(root, pair, m, myId, true);

    const vpEl = root.querySelector('#match-board-viewport');
    vpEl?.classList.toggle('is-live', m.phase === 'COUNTDOWN' || m.phase === 'ACTIVE');

    if (m.mode === 'classic' && m.phase === 'ACTIVE' && m.mistakeCount > this.lastMistakeCount) {
      this.triggerMineHaptic(`${roundKey}:pen:${m.mistakeCount}`);
      this.triggerClassAnimation(root.querySelector('.board-stage-frame'), 'stage-blast-loss');
      this.renderer?.clearInteractionState();
    }
    this.lastMistakeCount = m.mistakeCount;

    if (m.status === 'LOST_MINE') {
      this.triggerMineHaptic(`${roundKey}:fatal`);
    }

    if (m.lastRoundEnded) {
      const finKey = `${m.matchId}:${m.lastRoundEnded.roundNumber}`;
      if (finKey !== this.finishedRoundKey) {
        this.finishedRoundKey = finKey;
        this.renderer?.clearInteractionState();
        const outcome: BoardFinishOutcome =
          m.lastRoundEnded.winnerUserId === null
            ? 'draw'
            : m.lastRoundEnded.winnerUserId === myId
              ? 'win'
              : 'loss';
        this.boardAnim.triggerRoundFinish(outcome, performance.now());
        if (outcome === 'win') {
          this.triggerClassAnimation(root.querySelector('.board-stage-frame'), 'stage-finish-win');
          if (this.winConfettiRoundKey !== finKey) {
            this.winConfettiRoundKey = finKey;
            this.spawnWinConfetti(root);
          }
        } else if (outcome === 'loss' || m.status === 'LOST_MINE') {
          this.triggerClassAnimation(root.querySelector('.board-stage-frame'), 'stage-blast-loss');
        }

        const animate = shouldAnimateResultTransition(anim);
        const isClearedNow =
          m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells);
        if (animate) {
          this.clearResultRevealTimer();
          this.endgameMinesRevealedRoundKey = null;
          this.renderer?.setCameraInputLocked(true);
          this.renderer?.animateToCenter(1, 650, undefined, { lockInput: false });
          this.delayedResultRoundKey = finKey;
          this.resultRevealTimer = setTimeout(
            () => {
              this.resultRevealTimer = null;
              this.delayedResultRoundKey = null;
              this.endgameMinesRevealedRoundKey = finKey;
              this.renderer?.setCameraInputLocked(false);
              const latest = this.client.getSnapshot();
              if (latest.match) {
                this.patchResultSlot(root, latest);
                this.paintFrame(root);
              }
            },
            isClearedNow ? 1150 : 680,
          );
        } else {
          this.clearResultRevealTimer();
          this.endgameMinesRevealedRoundKey = finKey;
          this.renderer?.animateToCenter(1, 0);
          this.renderer?.setCameraInputLocked(false);
        }
      }
    } else {
      this.finishedRoundKey = null;
      this.endgameMinesRevealedRoundKey = null;
      this.clearResultRevealTimer();
    }

    this.patchOutcomeBanner(root, m, myId, anim);
    this.patchChaseSlot(root, m, myId);
    this.patchResultSlot(root, snap);

    const live = m.phase === 'COUNTDOWN' || m.phase === 'ACTIVE';
    if (live || roundChanged) {
      this.startLoop(root);
    } else {
      this.paintFrame(root);
      if (this.renderer?.hasActiveAnimations(performance.now()) || this.eloAnim !== null) {
        this.startLoop(root);
      }
    }
  }

  private paintFrame(root: HTMLElement): void {
    const snap = this.client.getSnapshot();
    const m = snap.match;
    if (!m) return;

    const perfNow = performance.now();
    const serverNow = this.getServerNowMs();
    const isCountdown = m.phase === 'COUNTDOWN';

    // Handle Match Found intro fade-out (never blocks countdown or input).
    const introSlot = root.querySelector('#match-intro-slot');
    if (this.introEndsAtMs !== null) {
      if (!this.isAnimationsEnabled() || !isCountdown || perfNow >= this.introEndsAtMs) {
        this.introEndsAtMs = null;
        introSlot?.classList.add('is-hidden');
      }
    }

    const rem = isCountdown ? Math.max(0, m.playStartMs - serverNow) : 0;
    const countdownPulse = isCountdown ? Math.pow((rem % 1000) / 1000, 0.75) : 0;
    const roundKey = `${m.matchId}:${m.roundNumber}`;

    // Update live or final Canvas frame.
    const canvas = root.querySelector('#match-board-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.ensureRenderer(canvas);
      const isCleared =
        m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells);
      const roundEnded =
        m.lastRoundEnded && m.lastRoundEnded.roundNumber === m.roundNumber
          ? m.lastRoundEnded
          : null;
      const myId = snap.user?.userId ?? '';
      const autoFlagMines = isCleared && roundEnded ? roundEnded.mines : undefined;
      const minesOverlay =
        !isCleared && roundEnded && this.shouldShowMinesOverlay(m, myId)
          ? roundEnded.mines
          : undefined;

      this.renderer?.render({
        boardKey: `${m.matchId}:${m.roundNumber}`,
        mode: m.mode,
        width: m.boardConfig.width,
        height: m.boardConfig.height,
        cells: m.cells,
        values: m.values,
        startCell: m.startCell,
        isCountdown,
        countdownPulse,
        autoFlagMines,
        minesOverlay,
        nowMs: perfNow,
      });
    }

    // Update Classic board lockout overlay (no blur, no penalty counter hint, camera remains usable).
    const lockoutRemMs =
      m.phase === 'ACTIVE' && m.status === 'PLAYING' && typeof m.lockoutEndsAtMs === 'number'
        ? Math.max(0, m.lockoutEndsAtMs - serverNow)
        : 0;
    const selfLockedNow = lockoutRemMs > 0;
    const oppLockedNow =
      m.phase === 'ACTIVE' &&
      m.opponent?.status === 'PLAYING' &&
      typeof m.opponent.lockoutEndsAtMs === 'number' &&
      serverNow < m.opponent.lockoutEndsAtMs;
    const lockoutOverlay = root.querySelector('#match-lockout-overlay') as HTMLElement | null;
    if (lockoutOverlay) {
      const uiTheme = this.getUiTheme?.() ?? 'classic';
      const boardColors = loadBoardColors();
      const revHex = boardColors.revealed ?? getDefaultBoardColors(uiTheme).revealed;
      this.lockoutOverlayCtrl.update(lockoutOverlay, {
        locked: selfLockedNow,
        remainingMs: lockoutRemMs,
        revealedBoardHex: revHex,
        animationsEnabled: this.isAnimationsEnabled(),
      });
    }
    if (selfLockedNow && !this.lastSelfLockedOut) {
      this.renderer?.clearInteractionState();
    }
    if (selfLockedNow !== this.lastSelfLockedOut || oppLockedNow !== this.lastOppLockedOut) {
      this.lastSelfLockedOut = selfLockedNow;
      this.lastOppLockedOut = oppLockedNow;
      const myId = snap.user?.userId ?? '';
      const pair = buildProgressPanelPair(m, myId, snap.connectionStatus === 'CONNECTED', serverNow);
      patchProgressCard(root, pair.self, this.isAnimationsEnabled());
      patchProgressCard(root, pair.opponent, this.isAnimationsEnabled());
      this.patchHeaderProgress(root, pair, m, myId, false);
      const hudStatus = resolveHudStatusBadge(m, myId, serverNow);
      const selfStatusEl = root.querySelector('#hud-self-status');
      if (selfStatusEl) {
        selfStatusEl.className = `status-badge tone-${hudStatus.tone}`;
        selfStatusEl.textContent = hudStatus.text;
      }
    }

    // Update timers directly (locked to server elapsedMs once round ends).
    const elapsed = this.client.getSelfElapsedMs();
    const elapsedText = formatTimeMs(elapsed, 2);
    const elapsedEl = root.querySelector('#hud-elapsed');
    if (elapsedEl) {
      elapsedEl.textContent = elapsedText;
    }
    const cleanElapsedEl = root.querySelector('#match-clean-elapsed');
    if (cleanElapsedEl) {
      cleanElapsedEl.textContent = elapsedText;
    }

    // Sync countdown overlay, numeral tick snap, and countdown rail.
    const cdOverlay = root.querySelector('#countdown-overlay');
    if (cdOverlay) {
      cdOverlay.classList.toggle(
        'is-hidden',
        !isCountdown || this.introEndsAtMs !== null || this.hiddenCountdownRoundKey === roundKey,
      );
    }
    if (isCountdown) {
      const totalCd = Math.max(1, m.playStartMs - m.countdownStartMs);
      const barFill = root.querySelector('#countdown-bar-fill') as HTMLElement | null;
      if (barFill) {
        barFill.style.width = `${Math.max(0, Math.min(100, (rem / totalCd) * 100)).toFixed(2)}%`;
      }
      const label = rem > 0 ? String(Math.ceil(rem / 1000)) : 'GO';
      if (label !== this.lastCountdownLabel) {
        const cdNum = root.querySelector('#countdown-num');
        if (cdNum) {
          cdNum.textContent = label;
          this.triggerClassAnimation(cdNum, 'cd-tick');
        }
        this.lastCountdownLabel = label;
      }
    }

    const chaseEl = root.querySelector('#chase-remaining');
    if (chaseEl && m.chase) {
      const chaseRem = Math.max(0, m.chase.deadlineMs - serverNow);
      chaseEl.textContent = formatTimeMs(chaseRem, 2);

      const drainFill = root.querySelector('#chase-drain-fill') as HTMLElement | null;
      if (drainFill && this.chaseSpan) {
        const ratio = computeChaseDrainRatio(chaseRem, this.chaseSpan.totalMs);
        drainFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }

      const amChasing = m.chase.chasingUserId === (snap.user?.userId ?? '');
      const urgency = getChaseUrgency(chaseRem, amChasing);
      const bannerEl = root.querySelector('#match-chase-slot .chase-banner');
      bannerEl?.classList.toggle('is-urgent', urgency.isUrgent);
      if (urgency.isUrgent && urgency.tickSecond !== this.lastChaseUrgentSec) {
        this.lastChaseUrgentSec = urgency.tickSecond;
        this.triggerClassAnimation(chaseEl, 'chase-tick');
      } else if (!urgency.isUrgent) {
        this.lastChaseUrgentSec = null;
      }
    }

    if (this.eloAnim) {
      const elapsedElo = perfNow - this.eloAnim.startedAtMs;
      if (elapsedElo >= this.eloAnim.durationMs) {
        this.applyEloValues(root, true);
        this.eloAnim = null;
      } else {
        this.applyEloValues(root, false, perfNow);
      }
    }
  }

  startLoop(root: HTMLElement): void {
    this.stopLoop();
    this.paintFrame(root);

    const m = this.client.getSnapshot().match;
    const live = Boolean(m && (m.phase === 'COUNTDOWN' || m.phase === 'ACTIVE'));
    const animating = Boolean(
      this.renderer?.hasActiveAnimations(performance.now()) ||
        this.introEndsAtMs !== null ||
        this.eloAnim !== null,
    );
    if (!live && !animating) {
      return;
    }

    const tick = () => {
      const cur = this.client.getSnapshot().match;
      if (!cur) {
        this.rafId = null;
        return;
      }
      this.paintFrame(root);
      const stillLive = cur.phase === 'COUNTDOWN' || cur.phase === 'ACTIVE';
      const stillAnimating = Boolean(
        this.renderer?.hasActiveAnimations(performance.now()) ||
          this.introEndsAtMs !== null ||
          this.eloAnim !== null,
      );
      if (!stillLive && !stillAnimating) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  render(snap: ClientSnapshot): string {
    this.lockoutOverlayCtrl.reset();
    const m = snap.match;
    if (!m) return '';
    const myId = snap.user?.userId ?? '';
    const renderServerNow = this.getServerNowMs();
    const elapsed = this.client.getSelfElapsedMs();
    const hudStatus = resolveHudStatusBadge(m, myId, renderServerNow);
    const initialBanner = buildBoardOutcomeBanner(m, myId);
    const bannerDismissed =
      initialBanner !== null &&
      this.outcomeDismissedKey === `${m.matchId}:${m.roundNumber}`;
    const showInitialBanner = initialBanner !== null && !bannerDismissed;
    const panelPair = buildProgressPanelPair(m, myId, snap.connectionStatus === 'CONNECTED', renderServerNow);
    const oppBadge = resolveOppStripStatus(panelPair.opponent, m, myId);
    const fallbackNotice = m.noGuessFallback
      ? `<span class="pill classic" style="font-size:11px">Solver Fallback Board</span>`
      : '';
    const showForfeit = this.isMatchActive(m);
    const meInfo = m.players.find((p) => p.userId === myId);
    const oppInfo = m.players.find((p) => p.userId !== myId);
    const meName = meInfo?.username ?? 'You';
    const oppName = oppInfo?.username ?? 'Opponent';
    const meEloHtml =
      m.isRanked && typeof meInfo?.elo === 'number'
        ? ` <span class="player-bar-elo mono">(${meInfo.elo})</span>`
        : '';
    const oppEloHtml =
      m.isRanked && typeof oppInfo?.elo === 'number'
        ? ` <span class="player-bar-elo mono">(${oppInfo.elo})</span>`
        : '';

    const oppId = oppInfo?.userId ?? '';
    const myScore = m.scores[myId] ?? 0;
    const oppScore = oppId ? (m.scores[oppId] ?? 0) : 0;
    const selfLost = panelPair.self.status === 'LOST_MINE' || panelPair.self.status === 'FORFEITED';
    const oppLost = panelPair.opponent.status === 'LOST_MINE' || panelPair.opponent.status === 'FORFEITED';
    const selfTone = resolveSelfDotTone(panelPair.self);
    const displayMode = this.getMatchProgressDisplay?.() ?? DEFAULT_MATCH_PROGRESS_DISPLAY;
    const showSelfPill = displayMode === 'both' || displayMode === 'self';
    const showOppPill = displayMode === 'both' || displayMode === 'opponent';
    const isRoundLive = m.phase === 'ACTIVE' && m.lastRoundEnded === null && m.matchEnded === null;
    const renderRoundKey = `${m.matchId}:${m.roundNumber}`;
    const evalState = evaluateMatchProgressState({
      myProgress: panelPair.self.percentCleared,
      opponentProgress: panelPair.opponent.percentCleared,
      isLive: isRoundLive,
      dangerAlertEnabled: this.isDangerAlertEnabled?.() ?? DEFAULT_DANGER_ALERT_ENABLED,
      opponentEliminated: oppLost,
      suddenDeathLatched:
        this.dangerAudioState.roundKey === renderRoundKey && this.dangerAudioState.suddenDeathLatched,
    });
    const isSuddenDeath = evalState.dangerLevel === 'sudden_death';
    const isAlmostDone = evalState.opponentAlmostDone;
    const bannerText = resolveSuddenDeathBannerText(evalState);
    const sdCls = isSuddenDeath ? ` is-sudden-death${isAlmostDone ? ' is-almost-done' : ''}` : '';
    const sdStyle = formatSuddenDeathStyle(evalState.suddenDeath);
    const sdAttr = sdStyle ? ` style="${sdStyle}"` : '';
    const isCleanTheme = (this.getUiTheme?.() ?? 'classic') === 'clean';

    return `
      <div class="match-danger-vignette${sdCls}" id="match-danger-vignette"${sdAttr} aria-hidden="true"></div>
      <div class="clean-play-header is-match-header${sdCls}" id="match-clean-header"${sdAttr}>
        <div class="clean-header-left">
          ${
            showForfeit
              ? `<button type="button" class="clean-forfeit-btn" id="btn-match-clean-exit" aria-label="Forfeit match" title="Forfeit match">${CLEAN_ICON_FORFEIT}<span>Forfeit</span></button>`
              : `<button type="button" class="clean-icon-btn" id="btn-match-clean-exit" aria-label="Exit match" title="Return to lobby">${CLEAN_ICON_BACK}</button>`
          }
        </div>
        <div class="clean-header-center">
          <div class="clean-core-stats">
            <span class="clean-stat mono" aria-label="Mines remaining">${CLEAN_ICON_MINE_SM}<span id="match-clean-mines">${m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells) ? 0 : m.remainingMinesEstimate}</span></span>
            <span class="clean-stat mono clean-timer${m.status === 'LOST_MINE' || hudStatus.tone === 'loss' ? ' is-danger' : ''}" id="match-clean-elapsed">${formatTimeMs(elapsed, 2)}</span>
            <span class="clean-score-pill mono" id="match-clean-score" aria-label="Series score">${myScore}:${oppScore}</span>
          </div>
          <div class="clean-progress-pills" id="match-clean-progress-pills">
            <button type="button" class="clean-progress-pill is-self${evalState.selfLeaderHighlight ? ' is-leader' : ''}${evalState.selfTrailing ? ' is-trailing' : ''}${isSuddenDeath ? ' is-sudden-death' : ''}" id="match-clean-self-pill"${sdAttr} data-match-details-toggle aria-controls="match-progress-drawer" aria-expanded="${this.mobileDetailsOpen ? 'true' : 'false'}" title="Toggle match details"${showSelfPill ? '' : ' hidden'}>
              <span class="clean-opp-dot is-self tone-${selfTone}" id="match-clean-self-dot" aria-hidden="true"></span>
              <span class="clean-opp-name">You</span>
              <span class="clean-opp-track" aria-hidden="true"><span class="clean-opp-fill is-self${selfLost ? ' lost' : ''}" id="match-clean-self-fill" style="width:${panelPair.self.percentCleared}%"></span></span>
              <span class="clean-opp-pct mono" id="match-clean-self-pct">${panelPair.self.percentCleared.toFixed(0)}%</span>
            </button>
            <button type="button" class="clean-progress-pill clean-opp-btn is-opponent${evalState.oppLeaderHighlight ? ' is-leader' : ''}${evalState.oppTrailing ? ' is-trailing' : ''}${sdCls}" id="btn-match-clean-details"${sdAttr} data-match-details-toggle aria-controls="match-progress-drawer" aria-expanded="${this.mobileDetailsOpen ? 'true' : 'false'}" title="Toggle match details"${showOppPill ? '' : ' hidden'}>
              <span class="clean-opp-dot tone-${oppBadge.tone}" id="match-clean-opp-dot" aria-hidden="true"></span>
              <span class="clean-opp-name">${escapeHtml(oppName)}</span>
              <span class="clean-opp-track" aria-hidden="true"><span class="clean-opp-fill${oppLost ? ' lost' : ''}" id="match-clean-opp-fill" style="width:${panelPair.opponent.percentCleared}%"></span></span>
              <span class="clean-opp-pct mono" id="match-clean-opp-pct">${panelPair.opponent.percentCleared.toFixed(0)}%</span>
            </button>
          </div>
        </div>
        <div class="clean-header-right">
          <button type="button" class="clean-icon-btn${isCleanTheme ? ' is-active' : ''}" id="btn-match-clean-theme" aria-pressed="${isCleanTheme ? 'true' : 'false'}" aria-label="${isCleanTheme ? 'Board style: Clean (switch to Classic)' : 'Board style: Classic (switch to Clean)'}" title="${isCleanTheme ? 'Board style: Clean (click for Classic)' : 'Board style: Classic (click for Clean)'}">${CLEAN_ICON_THEME}</button>
          <button type="button" class="clean-icon-btn" id="btn-match-clean-settings" aria-label="Open settings" title="Settings">${CLEAN_ICON_SETTINGS}</button>
        </div>
      </div>

      <div class="match-header-shell">
        <div class="match-header-inner">
          <div class="match-header" id="match-header">
            <div class="row match-header-meta">
              <span class="pill is-active">${modeLabel(m.mode)}</span>
              <span class="pill">${m.isRanked ? 'Ranked' : m.roomCode ? 'Custom' : 'Unranked'}</span>
              <span class="pill mono" id="match-round-pill">Round ${m.roundNumber} · Bo${m.bestOf}</span>
              ${fallbackNotice}
            </div>
            <div class="row match-header-controls">
              <button class="btn btn-danger btn-sm" id="btn-forfeit" style="${showForfeit ? '' : 'display:none'}">Forfeit</button>
            </div>
          </div>
        </div>
      </div>

      <div class="chase-shell" id="match-chase-shell" aria-live="polite">
        <div class="chase-shell-inner" id="match-chase-slot"></div>
      </div>

      <div class="match-layout match-column">
        <aside class="progress-drawer${this.mobileDetailsOpen ? ' is-open' : ''}" id="match-progress-drawer">
          <div class="progress-drawer-inner">
            <div class="progress-drawer-grid">
              ${renderProgressCard(panelPair.self)}
              ${renderProgressCard(panelPair.opponent)}
            </div>
          </div>
        </aside>

        <div class="player-bar is-opponent${this.mobileDetailsOpen ? ' is-details-open' : ''}" id="match-opp-bar">
          <div class="player-bar-main">
            <span class="score-marker is-opp" aria-hidden="true"></span>
            <span class="player-bar-name">${escapeHtml(oppName)}</span>${oppEloHtml}
            <span class="mobile-opp-status opp-status-badge mono tone-${oppBadge.tone}" id="mobile-opp-status">${escapeHtml(oppBadge.label)}</span>
            <div class="mobile-opp-track" aria-hidden="true">
              <div class="mobile-opp-fill${panelPair.opponent.status === 'LOST_MINE' || panelPair.opponent.status === 'FORFEITED' ? ' lost' : ''}" id="mobile-opp-fill" style="width:${panelPair.opponent.percentCleared}%"></div>
            </div>
            <span class="player-bar-pct mono" id="mobile-opp-pct">${panelPair.opponent.percentCleared.toFixed(0)}%</span>
          </div>
          <div class="player-bar-right">
            <div class="series-score-bar mono" id="match-series-score">${renderSeriesScoreHtml(m, myId, null, false, true)}</div>
            <div class="mobile-strip-actions">
              <button type="button" class="btn btn-sm mobile-details-btn" id="btn-toggle-mobile-panels" aria-controls="match-progress-drawer" aria-expanded="${this.mobileDetailsOpen ? 'true' : 'false'}">${this.mobileDetailsOpen ? 'Details ▴' : 'Details ▾'}</button>
              <button type="button" class="btn btn-sm mobile-focus-btn${this.mobileFocusMode ? ' is-active' : ''}" id="btn-toggle-mobile-focus" aria-pressed="${this.mobileFocusMode ? 'true' : 'false'}">Focus</button>
            </div>
          </div>
        </div>

        <div class="match-board-stack">
          <div class="board-stage-frame">
            <div class="board-viewport${m.phase === 'COUNTDOWN' || m.phase === 'ACTIVE' ? ' is-live' : ''}" id="match-board-viewport">
              <canvas id="match-board-canvas"></canvas>
            </div>
            ${renderLockoutOverlayHtml('match')}
            ${renderSuddenDeathStageFxHtml({
              fxId: 'match-sd-stage-fx',
              bannerId: 'match-sd-banner',
              isSuddenDeath,
              isAlmostDone,
              bannerText,
              sdStyleAttr: sdAttr,
            })}
            <div class="confetti-layer" id="match-confetti-layer" aria-hidden="true"></div>
            <div class="board-outcome-banner${showInitialBanner ? ` is-visible tone-${initialBanner.tone}` : ' is-hidden'}" id="board-outcome-banner" aria-live="polite">${showInitialBanner ? renderOutcomeBannerInner(initialBanner) : ''}</div>
            <div class="match-intro-overlay is-hidden" id="match-intro-slot"></div>
            <div class="countdown-overlay ${m.phase === 'COUNTDOWN' ? '' : 'is-hidden'}" id="countdown-overlay">
              <div class="countdown-label">Starting in</div>
              <div class="countdown-num mono" id="countdown-num">3</div>
              <div class="countdown-bar-track"><div class="countdown-bar-fill" id="countdown-bar-fill"></div></div>
              <div class="countdown-hint">3×3 safe zone opens automatically</div>
            </div>
          </div>

          <div class="player-bar is-self" id="match-self-bar">
            <div class="player-bar-main">
              <span class="score-marker is-self" aria-hidden="true"></span>
              <span class="player-bar-name">${escapeHtml(meName)}</span>${meEloHtml}
              <span class="status-badge mono tone-${hudStatus.tone}" id="hud-self-status">${escapeHtml(hudStatus.text)}</span>
            </div>
            <div class="player-bar-metrics">
              <span class="bar-metric">
                <span class="bar-metric-label">Mines</span>
                <span class="bar-metric-val mono" id="hud-mines-left">${m.status === 'FINISHED' || (m.status === 'WON' && m.revealedSafeCount >= m.totalSafeCells) ? 0 : m.remainingMinesEstimate}</span>
              </span>
              ${
                m.mode === 'classic'
                  ? `<span class="bar-metric${m.mistakeCount > 0 ? ' is-penalty' : ''}" id="hud-penalty-wrap">
                      <span class="bar-metric-label" id="hud-col3-label">Mistakes</span>
                      <span class="bar-metric-val mono" id="hud-col3">${m.mistakeCount}</span>
                    </span>`
                  : ''
              }
              <span class="bar-metric bar-metric-time">
                <span class="bar-metric-label" id="hud-time-label">Time</span>
                <span class="bar-metric-val mono${m.status === 'LOST_MINE' || hudStatus.tone === 'loss' ? ' is-danger' : ''}" id="hud-elapsed">${formatTimeMs(elapsed, 2)}</span>
              </span>
            </div>
          </div>

          <div class="board-controls-bar">
            <div class="mode-switch" role="group" aria-label="Board input mode">
              <button
                type="button"
                class="mode-switch-btn${this.inputMode === 'reveal' ? ' is-active' : ''}"
                id="btn-mode-reveal"
                aria-label="Reveal mode"
                aria-pressed="${this.inputMode === 'reveal' ? 'true' : 'false'}"
              >${MODE_ICON_MINE}<span class="mode-switch-label">Reveal</span></button>
              <button
                type="button"
                class="mode-switch-btn mode-flag${this.inputMode === 'flag' ? ' is-active' : ''}"
                id="btn-mode-flag"
                aria-label="Flag mode"
                aria-pressed="${this.inputMode === 'flag' ? 'true' : 'false'}"
              >${MODE_ICON_FLAG}<span class="mode-switch-label"><span class="flag-glyph" aria-hidden="true">⚑</span> Flag</span></button>
            </div>
            <span class="board-mode-hint mono" id="board-mode-hint">
              ${this.inputMode === 'flag' ? 'Tap: Flag · Hold: Reveal' : 'Tap: Reveal · Hold: Flag'}
            </span>
            <div class="spacer"></div>
            <div class="zoom-controls${this.boardZoom > BOARD_MIN_ZOOM + 0.001 ? ' is-zoomed' : ''}" role="group" aria-label="Board zoom">
              <button type="button" class="btn btn-sm zoom-btn" id="btn-zoom-out" aria-label="Zoom out" ${this.boardZoom <= BOARD_MIN_ZOOM ? 'disabled' : ''}>−</button>
              <button type="button" class="btn btn-sm zoom-readout mono${this.boardZoom > BOARD_MIN_ZOOM + 0.001 ? ' is-zoomed' : ''}" id="btn-zoom-reset" title="Reset zoom">${Math.round(this.boardZoom * 100)}%</button>
              <button type="button" class="btn btn-sm zoom-btn" id="btn-zoom-in" aria-label="Zoom in" ${this.boardZoom >= BOARD_MAX_ZOOM ? 'disabled' : ''}>+</button>
            </div>
          </div>

          <div class="muted match-controls-hint" style="font-size:11.5px;margin-top:8px">
            Controls: Tap or Left-click primary · Long-press or Right-click secondary · Tap or Left-click number to chord · Flagging is optional.
          </div>
          <div id="match-result-slot"></div>
        </div>
      </div>
    `;
  }

  private patchOutcomeBanner(
    root: HTMLElement,
    m: ActiveMatchView,
    myId: string,
    animate: boolean,
  ): void {
    const el = root.querySelector('#board-outcome-banner');
    if (!el) return;
    const banner = buildBoardOutcomeBanner(m, myId);
    if (!banner) {
      if (this.penaltyToastTimer === null && this.lastOutcomeBannerKey !== '') {
        this.lastOutcomeBannerKey = '';
        el.className = 'board-outcome-banner is-hidden';
        el.innerHTML = '';
      }
      return;
    }
    this.clearPenaltyToastTimer();
    const roundDismissKey = `${m.matchId}:${m.roundNumber}`;
    if (this.outcomeDismissedKey === roundDismissKey) {
      el.className = 'board-outcome-banner is-hidden';
      el.innerHTML = '';
      return;
    }
    const key = `${roundDismissKey}:${banner.tone}:${banner.tag}:${banner.detail}`;
    if (key === this.lastOutcomeBannerKey) return;
    this.lastOutcomeBannerKey = key;
    el.innerHTML = renderOutcomeBannerInner(banner, true);
    el.className = `board-outcome-banner is-visible tone-${banner.tone}`;
    if (animate) {
      triggerAnimClass(el, 'outcome-banner-in', true);
    }
  }

  private patchHeaderProgress(
    root: HTMLElement,
    pair: ReturnType<typeof buildProgressPanelPair>,
    m: ActiveMatchView,
    myId: string,
    triggerAudio = false,
  ): void {
    const opp = pair.opponent;
    const self = pair.self;
    const oppLost = opp.status === 'LOST_MINE' || opp.status === 'FORFEITED';
    const selfLost = self.status === 'LOST_MINE' || self.status === 'FORFEITED';

    const oppPctText = `${opp.percentCleared.toFixed(0)}%`;
    const pctEl = root.querySelector('#mobile-opp-pct');
    if (pctEl) pctEl.textContent = oppPctText;
    const cleanPctEl = root.querySelector('#match-clean-opp-pct');
    if (cleanPctEl) cleanPctEl.textContent = oppPctText;
    const fillEl = root.querySelector('#mobile-opp-fill') as HTMLElement | null;
    if (fillEl) {
      fillEl.style.width = `${opp.percentCleared}%`;
      fillEl.classList.toggle('lost', oppLost);
    }
    const cleanFillEl = root.querySelector('#match-clean-opp-fill') as HTMLElement | null;
    if (cleanFillEl) {
      cleanFillEl.style.width = `${opp.percentCleared}%`;
      cleanFillEl.classList.toggle('lost', oppLost);
    }

    const selfPctEl = root.querySelector('#match-clean-self-pct');
    if (selfPctEl) selfPctEl.textContent = `${self.percentCleared.toFixed(0)}%`;
    const selfFillEl = root.querySelector('#match-clean-self-fill') as HTMLElement | null;
    if (selfFillEl) {
      selfFillEl.style.width = `${self.percentCleared}%`;
      selfFillEl.classList.toggle('lost', selfLost);
    }
    const selfDotEl = root.querySelector('#match-clean-self-dot');
    if (selfDotEl) {
      selfDotEl.className = `clean-opp-dot is-self tone-${resolveSelfDotTone(self)}`;
    }

    const badge = resolveOppStripStatus(opp, m, myId);
    const cleanDotEl = root.querySelector('#match-clean-opp-dot');
    if (cleanDotEl) {
      cleanDotEl.className = `clean-opp-dot tone-${badge.tone}`;
    }
    const statusEl = root.querySelector('#mobile-opp-status');
    if (statusEl) {
      const prevText = statusEl.textContent ?? '';
      statusEl.textContent = badge.label;
      statusEl.className = `mobile-opp-status opp-status-badge mono tone-${badge.tone}`;
      if (prevText !== '' && prevText !== badge.label && this.isAnimationsEnabled()) {
        triggerAnimClass(statusEl, 'badge-snap', true);
      }
    }

    const displayMode = this.getMatchProgressDisplay?.() ?? DEFAULT_MATCH_PROGRESS_DISPLAY;
    const showSelfPill = displayMode === 'both' || displayMode === 'self';
    const showOppPill = displayMode === 'both' || displayMode === 'opponent';
    const selfPillEl = root.querySelector('#match-clean-self-pill') as HTMLElement | null;
    if (selfPillEl) selfPillEl.hidden = !showSelfPill;
    const oppPillEl = root.querySelector('#btn-match-clean-details') as HTMLElement | null;
    if (oppPillEl) oppPillEl.hidden = !showOppPill;

    const isRoundLive = m.phase === 'ACTIVE' && m.lastRoundEnded === null && m.matchEnded === null;
    const roundKey = `${m.matchId}:${m.roundNumber}`;
    const evalParams = {
      myProgress: self.percentCleared,
      opponentProgress: opp.percentCleared,
      isLive: isRoundLive,
      dangerAlertEnabled: this.isDangerAlertEnabled?.() ?? DEFAULT_DANGER_ALERT_ENABLED,
      opponentEliminated: oppLost,
    };
    const step = triggerAudio
      ? resolveRoundAlertStep(this.dangerAudioState, roundKey, evalParams)
      : {
          evaluation: evaluateMatchProgressState({
            ...evalParams,
            suddenDeathLatched:
              this.dangerAudioState.roundKey === roundKey && this.dangerAudioState.suddenDeathLatched,
          }),
          audioCue: null,
          pillPulse: null,
        };
    const evalState = step.evaluation;
    const isSuddenDeath = evalState.dangerLevel === 'sudden_death';
    const isAlmostDone = evalState.opponentAlmostDone;
    const bannerText = resolveSuddenDeathBannerText(evalState);

    if (selfPillEl) {
      selfPillEl.classList.toggle('is-leader', evalState.selfLeaderHighlight);
      selfPillEl.classList.toggle('is-trailing', evalState.selfTrailing);
    }
    if (oppPillEl) {
      oppPillEl.classList.toggle('is-leader', evalState.oppLeaderHighlight);
      oppPillEl.classList.toggle('is-trailing', evalState.oppTrailing);
    }
    if (evalState.tensionState !== this.lastTensionState) {
      this.lastTensionState = evalState.tensionState;
      if (selfPillEl) {
        selfPillEl.classList.toggle('is-sudden-death', isSuddenDeath);
        applySuddenDeathStyleVars(selfPillEl, evalState.suddenDeath);
      }
      if (oppPillEl) {
        oppPillEl.classList.toggle('is-sudden-death', isSuddenDeath);
        oppPillEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(oppPillEl, evalState.suddenDeath);
      }
      const headerEl = root.querySelector('#match-clean-header');
      if (headerEl) {
        headerEl.classList.toggle('is-sudden-death', isSuddenDeath);
        headerEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(headerEl, evalState.suddenDeath);
      }
      const vignetteEl = root.querySelector('#match-danger-vignette');
      if (vignetteEl) {
        vignetteEl.classList.toggle('is-sudden-death', isSuddenDeath);
        vignetteEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(vignetteEl, evalState.suddenDeath);
      }
      const fxEl = root.querySelector('#match-sd-stage-fx');
      if (fxEl) {
        fxEl.classList.toggle('is-sudden-death', isSuddenDeath);
        fxEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(fxEl, evalState.suddenDeath);
      }
    }
    const bannerEl = root.querySelector('#match-sd-banner');
    this.sdBannerAnimator.sync(bannerEl, bannerText, this.isAnimationsEnabled());

    if (triggerAudio) {
      if (step.pillPulse && oppPillEl) {
        triggerAnimClass(
          oppPillEl,
          step.pillPulse === 'warn70' ? 'pill-warn-70' : 'pill-warn-50',
          this.isAnimationsEnabled(),
        );
      }
      if (step.audioCue) {
        this.sound?.play(step.audioCue, { force: true });
      }
    }
  }

  private syncMobileFocusChrome(root: HTMLElement): void {
    root.closest('.app-shell')?.classList.toggle('focus-mode', this.mobileFocusMode);
    const btn = root.querySelector('#btn-toggle-mobile-focus');
    if (btn) {
      btn.classList.toggle('is-active', this.mobileFocusMode);
      btn.setAttribute('aria-pressed', this.mobileFocusMode ? 'true' : 'false');
    }
  }

  private syncMobileDetailsUi(root: HTMLElement): void {
    root.querySelector('#match-progress-drawer')?.classList.toggle('is-open', this.mobileDetailsOpen);
    root.querySelector('#match-opp-bar')?.classList.toggle('is-details-open', this.mobileDetailsOpen);
    const btn = root.querySelector('#btn-toggle-mobile-panels');
    if (btn) {
      btn.setAttribute('aria-expanded', this.mobileDetailsOpen ? 'true' : 'false');
      btn.textContent = this.mobileDetailsOpen ? 'Details ▴' : 'Details ▾';
    }
    root.querySelectorAll('[data-match-details-toggle]').forEach((el) => {
      el.setAttribute('aria-expanded', this.mobileDetailsOpen ? 'true' : 'false');
    });
  }

  private syncZoomControls(root: HTMLElement): void {
    const readout = root.querySelector('#btn-zoom-reset');
    const isZoomed = this.boardZoom > BOARD_MIN_ZOOM + 0.001;
    root.querySelector('.zoom-controls')?.classList.toggle('is-zoomed', isZoomed);
    if (readout) {
      readout.textContent = `${Math.round(this.boardZoom * 100)}%`;
      readout.classList.toggle('is-zoomed', isZoomed);
    }
    const outBtn = root.querySelector('#btn-zoom-out') as HTMLButtonElement | null;
    if (outBtn) outBtn.disabled = !isZoomed;
    const inBtn = root.querySelector('#btn-zoom-in') as HTMLButtonElement | null;
    if (inBtn) inBtn.disabled = this.boardZoom >= BOARD_MAX_ZOOM - 0.001;
  }

  bind(root: HTMLElement): void {
    const snap = this.client.getSnapshot();
    const m = snap.match;
    if (!m) return;

    const myId = snap.user?.userId ?? '';
    this.prevRoundNumber = m.roundNumber;
    this.prevScores = { ...m.scores };
    this.lastCountdownLabel = null;
    this.lastChaseKey = '';
    this.chaseSpan = null;
    this.lastChaseUrgentSec = null;
    this.mobileDetailsOpen = false;
    this.mobileFocusMode = false;
    this.syncMobileDetailsUi(root);
    this.syncMobileFocusChrome(root);
    this.lastOutcomeBannerKey = '';
    this.lastMistakeCount = m.mistakeCount;
    this.lastResultKey = '';
    this.lastEloKey = '';
    this.finishedRoundKey = m.lastRoundEnded ? `${m.matchId}:${m.lastRoundEnded.roundNumber}` : null;
    this.endgameMinesRevealedRoundKey = this.finishedRoundKey;
    this.animatedResultReplayId = m.lastRoundEnded ? m.lastRoundEnded.replayId : null;
    this.animatedEloMatchId = m.matchEnded ? m.matchId : null;
    this.eloAnim = null;
    const bindRoundKey = `${m.matchId}:${m.roundNumber}`;
    if (this.dangerAudioState.roundKey !== bindRoundKey) {
      this.dangerAudioState.roundKey = bindRoundKey;
      this.dangerAudioState.played50Alert = false;
      this.dangerAudioState.played70Alert = false;
      this.dangerAudioState.playedSuddenDeathEntry = false;
      this.dangerAudioState.played90LeadGapAlert = false;
      this.dangerAudioState.suddenDeathLatched = false;
    }
    this.resetAudioBaseline(m);

    // Show crisp Match Found lock-in face-off once at match start if countdown leaves enough headroom
    // and the two-layer wipe transition controller is not driving the opening countdown.
    const isFreshMatch = this.introMatchId !== m.matchId;
    if (isFreshMatch) {
      this.wipedRoundKey = null;
      this.hiddenCountdownRoundKey = null;
      this.pendingRoundSwap = false;
      this.optimisticReadyRoundKey = null;
    }
    this.introMatchId = m.matchId;
    const introSlot = root.querySelector('#match-intro-slot');
    if (
      !this.wipeTransition &&
      isFreshMatch &&
      m.phase === 'COUNTDOWN' &&
      m.roundNumber === 1 &&
      this.isAnimationsEnabled() &&
      m.playStartMs - this.client.getServerNowMs() > 900
    ) {
      this.introEndsAtMs = performance.now() + 650;
      if (introSlot) {
        introSlot.innerHTML = renderIntroCardHtml(m, myId);
        introSlot.classList.remove('is-hidden');
      }
    } else {
      this.introEndsAtMs = null;
      introSlot?.classList.add('is-hidden');
    }

    const canvas = root.querySelector('#match-board-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.ensureRenderer(canvas);
    }

    const setInputMode = (nextMode: BoardInputMode) => {
      if (this.inputMode === nextMode) return;
      this.inputMode = nextMode;
      saveInputMode(nextMode);
      const revBtn = root.querySelector('#btn-mode-reveal');
      const flagBtn = root.querySelector('#btn-mode-flag');
      const hint = root.querySelector('#board-mode-hint');
      revBtn?.classList.toggle('is-active', nextMode === 'reveal');
      revBtn?.setAttribute('aria-pressed', nextMode === 'reveal' ? 'true' : 'false');
      flagBtn?.classList.toggle('is-active', nextMode === 'flag');
      flagBtn?.setAttribute('aria-pressed', nextMode === 'flag' ? 'true' : 'false');
      if (hint) hint.textContent = nextMode === 'flag' ? 'Tap: Flag · Hold: Reveal' : 'Tap: Reveal · Hold: Flag';
      try {
        navigator.vibrate?.(10);
      } catch {
        // ignore unsupported vibrate errors
      }
      this.triggerClassAnimation(nextMode === 'flag' ? flagBtn : revBtn, 'copy-snap');
    };
    root.querySelector('#btn-mode-reveal')?.addEventListener('click', () => setInputMode('reveal'));
    root.querySelector('#btn-mode-flag')?.addEventListener('click', () => setInputMode('flag'));

    root.querySelector('#btn-toggle-mobile-panels')?.addEventListener('click', () => {
      this.mobileDetailsOpen = !this.mobileDetailsOpen;
      this.syncMobileDetailsUi(root);
    });
    root.querySelectorAll('[data-match-details-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mobileDetailsOpen = !this.mobileDetailsOpen;
        this.syncMobileDetailsUi(root);
      });
    });
    root.querySelector('#btn-match-clean-exit')?.addEventListener('click', () => {
      if (this.onRequestExit) {
        this.onRequestExit();
      } else {
        this.onBackToLobby();
      }
    });
    root.querySelector('#btn-match-clean-theme')?.addEventListener('click', () => {
      this.onToggleUiTheme?.();
    });
    root.querySelector('#btn-match-clean-settings')?.addEventListener('click', () => {
      this.onOpenSettings?.();
    });
    root.querySelector('#btn-toggle-mobile-focus')?.addEventListener('click', () => {
      this.mobileFocusMode = !this.mobileFocusMode;
      this.syncMobileFocusChrome(root);
    });

    const updateZoom = (zoom: number, center = false) => {
      this.renderer?.setZoom(zoom, { center });
      this.boardZoom = this.renderer?.getZoom() ?? Math.max(BOARD_MIN_ZOOM, Math.min(BOARD_MAX_ZOOM, zoom));
      this.syncZoomControls(root);
    };
    root.querySelector('#btn-zoom-out')?.addEventListener('click', () => updateZoom((this.renderer?.getZoom() ?? 1) - 0.25));
    root.querySelector('#btn-zoom-reset')?.addEventListener('click', () => updateZoom(1, true));
    root.querySelector('#btn-zoom-in')?.addEventListener('click', () => updateZoom((this.renderer?.getZoom() ?? 1) + 0.25));
    this.syncZoomControls(root);

    root.querySelector('#btn-forfeit')?.addEventListener('click', () => {
      if (this.onRequestExit) {
        this.onRequestExit();
      } else {
        this.client.forfeitMatch();
      }
    });
    root.querySelector('#board-outcome-banner')?.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target?.closest('#btn-dismiss-outcome')) return;
      const cur = this.client.getSnapshot().match;
      if (!cur) return;
      this.outcomeDismissedKey = `${cur.matchId}:${cur.roundNumber}`;
      const el = root.querySelector('#board-outcome-banner');
      if (el) {
        el.className = 'board-outcome-banner is-hidden';
        el.innerHTML = '';
      }
    });

    this.sdBannerAnimator.clear();
    this.lastTensionState = null;
    this.patchOutcomeBanner(root, m, myId, false);
    this.patchChaseSlot(root, m, myId);
    this.patchResultSlot(root, snap);
    if (m.phase === 'ACTIVE') {
      this.patchHeaderProgress(
        root,
        buildProgressPanelPair(m, myId, snap.connectionStatus === 'CONNECTED'),
        m,
        myId,
        false,
      );
    }
    this.startLoop(root);
  }
}
