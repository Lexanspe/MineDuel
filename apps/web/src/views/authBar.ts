import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { formatOfflineAwareError, isLikelyNetworkError } from '../offline/networkStatus';
import type { PrimaryTab } from './brandNav';
import { triggerAnimClass } from './animUtils';
import { escapeHtml } from './format';

const TOPBAR_ICON_FEEDBACK =
  '<svg class="topbar-feedback-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

const TOPBAR_ICON_SETTINGS =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

const TOPBAR_ICON_USER =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>';

const TOPBAR_ICON_RETRY =
  '<svg class="topbar-retry-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';

const NAV_ICON_PLAY =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>';

const NAV_ICON_LEADERBOARD =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>';

const NAV_ICON_HISTORY =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

const PRIMARY_TABS: ReadonlyArray<{ id: PrimaryTab; label: string; icon: string }> = [
  { id: 'play', label: 'Play', icon: NAV_ICON_PLAY },
  { id: 'leaderboard', label: 'Leaderboard', icon: NAV_ICON_LEADERBOARD },
  { id: 'history', label: 'History', icon: NAV_ICON_HISTORY },
];

function formatOnlineAriaLabel(count: number | null): string {
  if (count === null) return '';
  return count === 1 ? '1 player online' : `${count} players online`;
}

export class AuthBarController {
  private modalMode: 'login' | 'register' | null = null;
  private modalError = '';
  private modalBusy = false;
  private lastOnlineCount: number | null = null;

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
  ) {}

  openModal(mode: 'login' | 'register'): void {
    const wasOpen = this.modalMode !== null;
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

  getRenderKey(snap: ClientSnapshot): string {
    return [
      snap.user?.userId ?? '',
      snap.user?.username ?? '',
      snap.user?.isGuest ? '1' : '0',
      // Keep the open auth modal and leaving offline bar mounted during background WS status transitions so Android IME/exit animation never glitches.
      this.modalMode !== null || this.isOfflineLeaving?.() ? '' : snap.connectionStatus,
      this.isViewingSettings?.() ? '1' : '0',
      this.isViewingOwnProfile?.() ? '1' : '0',
      this.isDebugModeEnabled?.() ? '1' : '0',
      this.isViewingDebugLab?.() ? '1' : '0',
      this.isOffline?.() ? '1' : '0',
      this.isOfflineLeaving?.() ? '1' : '0',
      this.isReconnecting?.() ? '1' : '0',
      this.getActiveTab?.() ?? '',
      this.modalMode ?? '',
      this.modalError,
      this.modalBusy ? '1' : '0',
    ].join('|');
  }

  getBottomNavKey(): string {
    return this.getActiveTab?.() ?? '';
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
    const activeTab = this.getActiveTab?.() ?? null;
    return PRIMARY_TABS.map((tab) => {
      const isActive = activeTab === tab.id;
      return `<button type="button" class="bottom-nav-btn${isActive ? ' is-active' : ''}" data-nav-tab="${tab.id}"${isActive ? ' aria-current="page"' : ''}>${tab.icon}<span class="bottom-nav-label">${tab.label}</span></button>`;
    }).join('');
  }

  bindBottomNav(root: HTMLElement): void {
    root.querySelectorAll?.<HTMLElement>('[data-nav-tab]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.navTab as PrimaryTab | undefined;
        if (tab) this.onSelectTab?.(tab);
      });
    });
  }

  render(snap: ClientSnapshot): string {
    const offline = Boolean(this.isOffline?.());
    const offlineLeaving = !offline && Boolean(this.isOfflineLeaving?.());
    const showOfflineBar = offline || offlineLeaving;
    const reconnecting = Boolean(this.isReconnecting?.());
    const showTransientConnWarning = !showOfflineBar && Boolean(snap.user && snap.connectionStatus !== 'CONNECTED');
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
        ? `<button type="button" class="topbar-offline-retry-btn${reconnecting ? ' is-spinning' : ''}" id="btn-offline-reconnect"${reconnecting ? ' disabled' : ''} aria-label="${reconnecting ? 'Connecting' : 'Reconnect'}">${TOPBAR_ICON_RETRY}<span>${reconnecting ? 'Connecting...' : 'Reconnect'}</span></button>`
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
    const profileActive = Boolean(this.isViewingOwnProfile?.());
    const settingsActive = Boolean(this.isViewingSettings?.());
    const debugModeOn = Boolean(this.isDebugModeEnabled?.());
    const debugLabActive = Boolean(this.isViewingDebugLab?.());

    const debugStripHtml =
      debugModeOn && this.onOpenDebugLab
        ? `<div class="topbar-debug-strip">
            <button
              type="button"
              class="topbar-debug-btn${debugLabActive ? ' is-active' : ''}"
              id="btn-open-debug-lab"
              aria-pressed="${debugLabActive ? 'true' : 'false'}"
            ><span class="topbar-debug-dot" aria-hidden="true"></span><span>Debug Lab</span><span class="topbar-debug-sub">Scenarios</span></button>
          </div>`
        : '';

    const navHtml = this.onSelectTab
      ? `<nav class="topbar-nav" aria-label="Primary navigation">
          ${PRIMARY_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return `<button type="button" class="topbar-nav-btn${isActive ? ' is-active' : ''}" data-nav-tab="${tab.id}"${isActive ? ' aria-current="page"' : ''}>${tab.label}</button>`;
          }).join('')}
        </nav>`
      : '';

    const feedbackBtnHtml = this.onOpenFeedback
      ? `<div class="topbar-center">
          <button
            type="button"
            class="topbar-feedback-pill"
            id="btn-topbar-feedback"
            aria-label="Send feedback"
            title="Send feedback"
          >${TOPBAR_ICON_FEEDBACK}<span class="topbar-feedback-label">Feedback</span></button>
        </div>`
      : `<div class="topbar-center"></div>`;

    const settingsBtnHtml = this.onOpenSettings
      ? `<button
          class="topbar-icon-btn${settingsActive ? ' is-active' : ''}"
          id="btn-open-settings"
          type="button"
          aria-pressed="${settingsActive ? 'true' : 'false'}"
          aria-label="Settings"
          title="Settings"
        >${TOPBAR_ICON_SETTINGS}</button>`
      : '';

    const profileHtml = snap.user
      ? snap.user.isGuest
        ? `<button type="button" class="topbar-icon-btn topbar-profile-btn is-guest${profileActive ? ' is-active' : ''}" id="btn-open-profile" aria-label="Guest profile" title="${escapeHtml(snap.user.username)} (Guest)">${TOPBAR_ICON_USER}<span class="topbar-profile-name">Guest</span></button>`
        : `<button type="button" class="topbar-icon-btn topbar-profile-btn${profileActive ? ' is-active' : ''}" id="btn-open-profile" title="View your profile" aria-label="Open profile for ${escapeHtml(snap.user.username)}">${TOPBAR_ICON_USER}<span class="topbar-profile-name">${escapeHtml(snap.user.username)}</span></button>`
      : `<button type="button" class="btn btn-sm topbar-signin-btn" id="btn-open-login"${offline ? ' disabled title="Offline — connect to play online"' : ''}>Sign In</button>`;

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
      <header class="topbar">
        ${debugStripHtml}
        <div class="topbar-row">
          <div class="topbar-left">
            <button type="button" class="brand" id="btn-brand-home" aria-label="Back to lobby">
              <span class="brand-mark" aria-hidden="true">M</span>
              <span class="brand-title">MineDuel</span>
            </button>
            <span
              class="online-indicator${snap.queueMode !== null && this._isAnimationsEnabled() ? ' is-queued-pulse' : ''}"
              id="online-players-indicator"
              aria-label="${escapeHtml(onlineAria)}"
              title="${escapeHtml(onlineAria)}"
              ${hasOnline ? '' : 'hidden'}
            ><span class="online-indicator-dot" aria-hidden="true"></span><span class="online-indicator-text"><span class="online-indicator-count mono" id="online-players-count">${hasOnline ? String(snap.onlineCount) : ''}</span> online</span></span>
            ${showTransientConnWarning ? `<span class="topbar-conn-pill ${connClass}" id="topbar-conn-status"><span class="topbar-status-dot" aria-hidden="true"></span><span>${connLabel}</span></span>` : ''}
          </div>
          ${feedbackBtnHtml}
          <div class="topbar-right">
            ${!showOfflineBar && snap.user && snap.connectionStatus === 'DISCONNECTED' ? `<button class="btn btn-sm topbar-reconnect-btn" id="btn-reconnect" type="button">Reconnect</button>` : ''}
            ${settingsBtnHtml}
            ${profileHtml}
          </div>
        </div>
        ${offlineBarHtml}
        ${navHtml}
      </header>
      ${modalHtml}
    `;
  }

  bind(root: HTMLElement): void {
    void this._isAnimationsEnabled;
    void this._onToggleAnimations;
    void this._onLogout;

    root.querySelector('#btn-brand-home')?.addEventListener('click', () => this.onHome());
    root.querySelector('#btn-open-debug-lab')?.addEventListener('click', () => this.onOpenDebugLab?.());
    root.querySelectorAll?.<HTMLElement>('.topbar-nav [data-nav-tab]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.navTab as PrimaryTab | undefined;
        if (tab) this.onSelectTab?.(tab);
      });
    });
    root.querySelector('#btn-topbar-feedback')?.addEventListener('click', () => this.onOpenFeedback?.());
    root.querySelector('#btn-open-settings')?.addEventListener('click', () => this.onOpenSettings?.());
    root.querySelector('#btn-offline-reconnect')?.addEventListener('click', () => {
      this.client.clearError();
      this.onReconnect?.();
    });
    root.querySelector('#btn-reconnect')?.addEventListener('click', () => {
      this.client.clearError();
      this.client.connectSocket();
    });
    root.querySelector('#btn-open-login')?.addEventListener('click', () => this.openModal('login'));
    root.querySelector('#btn-open-register')?.addEventListener('click', () => this.openModal('register'));
    root.querySelector('#btn-open-profile')?.addEventListener('click', () => this.onOpenProfile?.());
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
