import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { escapeHtml } from './format';

const TOPBAR_ICON_FEEDBACK =
  '<svg class="topbar-feedback-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

function formatOnlineAriaLabel(count: number | null): string {
  if (count === null) return '';
  return count === 1 ? '1 player online' : `${count} players online`;
}

export class AuthBarController {
  private modalMode: 'login' | 'register' | null = null;
  private modalError = '';
  private modalBusy = false;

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
  ) {}

  openModal(mode: 'login' | 'register'): void {
    this.modalMode = mode;
    this.modalError = '';
    this.onRerender();
  }

  closeModal(): void {
    this.modalMode = null;
    this.modalError = '';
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
      // Keep the open auth modal mounted during background WS status transitions so Android IME never loses focus/buffer.
      this.modalMode !== null ? '' : snap.connectionStatus,
      this.isViewingSettings?.() ? '1' : '0',
      this.isViewingOwnProfile?.() ? '1' : '0',
      this.modalMode ?? '',
      this.modalError,
      this.modalBusy ? '1' : '0',
    ].join('|');
  }

  patchOnlineCount(root: HTMLElement, snap: ClientSnapshot): void {
    const indicator = root.querySelector('#online-players-indicator') as HTMLElement | null;
    if (!indicator) return;
    const countEl = root.querySelector('#online-players-count');
    if (snap.onlineCount === null) {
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
    if (countEl) countEl.textContent = String(snap.onlineCount);
  }

  render(snap: ClientSnapshot): string {
    const connClass =
      snap.connectionStatus === 'CONNECTED'
        ? 'online'
        : snap.connectionStatus === 'RECONNECTING' || snap.connectionStatus === 'CONNECTING'
          ? 'reconnecting'
          : 'offline';
    const connLabel =
      snap.connectionStatus === 'CONNECTED'
        ? 'Live'
        : snap.connectionStatus === 'RECONNECTING'
          ? 'Reconnecting'
          : snap.connectionStatus === 'CONNECTING'
            ? 'Connecting'
            : 'Offline';

    const hasOnline = snap.onlineCount !== null;
    const onlineAria = formatOnlineAriaLabel(snap.onlineCount);

    const userHtml = snap.user
      ? snap.user.isGuest
        ? `<span class="topbar-action topbar-guest-tag" id="topbar-guest-tag"><span class="topbar-user-name">${escapeHtml(snap.user.username)}</span> <span class="topbar-guest-suffix">(Guest)</span></span>`
        : `<button type="button" class="btn btn-sm topbar-action topbar-user-btn${this.isViewingOwnProfile?.() ? ' is-active' : ''}" id="btn-open-profile" title="View your profile" aria-label="Open profile for ${escapeHtml(snap.user.username)}">${escapeHtml(snap.user.username)}</button>`
      : `
        <button type="button" class="btn btn-sm topbar-action" id="btn-open-login">Sign In</button>
        <button type="button" class="btn btn-sm topbar-action" id="btn-open-register">Register</button>
      `;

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

    const settingsActive = Boolean(this.isViewingSettings?.());
    const settingsBtnHtml = this.onOpenSettings
      ? `<button
          class="btn btn-sm btn-toggle topbar-action${settingsActive ? ' is-active' : ''}"
          id="btn-open-settings"
          type="button"
          aria-pressed="${settingsActive ? 'true' : 'false'}"
          title="Open audio, visual, account, and gameplay settings"
        >Settings</button>`
      : '';

    const feedbackBtnHtml = this.onOpenFeedback
      ? `<div class="topbar-center">
          <button
            type="button"
            class="topbar-feedback-btn"
            id="btn-topbar-feedback"
            aria-label="Send feedback"
            title="Send feedback"
          >${TOPBAR_ICON_FEEDBACK}<span class="topbar-feedback-label">Feedback</span></button>
        </div>`
      : '';

    return `
      <header class="topbar">
        <div class="topbar-left">
          <button type="button" class="brand" id="btn-brand-home" aria-label="Back to lobby">
            <span class="brand-mark" aria-hidden="true">M</span>
            <span class="brand-text">
              <span class="brand-title">MINEDUEL</span>
              <span class="brand-sub">1v1 Minesweeper</span>
            </span>
          </button>
          <div class="topbar-status">
            ${snap.user ? `<span class="topbar-status-pill topbar-conn-pill ${connClass}" id="topbar-conn-status"><span class="topbar-status-dot" aria-hidden="true"></span><span>${connLabel}</span></span>` : ''}
            <span
              class="topbar-status-pill online-indicator"
              id="online-players-indicator"
              aria-label="${escapeHtml(onlineAria)}"
              title="${escapeHtml(onlineAria)}"
              ${hasOnline ? '' : 'hidden'}
            ><span class="online-indicator-dot" aria-hidden="true"></span><span class="online-indicator-text"><span class="online-indicator-count mono" id="online-players-count">${hasOnline ? String(snap.onlineCount) : ''}</span> online</span></span>
          </div>
        </div>
        ${feedbackBtnHtml}
        <div class="topbar-right">
          ${snap.user && snap.connectionStatus === 'DISCONNECTED' ? `<button class="btn btn-sm topbar-action" id="btn-reconnect" type="button">Reconnect</button>` : ''}
          ${userHtml}
          ${settingsBtnHtml}
        </div>
      </header>
      ${modalHtml}
    `;
  }

  bind(root: HTMLElement): void {
    // Keep unused constructor hooks referenced cleanly under strict TS checks.
    void this._isAnimationsEnabled;
    void this._onToggleAnimations;
    void this._onLogout;

    root.querySelector('#btn-brand-home')?.addEventListener('click', () => this.onHome());
    root.querySelector('#btn-topbar-feedback')?.addEventListener('click', () => this.onOpenFeedback?.());
    root.querySelector('#btn-open-settings')?.addEventListener('click', () => this.onOpenSettings?.());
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
      } catch (err) {
        this.modalError = err instanceof Error ? err.message : 'Authentication failed';
      } finally {
        this.modalBusy = false;
        this.onRerender();
      }
    });
  }
}
