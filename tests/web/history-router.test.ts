import { describe, expect, it } from 'vitest';
import {
  HistoryRouter,
  parseUrlToRoute,
  routesEqual,
  routeToUrl,
  type AppRoute,
  type HistoryAdapter,
  type HistoryEntryState,
} from '../../apps/web/src/navigation/historyRouter';

interface StackFrame {
  state: HistoryEntryState;
  url: string;
}

class FakeHistoryHarness {
  readonly stack: StackFrame[] = [];
  cursor = 0;
  backCalls = 0;
  readonly router: HistoryRouter;
  private readonly pendingAsyncBacks: Array<() => void> = [];

  constructor(initialUrl = '/') {
    const u = new URL(initialUrl, 'https://mineduel.local');
    this.stack.push({
      state: {
        __mineduel: true,
        index: 0,
        route: parseUrlToRoute(u.pathname, u.search),
        overlay: null,
      },
      url: `${u.pathname}${u.search}`,
    });

    const adapter: HistoryAdapter = {
      getState: () => this.stack[this.cursor]?.state ?? null,
      getPathname: () => new URL(this.stack[this.cursor]?.url ?? '/', 'https://mineduel.local').pathname,
      getSearch: () => new URL(this.stack[this.cursor]?.url ?? '/', 'https://mineduel.local').search,
      pushState: (state, url) => {
        this.stack.splice(this.cursor + 1);
        this.stack.push({ state: structuredClone(state), url });
        this.cursor = this.stack.length - 1;
      },
      replaceState: (state, url) => {
        this.stack[this.cursor] = { state: structuredClone(state), url };
      },
      back: () => {
        this.backCalls += 1;
        if (this.cursor > 0) {
          this.cursor -= 1;
          this.pendingAsyncBacks.push(() => this.firePopState());
        }
      },
    };
    this.router = new HistoryRouter(adapter);
    this.router.init(parseUrlToRoute(u.pathname, u.search));
  }

  flushAsyncBacks(): void {
    while (this.pendingAsyncBacks.length > 0) {
      const fn = this.pendingAsyncBacks.shift()!;
      fn();
    }
  }

  browserBack() {
    if (this.cursor <= 0) return null;
    this.cursor -= 1;
    return this.firePopState();
  }

  browserForward() {
    if (this.cursor >= this.stack.length - 1) return null;
    this.cursor += 1;
    return this.firePopState();
  }

  currentUrl(): string {
    return this.stack[this.cursor]?.url ?? '/';
  }

  private firePopState() {
    const cur = this.stack[this.cursor]!;
    const u = new URL(cur.url, 'https://mineduel.local');
    return this.router.handlePopState(structuredClone(cur.state), u.pathname, u.search);
  }
}

describe('HistoryRouter', () => {
  it('parses and serializes every route while preserving ?room invite deep links', () => {
    const cases: Array<{ url: string; route: AppRoute }> = [
      { url: '/', route: { view: 'lobby', tab: 'home' } },
      { url: '/play', route: { view: 'lobby', tab: 'play' } },
      { url: '/leaderboard', route: { view: 'lobby', tab: 'leaderboard' } },
      { url: '/history', route: { view: 'lobby', tab: 'history' } },
      { url: '/settings', route: { view: 'settings' } },
      { url: '/profile', route: { view: 'profile', username: null } },
      { url: '/profile/Alice%20Pro', route: { view: 'profile', username: 'Alice Pro' } },
      { url: '/solo', route: { view: 'solo', subView: 'menu' } },
      { url: '/solo/play', route: { view: 'solo', subView: 'play' } },
      { url: '/daily', route: { view: 'daily', subView: 'overview' } },
      { url: '/daily/play', route: { view: 'daily', subView: 'play' } },
      { url: '/replay/rep_123', route: { view: 'replay', replayId: 'rep_123' } },
      { url: '/replay/local', route: { view: 'replay', replayId: null } },
      { url: '/?room=ABC123', route: { view: 'room', roomCode: 'ABC123' } },
      { url: '/match', route: { view: 'match', matchId: '' } },
    ];

    for (const c of cases) {
      const u = new URL(c.url, 'https://mineduel.local');
      expect(parseUrlToRoute(u.pathname, u.search)).toEqual(c.route);
      expect(routeToUrl(c.route)).toBe(c.url);
    }

    // Room invite query wins over trailing path and normalizes case.
    expect(parseUrlToRoute('/settings', '?room=ab12cd')).toEqual({
      view: 'room',
      roomCode: 'AB12CD',
    });
    expect(routesEqual({ view: 'profile', username: 'Alice' }, { view: 'profile', username: 'alice' })).toBe(true);
    expect(routesEqual({ view: 'settings' }, { view: 'lobby', tab: 'play' })).toBe(false);
  });

  it('deduplicates consecutive entries and returns accurately across multi-step Back/Forward stacks', () => {
    const h = new FakeHistoryHarness('/');
    h.router.push({ view: 'lobby', tab: 'home' }); // duplicate noop
    expect(h.stack).toHaveLength(1);

    h.router.push({ view: 'lobby', tab: 'history' });
    h.router.push({ view: 'lobby', tab: 'history' }); // duplicate noop
    h.router.push({ view: 'replay', replayId: 'rep_1', seriesReplayIds: ['rep_1', 'rep_2'] });
    // Switching rounds inside BO3/BO5 replaces instead of pushing extra history frames.
    h.router.replace({ view: 'replay', replayId: 'rep_2', seriesReplayIds: ['rep_1', 'rep_2'] });
    h.router.push({ view: 'settings' });
    expect(h.stack.map((s) => s.url)).toEqual(['/', '/history', '/replay/rep_2', '/settings']);

    // Back from Settings -> Replay (rep_2)
    expect(h.browserBack()).toEqual({
      type: 'navigate',
      route: { view: 'replay', replayId: 'rep_2', seriesReplayIds: ['rep_1', 'rep_2'] },
      previousRoute: { view: 'settings' },
      closedOverlay: null,
    });
    // Back from Replay -> History
    expect(h.browserBack()).toEqual({
      type: 'navigate',
      route: { view: 'lobby', tab: 'history' },
      previousRoute: { view: 'replay', replayId: 'rep_2', seriesReplayIds: ['rep_1', 'rep_2'] },
      closedOverlay: null,
    });
    // Back from History -> Home
    expect(h.browserBack()).toEqual({
      type: 'navigate',
      route: { view: 'lobby', tab: 'home' },
      previousRoute: { view: 'lobby', tab: 'history' },
      closedOverlay: null,
    });
    // Forward back to History
    expect(h.browserForward()).toEqual({
      type: 'navigate',
      route: { view: 'lobby', tab: 'history' },
      previousRoute: { view: 'lobby', tab: 'home' },
      closedOverlay: null,
    });
  });

  it('falls back to Home when goBackOrFallback is triggered on a direct deep link', () => {
    const h = new FakeHistoryHarness('/settings');
    expect(h.router.canGoBack()).toBe(false);
    let fallbackRoute: AppRoute | null = null;
    h.router.goBackOrFallback({ view: 'lobby', tab: 'home' }, (r) => {
      fallbackRoute = r;
    });
    expect(fallbackRoute).toEqual({ view: 'lobby', tab: 'home' });
    expect(h.currentUrl()).toBe('/');
  });

  it('closes overlays first on Back swipe and removes stale modal entries when dismissed via UI', () => {
    const h = new FakeHistoryHarness('/history');
    h.router.pushOverlay('feedback');
    expect(h.stack).toHaveLength(2);
    expect(h.currentUrl()).toBe('/history');

    // Back swipe closes only the Feedback modal without leaving History.
    expect(h.browserBack()).toEqual({ type: 'close_overlay', overlay: 'feedback' });
    expect(h.currentUrl()).toBe('/history');
    expect(h.router.getCurrentOverlay()).toBeNull();

    // Forwarding onto a closed/stale overlay strips it cleanly instead of reopening modal.
    expect(h.browserForward()).toEqual({ type: 'noop' });
    expect(h.stack[h.cursor]?.state.overlay).toBeNull();

    // Closing overlay via X / Cancel pops cleanly so Back goes straight to underlying route.
    h.router.push({ view: 'replay', replayId: 'rep_9' });
    h.router.pushOverlay('replay_inspect');
    h.router.dismissOverlay('replay_inspect');
    h.flushAsyncBacks();
    expect(h.router.getCurrentOverlay()).toBeNull();
    expect(h.currentUrl()).toBe('/replay/rep_9');

    // Queued route push right after dismissOverlay executes cleanly once popstate arrives.
    h.router.pushOverlay('feedback');
    h.router.dismissOverlay('feedback');
    h.router.push({ view: 'settings' });
    h.flushAsyncBacks();
    expect(h.currentUrl()).toBe('/settings');
    expect(h.router.getCurrentOverlay()).toBeNull();
  });

  it('replaces overlay entry cleanly when confirming leave_match and supports restoreBlockedNavigation', () => {
    const h = new FakeHistoryHarness('/');
    h.router.push({ view: 'match', matchId: 'm_live_1' });

    // User swipes back during live 1v1 match -> app blocks leaving and restores match entry + opens confirm modal.
    const pop = h.browserBack();
    expect(pop?.type).toBe('navigate');
    h.router.restoreBlockedNavigation({ view: 'match', matchId: 'm_live_1' });
    h.router.pushOverlay('confirm_leave_match');
    expect(h.router.getCurrentOverlay()).toBe('confirm_leave_match');
    expect(h.currentUrl()).toBe('/match');

    // Accepting "Forfeit & Leave" replaces the confirm overlay entry cleanly with Home (no stale modal entry).
    h.router.push({ view: 'lobby', tab: 'home' });
    expect(h.currentUrl()).toBe('/');
    expect(h.router.getCurrentOverlay()).toBeNull();
    expect(h.stack[h.cursor]?.state.overlay).toBeNull();
  });

  it('preserves replay perspectiveUserId and seriesReplayIds across navigation, popstate, and reload init', () => {
    const h = new FakeHistoryHarness('/');
    h.router.push({
      view: 'replay',
      replayId: 'rep_1',
      seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
      perspectiveUserId: 'u_bob',
    });
    h.router.replace({
      view: 'replay',
      replayId: 'rep_2',
      seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
      perspectiveUserId: 'u_bob',
    });
    expect(h.router.getCurrentRoute()).toEqual({
      view: 'replay',
      replayId: 'rep_2',
      seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
      perspectiveUserId: 'u_bob',
    });

    // Reloading on the same replay route hydrates seriesReplayIds and perspectiveUserId from history.state.
    h.router.init({ view: 'replay', replayId: 'rep_2' });
    expect(h.router.getCurrentRoute()).toEqual({
      view: 'replay',
      replayId: 'rep_2',
      seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
      perspectiveUserId: 'u_bob',
    });

    // Pushing same replayId with a different perspectiveUserId updates the history route cleanly.
    h.router.push({
      view: 'replay',
      replayId: 'rep_2',
      seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
      perspectiveUserId: 'u_alice',
    });
    expect(h.router.getCurrentRoute()).toEqual({
      view: 'replay',
      replayId: 'rep_2',
      seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
      perspectiveUserId: 'u_alice',
    });
    expect(h.browserBack()).toEqual({
      type: 'navigate',
      route: {
        view: 'replay',
        replayId: 'rep_2',
        seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
        perspectiveUserId: 'u_bob',
      },
      previousRoute: {
        view: 'replay',
        replayId: 'rep_2',
        seriesReplayIds: ['rep_1', 'rep_2', 'rep_3'],
        perspectiveUserId: 'u_alice',
      },
      closedOverlay: null,
    });
  });

  it('transitions directly from replay inspect overlay into a live match without calling history.back()', () => {
    const h = new FakeHistoryHarness('/');
    h.router.push({ view: 'replay', replayId: 'rep_live_q' });
    h.router.pushOverlay('replay_inspect');
    expect(h.router.getCurrentOverlay()).toBe('replay_inspect');

    h.backCalls = 0;
    h.router.push({ view: 'match', matchId: 'm_live' });
    expect(h.backCalls).toBe(0);
    expect(h.router.getCurrentRoute()).toEqual({ view: 'match', matchId: 'm_live' });
    expect(h.router.getCurrentOverlay()).toBeNull();
    expect(h.currentUrl()).toBe('/match');
  });
});
