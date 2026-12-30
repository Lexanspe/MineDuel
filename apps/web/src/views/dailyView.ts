import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  buildUtcCalendarMonths,
  DAILY_ARCHIVE_MIN_DATE,
  formatUtcDateReadable,
  getUtcDateString,
} from '@minesweeper/core';
import type {
  DailyAttemptRecord,
  DailyCalendarEntry,
  DailyHistoryResponse,
  DailyOverviewResponse,
  DailyStartResponse,
  DailySubmitResponse,
} from '@minesweeper/protocol';
import type { SoundEngine } from '../audio/soundEngine';
import { BoardAnimationController, evalSoloCurve } from '../canvas/boardAnimations';
import { BOARD_MAX_ZOOM, BOARD_MIN_ZOOM } from '../canvas/boardInput';
import { BoardRenderer } from '../canvas/boardRenderer';
import { formatOfflineAwareError, isLikelyNetworkError } from '../offline/networkStatus';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  loadInputMode,
  loadLeftClickChord,
  loadSoloWinCurve,
  saveInputMode,
  type BoardColors,
  type BoardInputMode,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { SoloGameSession } from '../solo/soloEngine';
import { ICON_STREAK_FLAME } from './authBar';
import { escapeHtml, formatTimeMs } from './format';
import {
  captureResultTransitionBefore,
  playResultTransition,
  prefersReducedMotion,
  shouldAnimateResultTransition,
} from './resultTransition';
import { copyTextToClipboard } from './roomView';
import { SOLO_LOSS_RESULT_DELAY_MS, SOLO_SETTLE_CAMERA_MS } from './soloView';

const CLEAN_ICON_BACK =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const CLEAN_ICON_RESTART =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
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
const CAL_ICON_CHECK =
  '<svg class="daily-cal-badge-icon" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>';
const CAL_ICON_FAIL =
  '<svg class="daily-cal-badge-icon" width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatUtcCountdown(nextResetAtMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nextResetAtMs - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export class DailyViewController {
  private readonly boardAnim = new BoardAnimationController({ pacing: 'solo' });
  private renderer: BoardRenderer | null = null;
  private boundCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private shareFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private resultRevealTimer: ReturnType<typeof setTimeout> | null = null;
  private cleanupResultTransition: (() => void) | null = null;
  private loadSeq = 0;

  private subView: 'overview' | 'play' = 'overview';
  private overview: DailyOverviewResponse | null = null;
  private activeStart: DailyStartResponse | null = null;
  private session: SoloGameSession | null = null;
  private submitResult: DailySubmitResponse | null = null;
  private finishHandled = false;
  private resultCardReady = false;
  private endgameMinesReady = false;
  private lastResultKey = '';
  private submitting = false;
  private starting = false;
  private loading = false;
  private error = '';
  private shareStatus = '';
  private sharing = false;
  private togglingVisibility = false;
  private lastSubmittedPublic = true;
  private confirmingForfeit = false;
  private leftClickChord = loadLeftClickChord();
  private inputMode: BoardInputMode = loadInputMode();
  private boardZoom = 1;
  private pendingInitialFocus = false;
  private boundRoot: HTMLElement | null = null;

  private selectedDate: string | null = null;
  private todayUtc: string = getUtcDateString(Date.now());
  private archiveMinDate: string = DAILY_ARCHIVE_MIN_DATE;
  private historyByDate = new Map<string, DailyCalendarEntry>();
  private calendarMonthsShown = 6;
  private lastCalendarSig = '';

  constructor(
    private readonly client: GameClient,
    private readonly onBackToLobby: () => void,
    private readonly onOpenReplay: (replayId: string, perspectiveUserId?: string) => void,
    private readonly onOpenProfile: (username: string) => void,
    private readonly onOpenAuth: (mode: 'login' | 'register') => void,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean,
    private readonly sound?: SoundEngine,
    private readonly getUiTheme?: () => UiTheme,
    private readonly onOpenSettings?: () => void,
    private readonly onToggleUiTheme?: () => void,
    private readonly getBoardColors?: () => BoardColors,
    private readonly getNumberColorMode?: () => NumberColorMode,
    private readonly isTouchHoverEnabled?: () => boolean,
    private readonly onEnterPlay?: () => void,
    private readonly onExitToOverview?: () => void,
    private readonly isOffline?: () => boolean,
    private readonly onNetworkError?: (err: unknown) => void,
    private readonly onNetworkSuccess?: () => void,
  ) {}

  isPlaying(): boolean {
    return this.subView === 'play' && this.session !== null;
  }

  getMountKey(): string {
    return this.subView === 'play' && this.session
      ? `play:${this.activeStart?.date ?? ''}:${this.session.runId}`
      : 'overview';
  }

  getOverview(): DailyOverviewResponse | null {
    return this.overview;
  }

  invalidateCache(resetSelectedDate = false): void {
    this.overview = null;
    this.historyByDate.clear();
    this.lastCalendarSig = '';
    if (resetSelectedDate) {
      this.selectedDate = null;
    }
    if (this.subView === 'overview' && this.boundRoot) {
      void this.loadOverview(this.selectedDate ?? undefined);
    }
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

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    this.renderer?.setAnimationsEnabled(enabled);
    this.paintFrame(root);
  }

  private syncThemeToggleButton(root: HTMLElement, theme: UiTheme): void {
    const btn = root.querySelector('#btn-daily-clean-theme');
    if (!btn) return;
    const isClean = theme === 'clean';
    btn.classList.toggle('is-active', isClean);
    btn.setAttribute('aria-pressed', isClean ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isClean ? 'Board style: Clean (switch to Classic)' : 'Board style: Classic (switch to Clean)',
    );
  }

  private upsertCalendarEntryFromAttempt(attempt: DailyAttemptRecord): void {
    this.historyByDate.set(attempt.date, {
      date: attempt.date,
      status: attempt.status,
      ...(attempt.retrySolved ? { retrySolved: true } : {}),
      timeMs: attempt.timeMs,
      isReplayPublic: attempt.isReplayPublic === true,
    });
  }

  private getCalendarSignature(): string {
    const entriesKey = Array.from(this.historyByDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([d, e]) => `${d}:${e.status}:${e.retrySolved ? '1' : '0'}:${e.isReplayPublic ? '1' : '0'}`,
      )
      .join(',');
    return `${this.todayUtc}|${this.archiveMinDate}|${this.calendarMonthsShown}|${entriesKey}`;
  }

  private getResolvedSelectedDate(): string {
    return this.selectedDate ?? this.overview?.date ?? this.todayUtc;
  }

  openOverview(notify = false): void {
    this.stopLoop();
    this.clearTimers();
    this.clearResultShellClasses();
    this.renderer?.destroy();
    this.renderer = null;
    this.boundCanvas = null;
    this.subView = 'overview';
    this.session = null;
    this.activeStart = null;
    this.submitResult = null;
    this.finishHandled = false;
    this.resultCardReady = false;
    this.endgameMinesReady = false;
    this.lastResultKey = '';
    this.confirmingForfeit = false;
    this.shareStatus = '';
    this.error = '';
    if (notify) {
      this.onExitToOverview?.();
    }
    this.onRerender();
    void this.loadOverview(this.selectedDate ?? undefined);
  }

  selectDate(dateStr: string): void {
    const trimmed = dateStr.trim();
    if (!trimmed) return;
    if (trimmed > this.todayUtc || trimmed < this.archiveMinDate) return;
    if (trimmed === this.getResolvedSelectedDate()) return;
    this.selectedDate = trimmed;
    this.shareStatus = '';
    this.error = '';
    if (this.boundRoot) {
      this.syncCalendarSelectionDom(this.boundRoot);
    }
    void this.loadOverview(trimmed);
  }

  private scrollCalendarToBottom(root: HTMLElement | Element | null, smooth: boolean): void {
    const scrollEl = root?.querySelector?.('#daily-calendar-scroll') as HTMLElement | null;
    if (!scrollEl) return;
    const targetTop = Math.max(0, scrollEl.scrollHeight - (scrollEl.clientHeight || 0));
    if (smooth && !prefersReducedMotion() && typeof scrollEl.scrollTo === 'function') {
      scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' });
      return;
    }
    scrollEl.scrollTop = targetTop || scrollEl.scrollHeight;
  }

  private syncCalendarSelectionDom(root: HTMLElement): void {
    const selected = this.getResolvedSelectedDate();
    root.querySelectorAll?.<HTMLElement>('[data-daily-date]')?.forEach((btn) => {
      const d = btn.dataset?.dailyDate;
      const isSel = d === selected;
      btn.classList?.toggle('is-selected', isSel);
      btn.setAttribute?.('aria-pressed', isSel ? 'true' : 'false');
    });
    const jumpBtn = root.querySelector('#btn-daily-jump-today') as HTMLButtonElement | null;
    if (jumpBtn) {
      const scrollEl = root.querySelector('#daily-calendar-scroll') as HTMLElement | null;
      const scrolledAwayFromBottom = Boolean(
        scrollEl &&
          scrollEl.scrollHeight > (scrollEl.clientHeight || 0) &&
          scrollEl.scrollHeight - (scrollEl.clientHeight || 0) - scrollEl.scrollTop > 40,
      );
      const hideJump = selected === this.todayUtc && !scrolledAwayFromBottom;
      jumpBtn.hidden = hideJump;
      jumpBtn.disabled = hideJump;
    }
  }

  async loadOverview(dateOverride?: string): Promise<void> {
    if (this.isOffline?.()) {
      this.error = "You're offline. Connect to load today's Daily Challenge.";
      this.loading = false;
      this.onRerender();
      return;
    }
    const targetDate = dateOverride ?? this.selectedDate ?? undefined;
    const seq = ++this.loadSeq;
    const prevSerialized = this.overview ? JSON.stringify(this.overview) : null;
    const prevHistSig = this.getCalendarSignature();
    this.loading = !this.overview;
    this.error = '';
    let changed = this.loading;
    if (this.loading) this.onRerender();
    try {
      const fetchHistory =
        typeof this.client.fetchDailyHistory === 'function'
          ? this.client.fetchDailyHistory().catch(() => null)
          : Promise.resolve<DailyHistoryResponse | null>(null);
      const [data, history] = await Promise.all([
        this.client.fetchDaily(targetDate),
        fetchHistory,
      ]);
      if (seq !== this.loadSeq) return;
      if (data.todayUtc) {
        this.todayUtc = data.todayUtc;
      } else if (!this.selectedDate && data.date > this.todayUtc) {
        this.todayUtc = data.date;
      }
      if (history) {
        this.todayUtc = history.todayUtc;
        this.archiveMinDate = history.minDate || DAILY_ARCHIVE_MIN_DATE;
        this.historyByDate = new Map(history.entries.map((e) => [e.date, e]));
      }
      if (data.myAttempt) {
        this.upsertCalendarEntryFromAttempt(data.myAttempt);
      }
      if (!targetDate) {
        this.selectedDate = data.todayUtc ?? data.date;
      } else {
        this.selectedDate = data.date;
      }
      const nextSerialized = JSON.stringify(data);
      const nextHistSig = this.getCalendarSignature();
      this.overview = data;
      changed =
        prevSerialized === null ||
        nextSerialized !== prevSerialized ||
        nextHistSig !== prevHistSig;
      this.onNetworkSuccess?.();
    } catch (err) {
      if (seq !== this.loadSeq) return;
      changed = true;
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) this.onNetworkError?.(err);
      this.error = formatOfflineAwareError(
        err,
        "You're offline. Connect to load today's Daily Challenge.",
        'Failed to load daily challenge',
        offlineErr,
      );
    } finally {
      if (seq === this.loadSeq) {
        this.loading = false;
        if (changed) {
          this.onRerender();
        }
      }
    }
  }

  startFromPayload(started: DailyStartResponse): void {
    this.clearTimers();
    this.clearResultShellClasses();
    this.selectedDate = started.date;
    this.activeStart = started;
    this.submitResult = null;
    this.finishHandled = false;
    this.resultCardReady = false;
    this.endgameMinesReady = false;
    this.lastResultKey = '';
    this.confirmingForfeit = false;
    this.shareStatus = '';
    this.error = '';
    this.boardAnim.reset();
    this.boardZoom = 1;
    this.pendingInitialFocus = Boolean(started.focusRegion);
    this.session = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: started.boardConfig,
      pregeneratedBoard: {
        seed: started.seed,
        mines: started.mines,
        startCell: started.startCell,
        ...(started.initialRevealed ? { initialRevealed: started.initialRevealed } : {}),
        ...(started.initialFlagged ? { initialFlagged: started.initialFlagged } : {}),
        threeBv: started.threeBv,
      },
      startTimerImmediately: false,
    });
    this.subView = 'play';
    this.onEnterPlay?.();
    this.onRerender();
  }

  async startPlay(dateOverride?: string): Promise<void> {
    if (this.starting) return;
    if (!this.client.getSnapshot().user) {
      this.onOpenAuth('login');
      return;
    }
    if (this.isOffline?.()) {
      this.error = "You're offline. Connect to play today's Daily Challenge.";
      this.onRerender();
      return;
    }
    const targetDate = dateOverride ?? this.selectedDate ?? undefined;
    this.starting = true;
    this.error = '';
    this.shareStatus = '';
    this.confirmingForfeit = false;
    this.onRerender();
    try {
      const started = await this.client.startDaily(targetDate);
      this.onNetworkSuccess?.();
      this.starting = false;
      this.startFromPayload(started);
      return;
    } catch (err) {
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) this.onNetworkError?.(err);
      this.error = formatOfflineAwareError(
        err,
        "You're offline. Connect to play today's Daily Challenge.",
        'Failed to start daily challenge',
        offlineErr,
      );
    } finally {
      if (this.starting) {
        this.starting = false;
        this.onRerender();
      }
    }
  }

  private async submitCurrentRun(forfeited = false): Promise<void> {
    if (!this.session || !this.activeStart || this.submitting || this.submitResult) return;
    this.submitting = true;
    const snap = this.session.getSnapshot();
    const payload = {
      date: this.activeStart.date,
      moves: this.session.getMoves(),
      elapsedMs: snap.elapsedMs,
      ...(forfeited ? { forfeited: true } : {}),
    };
    if (this.boundRoot) {
      this.patchResultSlot(this.boundRoot);
    } else {
      this.onRerender();
    }
    try {
      const res = await this.client.submitDaily(payload);
      this.onNetworkSuccess?.();
      this.submitResult = res;
      this.lastSubmittedPublic = res.isReplayPublic ?? res.attempt.isReplayPublic;
      this.upsertCalendarEntryFromAttempt(res.attempt);
      if (this.overview && this.overview.date === res.date) {
        this.overview = {
          ...this.overview,
          myAttempt: res.attempt,
          myRank: res.myRank,
          streaks: res.streaks,
        };
      }
      if (forfeited) {
        this.openOverview(true);
        return;
      }
    } catch (err) {
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) this.onNetworkError?.(err);
      this.error = formatOfflineAwareError(
        err,
        "You're offline. Connect to submit your daily attempt.",
        'Failed to submit daily attempt',
        offlineErr,
      );
    } finally {
      this.submitting = false;
      if (this.boundRoot) {
        this.patchResultSlot(this.boundRoot);
      } else {
        this.onRerender();
      }
    }
  }

  async setPlayVisibility(date: string, replayId: string, isPublic: boolean): Promise<boolean> {
    if (this.togglingVisibility) return false;
    this.togglingVisibility = true;
    this.error = '';
    this.shareStatus = '';
    if (this.subView === 'overview') {
      this.onRerender();
    } else if (this.boundRoot) {
      this.patchResultSlot(this.boundRoot);
    }
    try {
      const res = await this.client.setDailyVisibility({ date, replayId, isPublic });
      this.onNetworkSuccess?.();
      if (this.overview && this.overview.myAttempt && this.overview.myAttempt.replayId === res.replayId) {
        const updatedAttempt: DailyAttemptRecord = {
          ...this.overview.myAttempt,
          isReplayPublic: res.isReplayPublic,
        };
        this.overview = {
          ...this.overview,
          myAttempt: updatedAttempt,
          myRank: res.isReplayPublic ? this.overview.myRank : null,
          leaderboard: res.isReplayPublic
            ? this.overview.leaderboard
            : this.overview.leaderboard.filter((entry) => entry.replayId !== res.replayId),
        };
        this.upsertCalendarEntryFromAttempt(updatedAttempt);
      }
      if (this.submitResult && this.submitResult.replayId === res.replayId) {
        this.lastSubmittedPublic = res.isReplayPublic;
        const nextAttempt =
          this.submitResult.attempt.replayId === res.replayId
            ? { ...this.submitResult.attempt, isReplayPublic: res.isReplayPublic }
            : this.submitResult.attempt;
        this.submitResult = {
          ...this.submitResult,
          isReplayPublic: res.isReplayPublic,
          attempt: nextAttempt,
        };
        if (this.submitResult.attempt.replayId === res.replayId) {
          this.upsertCalendarEntryFromAttempt(nextAttempt);
        }
      }
      this.shareStatus = res.isReplayPublic ? 'Now Public' : 'Now Private';
      if (this.shareFeedbackTimer !== null) clearTimeout(this.shareFeedbackTimer);
      this.shareFeedbackTimer = setTimeout(() => {
        this.shareFeedbackTimer = null;
        this.shareStatus = '';
        if (this.subView === 'overview') {
          this.onRerender();
        } else if (this.boundRoot) {
          this.patchResultSlot(this.boundRoot);
        }
      }, 2400);
      if (this.subView === 'overview') {
        void this.loadOverview(this.selectedDate ?? undefined);
      }
      return true;
    } catch (err) {
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) this.onNetworkError?.(err);
      this.error = formatOfflineAwareError(
        err,
        "You're offline. Connect to update daily play visibility.",
        'Failed to update visibility',
        offlineErr,
      );
      return false;
    } finally {
      this.togglingVisibility = false;
      if (this.subView === 'overview') {
        this.onRerender();
      } else if (this.boundRoot) {
        this.patchResultSlot(this.boundRoot);
      }
    }
  }

  async shareDailyReplay(date?: string, replayId?: string): Promise<boolean> {
    if (this.sharing) return false;
    this.sharing = true;
    this.error = '';
    this.onRerender();
    try {
      const res = await this.client.shareDaily({ date, replayId });
      this.onNetworkSuccess?.();
      const origin =
        typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
      const url = `${origin}${res.sharePath}`;
      const copied = await copyTextToClipboard(url);
      this.shareStatus = copied ? 'Copied · Replay Public' : 'Replay Public';
      if (this.overview && this.overview.myAttempt && this.overview.myAttempt.replayId === res.replayId) {
        const updatedAttempt: DailyAttemptRecord = {
          ...this.overview.myAttempt,
          isReplayPublic: true,
        };
        this.overview = {
          ...this.overview,
          myAttempt: updatedAttempt,
          leaderboard: this.overview.leaderboard.map((entry) =>
            entry.userId === updatedAttempt.userId
              ? { ...entry, replayId: res.replayId, isReplayPublic: true }
              : entry,
          ),
        };
        this.upsertCalendarEntryFromAttempt(updatedAttempt);
      }
      if (this.submitResult && this.submitResult.replayId === res.replayId) {
        this.lastSubmittedPublic = true;
        const nextAttempt =
          this.submitResult.attempt.replayId === res.replayId
            ? { ...this.submitResult.attempt, isReplayPublic: true }
            : this.submitResult.attempt;
        this.submitResult = {
          ...this.submitResult,
          isReplayPublic: true,
          attempt: nextAttempt,
        };
      }
      if (this.shareFeedbackTimer !== null) clearTimeout(this.shareFeedbackTimer);
      this.shareFeedbackTimer = setTimeout(() => {
        this.shareFeedbackTimer = null;
        this.shareStatus = '';
        if (this.subView === 'overview') {
          this.onRerender();
        } else if (this.boundRoot) {
          this.patchResultSlot(this.boundRoot);
        }
      }, 2800);
      if (this.subView === 'overview' && typeof this.client.fetchDaily === 'function') {
        void this.loadOverview(this.selectedDate ?? undefined);
      }
      return true;
    } catch (err) {
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) this.onNetworkError?.(err);
      this.error = formatOfflineAwareError(
        err,
        "You're offline. Connect to share your daily replay.",
        'Failed to share daily replay',
        offlineErr,
      );
      return false;
    } finally {
      this.sharing = false;
      if (this.subView === 'overview') {
        this.onRerender();
      } else if (this.boundRoot) {
        this.patchResultSlot(this.boundRoot);
      }
    }
  }

  private clearResultShellClasses(): void {
    if (typeof document !== 'undefined') {
      document.querySelector('.app-shell')?.classList.remove('has-result', 'result-transitioning');
    }
  }

  private clearTimers(): void {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.shareFeedbackTimer !== null) {
      clearTimeout(this.shareFeedbackTimer);
      this.shareFeedbackTimer = null;
    }
    if (this.resultRevealTimer !== null) {
      clearTimeout(this.resultRevealTimer);
      this.resultRevealTimer = null;
    }
    this.cleanupResultTransition?.();
    this.cleanupResultTransition = null;
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  destroy(): void {
    this.stopLoop();
    this.clearTimers();
    this.clearResultShellClasses();
    this.loadSeq++;
    this.boundRoot = null;
    this.renderer?.destroy();
    this.renderer = null;
    this.boundCanvas = null;
  }

  private ensureCountdownTicker(root: HTMLElement): void {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    const targetMs = this.overview?.nextResetAtMs;
    if (!targetMs) return;
    this.countdownTimer = setInterval(() => {
      const el = root.querySelector('#daily-reset-countdown');
      if (el) {
        el.textContent = formatUtcCountdown(targetMs, this.client.getServerNowMs());
      }
    }, 1000);
  }

  private ensureRenderer(canvas: HTMLCanvasElement, root: HTMLElement): void {
    if (this.renderer && this.boundCanvas === canvas) return;
    this.renderer?.destroy();
    this.boundCanvas = canvas;
    this.renderer = new BoardRenderer(canvas, {
      interactive: true,
      desktopCameraControls: true,
      maxWidthPx: 880,
      maxHeightPx: 560,
      anim: this.boardAnim,
      callbacks: {
        onReveal: (x, y) => {
          if (!this.session || this.submitResult) return;
          this.sound?.unlock();
          const out = this.session.reveal(x, y);
          if (out.changed) {
            if (out.event) this.sound?.play(out.event, { fatal: out.fatalMineHit });
            if (out.won) this.sound?.play('win');
            this.afterAction(root);
          }
        },
        onFlag: (x, y) => {
          if (!this.session || this.submitResult) return;
          this.sound?.unlock();
          const out = this.session.toggleFlag(x, y);
          if (out.changed) {
            if (out.event) this.sound?.play(out.event);
            this.afterAction(root);
          }
        },
        onChord: (x, y) => {
          if (!this.session || this.submitResult) return;
          this.sound?.unlock();
          const out = this.session.chord(x, y);
          if (out.changed) {
            if (out.event) this.sound?.play(out.event, { fatal: out.fatalMineHit });
            if (out.won) this.sound?.play('win');
            this.afterAction(root);
          }
        },
        isLeftClickChordEnabled: () => this.leftClickChord,
        getInputMode: () => this.inputMode,
        onZoomChange: (zoom) => {
          this.boardZoom = zoom;
          this.syncZoomControls(root);
        },
        isInputEnabled: () => Boolean(this.session && !this.session.isFinished() && !this.confirmingForfeit),
        isAnimationsEnabled: () => this.isAnimationsEnabled(),
        getUiTheme: () => this.getUiTheme?.() ?? 'classic',
        getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
        getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
        isTouchHoverEnabled: () => this.isTouchHoverEnabled?.() ?? DEFAULT_TOUCH_HOVER_HIGHLIGHT,
      },
    });
  }

  private syncBoardControlsVisibility(root: HTMLElement): void {
    const finished = Boolean(this.session?.isFinished());
    const controls = root.querySelector('.board-controls-bar') as HTMLElement | null;
    if (controls) {
      controls.hidden = finished;
      controls.classList?.toggle('is-hidden-postgame', finished);
    }
    const viewport = root.querySelector('#daily-board-viewport') as HTMLElement | null;
    if (viewport) {
      viewport.classList?.toggle('is-live', !finished);
    }
  }

  private handleRunFinished(root: HTMLElement): void {
    if (!this.session || !this.session.isFinished()) return;
    this.syncBoardControlsVisibility(root);
    if (!this.finishHandled) {
      this.finishHandled = true;
      const won = this.session.getSnapshot().status === 'FINISHED';
      const outcome = won ? 'win' : 'loss';
      this.renderer?.clearInteractionState();
      this.renderer?.triggerRoundFinish(outcome, performance.now());
      void this.submitCurrentRun(false);

      const animate = shouldAnimateResultTransition(this.isAnimationsEnabled());
      const winCurve = won ? loadSoloWinCurve() : null;
      if (animate) {
        this.resultCardReady = false;
        this.endgameMinesReady = false;
        this.renderer?.setCameraInputLocked(true);
        if (winCurve) {
          this.renderer?.animateToCenter(
            1,
            winCurve.durationMs,
            (t) => evalSoloCurve(t, winCurve),
            { lockInput: false },
          );
        } else {
          this.renderer?.animateToCenter(1, SOLO_SETTLE_CAMERA_MS, undefined, { lockInput: false });
        }
        if (this.resultRevealTimer !== null) clearTimeout(this.resultRevealTimer);
        const resultDelayMs = winCurve
          ? Math.max(450, winCurve.durationMs + 250)
          : SOLO_LOSS_RESULT_DELAY_MS;
        this.resultRevealTimer = setTimeout(() => {
          this.resultRevealTimer = null;
          this.endgameMinesReady = true;
          this.resultCardReady = true;
          this.renderer?.setCameraInputLocked(false);
          this.paintFrame(root);
          this.patchResultSlot(root);
        }, resultDelayMs);
        return;
      }

      this.renderer?.animateToCenter(1, 0);
      this.renderer?.setCameraInputLocked(false);
      this.endgameMinesReady = true;
      this.resultCardReady = true;
    }
    this.patchResultSlot(root);
  }

  private afterAction(root: HTMLElement): void {
    if (this.session?.isFinished()) {
      this.handleRunFinished(root);
    }
    this.paintFrame(root);
    this.startLoop(root);
  }

  private syncZoomControls(root: HTMLElement): void {
    const readout = root.querySelector('#daily-btn-zoom-reset');
    const isZoomed = this.boardZoom > BOARD_MIN_ZOOM + 0.001;
    root.querySelector('.zoom-controls')?.classList.toggle('is-zoomed', isZoomed);
    if (readout) {
      readout.textContent = `${Math.round(this.boardZoom * 100)}%`;
      readout.classList.toggle('is-zoomed', isZoomed);
    }
    const outBtn = root.querySelector('#daily-btn-zoom-out') as HTMLButtonElement | null;
    if (outBtn) outBtn.disabled = !isZoomed;
    const inBtn = root.querySelector('#daily-btn-zoom-in') as HTMLButtonElement | null;
    if (inBtn) inBtn.disabled = this.boardZoom >= BOARD_MAX_ZOOM - 0.001;
  }

  private paintFrame(root: HTMLElement): void {
    if (!this.session) return;
    const nowMs = performance.now();
    const snap = this.session.getSnapshot(nowMs);
    const canvas = root.querySelector('#daily-board-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.ensureRenderer(canvas, root);
      this.renderer?.render(this.session.getRenderData(snap.status !== 'PLAYING' && this.endgameMinesReady, nowMs));
    }
    const minesEl = root.querySelector('#daily-clean-mines');
    if (minesEl) minesEl.textContent = String(snap.remainingMinesEstimate);
    const elapsedEl = root.querySelector('#daily-clean-elapsed');
    if (elapsedEl) {
      elapsedEl.textContent = formatTimeMs(snap.elapsedMs, 2);
      elapsedEl.classList.toggle('is-danger', snap.status === 'LOST_MINE');
    }
  }

  private startLoop(root: HTMLElement): void {
    this.stopLoop();
    if (!this.session || typeof requestAnimationFrame !== 'function') return;
    const live = !this.session.isFinished();
    const animating = Boolean(this.renderer?.hasActiveAnimations(performance.now()));
    if (!live && !animating) return;

    const tick = () => {
      if (!this.session) {
        this.rafId = null;
        return;
      }
      this.paintFrame(root);
      const stillLive = !this.session.isFinished();
      const stillAnimating = Boolean(this.renderer?.hasActiveAnimations(performance.now()));
      if (!stillLive && !stillAnimating) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private patchResultSlot(root: HTMLElement): void {
    this.syncBoardControlsVisibility(root);
    const appShell = root.closest?.('.app-shell') as HTMLElement | null;
    const wasHasResult = Boolean(appShell?.classList?.contains('has-result'));
    const before = captureResultTransitionBefore(root);
    const slot = root.querySelector('#daily-result-slot') as HTMLElement | null;
    const showCard = Boolean(this.session?.isFinished() && this.resultCardReady);
    appShell?.classList?.toggle('has-result', showCard);
    if (!slot || !this.session) return;
    if (!showCard) {
      if (this.lastResultKey !== '') {
        this.lastResultKey = '';
        slot.innerHTML = '';
      }
      return;
    }

    const res = this.submitResult;
    const isResPublic = res ? (res.isReplayPublic ?? this.lastSubmittedPublic) : false;
    const nextKey = res
      ? `res:${res.date}:${res.status}:${res.replayId}:${isResPublic ? '1' : '0'}:${this.sharing ? '1' : '0'}:${this.togglingVisibility ? '1' : '0'}:${this.shareStatus}:${this.error}`
      : this.submitting
        ? 'submitting'
        : `err:${this.error}`;
    if (nextKey === this.lastResultKey) return;
    this.lastResultKey = nextKey;

    const animateCard = !wasHasResult && shouldAnimateResultTransition(this.isAnimationsEnabled());

    if (this.submitting && !res) {
      slot.innerHTML = `
        <div class="card result-panel solo-result-card${animateCard ? ' result-animate' : ''}">
          <div class="muted mono" style="font-size:12px">Submitting daily result...</div>
        </div>
      `;
    } else if (!res) {
      slot.innerHTML = `
        <div class="card result-panel solo-result-card${animateCard ? ' result-animate' : ''}">
          <div class="toast-error" style="margin:0">${escapeHtml(this.error || 'Could not submit result')}</div>
          <div class="row" style="margin-top:8px">
            <button type="button" class="btn btn-primary btn-sm" id="btn-daily-retry-submit">Retry Submit</button>
            <button type="button" class="btn btn-sm" id="btn-daily-result-overview">Back to Daily</button>
          </div>
        </div>
      `;
      slot.querySelector('#btn-daily-retry-submit')?.addEventListener('click', () => {
        void this.submitCurrentRun(false);
      });
      slot.querySelector('#btn-daily-result-overview')?.addEventListener('click', () => {
        this.openOverview(true);
      });
    } else {
      const won = res.status === 'SOLVED';
      const tagText = res.isPractice
        ? won
          ? 'RETRY SOLVED'
          : 'RETRY DNF'
        : won
          ? 'DAILY SOLVED'
          : 'DAILY DNF';
      const headline = won && res.timeMs !== null ? formatTimeMs(res.timeMs, 2) : 'DNF';
      const rankNote = !res.isPractice
        ? won
          ? isResPublic && res.myRank !== null
            ? `Rank #${res.myRank}`
            : !isResPublic
              ? 'Private · Hidden from leaderboard'
              : ''
          : ''
        : 'Unranked retry';
      const shareLabel = this.shareStatus
        ? this.shareStatus
        : isResPublic
          ? 'Copy Share Link'
          : 'Share';
      const visBusy = this.sharing || this.togglingVisibility;

      slot.innerHTML = `
        <div class="card result-panel solo-result-card${animateCard ? ' result-animate' : ''}">
          <div class="solo-result-head">
            <div class="result-banner-main">
              <span class="result-outcome-tag mono ${won ? 'is-win' : 'is-loss'}">${tagText}</span>
              <span class="result-headline mono">${headline}</span>
              ${rankNote ? `<span class="muted mono" style="font-size:11px">${escapeHtml(rankNote)}</span>` : ''}
            </div>
          </div>
          <div class="solo-result-metrics mono">
            <span class="solo-metric-chip"><strong>${res.clicks}</strong> clicks</span>
            <span class="solo-metric-chip"><strong>${res.threeBv}</strong> 3BV</span>
            <span class="solo-metric-chip"><strong>${res.threeBvPerSec.toFixed(2)}</strong> /s</span>
            <span class="solo-metric-chip"><strong>${res.streaks.boardStreak}</strong> board streak</span>
          </div>
          ${this.error ? `<div class="toast-error" style="margin:6px 0 0">${escapeHtml(this.error)}</div>` : ''}
          <div class="row result-actions solo-result-actions">
            <button type="button" class="btn btn-primary btn-sm" id="btn-daily-result-share"${visBusy ? ' disabled' : ''}>${escapeHtml(shareLabel)}</button>
            <button type="button" class="btn btn-sm" id="btn-daily-result-toggle-vis"${visBusy ? ' disabled' : ''}>${isResPublic ? 'Make Private' : 'Make Public'}</button>
            <button type="button" class="btn btn-sm" id="btn-daily-result-replay">Watch Replay</button>
            <button type="button" class="btn btn-sm" id="btn-daily-result-practice">Retry</button>
            <button type="button" class="btn btn-sm" id="btn-daily-result-overview">Daily Overview</button>
          </div>
        </div>
      `;

      slot.querySelector('#btn-daily-result-share')?.addEventListener('click', () => {
        void this.shareDailyReplay(res.date, res.replayId);
      });
      slot.querySelector('#btn-daily-result-toggle-vis')?.addEventListener('click', () => {
        void this.setPlayVisibility(res.date, res.replayId, !isResPublic);
      });
      slot.querySelector('#btn-daily-result-replay')?.addEventListener('click', () => {
        const uid = this.client.getSnapshot().user?.userId;
        this.onOpenReplay(res.replayId, uid);
      });
      slot.querySelector('#btn-daily-result-practice')?.addEventListener('click', () => {
        void this.startPlay(this.activeStart?.date ?? res.date);
      });
      slot.querySelector('#btn-daily-result-overview')?.addEventListener('click', () => {
        this.openOverview(true);
      });
    }

    if (!wasHasResult && showCard) {
      this.cleanupResultTransition?.();
      this.cleanupResultTransition = playResultTransition({
        appShell,
        root,
        before,
        renderer: this.renderer,
        animate: animateCard,
        fitBoard: true,
        targetZoom: 1,
      });
    }
  }

  private buildOverviewActionCardHtml(snap: ClientSnapshot): string {
    const ov = this.overview;
    const attempt = ov?.myAttempt ?? null;
    const selectedDate = this.getResolvedSelectedDate();
    const isToday = selectedDate === this.todayUtc;
    const readableDate = formatUtcDateReadable(selectedDate);
    const boardHeading = isToday ? "Today's Puzzle" : `Archive · ${readableDate}`;
    const resultHeading = isToday ? "Today's Result" : `Result · ${readableDate}`;
    const puzzleMeta =
      ov && typeof ov.remainingMines === 'number'
        ? `${ov.remainingMines} mines left · No-Guess`
        : '16×16 · No-Guess Puzzle';

    if (!snap.user) {
      return `
        <div class="play-card daily-status-card stack">
          <div class="play-card-head">
            <h2 class="play-card-title">${escapeHtml(boardHeading)}</h2>
            <span class="play-card-meta mono">${escapeHtml(puzzleMeta)}</span>
          </div>
          <p class="muted" style="margin:0;font-size:13px">Sign in or play as a guest to solve today's logic puzzle and track your streaks.</p>
          <div class="row" style="gap:8px">
            <button type="button" class="btn btn-primary btn-sm" id="btn-daily-signin">Sign In</button>
            <button type="button" class="btn btn-sm" id="btn-daily-guest">Play as Guest</button>
          </div>
        </div>
      `;
    }
    if (!attempt) {
      return `
        <div class="play-card daily-status-card stack">
          <div class="play-card-head">
            <h2 class="play-card-title">${escapeHtml(boardHeading)}</h2>
            <span class="play-card-meta mono">${escapeHtml(puzzleMeta)}</span>
          </div>
          <p class="muted" style="margin:0;font-size:13px">${
            isToday
              ? 'Pure logic & minecount — zero guessing. First attempt counts for the leaderboard.'
              : 'Past UTC Daily puzzle. Your first attempt ranks on this day’s archive leaderboard.'
          }</p>
          <div class="row">
            <button type="button" class="btn btn-primary" id="btn-daily-play"${this.starting ? ' disabled' : ''}>${
              this.starting ? 'Loading puzzle...' : isToday ? 'Play Daily' : 'Play Archive Board'
            }</button>
          </div>
        </div>
      `;
    }
    const solved = attempt.status === 'SOLVED' && attempt.timeMs !== null;
    const isPublic = attempt.isReplayPublic === true;
    const shareLabel = this.shareStatus
      ? this.shareStatus
      : isPublic
        ? 'Copy Share Link'
        : 'Share (Make Public)';
    const visBusy = this.sharing || this.togglingVisibility;
    return `
      <div class="play-card daily-status-card stack">
        <div class="play-card-head">
          <h2 class="play-card-title">${escapeHtml(resultHeading)}</h2>
          <div class="row" style="gap:6px">
            ${!solved && attempt.retrySolved ? `<span class="result-outcome-tag mono is-win">RETRY SOLVED</span>` : ''}
            <span class="result-outcome-tag mono ${solved ? 'is-win' : 'is-loss'}">${solved ? 'SOLVED' : 'DNF'}</span>
          </div>
        </div>
        <div class="daily-result-summary mono">
          <span class="daily-result-time">${solved ? formatTimeMs(attempt.timeMs!, 2) : 'DNF'}</span>
          ${
            solved && isPublic && ov?.myRank
              ? `<span class="muted">Rank #${ov.myRank}</span>`
              : solved && !isPublic
                ? `<span class="muted">Private · Hidden from leaderboard</span>`
                : ''
          }
          <span class="muted">${attempt.clicks} clicks</span>
          <span class="muted">${attempt.threeBvPerSec.toFixed(2)} 3BV/s</span>
          <span class="muted">Replay ${isPublic ? 'Public' : 'Private'}</span>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary btn-sm" id="btn-daily-share"${visBusy ? ' disabled' : ''}>${escapeHtml(shareLabel)}</button>
          <button type="button" class="btn btn-sm" id="btn-daily-toggle-vis"${visBusy ? ' disabled' : ''}>${isPublic ? 'Make Private' : 'Make Public'}</button>
          <button type="button" class="btn btn-sm" id="btn-daily-watch-replay">Watch Replay</button>
          <button type="button" class="btn btn-sm" id="btn-daily-practice"${this.starting ? ' disabled' : ''}>Retry (Unranked)</button>
        </div>
        <div class="muted" style="font-size:11.5px">First attempt recorded for the leaderboard. Retries are unranked and save shareable replays.</div>
      </div>
    `;
  }

  private buildOverviewStreaksHtml(): string {
    const streaks = this.overview?.streaks ?? null;
    if (!streaks) return '';
    return `
      <section class="play-card daily-streaks-card" aria-label="Daily stats">
        <div class="play-card-head">
          <h2 class="play-card-title">Daily Stats</h2>
        </div>
        <div class="daily-streak-grid">
          <div class="daily-streak-cell">
            <span class="daily-streak-label">Daily Board Streak</span>
            <span class="daily-streak-value mono">${streaks.boardStreak} ${streaks.boardStreak === 1 ? 'day' : 'days'}</span>
            <span class="daily-streak-sub mono muted">Best ${streaks.maxBoardStreak}</span>
          </div>
          <div class="daily-streak-cell">
            <span class="daily-streak-label">Best Daily Time</span>
            <span class="daily-streak-value mono">${streaks.bestDailyTimeMs !== null ? formatTimeMs(streaks.bestDailyTimeMs, 2) : '—'}</span>
            <span class="daily-streak-sub mono muted">Personal best</span>
          </div>
          <div class="daily-streak-cell">
            <span class="daily-streak-label">Solved</span>
            <span class="daily-streak-value mono">${streaks.totalDailySolved}</span>
            <span class="daily-streak-sub mono muted">Total clears</span>
          </div>
        </div>
      </section>
    `;
  }

  private buildCalendarScrollHtml(): string {
    const monthsDesc = buildUtcCalendarMonths(
      this.todayUtc,
      this.calendarMonthsShown,
      this.archiveMinDate,
    );
    const earliestShown = monthsDesc[monthsDesc.length - 1]?.dates[0] ?? this.archiveMinDate;
    const months = [...monthsDesc].reverse();
    const selected = this.getResolvedSelectedDate();
    const monthsHtml = months
      .map((m) => {
        let solvedInMonth = 0;
        let availableInMonth = 0;
        const blanks = Array.from({ length: m.firstWeekday }, () => '<span class="daily-cal-spacer" aria-hidden="true"></span>').join('');
        const daysHtml = m.dates
          .map((dateStr) => {
            const dayNum = Number(dateStr.slice(8, 10));
            const isFuture = dateStr > this.todayUtc;
            const isBeforeMin = dateStr < this.archiveMinDate;
            const isDisabled = isFuture || isBeforeMin;
            const isToday = dateStr === this.todayUtc;
            const isSelected = dateStr === selected;
            const entry = this.historyByDate.get(dateStr) ?? null;

            if (!isDisabled) availableInMonth += 1;
            const isSolved = entry?.status === 'SOLVED';
            const isSolvedRetry = entry?.status === 'DNF' && entry.retrySolved === true;
            const isDnf = entry?.status === 'DNF' && !entry.retrySolved;
            if (isSolved || isSolvedRetry) solvedInMonth += 1;

            const classes = ['daily-cal-day', 'mono'];
            if (isFuture) classes.push('is-future');
            else if (isBeforeMin) classes.push('is-disabled');
            else if (isSolved) classes.push('is-solved');
            else if (isSolvedRetry) classes.push('is-solved-retry');
            else if (isDnf) classes.push('is-dnf');
            else classes.push('is-unplayed');
            if (isToday) classes.push('is-today');
            if (isSelected) classes.push('is-selected');

            const badgeHtml =
              isSolved || isSolvedRetry
                ? `<span class="daily-cal-badge is-check" aria-hidden="true">${CAL_ICON_CHECK}</span>`
                : isDnf
                  ? `<span class="daily-cal-badge is-fail" aria-hidden="true">${CAL_ICON_FAIL}</span>`
                  : '';

            const stateLabel = isFuture
              ? 'Unavailable'
              : isSolved
                ? `Solved${entry?.timeMs ? ` in ${formatTimeMs(entry.timeMs, 2)}` : ''}`
                : isSolvedRetry
                  ? 'DNF (solved on retry)'
                  : isDnf
                    ? 'DNF'
                    : 'Unplayed';
            const aria = `${formatUtcDateReadable(dateStr)}${isToday ? ' (Today)' : ''} — ${stateLabel}`;

            return `<button type="button" class="${classes.join(' ')}" data-daily-date="${dateStr}" aria-label="${escapeHtml(aria)}" aria-pressed="${isSelected ? 'true' : 'false'}"${isDisabled ? ' disabled' : ''}><span class="daily-cal-num">${dayNum}</span>${badgeHtml}</button>`;
          })
          .join('');

        return `
          <div class="daily-cal-month" data-daily-month="${m.key}">
            <div class="daily-cal-month-head">
              <span class="daily-cal-month-title">${escapeHtml(m.label)}</span>
              <span class="daily-cal-month-count mono muted">${solvedInMonth}/${availableInMonth}</span>
            </div>
            <div class="daily-cal-grid">${blanks}${daysHtml}</div>
          </div>
        `;
      })
      .join('');

    const hasMore = earliestShown > this.archiveMinDate;
    const loadMoreHtml = hasMore
      ? `<button type="button" class="btn btn-sm daily-cal-load-more" id="btn-daily-load-more-months">Load Earlier Months</button>`
      : '';

    return `${loadMoreHtml}${monthsHtml}`;
  }

  private buildCalendarStreakText(): string {
    const days = this.overview?.streaks?.boardStreak ?? 0;
    return `Daily Board Streak: ${days} ${days === 1 ? 'day' : 'days'}`;
  }

  private buildCalendarCardHtml(): string {
    const selected = this.getResolvedSelectedDate();
    const onToday = selected === this.todayUtc;
    const weekdaysHtml = WEEKDAY_LABELS.map(
      (label) => `<span class="daily-cal-weekday mono muted">${label}</span>`,
    ).join('');
    this.lastCalendarSig = this.getCalendarSignature();

    return `
      <section class="play-card daily-calendar-card" aria-label="Daily archive calendar">
        <div class="daily-calendar-head">
          <div class="daily-calendar-head-left">
            <h2 class="play-card-title">Archive Calendar</h2>
            <span class="play-card-meta mono">UTC</span>
          </div>
          <button type="button" class="btn btn-sm" id="btn-daily-jump-today"${onToday ? ' hidden disabled' : ''}>Today</button>
        </div>
        <div class="daily-cal-weekdays" aria-hidden="true">${weekdaysHtml}</div>
        <div class="daily-calendar-scroll" id="daily-calendar-scroll">${this.buildCalendarScrollHtml()}</div>
        <div class="daily-calendar-footer">
          <span class="daily-cal-streak mono" id="daily-cal-streak">${ICON_STREAK_FLAME}<span>${escapeHtml(this.buildCalendarStreakText())}</span></span>
          <div class="daily-cal-legend muted mono" aria-hidden="true">
            <span class="daily-cal-legend-item"><span class="daily-cal-legend-swatch is-solved"></span>Solved</span>
            <span class="daily-cal-legend-item"><span class="daily-cal-legend-swatch is-dnf"></span>DNF</span>
            <span class="daily-cal-legend-item"><span class="daily-cal-legend-swatch is-today"></span>Today</span>
          </div>
        </div>
      </section>
    `;
  }

  private loadEarlierMonths(scrollEl: HTMLElement): void {
    const prevScrollHeight = scrollEl.scrollHeight;
    const prevScrollTop = scrollEl.scrollTop;
    this.calendarMonthsShown += 6;
    scrollEl.innerHTML = this.buildCalendarScrollHtml();
    this.lastCalendarSig = this.getCalendarSignature();
    scrollEl.scrollTop = prevScrollTop + Math.max(0, scrollEl.scrollHeight - prevScrollHeight);
    this.bindCalendarScrollButtons(scrollEl);
  }

  private bindCalendarSlot(container: Element): void {
    container.querySelector('#btn-daily-jump-today')?.addEventListener('click', () => {
      this.selectDate(this.todayUtc);
      this.scrollCalendarToBottom(this.boundRoot ?? container, true);
    });
    const scrollEl = container.querySelector('#daily-calendar-scroll') as HTMLElement | null;
    if (scrollEl) {
      scrollEl.addEventListener?.(
        'scroll',
        () => {
          this.syncCalendarSelectionDom(this.boundRoot ?? (container as HTMLElement));
        },
        { passive: true },
      );
      this.bindCalendarScrollButtons(scrollEl);
      return;
    }
    this.bindCalendarScrollButtons(container);
  }

  private bindCalendarScrollButtons(scrollEl: Element): void {
    scrollEl.querySelectorAll?.<HTMLElement>('[data-daily-date]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = btn.dataset?.dailyDate;
        if (d) this.selectDate(d);
      });
    });
    scrollEl.querySelector('#btn-daily-load-more-months')?.addEventListener('click', () => {
      if (scrollEl.id === 'daily-calendar-scroll') {
        this.loadEarlierMonths(scrollEl as HTMLElement);
      } else {
        this.onRerender();
      }
    });
  }

  private buildOverviewLbRowsHtml(): string {
    const ov = this.overview;
    if (!ov || ov.leaderboard.length === 0) {
      const emptyMsg =
        ov && ov.date !== this.todayUtc
          ? 'No public solves yet for this day. Be the first!'
          : 'No public solves yet today. Be the first!';
      return `<tr><td colspan="5" class="muted tab-empty-cell">${this.loading ? 'Loading leaderboard...' : emptyMsg}</td></tr>`;
    }
    return ov.leaderboard
      .map(
        (entry) => `
          <tr>
            <td class="mono muted">#${entry.rank}</td>
            <td><button type="button" class="player-link" data-profile-username="${escapeHtml(entry.username)}">${escapeHtml(entry.username)}</button></td>
            <td class="mono"><strong>${formatTimeMs(entry.timeMs, 2)}</strong></td>
            <td class="mono muted">${entry.clicks}</td>
            <td style="text-align:right">
              ${
                entry.replayId
                  ? `<button type="button" class="btn btn-sm" data-daily-replay-id="${escapeHtml(entry.replayId)}" data-daily-replay-user="${escapeHtml(entry.userId)}">Replay</button>`
                  : `<span class="muted mono" style="font-size:11px">Private</span>`
              }
            </td>
          </tr>
        `,
      )
      .join('');
  }

  private bindOverviewActionSlot(container: Element): void {
    container.querySelector('#btn-daily-signin')?.addEventListener('click', () => this.onOpenAuth('login'));
    container.querySelector('#btn-daily-guest')?.addEventListener('click', () => {
      void this.client
        .loginAsGuest()
        .then(() => this.loadOverview(this.selectedDate ?? undefined))
        .catch((err) => this.onNetworkError?.(err));
    });
    container.querySelector('#btn-daily-play')?.addEventListener('click', () => {
      void this.startPlay(this.selectedDate ?? undefined);
    });
    container.querySelector('#btn-daily-practice')?.addEventListener('click', () => {
      void this.startPlay(this.selectedDate ?? undefined);
    });
    container.querySelector('#btn-daily-share')?.addEventListener('click', () => {
      const attempt = this.overview?.myAttempt;
      if (attempt) void this.shareDailyReplay(attempt.date, attempt.replayId);
    });
    container.querySelector('#btn-daily-toggle-vis')?.addEventListener('click', () => {
      const attempt = this.overview?.myAttempt;
      if (attempt) void this.setPlayVisibility(attempt.date, attempt.replayId, !attempt.isReplayPublic);
    });
    container.querySelector('#btn-daily-watch-replay')?.addEventListener('click', () => {
      const attempt = this.overview?.myAttempt;
      if (attempt) this.onOpenReplay(attempt.replayId, attempt.userId);
    });
  }

  private bindOverviewLeaderboardSlot(container: Element): void {
    container.querySelectorAll?.<HTMLElement>('[data-profile-username]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile(username);
      });
    });
    container.querySelectorAll?.<HTMLElement>('[data-daily-replay-id]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const replayId = btn.dataset.dailyReplayId;
        const uid = btn.dataset.dailyReplayUser;
        if (replayId) this.onOpenReplay(replayId, uid);
      });
    });
  }

  patchOverview(root: HTMLElement, snap: ClientSnapshot): void {
    this.boundRoot = root;
    const ov = this.overview;
    const datePill = root.querySelector('#daily-date-pill') as HTMLElement | null;
    if (datePill) {
      if (ov) {
        datePill.textContent = `${ov.date} UTC`;
        datePill.hidden = false;
      } else {
        datePill.hidden = true;
      }
    }
    const errSlot = root.querySelector('#daily-error-slot');
    if (errSlot) {
      errSlot.innerHTML = this.error
        ? `<div class="toast-error" style="margin:0">${escapeHtml(this.error)}</div>`
        : '';
    }
    const statusSlot = root.querySelector('#daily-status-slot');
    if (statusSlot) {
      statusSlot.innerHTML = this.buildOverviewActionCardHtml(snap);
      this.bindOverviewActionSlot(statusSlot);
    }
    const streaksSlot = root.querySelector('#daily-streaks-slot');
    if (streaksSlot) {
      streaksSlot.innerHTML = this.buildOverviewStreaksHtml();
    }
    const calScroll = root.querySelector('#daily-calendar-scroll') as HTMLElement | null;
    if (calScroll) {
      const nextSig = this.getCalendarSignature();
      if (nextSig !== this.lastCalendarSig) {
        const prevScrollHeight = calScroll.scrollHeight;
        const prevScrollTop = calScroll.scrollTop;
        const wasNearBottom =
          prevScrollHeight <= 0 ||
          prevScrollHeight - (calScroll.clientHeight || 0) - prevScrollTop <= 24;
        const prevBottomOffset = prevScrollHeight - prevScrollTop;
        calScroll.innerHTML = this.buildCalendarScrollHtml();
        this.lastCalendarSig = nextSig;
        if (wasNearBottom) {
          calScroll.scrollTop = calScroll.scrollHeight;
        } else {
          calScroll.scrollTop = Math.max(0, calScroll.scrollHeight - prevBottomOffset);
        }
        this.bindCalendarScrollButtons(calScroll);
      }
      this.syncCalendarSelectionDom(root);
    }
    const calStreakEl = root.querySelector('#daily-cal-streak');
    if (calStreakEl) {
      const textSpan = calStreakEl.querySelector?.('span');
      if (textSpan) textSpan.textContent = this.buildCalendarStreakText();
    }
    const lbCount = root.querySelector('#daily-lb-count');
    if (lbCount) {
      lbCount.textContent = ov ? `${ov.leaderboard.length} public` : '—';
    }
    const tbody = root.querySelector('#daily-leaderboard-tbody');
    if (tbody) {
      tbody.innerHTML = this.buildOverviewLbRowsHtml();
      this.bindOverviewLeaderboardSlot(tbody);
    }
    const refreshBtn = root.querySelector('#btn-daily-refresh') as HTMLButtonElement | null;
    if (refreshBtn) {
      refreshBtn.disabled = Boolean(this.isOffline?.());
    }
    this.ensureCountdownTicker(root);
  }

  private renderOverview(snap: ClientSnapshot): string {
    const ov = this.overview;
    const countdown = ov ? formatUtcCountdown(ov.nextResetAtMs, this.client.getServerNowMs()) : '--:--:--';
    const actionCardHtml = this.buildOverviewActionCardHtml(snap);
    const streaksHtml = this.buildOverviewStreaksHtml();
    const calendarHtml = this.buildCalendarCardHtml();
    const lbRows = this.buildOverviewLbRowsHtml();

    return `
      <div class="daily-page stack" id="daily-overview-root">
        <div class="play-card daily-header-card">
          <button type="button" class="btn btn-sm" id="btn-daily-back">← Back</button>
          <h1 class="daily-title">Daily Challenge</h1>
          <span class="pill mono daily-date-pill" id="daily-date-pill"${ov ? '' : ' hidden'}>${ov ? `${escapeHtml(ov.date)} UTC` : ''}</span>
          <span class="muted mono daily-countdown" id="daily-reset-countdown" title="Time until UTC reset">${countdown}</span>
          <div class="spacer"></div>
          <button type="button" class="btn btn-sm" id="btn-daily-refresh"${this.isOffline?.() ? ' disabled' : ''}>Refresh</button>
        </div>

        <div id="daily-error-slot">${this.error ? `<div class="toast-error" style="margin:0">${escapeHtml(this.error)}</div>` : ''}</div>

        <div class="daily-main-grid">
          <div class="daily-main-left stack">
            <div id="daily-status-slot">${actionCardHtml}</div>
            <div id="daily-streaks-slot">${streaksHtml}</div>
          </div>
          <div id="daily-calendar-slot">${calendarHtml}</div>
        </div>

        <section class="play-card tab-table-card" aria-label="Daily leaderboard">
          <div class="play-card-head" style="padding:14px 16px 0">
            <h2 class="play-card-title">Daily Leaderboard</h2>
            <span class="play-card-meta mono" id="daily-lb-count">${ov ? `${ov.leaderboard.length} public` : '—'}</span>
          </div>
          <div class="table-scroll">
            <table class="table calm-table">
              <thead>
                <tr><th>Rank</th><th>Player</th><th>Time</th><th>Clicks</th><th style="text-align:right">Replay</th></tr>
              </thead>
              <tbody id="daily-leaderboard-tbody">${lbRows}</tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  private renderPlay(): string {
    if (!this.session || !this.activeStart) return this.renderOverview(this.client.getSnapshot());
    const s = this.session.getSnapshot();
    const isFinished = this.session.isFinished();
    const isCleanTheme = (this.getUiTheme?.() ?? 'classic') === 'clean';
    const isPractice = this.activeStart.isPractice;
    const isArchive = this.activeStart.date !== this.todayUtc;
    const pillLabel = `${isPractice ? 'Retry' : 'Daily'}${isArchive ? ` · ${this.activeStart.date}` : ''}`;

    return `
      <div class="clean-play-header" id="daily-clean-header">
        <div class="clean-header-left">
          <button type="button" class="clean-icon-btn" id="btn-daily-clean-back" aria-label="Back to Daily" title="Back to Daily">${CLEAN_ICON_BACK}</button>
          ${
            isPractice
              ? `<button type="button" class="clean-icon-btn" id="btn-daily-clean-restart" aria-label="Restart retry board" title="Restart">${CLEAN_ICON_RESTART}</button>`
              : ''
          }
        </div>
        <div class="clean-header-center">
          <span class="pill mono daily-mode-pill">${escapeHtml(pillLabel)}</span>
          <span class="clean-stat mono" aria-label="Mines remaining">${CLEAN_ICON_MINE_SM}<span id="daily-clean-mines">${s.remainingMinesEstimate}</span></span>
          <span class="clean-stat mono clean-timer${s.status === 'LOST_MINE' ? ' is-danger' : ''}" id="daily-clean-elapsed">${formatTimeMs(s.elapsedMs, 2)}</span>
        </div>
        <div class="clean-header-right">
          <button type="button" class="clean-icon-btn${isCleanTheme ? ' is-active' : ''}" id="btn-daily-clean-theme" aria-pressed="${isCleanTheme ? 'true' : 'false'}" aria-label="Toggle board style">${CLEAN_ICON_THEME}</button>
          <button type="button" class="clean-icon-btn" id="btn-daily-clean-settings" aria-label="Open settings" title="Settings">${CLEAN_ICON_SETTINGS}</button>
        </div>
      </div>

      <div class="solo-play-layout" id="daily-play-root">
        ${
          this.confirmingForfeit
            ? `
              <div class="card daily-forfeit-banner">
                <span>Leaving now forfeits this ranked Daily attempt as DNF. You can still retry unranked afterwards.</span>
                <div class="row" style="gap:6px">
                  <button type="button" class="btn btn-sm" id="btn-daily-cancel-forfeit">Keep Playing</button>
                  <button type="button" class="btn btn-danger btn-sm" id="btn-daily-confirm-forfeit">Forfeit Attempt</button>
                </div>
              </div>
            `
            : ''
        }
        <div class="board-stage-frame">
          <div class="board-viewport${s.status === 'PLAYING' ? ' is-live' : ''}" id="daily-board-viewport">
            <canvas id="daily-board-canvas"></canvas>
          </div>
        </div>

        <div class="board-controls-bar${isFinished ? ' is-hidden-postgame' : ''}"${isFinished ? ' hidden' : ''}>
          <div class="mode-switch" role="group" aria-label="Board input mode">
            <button type="button" class="mode-switch-btn${this.inputMode === 'reveal' ? ' is-active' : ''}" id="daily-btn-mode-reveal" aria-pressed="${this.inputMode === 'reveal' ? 'true' : 'false'}">${MODE_ICON_MINE}<span class="mode-switch-label">Reveal</span></button>
            <button type="button" class="mode-switch-btn mode-flag${this.inputMode === 'flag' ? ' is-active' : ''}" id="daily-btn-mode-flag" aria-pressed="${this.inputMode === 'flag' ? 'true' : 'false'}">${MODE_ICON_FLAG}<span class="mode-switch-label"><span class="flag-glyph" aria-hidden="true">⚑</span> Flag</span></button>
          </div>
          <span class="board-mode-hint mono" id="daily-board-mode-hint">${this.inputMode === 'flag' ? 'Tap: Flag · Hold: Reveal' : 'Tap: Reveal · Hold: Flag'}</span>
          <div class="spacer"></div>
          <div class="zoom-controls${this.boardZoom > BOARD_MIN_ZOOM + 0.001 ? ' is-zoomed' : ''}" role="group" aria-label="Board zoom">
            <button type="button" class="btn btn-sm zoom-btn" id="daily-btn-zoom-out" aria-label="Zoom out"${this.boardZoom <= BOARD_MIN_ZOOM ? ' disabled' : ''}>−</button>
            <button type="button" class="btn btn-sm zoom-readout mono${this.boardZoom > BOARD_MIN_ZOOM + 0.001 ? ' is-zoomed' : ''}" id="daily-btn-zoom-reset" title="Reset zoom">${Math.round(this.boardZoom * 100)}%</button>
            <button type="button" class="btn btn-sm zoom-btn" id="daily-btn-zoom-in" aria-label="Zoom in"${this.boardZoom >= BOARD_MAX_ZOOM ? ' disabled' : ''}>+</button>
          </div>
        </div>

        <div id="daily-result-slot"></div>
      </div>
    `;
  }

  render(snap: ClientSnapshot): string {
    return this.subView === 'play' ? this.renderPlay() : this.renderOverview(snap);
  }

  bind(root: HTMLElement): void {
    this.boundRoot = root;
    if (this.subView === 'overview') {
      this.ensureCountdownTicker(root);
      root.querySelector('#btn-daily-back')?.addEventListener('click', () => this.onBackToLobby());
      root.querySelector('#btn-daily-refresh')?.addEventListener('click', () => {
        void this.loadOverview(this.selectedDate ?? undefined);
      });
      this.bindOverviewActionSlot(root.querySelector('#daily-status-slot') ?? root);
      this.bindCalendarSlot(root.querySelector('#daily-calendar-slot') ?? root);
      this.scrollCalendarToBottom(root, false);
      this.syncCalendarSelectionDom(root);
      this.bindOverviewLeaderboardSlot(root.querySelector('#daily-leaderboard-tbody') ?? root);
      return;
    }

    this.clearTimers();
    root.querySelector('#btn-daily-clean-back')?.addEventListener('click', () => {
      if (
        this.activeStart &&
        !this.activeStart.isPractice &&
        this.session &&
        !this.session.isFinished() &&
        this.session.hasUserMoves()
      ) {
        this.confirmingForfeit = true;
        this.onRerender();
        return;
      }
      this.openOverview(true);
    });
    root.querySelector('#btn-daily-cancel-forfeit')?.addEventListener('click', () => {
      this.confirmingForfeit = false;
      this.onRerender();
    });
    root.querySelector('#btn-daily-confirm-forfeit')?.addEventListener('click', () => {
      this.confirmingForfeit = false;
      void this.submitCurrentRun(true);
    });
    root.querySelector('#btn-daily-clean-restart')?.addEventListener('click', () => {
      if (this.activeStart?.isPractice) {
        void this.startPlay(this.activeStart.date);
      }
    });
    root.querySelector('#btn-daily-clean-theme')?.addEventListener('click', () => {
      this.onToggleUiTheme?.();
    });
    root.querySelector('#btn-daily-clean-settings')?.addEventListener('click', () => {
      this.onOpenSettings?.();
    });

    const syncModeUi = () => {
      const revealBtn = root.querySelector('#daily-btn-mode-reveal');
      const flagBtn = root.querySelector('#daily-btn-mode-flag');
      revealBtn?.classList.toggle('is-active', this.inputMode === 'reveal');
      revealBtn?.setAttribute('aria-pressed', this.inputMode === 'reveal' ? 'true' : 'false');
      flagBtn?.classList.toggle('is-active', this.inputMode === 'flag');
      flagBtn?.setAttribute('aria-pressed', this.inputMode === 'flag' ? 'true' : 'false');
      const hint = root.querySelector('#daily-board-mode-hint');
      if (hint) {
        hint.textContent = this.inputMode === 'flag' ? 'Tap: Flag · Hold: Reveal' : 'Tap: Reveal · Hold: Flag';
      }
    };
    root.querySelector('#daily-btn-mode-reveal')?.addEventListener('click', () => {
      this.inputMode = 'reveal';
      saveInputMode('reveal');
      syncModeUi();
    });
    root.querySelector('#daily-btn-mode-flag')?.addEventListener('click', () => {
      this.inputMode = 'flag';
      saveInputMode('flag');
      syncModeUi();
    });
    root.querySelector('#daily-btn-zoom-in')?.addEventListener('click', () => {
      this.renderer?.setZoom(this.boardZoom * 1.25);
    });
    root.querySelector('#daily-btn-zoom-out')?.addEventListener('click', () => {
      this.renderer?.setZoom(this.boardZoom / 1.25);
    });
    root.querySelector('#daily-btn-zoom-reset')?.addEventListener('click', () => {
      this.renderer?.setZoom(1, { center: true });
    });

    this.paintFrame(root);
    if (this.pendingInitialFocus && this.activeStart?.focusRegion && !this.session?.isFinished()) {
      this.pendingInitialFocus = false;
      this.renderer?.focusCellRegion(this.activeStart.focusRegion);
      this.syncZoomControls(root);
    }
    this.syncBoardControlsVisibility(root);
    if (this.session?.isFinished()) {
      this.handleRunFinished(root);
    } else {
      this.patchResultSlot(root);
    }
    this.startLoop(root);
  }
}
