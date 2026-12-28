import { formatOfflineAwareError } from '../offline/networkStatus';
import type { UiTheme } from '../settings/preferences';
import type { FeedbackBreadcrumb } from '../telemetry/breadcrumbs';
import { escapeHtml } from './format';
import { isEditableEventTarget, isImeComposingKeyEvent } from './inputGuard';

export const MAX_FEEDBACK_LENGTH = 1000;

export interface FeedbackContext {
  readonly theme: UiTheme;
  readonly mode: string;
  readonly viewport: string;
  readonly platform: string;
}

export function collectFeedbackContext(theme: UiTheme, mode: string): FeedbackContext {
  const win = typeof window !== 'undefined' ? window : null;
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const viewport =
    win && typeof win.innerWidth === 'number' && typeof win.innerHeight === 'number'
      ? `${Math.round(win.innerWidth)}x${Math.round(win.innerHeight)}`
      : 'unknown';

  const ua = nav?.userAgent ?? '';
  const hasTouch = Boolean(nav && typeof nav.maxTouchPoints === 'number' && nav.maxTouchPoints > 0);
  let os = 'web';
  if (/android/i.test(ua)) os = 'android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'ios';
  else if (/windows/i.test(ua)) os = 'windows';
  else if (/macintosh|mac os x/i.test(ua)) os = 'macos';
  else if (/linux/i.test(ua)) os = 'linux';

  const platform = `${os}${hasTouch ? '+touch' : '+pointer'}`;
  return { theme, mode, viewport, platform };
}

export interface FeedbackModalOptions {
  readonly apiBaseUrl: string;
  readonly getUiTheme: () => UiTheme;
  readonly getMode: () => string;
  readonly isAnimationsEnabled: () => boolean;
  readonly isOffline?: () => boolean;
  readonly getBreadcrumbs?: () => readonly FeedbackBreadcrumb[];
  readonly getAuthInfo?: () => { username: string; token: string } | null;
  readonly onOpen?: () => void;
  readonly onClose?: (fromHistory: boolean) => void;
}

export class FeedbackModalController {
  private slot: HTMLElement | null = null;
  private isOpen = false;
  private submitting = false;
  private submitted = false;
  private statusText = '';
  private statusTone: 'neutral' | 'error' | 'success' = 'neutral';
  private draft = '';
  private includeUsername = false;
  private context: FeedbackContext | null = null;
  private breadcrumbs: FeedbackBreadcrumb[] = [];
  private exitTimer: ReturnType<typeof setTimeout> | null = null;
  private keydownBound = false;

  constructor(private readonly opts: FeedbackModalOptions) {}

  attach(slot: HTMLElement): void {
    this.slot = slot;
  }

  isModalOpen(): boolean {
    return this.isOpen;
  }

  private onKeyDown = (ev: KeyboardEvent): void => {
    if (isEditableEventTarget(ev.target) || isImeComposingKeyEvent(ev)) return;
    if (ev.key === 'Escape' && this.isOpen && !this.submitting) {
      this.close();
    }
  };

  private bindKeydown(): void {
    if (this.keydownBound || typeof window === 'undefined') return;
    this.keydownBound = true;
    window.addEventListener('keydown', this.onKeyDown);
  }

  private unbindKeydown(): void {
    if (!this.keydownBound || typeof window === 'undefined') return;
    this.keydownBound = false;
    window.removeEventListener('keydown', this.onKeyDown);
  }

  open(): void {
    const wasOpen = this.isOpen;
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    this.isOpen = true;
    this.submitting = false;
    this.submitted = false;
    this.statusText = '';
    this.statusTone = 'neutral';
    this.includeUsername = false;
    this.context = collectFeedbackContext(this.opts.getUiTheme(), this.opts.getMode());
    this.breadcrumbs = this.opts.getBreadcrumbs ? [...this.opts.getBreadcrumbs()] : [];
    this.bindKeydown();
    if (!wasOpen) {
      this.opts.onOpen?.();
    }
    if (this.slot) {
      this.slot.innerHTML = this.render();
      this.bind(this.slot);
      const input = this.slot.querySelector('#feedback-message-input') as HTMLTextAreaElement | null;
      input?.focus();
    }
  }

  close(fromHistory = false): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.submitting = false;
    this.unbindKeydown();
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    if (!fromHistory) {
      this.opts.onClose?.(false);
    }
    if (!this.slot) return;
    const slot = this.slot;
    const backdrop = slot.querySelector('.modal-backdrop');
    if (this.opts.isAnimationsEnabled() && backdrop) {
      backdrop.classList.add('is-leaving');
      backdrop.querySelector('.modal')?.classList.add('is-leaving');
      this.exitTimer = setTimeout(() => {
        this.exitTimer = null;
        if (!this.isOpen) slot.innerHTML = '';
      }, 120);
    } else {
      slot.innerHTML = '';
    }
  }

  destroy(): void {
    this.isOpen = false;
    this.submitting = false;
    this.unbindKeydown();
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    if (this.slot) {
      this.slot.innerHTML = '';
    }
  }

  render(): string {
    const ctx = this.context ?? collectFeedbackContext(this.opts.getUiTheme(), this.opts.getMode());
    const authInfo = this.opts.getAuthInfo?.() ?? null;
    const includeIdentity = Boolean(this.includeUsername && authInfo);
    const privacyCopy = includeIdentity
      ? 'Report a bug or suggest an improvement. Your username will be included with this report.'
      : 'Report a bug or suggest an improvement. Sent anonymously with minimal display context.';
    const statusCls =
      this.statusTone === 'error'
        ? ' is-error'
        : this.statusTone === 'success'
          ? ' is-success'
          : '';
    return `
      <div class="modal-backdrop" id="feedback-modal-backdrop">
        <div class="modal feedback-modal" role="dialog" aria-modal="true" aria-labelledby="feedback-modal-title">
          <div class="card-title">
            <span id="feedback-modal-title">Send Feedback</span>
            <button type="button" class="btn btn-sm" id="btn-feedback-close" aria-label="Close feedback dialog">✕</button>
          </div>
          <div class="stack" style="gap:10px">
            <p class="muted" id="feedback-privacy-note" style="margin:0;font-size:12.5px">${privacyCopy}</p>
            <textarea
              class="input feedback-textarea"
              id="feedback-message-input"
              maxlength="${MAX_FEEDBACK_LENGTH}"
              rows="4"
              placeholder="What happened, or what would make MineDuel better?"
              aria-label="Feedback message"
              ${this.submitting || this.submitted ? 'disabled' : ''}
            >${escapeHtml(this.draft)}</textarea>
            <div class="feedback-meta-row mono muted">
              <span id="feedback-context-summary">${escapeHtml(`${ctx.mode} · ${ctx.theme} · ${ctx.viewport} · ${ctx.platform}`)}</span>
              <span id="feedback-char-count">${this.draft.length} / ${MAX_FEEDBACK_LENGTH}</span>
            </div>
            ${
              authInfo
                ? `<label class="feedback-identity-opt" for="feedback-include-username">
                    <input
                      type="checkbox"
                      id="feedback-include-username"
                      ${this.includeUsername ? 'checked' : ''}
                      ${this.submitting || this.submitted ? 'disabled' : ''}
                    />
                    <span>Include my username (<strong class="mono">${escapeHtml(authInfo.username)}</strong>)</span>
                  </label>`
                : ''
            }
            <div class="feedback-status${statusCls}" id="feedback-status" role="status" aria-live="polite">${escapeHtml(this.statusText)}</div>
            <div class="row" style="justify-content:flex-end;gap:8px">
              <button type="button" class="btn btn-sm" id="btn-feedback-cancel">${this.submitted ? 'Close' : 'Cancel'}</button>
              ${this.submitted ? '' : `<button type="button" class="btn btn-primary btn-sm" id="btn-feedback-submit"${this.submitting ? ' disabled' : ''}>${this.submitting ? 'Sending...' : 'Submit'}</button>`}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private patchStatus(root: HTMLElement): void {
    const statusEl = root.querySelector('#feedback-status');
    if (statusEl) {
      statusEl.textContent = this.statusText;
      statusEl.className = `feedback-status${
        this.statusTone === 'error'
          ? ' is-error'
          : this.statusTone === 'success'
            ? ' is-success'
            : ''
      }`;
    }
    const submitBtn = root.querySelector('#btn-feedback-submit') as HTMLButtonElement | null;
    if (submitBtn) {
      if (this.submitted) {
        submitBtn.remove();
      } else {
        submitBtn.disabled = this.submitting;
        submitBtn.textContent = this.submitting ? 'Sending...' : 'Submit';
      }
    }
    const cancelBtn = root.querySelector('#btn-feedback-cancel');
    if (cancelBtn) cancelBtn.textContent = this.submitted ? 'Close' : 'Cancel';
    const textarea = root.querySelector('#feedback-message-input') as HTMLTextAreaElement | null;
    if (textarea) textarea.disabled = this.submitting || this.submitted;
    const identityCheckbox = root.querySelector('#feedback-include-username') as HTMLInputElement | null;
    if (identityCheckbox) identityCheckbox.disabled = this.submitting || this.submitted;
  }

  private async submit(root: HTMLElement): Promise<void> {
    if (this.submitting || this.submitted) return;
    const message = this.draft.trim();
    if (message.length === 0) {
      this.statusText = 'Please enter a message before submitting.';
      this.statusTone = 'error';
      this.patchStatus(root);
      return;
    }
    if (message.length > MAX_FEEDBACK_LENGTH) {
      this.statusText = `Message must be ${MAX_FEEDBACK_LENGTH} characters or fewer.`;
      this.statusTone = 'error';
      this.patchStatus(root);
      return;
    }

    if (this.opts.isOffline?.()) {
      this.statusText = 'Offline — connect to send feedback.';
      this.statusTone = 'error';
      this.patchStatus(root);
      return;
    }

    const ctx = this.context ?? collectFeedbackContext(this.opts.getUiTheme(), this.opts.getMode());
    this.submitting = true;
    this.statusText = '';
    this.statusTone = 'neutral';
    this.patchStatus(root);

    const authInfo = this.opts.getAuthInfo?.() ?? null;
    const attachIdentity = Boolean(this.includeUsername && authInfo?.token);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (attachIdentity && authInfo) {
      headers.Authorization = `Bearer ${authInfo.token}`;
    }

    try {
      const res = await fetch(`${this.opts.apiBaseUrl}/api/feedback`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message,
          theme: ctx.theme,
          mode: ctx.mode,
          viewport: ctx.viewport,
          platform: ctx.platform,
          ...(attachIdentity ? { includeUsername: true } : {}),
          ...(this.breadcrumbs.length > 0 ? { breadcrumbs: this.breadcrumbs } : {}),
        }),
      });
      if (!res.ok) {
        let msg = `Failed to send feedback (${res.status}).`;
        try {
          const data = (await res.json()) as { message?: unknown };
          if (typeof data.message === 'string' && data.message.trim()) {
            msg = data.message.trim();
          }
        } catch {
          // keep fallback error text
        }
        this.submitting = false;
        this.statusText = msg;
        this.statusTone = 'error';
        if (this.isOpen) this.patchStatus(root);
        return;
      }

      this.submitting = false;
      this.submitted = true;
      this.draft = '';
      this.statusText = 'Thanks! Your feedback was sent.';
      this.statusTone = 'success';
      if (this.isOpen) {
        const countEl = root.querySelector('#feedback-char-count');
        if (countEl) countEl.textContent = `0 / ${MAX_FEEDBACK_LENGTH}`;
        const textarea = root.querySelector('#feedback-message-input') as HTMLTextAreaElement | null;
        if (textarea) {
          textarea.value = '';
          this.autoSizeTextarea(textarea);
        }
        this.patchStatus(root);
      }
    } catch (err) {
      this.submitting = false;
      this.statusText = formatOfflineAwareError(
        err,
        "You're offline. Connect to send feedback.",
        'Network error while sending feedback. Please try again.',
        Boolean(this.opts.isOffline?.()),
      );
      this.statusTone = 'error';
      if (this.isOpen) this.patchStatus(root);
    }
  }

  private autoSizeTextarea(textarea: HTMLTextAreaElement): void {
    if (!textarea.style) return;
    textarea.style.height = 'auto';
    const rawHeight = Number(textarea.scrollHeight) || 0;
    if (rawHeight <= 0) return;
    const clamped = Math.max(88, Math.min(220, rawHeight));
    textarea.style.height = `${clamped}px`;
    textarea.style.overflowY = rawHeight > 220 ? 'auto' : 'hidden';
  }

  bind(root: HTMLElement): void {
    root.querySelector('#feedback-modal-backdrop')?.addEventListener('click', (ev) => {
      if (ev.target === ev.currentTarget && !this.submitting) {
        this.close();
      }
    });
    root.querySelector('#btn-feedback-close')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#btn-feedback-cancel')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    const textarea = root.querySelector('#feedback-message-input') as HTMLTextAreaElement | null;
    if (textarea) {
      this.autoSizeTextarea(textarea);
      textarea.addEventListener('input', () => {
        this.draft = textarea.value.slice(0, MAX_FEEDBACK_LENGTH);
        this.autoSizeTextarea(textarea);
        const countEl = root.querySelector('#feedback-char-count');
        if (countEl) countEl.textContent = `${this.draft.length} / ${MAX_FEEDBACK_LENGTH}`;
        if (this.statusTone === 'error') {
          this.statusText = '';
          this.statusTone = 'neutral';
          this.patchStatus(root);
        }
      });
    }
    const identityCheckbox = root.querySelector('#feedback-include-username') as HTMLInputElement | null;
    if (identityCheckbox) {
      identityCheckbox.addEventListener('change', () => {
        this.includeUsername = identityCheckbox.checked;
        const noteEl = root.querySelector('#feedback-privacy-note');
        if (noteEl) {
          noteEl.textContent = this.includeUsername
            ? 'Report a bug or suggest an improvement. Your username will be included with this report.'
            : 'Report a bug or suggest an improvement. Sent anonymously with minimal display context.';
        }
      });
    }
    root.querySelector('#btn-feedback-submit')?.addEventListener('click', () => {
      void this.submit(root);
    });
  }
}
