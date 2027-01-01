import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { formatOfflineAwareError, isLikelyNetworkError } from '../offline/networkStatus';
import type { PrimaryTab } from './brandNav';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, modeLabel } from './format';

const ICON_HOME =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5"/></svg>';

const ICON_PLAY =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>';

const ICON_DAILY =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/></svg>';

const ICON_LEADERBOARD =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>';

const ICON_HISTORY =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

const ICON_SOCIAL =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';

const ICON_TOURNAMENTS =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>';

const ICON_SOLO =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';

const ICON_CHEVRON =
  '<svg class="mobile-more-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';

const ICON_CLOSE =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

const ICON_MORE =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/></svg>';

const ICON_FEEDBACK =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

const ICON_SETTINGS =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

const ICON_USER =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>';

const ICON_DEBUG =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/></svg>';

const ICON_RETRY =
  '<svg class="topbar-retry-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';

export const ICON_STREAK_FLAME =
  '<svg class="streak-flame-icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.5 2c.3 3.2-1.8 5.2-3.2 7.1C7.8 11 7 12.6 7 14.5a5 5 0 0 0 10 0c0-2.6-1.5-4.7-2.4-6.1-.3 1.4-1.2 2.4-2.1 2.7.5-2.7.9-5.8 0-9.1z"/></svg>';

export const LOGIN_STREAK_TOOLTIP =
  'Daily Login Streak: play any Daily board, 1v1 match, or Solo session each UTC day to keep it alive.';

/**
 * Placeholder handler for the Social navigation icon (not implemented yet).
 * Intentionally does nothing and returns null.
 */
export function handleSocialPlaceholderClick(): null {
  return null;
}

export const DESKTOP_SIDEBAR_COLLAPSED_PX = 64;
export const DESKTOP_SIDEBAR_HOVER_TRIGGER_PX = DESKTOP_SIDEBAR_COLLAPSED_PX * 2;
export const DESKTOP_SIDEBAR_EXPANDED_PX = 212;

export function computeDesktopSidebarExpanded(
  clientX: number,
  currentlyExpanded: boolean,
): boolean {
  if (!Number.isFinite(clientX) || clientX < 0) return false;
  return currentlyExpanded
    ? clientX <= DESKTOP_SIDEBAR_EXPANDED_PX
    : clientX <= DESKTOP_SIDEBAR_HOVER_TRIGGER_PX;
}

export function formatQueueParts(elapsedMs: number): {
  readonly mins: string;
  readonly secs: string;
  readonly clock: string;
} {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return { mins, secs, clock: `${mins}:${secs}` };
}

function formatOnlineAriaLabel(count: number | null): string {
  if (count === null) return '';
  return count === 1 ? '1 player online' : `${count} players online`;
}

function formatAvatarInitial(username: string | undefined): string {
  if (!username) return 'M';
  const ch = username.trim().charAt(0);
  return ch ? ch.toUpperCase() : 'M';
}

function formatQueueLabel(snap: ClientSnapshot): string {
  if (!snap.queueMode) return '';
  const tier = snap.queueRanked === false ? 'Unranked' : 'Ranked';
  return `${tier} ${modeLabel(snap.queueMode)}`;
}

export class AuthBarController {
  private modalMode: 'login' | 'register' | null = null;
  private modalError = '';
  private modalBusy = false;
  private moreMenuOpen = false;
  private lastOnlineCount: number | null = null;
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private sidebarHoverExpanded = false;
  private sidebarHoverCleanup: (() => void) | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onHome: () => void,
    private readonly onRerender: () => void,
    private readonly _isAnimationsEnabled: () => boolean,
    private readonly _onToggleAnimations: () => void,
    private readonly _onLogout?: () => void,
    private readonly onOpenProfile?: () => void,
    private readonly isViewingOwnProfile?: () => boolean,
    private readonly onOpenSettings?: () => void,
    private readonly isViewingSettings?: () => boolean,
    private readonly onOpenFeedback?: () => void,
    private readonly getActiveTab?: () => PrimaryTab | null,
    private readonly onSelectTab?: (tab: PrimaryTab) => void,
    private readonly onModalOpen?: () => void,
    private readonly onModalClose?: () => void,
    private readonly isDebugModeEnabled?: () => boolean,
    private readonly isViewingDebugLab?: () => boolean,
    private readonly onOpenDebugLab?: () => void,
    private readonly isOffline?: () => boolean,
    private readonly isReconnecting?: () => boolean,
    private readonly onReconnect?: () => void,
    private readonly isOfflineLeaving?: () => boolean,
    private readonly onNetworkError?: (err: unknown) => void,
    private readonly isViewingDaily?: () => boolean,
    private readonly onOpenDaily?: () => void,
    private readonly getLoginStreak?: () => number | null,
    private readonly shouldShowMobilePlayCta?: () => boolean,
    private readonly onMobilePlayCta?: () => void,
    private readonly isViewingTournament?: () => boolean,
    private readonly onOpenTournament?: () => void,
    private readonly onOpenSolo?: () => void,
  ) {}

  private getQueueElapsedMs(snap: ClientSnapshot): number {
    if (!snap.queueMode || !snap.queueJoinedAtMs) return 0;
    const nowMs =
      typeof this.client.getServerNowMs === 'function' ? this.client.getServerNowMs() : Date.now();
    return Math.max(0, nowMs - snap.queueJoinedAtMs);
  }

  syncQueueTicker(
    topbarRoot: HTMLElement,
    bottomNavRoot: HTMLElement,
    snap: ClientSnapshot,
  ): void {
    const updateLabels = (cur: ClientSnapshot) => {
      const parts = formatQueueParts(this.getQueueElapsedMs(cur));
      const minEl = topbarRoot.querySelector('#sidebar-queue-min');
      if (minEl) minEl.textContent = parts.mins;
      const secEl = topbarRoot.querySelector('#sidebar-queue-sec');
      if (secEl) secEl.textContent = parts.secs;
      const mobileEl = bottomNavRoot.querySelector('#mobile-queue-elapsed');
      if (mobileEl) mobileEl.textContent = parts.clock;
    };

    if (snap.queueMode !== null && !this.isOffline?.()) {
      updateLabels(snap);
      if (!this.queueTimer) {
        this.queueTimer = setInterval(() => {
          const cur =
            typeof this.client.getSnapshot === 'function' ? this.client.getSnapshot() : snap;
          if (!cur.queueMode || this.isOffline?.()) {
            this.stopQueueTicker();
            return;
          }
          updateLabels(cur);
        }, 250);
      }
    } else {
      this.stopQueueTicker();
    }
  }

  private stopQueueTicker(): void {
    if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
  }

  private stopSidebarHoverListeners(): void {
    if (this.sidebarHoverCleanup) {
      this.sidebarHoverCleanup();
      this.sidebarHoverCleanup = null;
    }
  }

  destroy(): void {
    this.stopQueueTicker();
    this.stopSidebarHoverListeners();
  }

  openModal(mode: 'login' | 'register'): void {
    const wasOpen = this.modalMode !== null;
    this.moreMenuOpen = false;
    this.modalMode = mode;
    this.modalError = '';
    if (!wasOpen) {
      this.onModalOpen?.();
    }
    this.onRerender();
  }

  closeModal(fromHistory = false): void {
    if (this.modalMode === null) return;
    this.modalMode = null;
    this.modalError = '';
    if (!fromHistory) {
      this.onModalClose?.();
    }
    this.onRerender();
  }

  isModalOpen(): boolean {
    return this.modalMode !== null;
  }

  isMoreMenuOpen(): boolean {
    return this.moreMenuOpen;
  }

  closeMoreMenu(): void {
    if (!this.moreMenuOpen) return;
    this.moreMenuOpen = false;
    this.onRerender();
  }

  getRenderKey(snap: ClientSnapshot): string {
    const streak = this.getLoginStreak?.();
    return [
      snap.user?.userId ?? '',
      snap.user?.username ?? '',
      snap.user?.isGuest ? '1' : '0',
      this.modalMode !== null || this.isOfflineLeaving?.() ? '' : snap.connectionStatus,
      snap.queueMode ?? '',
      snap.queueRanked === false ? '0' : '1',
      this.isDebugModeEnabled?.() ? '1' : '0',
      this.isOffline?.() ? '1' : '0',
      this.isOfflineLeaving?.() ? '1' : '0',
      this.isReconnecting?.() ? '1' : '0',
      streak === null || streak === undefined ? '' : String(streak),
      this.modalMode ?? '',
      this.modalError,
      this.modalBusy ? '1' : '0',
    ].join('|');
  }

  patchActiveState(root: HTMLElement): void {
    const activeTab = this.getActiveTab?.() ?? null;
    const dailyActive = Boolean(this.isViewingDaily?.());
    const tournamentActive = Boolean(this.isViewingTournament?.());
    const profileActive = Boolean(this.isViewingOwnProfile?.());
    const settingsActive = Boolean(this.isViewingSettings?.());
    const debugLabActive = Boolean(this.isViewingDebugLab?.());

    const setCurrent = (el: Element | null, active: boolean) => {
      if (!el) return;
      el.classList?.toggle('is-active', active);
      if (active) el.setAttribute?.('aria-current', 'page');
      else el.removeAttribute?.('aria-current');
    };

    const setPressed = (el: Element | null, active: boolean) => {
      if (!el) return;
      el.classList?.toggle('is-active', active);
      el.setAttribute?.('aria-pressed', active ? 'true' : 'false');
    };

    root.querySelectorAll?.<HTMLElement>('.sidebar-nav [data-nav-tab]')?.forEach((btn) => {
      setCurrent(btn, btn.dataset?.navTab === activeTab);
    });
    const playRow = root.querySelector('.sidebar-play-row');
    if (playRow) {
      playRow.classList?.toggle('is-active', activeTab === 'play');
    }
    root.querySelectorAll?.<HTMLElement>('[data-nav-action="daily"]')?.forEach((btn) => {
      setCurrent(btn, dailyActive);
    });
    root.querySelectorAll?.<HTMLElement>('[data-nav-action="tournaments"]')?.forEach((btn) => {
      setCurrent(btn, tournamentActive);
    });
    setPressed(root.querySelector('#btn-open-debug-lab'), debugLabActive);
    setPressed(root.querySelector('#btn-open-settings'), settingsActive);
    root.querySelector('#btn-open-profile')?.classList?.toggle('is-active', profileActive);
    root.querySelector('#btn-mobile-profile')?.classList?.toggle('is-active', profileActive);
  }

  getBottomNavKey(): string {
    const snap = typeof this.client.getSnapshot === 'function' ? this.client.getSnapshot() : null;
    return [
      this.getActiveTab?.() ?? '',
      snap?.queueMode ?? '',
      snap?.queueRanked === false ? '0' : '1',
      this.isViewingDaily?.() ? '1' : '0',
      this.isViewingTournament?.() ? '1' : '0',
      this.isViewingSettings?.() ? '1' : '0',
      this.isViewingOwnProfile?.() ? '1' : '0',
      this.isDebugModeEnabled?.() ? '1' : '0',
      this.isViewingDebugLab?.() ? '1' : '0',
      this.shouldShowMobilePlayCta?.() ? '1' : '0',
      this.moreMenuOpen ? '1' : '0',
      this.isOffline?.() ? '1' : '0',
    ].join('|');
  }

  patchOnlineCount(root: HTMLElement, snap: ClientSnapshot): void {
    const prev = this.lastOnlineCount;
    this.lastOnlineCount = snap.onlineCount;
    const indicator = root.querySelector('#online-players-indicator') as HTMLElement | null;
    if (!indicator) return;
    const countEl = root.querySelector('#online-players-count') as HTMLElement | null;
    const offline = Boolean(this.isOffline?.());
    indicator.classList?.toggle(
      'is-queued-pulse',
      !offline && snap.queueMode !== null && this._isAnimationsEnabled(),
    );
    if (offline || snap.onlineCount === null) {
      indicator.hidden = true;
      indicator.setAttribute('aria-label', '');
      indicator.setAttribute('title', '');
      if (countEl) countEl.textContent = '';
      return;
    }
    const label = formatOnlineAriaLabel(snap.onlineCount);
    indicator.hidden = false;
    indicator.setAttribute('aria-label', label);
    indicator.setAttribute('title', label);
    if (countEl) {
      countEl.textContent = String(snap.onlineCount);
      if (
        prev !== null &&
        snap.onlineCount !== prev &&
        snap.queueMode !== null &&
        this._isAnimationsEnabled() &&
        countEl.classList
      ) {
        countEl.classList.remove('queue-count-up', 'queue-count-down');
        triggerAnimClass(
          countEl,
          snap.onlineCount > prev ? 'queue-count-up' : 'queue-count-down',
          true,
        );
      }
    }
  }

  renderBottomNav(): string {
    const snap = typeof this.client.getSnapshot === 'function' ? this.client.getSnapshot() : null;
    const offline = Boolean(this.isOffline?.());
    const activeTab = this.getActiveTab?.() ?? null;
    const dailyActive = Boolean(this.isViewingDaily?.());
    const tournamentActive = Boolean(this.isViewingTournament?.());
    const showPlayCta = Boolean(this.shouldShowMobilePlayCta?.()) && !this.moreMenuOpen;
    const debugModeOn = Boolean(this.isDebugModeEnabled?.());
    const settingsActive = Boolean(this.isViewingSettings?.());
    const profileActive = Boolean(this.isViewingOwnProfile?.());
    const debugLabActive = Boolean(this.isViewingDebugLab?.());
    const moreActive =
      this.moreMenuOpen || tournamentActive || settingsActive || profileActive || debugLabActive;
    const isQueued = Boolean(snap && snap.queueMode !== null && !offline);

    let ctaHtml = '';
    if (showPlayCta) {
      if (isQueued && snap) {
        const parts = formatQueueParts(this.getQueueElapsedMs(snap));
        const qLabel = formatQueueLabel(snap);
        ctaHtml = `<div class="mobile-play-cta-dock is-queued">
          <div class="mobile-queue-bar" role="status" aria-live="polite">
            <button type="button" class="mobile-queue-main" id="btn-mobile-play-cta" aria-label="Searching ${escapeHtml(qLabel)} — open Play tab">
              <span class="queue-dock-dot" aria-hidden="true"></span>
              <span class="mobile-queue-mode" id="mobile-queue-mode">${escapeHtml(qLabel)}</span>
              <span class="mobile-queue-elapsed mono" id="mobile-queue-elapsed">${parts.clock}</span>
            </button>
            <button type="button" class="mobile-queue-cancel" id="btn-mobile-queue-cancel" aria-label="Cancel matchmaking queue">Cancel</button>
            <div class="queue-scan-track" aria-hidden="true">
              <div class="queue-scan-bar"></div>
            </div>
          </div>
        </div>`;
      } else {
        ctaHtml = `<div class="mobile-play-cta-dock">
          <button type="button" class="btn btn-primary mobile-play-cta-btn" id="btn-mobile-play-cta">Play</button>
        </div>`;
      }
    }

    const avatarInitial = formatAvatarInitial(snap?.user?.username);
    const renderMoreRow = (opts: {
      id: string;
      icon: string;
      title: string;
      subtitle: string;
      active?: boolean;
      disabled?: boolean;
    }): string => `
      <button type="button" class="mobile-more-item${opts.active ? ' is-active' : ''}" id="${opts.id}" role="menuitem"${opts.disabled ? ' disabled' : ''}>
        <span class="mobile-more-item-icon" aria-hidden="true">${opts.icon}</span>
        <span class="mobile-more-item-copy">
          <span class="mobile-more-item-title">${escapeHtml(opts.title)}</span>
          <span class="mobile-more-item-sub">${escapeHtml(opts.subtitle)}</span>
        </span>
        ${ICON_CHEVRON}
      </button>
    `;

    const accountCardHtml = snap?.user
      ? `<button type="button" class="mobile-more-item mobile-more-account-card${profileActive ? ' is-active' : ''}" id="btn-more-profile" role="menuitem">
          <span class="mobile-more-avatar${snap.user.isGuest ? ' is-guest' : ''}" aria-hidden="true">${snap.user.isGuest ? ICON_USER : escapeHtml(avatarInitial)}</span>
          <span class="mobile-more-item-copy">
            <span class="mobile-more-item-title">${snap.user.isGuest ? 'Guest Profile' : escapeHtml(snap.user.username)}</span>
            <span class="mobile-more-item-sub">${
              snap.user.isGuest
                ? 'Tap to view profile or sign up'
                : `${snap.user.noGuessElo ?? 1200} NG · ${snap.user.classicElo ?? 1200} Classic`
            }</span>
          </span>
          ${ICON_CHEVRON}
        </button>`
      : `<button type="button" class="mobile-more-item mobile-more-account-card" id="btn-more-login" role="menuitem"${offline ? ' disabled' : ''}>
          <span class="mobile-more-avatar is-guest" aria-hidden="true">${ICON_USER}</span>
          <span class="mobile-more-item-copy">
            <span class="mobile-more-item-title">Sign In</span>
            <span class="mobile-more-item-sub">${offline ? 'Connect to sign in' : 'Track Elo, streaks & replays'}</span>
          </span>
          ${ICON_CHEVRON}
        </button>`;

    const moreSheetHtml = this.moreMenuOpen
      ? `<div class="mobile-more-backdrop" id="mobile-more-backdrop"></div>
        <div class="mobile-more-sheet" id="mobile-more-sheet" role="menu" aria-label="More options">
          <div class="mobile-more-header">
            <div class="mobile-more-header-title">More</div>
            <button type="button" class="mobile-more-close-btn" id="btn-more-close" aria-label="Close menu">${ICON_CLOSE}</button>
          </div>
          <div class="mobile-more-body">
            <div class="mobile-more-section">
              <div class="mobile-more-group">
                ${accountCardHtml}
              </div>
            </div>

            <div class="mobile-more-section">
              <div class="mobile-more-section-title">Play &amp; Compete</div>
              <div class="mobile-more-group">
                ${
                  this.onOpenTournament
                    ? renderMoreRow({
                        id: 'btn-more-tournaments',
                        icon: ICON_TOURNAMENTS,
                        title: 'Tournaments',
                        subtitle: 'Brackets & live events',
                        active: tournamentActive,
                      })
                    : ''
                }
                ${
                  this.onOpenSolo
                    ? renderMoreRow({
                        id: 'btn-more-solo',
                        icon: ICON_SOLO,
                        title: 'Solo Play',
                        subtitle: 'Offline practice & personal bests',
                      })
                    : ''
                }
                ${
                  this.onOpenDaily
                    ? renderMoreRow({
                        id: 'btn-more-daily',
                        icon: ICON_DAILY,
                        title: 'Daily Challenge',
                        subtitle: 'Daily puzzle archive & streak',
                        active: dailyActive,
                      })
                    : ''
                }
              </div>
            </div>

            <div class="mobile-more-section">
              <div class="mobile-more-section-title">Stats &amp; Activity</div>
              <div class="mobile-more-group">
                ${renderMoreRow({
                  id: 'btn-more-leaderboard',
                  icon: ICON_LEADERBOARD,
                  title: 'Leaderboard',
                  subtitle: 'No-Guess & Classic rankings',
                  active: activeTab === 'leaderboard',
                })}
                ${renderMoreRow({
                  id: 'btn-more-history',
                  icon: ICON_HISTORY,
                  title: 'Match History',
                  subtitle: 'Past 1v1 & tournament replays',
                  active: activeTab === 'history',
                })}
              </div>
            </div>

            <div class="mobile-more-section">
              <div class="mobile-more-section-title">App &amp; Preferences</div>
              <div class="mobile-more-group">
                ${
                  this.onOpenSettings
                    ? renderMoreRow({
                        id: 'btn-more-settings',
                        icon: ICON_SETTINGS,
                        title: 'Settings',
                        subtitle: 'Board, Winter Theme, audio & privacy',
                        active: settingsActive,
                      })
                    : ''
                }
                ${
                  this.onOpenFeedback
                    ? renderMoreRow({
                        id: 'btn-more-feedback',
                        icon: ICON_FEEDBACK,
                        title: 'Feedback',
                        subtitle: 'Report bugs or suggest features',
                      })
                    : ''
                }
              </div>
            </div>

            ${
              debugModeOn && this.onOpenDebugLab
                ? `
                  <div class="mobile-more-section">
                    <div class="mobile-more-section-title">Developer</div>
                    <div class="mobile-more-group">
                      ${renderMoreRow({
                        id: 'btn-more-debug-lab',
                        icon: ICON_DEBUG,
                        title: 'Debug Lab',
                        subtitle: 'Theme lab & diagnostics',
                        active: debugLabActive,
                      })}
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </div>`
      : '';

    return `${moreSheetHtml}${ctaHtml}
      <div class="bottom-nav-bar">
        <button type="button" class="bottom-nav-btn${activeTab === 'home' ? ' is-active' : ''}" data-nav-tab="home"${activeTab === 'home' ? ' aria-current="page"' : ''}>${ICON_HOME}<span class="bottom-nav-label">Home</span></button>
        <button type="button" class="bottom-nav-btn${dailyActive ? ' is-active' : ''}" data-nav-action="daily"${dailyActive ? ' aria-current="page"' : ''}>${ICON_DAILY}<span class="bottom-nav-label">Daily</span></button>
        <button type="button" class="bottom-nav-btn${activeTab === 'leaderboard' ? ' is-active' : ''}" data-nav-tab="leaderboard"${activeTab === 'leaderboard' ? ' aria-current="page"' : ''}>${ICON_LEADERBOARD}<span class="bottom-nav-label">Leaderboard</span></button>
        <button type="button" class="bottom-nav-btn${activeTab === 'history' ? ' is-active' : ''}" data-nav-tab="history"${activeTab === 'history' ? ' aria-current="page"' : ''}>${ICON_HISTORY}<span class="bottom-nav-label">History</span></button>
        <button type="button" class="bottom-nav-btn${moreActive ? ' is-active' : ''}" id="btn-bottom-more" aria-expanded="${this.moreMenuOpen ? 'true' : 'false'}" aria-haspopup="menu">${ICON_MORE}<span class="bottom-nav-label">More</span></button>
      </div>`;
  }

  bindBottomNav(root: HTMLElement): void {
    root.querySelector('#btn-mobile-play-cta')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      if (this.onMobilePlayCta) {
        this.onMobilePlayCta();
      } else {
        this.onSelectTab?.('play');
      }
    });
    root.querySelector('#btn-mobile-queue-cancel')?.addEventListener('click', (ev) => {
      ev.stopPropagation?.();
      this.client.leaveQueue();
    });
    root.querySelectorAll?.<HTMLElement>('[data-nav-tab]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.moreMenuOpen = false;
        const tab = btn.dataset.navTab as PrimaryTab | undefined;
        if (tab) this.onSelectTab?.(tab);
      });
    });
    root.querySelectorAll?.<HTMLElement>('[data-nav-action="daily"]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.moreMenuOpen = false;
        this.onOpenDaily?.();
      });
    });
    root.querySelector('#btn-bottom-more')?.addEventListener('click', () => {
      this.moreMenuOpen = !this.moreMenuOpen;
      this.onRerender();
    });
    root.querySelector('#btn-more-close')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onRerender();
    });
    root.querySelector('#mobile-more-backdrop')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onRerender();
    });
    root.querySelector('#btn-more-profile')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenProfile?.();
      this.onRerender();
    });
    root.querySelector('#btn-more-login')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.openModal('login');
    });
    root.querySelector('#btn-more-tournaments')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenTournament?.();
      this.onRerender();
    });
    root.querySelector('#btn-more-solo')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenSolo?.();
      this.onRerender();
    });
    root.querySelector('#btn-more-daily')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenDaily?.();
      this.onRerender();
    });
    root.querySelector('#btn-more-leaderboard')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onSelectTab?.('leaderboard');
      this.onRerender();
    });
    root.querySelector('#btn-more-history')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onSelectTab?.('history');
      this.onRerender();
    });
    root.querySelector('#btn-more-settings')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenSettings?.();
      this.onRerender();
    });
    root.querySelector('#btn-more-feedback')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenFeedback?.();
      this.onRerender();
    });
    root.querySelector('#btn-more-debug-lab')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onOpenDebugLab?.();
    });
  }

  render(snap: ClientSnapshot): string {
    const offline = Boolean(this.isOffline?.());
    const offlineLeaving = !offline && Boolean(this.isOfflineLeaving?.());
    const showOfflineBar = offline || offlineLeaving;
    const reconnecting = Boolean(this.isReconnecting?.());
    const showTransientConnWarning =
      !showOfflineBar && Boolean(snap.user && snap.connectionStatus !== 'CONNECTED');
    const connClass =
      snap.connectionStatus === 'RECONNECTING' || snap.connectionStatus === 'CONNECTING'
        ? 'reconnecting'
        : 'offline';
    const connLabel =
      snap.connectionStatus === 'RECONNECTING'
        ? 'Reconnecting'
        : snap.connectionStatus === 'CONNECTING'
          ? 'Connecting'
          : 'Offline';
    const offlineRetryBtnHtml =
      offline && this.onReconnect
        ? `<button type="button" class="topbar-offline-retry-btn${reconnecting ? ' is-spinning' : ''}" id="btn-offline-reconnect"${reconnecting ? ' disabled' : ''} aria-label="${reconnecting ? 'Connecting' : 'Reconnect'}">${ICON_RETRY}<span>${reconnecting ? 'Connecting...' : 'Reconnect'}</span></button>`
        : '';
    const offlineBarHtml = showOfflineBar
      ? `<div class="topbar-offline-bar${offlineLeaving ? ' is-leaving' : ''}" id="topbar-offline-bar" role="status" aria-live="polite">
          <div class="topbar-offline-bar-inner">
            <span class="topbar-conn-pill offline" id="topbar-conn-status"><span class="topbar-status-dot" aria-hidden="true"></span><span>Offline</span></span>
            <span class="topbar-offline-bar-note">Solo Play available</span>
            ${offlineRetryBtnHtml}
          </div>
        </div>`
      : '';

    const hasOnline = !offline && snap.onlineCount !== null;
    const onlineAria = formatOnlineAriaLabel(snap.onlineCount);
    const activeTab = this.getActiveTab?.() ?? null;
    const dailyActive = Boolean(this.isViewingDaily?.());
    const profileActive = Boolean(this.isViewingOwnProfile?.());
    const settingsActive = Boolean(this.isViewingSettings?.());
    const debugModeOn = Boolean(this.isDebugModeEnabled?.());
    const debugLabActive = Boolean(this.isViewingDebugLab?.());
    const loginStreak = this.getLoginStreak?.() ?? null;
    const showMobileStreak = Boolean(snap.user && loginStreak !== null);
    const avatarInitial = formatAvatarInitial(snap.user?.username);
    const isQueued = Boolean(snap.queueMode !== null && !offline);
    const queueParts = isQueued ? formatQueueParts(this.getQueueElapsedMs(snap)) : null;

    const sidebarPlayHtml =
      isQueued && queueParts
        ? `<div class="sidebar-play-row is-queued${activeTab === 'play' ? ' is-active' : ''}">
            <button type="button" class="sidebar-icon-btn sidebar-play-btn is-queued${activeTab === 'play' ? ' is-active' : ''}" id="btn-sidebar-play" data-nav-tab="play" title="Play — searching in queue" aria-label="Play — searching in queue"${activeTab === 'play' ? ' aria-current="page"' : ''}>
              <span class="sidebar-icon-slot">
                <span class="sidebar-queue-badge" id="sidebar-queue-badge">
                  <span class="sidebar-queue-time mono">
                    <span class="sidebar-queue-min" id="sidebar-queue-min">${queueParts.mins}</span>
                    <span class="sidebar-queue-sep" aria-hidden="true">:</span>
                    <span class="sidebar-queue-sec" id="sidebar-queue-sec">${queueParts.secs}</span>
                  </span>
                  <span class="sidebar-queue-scan" aria-hidden="true">
                    <span class="queue-scan-bar"></span>
                  </span>
                </span>
              </span>
            </button>
            <button type="button" class="sidebar-queue-cancel" id="btn-sidebar-queue-cancel" aria-label="Cancel matchmaking queue"><span class="sidebar-queue-text">Cancel</span></button>
          </div>`
        : `<button type="button" class="sidebar-icon-btn${activeTab === 'play' ? ' is-active' : ''}" id="btn-sidebar-play" data-nav-tab="play" title="Play" aria-label="Play"${activeTab === 'play' ? ' aria-current="page"' : ''}><span class="sidebar-icon-slot">${ICON_PLAY}</span><span class="sidebar-label">Play</span></button>`;

    const sidebarProfileHtml = snap.user
      ? `<button type="button" class="sidebar-icon-btn sidebar-profile-btn${snap.user.isGuest ? ' is-guest' : ''}${profileActive ? ' is-active' : ''}" id="btn-open-profile" title="${escapeHtml(snap.user.isGuest ? `${snap.user.username} (Guest)` : `${snap.user.username} · Profile`)}" aria-label="${escapeHtml(snap.user.isGuest ? 'Guest profile' : `Open profile for ${snap.user.username}`)}"><span class="sidebar-icon-slot">${snap.user.isGuest ? ICON_USER : `<span class="sidebar-avatar" aria-hidden="true">${escapeHtml(avatarInitial)}</span>`}</span><span class="sidebar-label">${escapeHtml(snap.user.isGuest ? 'Guest' : snap.user.username)}</span></button>`
      : `<button type="button" class="sidebar-icon-btn" id="btn-open-login" title="${offline ? 'Offline — connect to sign in' : 'Sign In'}" aria-label="Sign In"${offline ? ' disabled' : ''}><span class="sidebar-icon-slot">${ICON_USER}</span><span class="sidebar-label">Sign In</span></button>`;

    const mobileProfileHtml = snap.user
      ? `<button type="button" class="mobile-avatar-btn${snap.user.isGuest ? ' is-guest' : ''}${profileActive ? ' is-active' : ''}" id="btn-mobile-profile" aria-label="${escapeHtml(snap.user.isGuest ? 'Guest profile' : `Open profile for ${snap.user.username}`)}" title="${escapeHtml(snap.user.username)}">${snap.user.isGuest ? ICON_USER : `<span aria-hidden="true">${escapeHtml(avatarInitial)}</span>`}</button>`
      : `<button type="button" class="mobile-avatar-btn" id="btn-mobile-login" aria-label="Sign In" title="Sign In"${offline ? ' disabled' : ''}>${ICON_USER}</button>`;

    const mobileStreakHtml = showMobileStreak
      ? `<span class="mobile-streak-pill mono" id="mobile-login-streak" title="${escapeHtml(LOGIN_STREAK_TOOLTIP)}" aria-label="${loginStreak} day login streak">${ICON_STREAK_FLAME}<span>${loginStreak}</span></span>`
      : '';

    const modalHtml = this.modalMode
      ? `
        <div class="modal-backdrop" id="auth-backdrop">
          <div class="modal">
            <div class="card-title">
              <span>${this.modalMode === 'login' ? 'Sign In' : 'Create Account'}</span>
              <button class="btn btn-sm" id="btn-close-modal">✕</button>
            </div>
            ${this.modalError ? `<div class="toast-error">${escapeHtml(this.modalError)}</div>` : ''}
            <form id="auth-form" class="stack">
              <div class="field">
                <label>Username</label>
                <input class="input" type="text" name="username" required minlength="2" maxlength="24" autocomplete="username" autocorrect="off" autocapitalize="none" spellcheck="false" inputmode="text" />
              </div>
              <div class="field">
                <label>Password</label>
                <input class="input" name="password" type="password" required minlength="6" maxlength="128" autocomplete="${this.modalMode === 'login' ? 'current-password' : 'new-password'}" autocorrect="off" autocapitalize="none" spellcheck="false" />
              </div>
              <div class="row">
                <button class="btn btn-primary" type="submit" ${this.modalBusy ? 'disabled' : ''}>
                  ${this.modalBusy ? 'Please wait...' : this.modalMode === 'login' ? 'Sign In' : 'Create Account'}
                </button>
                <button class="btn btn-sm" type="button" id="btn-switch-auth">
                  ${this.modalMode === 'login' ? 'Need an account?' : 'Have an account?'}
                </button>
              </div>
            </form>
          </div>
        </div>
      `
      : '';

    return `
      <aside class="desktop-sidebar${this.sidebarHoverExpanded ? ' is-hover-expanded' : ''}" aria-label="Primary navigation">
        <div class="sidebar-top">
          <button type="button" class="brand sidebar-brand" id="btn-brand-home" aria-label="Home" title="MineDuel · Home">
            <span class="sidebar-icon-slot"><span class="brand-mark" aria-hidden="true">M</span></span>
            <span class="sidebar-label sidebar-brand-label">MineDuel</span>
          </button>
          <span
            class="online-indicator sidebar-online-indicator${snap.queueMode !== null && this._isAnimationsEnabled() ? ' is-queued-pulse' : ''}"
            id="online-players-indicator"
            aria-label="${escapeHtml(onlineAria)}"
            title="${escapeHtml(onlineAria)}"
            ${hasOnline ? '' : 'hidden'}
          ><span class="sidebar-icon-slot sidebar-online-slot"><span class="online-indicator-dot" aria-hidden="true"></span><span class="online-indicator-count mono" id="online-players-count">${hasOnline ? String(snap.onlineCount) : ''}</span></span><span class="sidebar-label sidebar-online-label">online</span></span>
          ${showTransientConnWarning ? `<span class="topbar-conn-pill sidebar-conn-pill ${connClass}" id="topbar-conn-status" title="${connLabel}"><span class="topbar-status-dot" aria-hidden="true"></span></span>` : ''}
        </div>

        <nav class="sidebar-nav" aria-label="Main sections">
          ${sidebarPlayHtml}
          <button type="button" class="sidebar-icon-btn${dailyActive ? ' is-active' : ''}" data-nav-action="daily" title="Daily Challenge" aria-label="Daily Challenge"${dailyActive ? ' aria-current="page"' : ''}><span class="sidebar-icon-slot">${ICON_DAILY}</span><span class="sidebar-label">Daily</span></button>
          <button type="button" class="sidebar-icon-btn${this.isViewingTournament?.() ? ' is-active' : ''}" id="btn-sidebar-tournaments" data-nav-action="tournaments" title="Tournaments" aria-label="Tournaments"${this.isViewingTournament?.() ? ' aria-current="page"' : ''}><span class="sidebar-icon-slot">${ICON_TOURNAMENTS}</span><span class="sidebar-label">Tournaments</span></button>
          <button type="button" class="sidebar-icon-btn${activeTab === 'leaderboard' ? ' is-active' : ''}" data-nav-tab="leaderboard" title="Leaderboard" aria-label="Leaderboard"${activeTab === 'leaderboard' ? ' aria-current="page"' : ''}><span class="sidebar-icon-slot">${ICON_LEADERBOARD}</span><span class="sidebar-label">Leaderboard</span></button>
          <button type="button" class="sidebar-icon-btn${activeTab === 'history' ? ' is-active' : ''}" data-nav-tab="history" title="History" aria-label="History"${activeTab === 'history' ? ' aria-current="page"' : ''}><span class="sidebar-icon-slot">${ICON_HISTORY}</span><span class="sidebar-label">History</span></button>
          <button type="button" class="sidebar-icon-btn sidebar-social-btn" id="btn-sidebar-social" data-nav-action="social" title="Social" aria-label="Social"><span class="sidebar-icon-slot">${ICON_SOCIAL}</span><span class="sidebar-label">Social</span></button>
        </nav>

        <div class="sidebar-utils">
          ${debugModeOn && this.onOpenDebugLab ? `<button type="button" class="sidebar-icon-btn sidebar-debug-btn${debugLabActive ? ' is-active' : ''}" id="btn-open-debug-lab" title="Debug Lab" aria-label="Debug Lab" aria-pressed="${debugLabActive ? 'true' : 'false'}"><span class="sidebar-icon-slot">${ICON_DEBUG}</span><span class="sidebar-label">Debug Lab</span></button>` : ''}
          ${this.onOpenFeedback ? `<button type="button" class="sidebar-icon-btn" id="btn-topbar-feedback" title="Feedback" aria-label="Send feedback"><span class="sidebar-icon-slot">${ICON_FEEDBACK}</span><span class="sidebar-label">Feedback</span></button>` : ''}
          ${this.onOpenSettings ? `<button type="button" class="sidebar-icon-btn${settingsActive ? ' is-active' : ''}" id="btn-open-settings" title="Settings" aria-label="Settings" aria-pressed="${settingsActive ? 'true' : 'false'}"><span class="sidebar-icon-slot">${ICON_SETTINGS}</span><span class="sidebar-label">Settings</span></button>` : ''}
          ${sidebarProfileHtml}
        </div>
      </aside>

      <header class="topbar mobile-topbar">
        <div class="mobile-topbar-row">
          <div class="mobile-topbar-left">
            ${mobileProfileHtml}
            ${mobileStreakHtml}
            ${showTransientConnWarning ? `<span class="topbar-conn-pill ${connClass}" id="mobile-conn-status" title="${connLabel}"><span class="topbar-status-dot" aria-hidden="true"></span><span>${connLabel}</span></span>` : ''}
          </div>
          <div class="mobile-topbar-center">
            <button type="button" class="brand mobile-brand-btn" id="btn-mobile-home" aria-label="MineDuel Home">
              <span class="brand-mark" aria-hidden="true">M</span>
              <span class="brand-title">MineDuel</span>
            </button>
          </div>
          <div class="mobile-topbar-right">
            <button type="button" class="topbar-icon-btn mobile-social-btn" id="btn-mobile-social" data-nav-action="social" aria-label="Social" title="Social">${ICON_SOCIAL}</button>
          </div>
        </div>
        ${offlineBarHtml}
      </header>
      ${modalHtml}
    `;
  }

  bind(root: HTMLElement): void {
    void this._isAnimationsEnabled;
    void this._onToggleAnimations;
    void this._onLogout;

    this.stopSidebarHoverListeners();
    const sidebarEl = root.querySelector('.desktop-sidebar') as HTMLElement | null;
    if (sidebarEl) {
      sidebarEl.addEventListener?.('click', (ev) => {
        if (ev.detail > 0) {
          const btn = (ev.target as Element | null)?.closest?.('button') as HTMLElement | null;
          btn?.blur?.();
        }
      });
    }
    if (sidebarEl && typeof window !== 'undefined' && typeof document !== 'undefined') {
      const setExpanded = (expanded: boolean) => {
        if (this.sidebarHoverExpanded === expanded) return;
        this.sidebarHoverExpanded = expanded;
        sidebarEl.classList?.toggle('is-hover-expanded', expanded);
      };
      const onPointerMove = (ev: PointerEvent) => {
        if (ev.pointerType !== 'mouse' || window.innerWidth <= 768) {
          setExpanded(false);
          return;
        }
        setExpanded(computeDesktopSidebarExpanded(ev.clientX, this.sidebarHoverExpanded));
      };
      const onLeave = () => setExpanded(false);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      document.addEventListener('mouseleave', onLeave);
      window.addEventListener('blur', onLeave);
      this.sidebarHoverCleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('mouseleave', onLeave);
        window.removeEventListener('blur', onLeave);
      };
    }

    root.querySelector('#btn-brand-home')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onHome();
    });
    root.querySelector('#btn-mobile-home')?.addEventListener('click', () => {
      this.moreMenuOpen = false;
      this.onHome();
    });
    root.querySelector('#btn-sidebar-queue-cancel')?.addEventListener('click', (ev) => {
      ev.stopPropagation?.();
      this.client.leaveQueue();
    });
    root.querySelector('#btn-open-debug-lab')?.addEventListener('click', () => this.onOpenDebugLab?.());
    root.querySelectorAll?.<HTMLElement>('.sidebar-nav [data-nav-tab]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.navTab as PrimaryTab | undefined;
        if (tab) this.onSelectTab?.(tab);
      });
    });
    root.querySelectorAll?.<HTMLElement>('[data-nav-action="daily"]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onOpenDaily?.();
      });
    });
    root.querySelectorAll?.<HTMLElement>('[data-nav-action="tournaments"]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onOpenTournament?.();
      });
    });
    root.querySelectorAll?.<HTMLElement>('[data-nav-action="social"]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        handleSocialPlaceholderClick();
      });
    });
    root.querySelector('#btn-topbar-feedback')?.addEventListener('click', () => this.onOpenFeedback?.());
    root.querySelector('#btn-open-settings')?.addEventListener('click', () => this.onOpenSettings?.());
    root.querySelector('#btn-offline-reconnect')?.addEventListener('click', () => {
      this.client.clearError();
      this.onReconnect?.();
    });
    root.querySelector('#btn-open-login')?.addEventListener('click', () => this.openModal('login'));
    root.querySelector('#btn-mobile-login')?.addEventListener('click', () => this.openModal('login'));
    root.querySelector('#btn-open-profile')?.addEventListener('click', () => this.onOpenProfile?.());
    root.querySelector('#btn-mobile-profile')?.addEventListener('click', () => this.onOpenProfile?.());
    root.querySelector('#btn-close-modal')?.addEventListener('click', () => this.closeModal());
    root.querySelector('#auth-backdrop')?.addEventListener('click', (ev) => {
      if (ev.target === ev.currentTarget) this.closeModal();
    });
    root.querySelector('#btn-switch-auth')?.addEventListener('click', () => {
      this.modalMode = this.modalMode === 'login' ? 'register' : 'login';
      this.modalError = '';
      this.onRerender();
    });

    const form = root.querySelector('#auth-form') as HTMLFormElement | null;
    form?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.modalMode || this.modalBusy) return;
      const fd = new FormData(form);
      const username = String(fd.get('username') ?? '');
      const password = String(fd.get('password') ?? '');
      this.modalBusy = true;
      this.modalError = '';
      this.onRerender();
      try {
        if (this.modalMode === 'login') {
          await this.client.login(username, password);
        } else {
          await this.client.register(username, password);
        }
        this.modalMode = null;
        this.onModalClose?.();
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          this.onNetworkError?.(err);
        }
        this.modalError = formatOfflineAwareError(
          err,
          this.modalMode === 'login'
            ? "You're offline. Connect to sign in."
            : "You're offline. Connect to create an account.",
          'Authentication failed',
          Boolean(this.isOffline?.()),
        );
      } finally {
        this.modalBusy = false;
        this.onRerender();
      }
    });
  }
}
