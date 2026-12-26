import { describe, expect, it, vi } from 'vitest';
import {
  attachGlobalBreadcrumbListeners,
  BreadcrumbTracker,
  sanitizeBreadcrumbText,
} from '../../apps/web/src/telemetry/breadcrumbs';
import { FeedbackModalController } from '../../apps/web/src/views/feedbackModal';

describe('Feedback breadcrumb tracker', () => {
  it('enforces ring-buffer capacity, truncates long details, and redacts credentials/tokens', () => {
    let now = 1000;
    const tracker = new BreadcrumbTracker(3, () => now++);
    tracker.record('nav', 'view', 'lobby:play');
    tracker.record('action', 'click', 'btn-mode-ng');
    tracker.record('error', 'client_error', 'Authorization: Bearer secret-abc-123 password=hunter2');
    tracker.record('network', 'ws_status', 'x'.repeat(200));

    expect(tracker.size()).toBe(3);
    const items = tracker.getAll();
    expect(items[0]).toMatchObject({ cat: 'action', type: 'click', detail: 'btn-mode-ng' });
    expect(items[1]?.detail).not.toContain('secret-abc-123');
    expect(items[1]?.detail).not.toContain('hunter2');
    expect(items[1]?.detail).toContain('[redacted]');
    expect(items[2]?.detail?.length).toBe(120);

    expect(sanitizeBreadcrumbText('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.sig123456', 80)).toBe(
      '[redacted-jwt]',
    );

    tracker.clear();
    expect(tracker.size()).toBe(0);
  });

  it('captures runtime errors, unhandled rejections, and key clicks without reading input text', () => {
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const docListeners = new Map<string, Array<(ev: unknown) => void>>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;

    (globalThis as { window?: unknown }).window = {
      addEventListener: (k: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(k) ?? [];
        list.push(fn);
        winListeners.set(k, list);
      },
      removeEventListener: (k: string, fn: (ev: unknown) => void) => {
        winListeners.set(k, (winListeners.get(k) ?? []).filter((f) => f !== fn));
      },
    };
    (globalThis as { document?: unknown }).document = {
      addEventListener: (k: string, fn: (ev: unknown) => void) => {
        const list = docListeners.get(k) ?? [];
        list.push(fn);
        docListeners.set(k, list);
      },
      removeEventListener: (k: string, fn: (ev: unknown) => void) => {
        docListeners.set(k, (docListeners.get(k) ?? []).filter((f) => f !== fn));
      },
    };

    try {
      const tracker = new BreadcrumbTracker(10, () => 5000);
      const detach = attachGlobalBreadcrumbListeners(tracker);

      for (const fn of winListeners.get('error') ?? []) {
        fn({ message: 'Boom', filename: '/assets/app.js', lineno: 42 });
      }
      for (const fn of winListeners.get('unhandledrejection') ?? []) {
        fn({ reason: new Error('Network dropped') });
      }
      for (const fn of docListeners.get('click') ?? []) {
        fn({
          target: {
            closest: () => ({ id: 'btn-play-find-match', dataset: { soloPreset: 'expert' } }),
          },
        });
      }
      // Clicks on unmatched elements (e.g. password inputs) are ignored.
      for (const fn of docListeners.get('click') ?? []) {
        fn({ target: { closest: () => null } });
      }

      const list = tracker.getAll();
      expect(list).toEqual([
        { ts: 5000, cat: 'error', type: 'runtime_error', detail: 'Boom (app.js:42)' },
        { ts: 5000, cat: 'error', type: 'unhandled_rejection', detail: 'Network dropped' },
        { ts: 5000, cat: 'action', type: 'solo_preset', detail: 'expert' },
      ]);

      detach();
      expect(winListeners.get('error') ?? []).toHaveLength(0);
      expect(docListeners.get('click') ?? []).toHaveLength(0);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('includes captured breadcrumbs in FeedbackModal submission payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, id: 'fb_1', timestamp: '2026-12-27T00:00:00.000Z' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const tracker = new BreadcrumbTracker(10, () => 9000);
      tracker.record('nav', 'view', 'solo:play');
      tracker.record('action', 'click', 'btn-solo-clean-restart');

      const ctrl = new FeedbackModalController({
        apiBaseUrl: 'https://mineduel.local',
        getUiTheme: () => 'clean',
        getMode: () => 'solo',
        isAnimationsEnabled: () => false,
        getBreadcrumbs: () => tracker.getAll(),
      });

      const listeners = new Map<string, Array<() => void>>();
      const textarea = {
        value: 'Bug report',
        disabled: false,
        style: {},
        scrollHeight: 90,
        focus: () => {},
        addEventListener: (k: string, fn: () => void) => {
          const list = listeners.get(k) ?? [];
          list.push(fn);
          listeners.set(k, list);
        },
      };
      const submitBtn = {
        disabled: false,
        textContent: 'Submit',
        remove: () => {},
        addEventListener: (k: string, fn: () => void) => {
          const list = listeners.get(`submit:${k}`) ?? [];
          list.push(fn);
          listeners.set(`submit:${k}`, list);
        },
      };
      const fakeSlot = {
        innerHTML: '',
        querySelector: (sel: string) => {
          if (sel === '#feedback-message-input') return textarea;
          if (sel === '#btn-feedback-submit') return submitBtn;
          return null;
        },
      } as unknown as HTMLElement;

      ctrl.attach(fakeSlot);
      ctrl.open();
      // Events occurring AFTER opening Feedback must not pollute the snapshot taken on open.
      tracker.record('action', 'click', 'inside-modal');

      for (const fn of listeners.get('input') ?? []) fn();
      for (const fn of listeners.get('submit:click') ?? []) fn();
      await Promise.resolve();
      await Promise.resolve();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const sentBody = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
        message: string;
        breadcrumbs?: unknown[];
      };
      expect(sentBody.message).toBe('Bug report');
      expect(sentBody.breadcrumbs).toEqual([
        { ts: 9000, cat: 'nav', type: 'view', detail: 'solo:play' },
        { ts: 9000, cat: 'action', type: 'click', detail: 'btn-solo-clean-restart' },
      ]);
      ctrl.destroy();
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
