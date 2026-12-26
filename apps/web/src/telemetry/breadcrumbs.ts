export type BreadcrumbCategory = 'nav' | 'modal' | 'action' | 'game' | 'error' | 'network';

export interface FeedbackBreadcrumb {
  readonly ts: number;
  readonly cat: BreadcrumbCategory;
  readonly type: string;
  readonly detail?: string;
}

export const DEFAULT_MAX_BREADCRUMBS = 40;
export const MAX_BREADCRUMB_TYPE_LEN = 48;
export const MAX_BREADCRUMB_DETAIL_LEN = 120;

const REDACT_PATTERNS: readonly RegExp[] = [
  /bearer\s+[a-z0-9._~+/-]+/gi,
  /(password|passwd|pwd|token|secret|authorization|auth|apikey|api_key)\s*[:=]\s*["']?[^\s,"';&}]+/gi,
  /\beyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{6,}\b/g,
];

export function sanitizeBreadcrumbText(raw: string, maxLen: number): string {
  let out = raw.replace(/\s+/g, ' ').trim();
  if (!out) return '';
  out = out.replace(REDACT_PATTERNS[0]!, 'Bearer [redacted]');
  out = out.replace(REDACT_PATTERNS[1]!, '$1=[redacted]');
  out = out.replace(REDACT_PATTERNS[2]!, '[redacted-jwt]');
  if (out.length > maxLen) {
    return out.slice(0, maxLen);
  }
  return out;
}

export class BreadcrumbTracker {
  private readonly buffer: FeedbackBreadcrumb[] = [];
  private readonly maxSize: number;
  private readonly nowFn: () => number;

  constructor(maxSize = DEFAULT_MAX_BREADCRUMBS, nowFn = () => Date.now()) {
    this.maxSize = Math.max(1, Math.floor(maxSize));
    this.nowFn = nowFn;
  }

  record(cat: BreadcrumbCategory, type: string, detail?: string): void {
    const cleanType = sanitizeBreadcrumbText(type, MAX_BREADCRUMB_TYPE_LEN);
    if (!cleanType) return;
    const cleanDetail =
      typeof detail === 'string' ? sanitizeBreadcrumbText(detail, MAX_BREADCRUMB_DETAIL_LEN) : '';
    const entry: FeedbackBreadcrumb = cleanDetail
      ? { ts: Math.round(this.nowFn()), cat, type: cleanType, detail: cleanDetail }
      : { ts: Math.round(this.nowFn()), cat, type: cleanType };
    this.buffer.push(entry);
    if (this.buffer.length > this.maxSize) {
      this.buffer.splice(0, this.buffer.length - this.maxSize);
    }
  }

  getAll(): FeedbackBreadcrumb[] {
    return this.buffer.slice();
  }

  clear(): void {
    this.buffer.length = 0;
  }

  size(): number {
    return this.buffer.length;
  }
}

const CLICK_TRACK_SELECTOR =
  'button[id], [data-nav-tab], [data-settings-tab], [data-solo-preset], [data-solo-mode], [data-room-preset], [data-replay-round-idx], [data-replay-focus], [data-color-preset]';

function extractFileBasename(filename: string): string {
  const parts = filename.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function describeTrackedElement(el: {
  id?: string;
  dataset?: Record<string, string | undefined>;
}): { type: string; detail?: string } | null {
  const ds = el.dataset ?? {};
  if (ds.navTab) return { type: 'nav_tab', detail: ds.navTab };
  if (ds.settingsTab) return { type: 'settings_tab', detail: ds.settingsTab };
  if (ds.soloPreset) return { type: 'solo_preset', detail: ds.soloPreset };
  if (ds.soloMode) return { type: 'solo_mode', detail: ds.soloMode };
  if (ds.roomPreset) return { type: 'room_preset', detail: ds.roomPreset };
  if (ds.replayRoundIdx !== undefined) return { type: 'replay_round', detail: ds.replayRoundIdx };
  if (ds.replayFocus) return { type: 'replay_focus', detail: ds.replayFocus };
  if (ds.colorPreset) return { type: 'color_preset', detail: ds.colorPreset };
  if (el.id) return { type: 'click', detail: el.id };
  return null;
}

export function attachGlobalBreadcrumbListeners(tracker: BreadcrumbTracker): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onError = (ev: Event) => {
      const errEv = ev as ErrorEvent;
      const msg = typeof errEv.message === 'string' && errEv.message ? errEv.message : 'Error';
      const file = typeof errEv.filename === 'string' && errEv.filename ? extractFileBasename(errEv.filename) : '';
      const loc = file ? ` (${file}:${Number(errEv.lineno) || 0})` : '';
      tracker.record('error', 'runtime_error', `${msg}${loc}`);
    };
    const onRejection = (ev: Event) => {
      const rej = ev as PromiseRejectionEvent;
      const reason = rej.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Promise rejected';
      tracker.record('error', 'unhandled_rejection', msg);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    cleanups.push(() => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    });
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    const onClick = (ev: Event) => {
      const target = ev.target as { closest?: (sel: string) => Element | null } | null;
      if (!target || typeof target.closest !== 'function') return;
      const matched = target.closest(CLICK_TRACK_SELECTOR) as
        | { id?: string; dataset?: Record<string, string | undefined> }
        | null;
      if (!matched) return;
      const info = describeTrackedElement(matched);
      if (info) {
        tracker.record('action', info.type, info.detail);
      }
    };
    document.addEventListener('click', onClick, { passive: true });
    cleanups.push(() => {
      document.removeEventListener('click', onClick);
    });
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}
