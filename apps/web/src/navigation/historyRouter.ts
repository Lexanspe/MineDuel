import type { PrimaryTab } from '../views/brandNav';

export type AppRoute =
  | { readonly view: 'lobby'; readonly tab: PrimaryTab }
  | { readonly view: 'settings' }
  | { readonly view: 'profile'; readonly username: string | null }
  | { readonly view: 'solo'; readonly subView: 'menu' | 'play' }
  | { readonly view: 'daily'; readonly subView: 'overview' | 'play' }
  | {
      readonly view: 'replay';
      readonly replayId: string | null;
      readonly seriesReplayIds?: readonly string[];
      readonly perspectiveUserId?: string;
    }
  | { readonly view: 'room'; readonly roomCode: string }
  | { readonly view: 'tournament'; readonly code: string | null }
  | { readonly view: 'match'; readonly matchId: string }
  | { readonly view: 'debug_lab' };

export type OverlayKind =
  | 'feedback'
  | 'replay_inspect'
  | 'confirm_leave_match'
  | 'confirm_leave_queue'
  | 'auth';

export interface HistoryEntryState {
  readonly __mineduel: true;
  readonly index: number;
  readonly route: AppRoute;
  readonly overlay: OverlayKind | null;
}

export type PopDecision =
  | { readonly type: 'noop' }
  | { readonly type: 'close_overlay'; readonly overlay: OverlayKind }
  | {
      readonly type: 'navigate';
      readonly route: AppRoute;
      readonly previousRoute: AppRoute;
      readonly closedOverlay: OverlayKind | null;
    };

export interface HistoryAdapter {
  getState(): unknown;
  getPathname(): string;
  getSearch(): string;
  pushState(state: HistoryEntryState, url: string): void;
  replaceState(state: HistoryEntryState, url: string): void;
  back(): void;
}

type QueuedAction =
  | { readonly type: 'push'; readonly route: AppRoute }
  | { readonly type: 'replace'; readonly route: AppRoute }
  | { readonly type: 'overlay'; readonly overlay: OverlayKind };

const OVERLAY_KINDS = new Set<OverlayKind>([
  'feedback',
  'replay_inspect',
  'confirm_leave_match',
  'confirm_leave_queue',
  'auth',
]);

function normalizePathname(raw: string): string {
  if (!raw || raw === '/') return '/';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

export function routeToUrl(route: AppRoute): string {
  switch (route.view) {
    case 'lobby':
      if (route.tab === 'play') return '/play';
      if (route.tab === 'leaderboard') return '/leaderboard';
      if (route.tab === 'history') return '/history';
      return '/';
    case 'settings':
      return '/settings';
    case 'profile':
      return route.username ? `/profile/${encodeURIComponent(route.username)}` : '/profile';
    case 'solo':
      return route.subView === 'play' ? '/solo/play' : '/solo';
    case 'daily':
      return route.subView === 'play' ? '/daily/play' : '/daily';
    case 'replay':
      return route.replayId ? `/replay/${encodeURIComponent(route.replayId)}` : '/replay/local';
    case 'room':
      return `/?room=${encodeURIComponent(route.roomCode)}`;
    case 'tournament':
      return route.code ? `/tournaments/${encodeURIComponent(route.code)}` : '/tournaments';
    case 'match':
      return '/match';
    case 'debug_lab':
      return '/debug-lab';
  }
}

export function parseUrlToRoute(pathname: string, search: string): AppRoute {
  const params = new URLSearchParams(search);
  const room = params.get('room')?.trim().toUpperCase();
  if (room) {
    return { view: 'room', roomCode: room };
  }
  const tournament = params.get('tournament')?.trim().toUpperCase();
  if (tournament) {
    return { view: 'tournament', code: tournament };
  }

  const cleanPath = normalizePathname(pathname);
  if (cleanPath === '/play') {
    return { view: 'lobby', tab: 'play' };
  }
  if (cleanPath === '/leaderboard') {
    return { view: 'lobby', tab: 'leaderboard' };
  }
  if (cleanPath === '/history') {
    return { view: 'lobby', tab: 'history' };
  }
  if (cleanPath === '/settings') {
    return { view: 'settings' };
  }
  if (cleanPath === '/solo/play') {
    return { view: 'solo', subView: 'play' };
  }
  if (cleanPath === '/solo') {
    return { view: 'solo', subView: 'menu' };
  }
  if (cleanPath === '/daily/play') {
    return { view: 'daily', subView: 'play' };
  }
  if (cleanPath === '/daily') {
    return { view: 'daily', subView: 'overview' };
  }
  if (cleanPath === '/tournaments') {
    return { view: 'tournament', code: null };
  }
  if (cleanPath.startsWith('/tournaments/')) {
    const raw = cleanPath.slice('/tournaments/'.length);
    if (!raw) return { view: 'tournament', code: null };
    try {
      return { view: 'tournament', code: decodeURIComponent(raw).toUpperCase() };
    } catch {
      return { view: 'tournament', code: raw.toUpperCase() };
    }
  }
  if (cleanPath === '/profile') {
    return { view: 'profile', username: null };
  }
  if (cleanPath.startsWith('/profile/')) {
    const raw = cleanPath.slice('/profile/'.length);
    if (!raw) return { view: 'profile', username: null };
    try {
      return { view: 'profile', username: decodeURIComponent(raw) };
    } catch {
      return { view: 'profile', username: raw };
    }
  }
  if (cleanPath === '/replay/local') {
    return { view: 'replay', replayId: null };
  }
  if (cleanPath.startsWith('/replay/')) {
    const raw = cleanPath.slice('/replay/'.length);
    if (!raw) return { view: 'replay', replayId: null };
    try {
      return { view: 'replay', replayId: decodeURIComponent(raw) };
    } catch {
      return { view: 'replay', replayId: raw };
    }
  }
  if (cleanPath === '/match') {
    return { view: 'match', matchId: '' };
  }
  if (cleanPath === '/debug-lab') {
    return { view: 'debug_lab' };
  }
  return { view: 'lobby', tab: 'home' };
}

export function routesEqual(a: AppRoute, b: AppRoute): boolean {
  if (a.view !== b.view) return false;
  switch (a.view) {
    case 'lobby':
      return b.view === 'lobby' && a.tab === b.tab;
    case 'settings':
      return true;
    case 'profile':
      return b.view === 'profile' && (a.username?.toLowerCase() ?? null) === (b.username?.toLowerCase() ?? null);
    case 'solo':
      return b.view === 'solo' && a.subView === b.subView;
    case 'daily':
      return b.view === 'daily' && a.subView === b.subView;
    case 'replay':
      return (
        b.view === 'replay' &&
        a.replayId === b.replayId &&
        (a.perspectiveUserId ?? undefined) === (b.perspectiveUserId ?? undefined)
      );
    case 'room':
      return b.view === 'room' && a.roomCode === b.roomCode;
    case 'tournament':
      return b.view === 'tournament' && (a.code?.toUpperCase() ?? null) === (b.code?.toUpperCase() ?? null);
    case 'match':
      return b.view === 'match' && a.matchId === b.matchId;
    case 'debug_lab':
      return true;
  }
}

function cloneRoute(route: AppRoute): AppRoute {
  if (route.view === 'replay' && route.seriesReplayIds) {
    return { ...route, seriesReplayIds: [...route.seriesReplayIds] };
  }
  return { ...route };
}

function isValidRoute(value: unknown): value is AppRoute {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  switch (r.view) {
    case 'lobby':
      return r.tab === 'home' || r.tab === 'play' || r.tab === 'leaderboard' || r.tab === 'history';
    case 'settings':
      return true;
    case 'profile':
      return r.username === null || typeof r.username === 'string';
    case 'solo':
      return r.subView === 'menu' || r.subView === 'play';
    case 'daily':
      return r.subView === 'overview' || r.subView === 'play';
    case 'replay':
      return (
        (r.replayId === null || typeof r.replayId === 'string') &&
        (r.seriesReplayIds === undefined ||
          (Array.isArray(r.seriesReplayIds) && r.seriesReplayIds.every((id) => typeof id === 'string'))) &&
        (r.perspectiveUserId === undefined || typeof r.perspectiveUserId === 'string')
      );
    case 'room':
      return typeof r.roomCode === 'string';
    case 'tournament':
      return r.code === null || typeof r.code === 'string';
    case 'match':
      return typeof r.matchId === 'string';
    case 'debug_lab':
      return true;
    default:
      return false;
  }
}

function isHistoryEntryState(raw: unknown): raw is HistoryEntryState {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Record<string, unknown>;
  if (s.__mineduel !== true) return false;
  if (typeof s.index !== 'number' || !Number.isInteger(s.index) || s.index < 0) return false;
  if (!isValidRoute(s.route)) return false;
  if (s.overlay !== null && (typeof s.overlay !== 'string' || !OVERLAY_KINDS.has(s.overlay as OverlayKind))) {
    return false;
  }
  return true;
}

function createBrowserHistoryAdapter(): HistoryAdapter {
  return {
    getState: () => window.history.state,
    getPathname: () => window.location.pathname,
    getSearch: () => window.location.search,
    pushState: (state, url) => window.history.pushState(state, '', url),
    replaceState: (state, url) => window.history.replaceState(state, '', url),
    back: () => window.history.back(),
  };
}

/**
 * Centralized History API state manager.
 * Keeps route and transient overlay entries synchronized without duplicate consecutive entries
 * or stale modal entries when closing overlays via buttons.
 */
export class HistoryRouter {
  private readonly adapter: HistoryAdapter;
  private minIndex = 0;
  private currentIndex = 0;
  private currentRoute: AppRoute = { view: 'lobby', tab: 'home' };
  private currentOverlay: OverlayKind | null = null;
  private readonly entries = new Map<number, AppRoute>();
  private pendingDismissToIndex: number | null = null;
  private queuedActionAfterDismiss: QueuedAction | null = null;

  constructor(adapter?: HistoryAdapter) {
    this.adapter = adapter ?? createBrowserHistoryAdapter();
  }

  getCurrentRoute(): AppRoute {
    return this.currentRoute;
  }

  getCurrentOverlay(): OverlayKind | null {
    return this.currentOverlay;
  }

  canGoBack(): boolean {
    return this.currentIndex > this.minIndex;
  }

  peekBackRoute(): AppRoute | null {
    if (this.currentIndex <= this.minIndex) return null;
    return this.entries.get(this.currentIndex - 1) ?? null;
  }

  init(initialRoute: AppRoute): void {
    const existing = this.adapter.getState();
    const validExisting = isHistoryEntryState(existing) ? existing : null;
    const startIdx = validExisting ? validExisting.index : 0;
    let resolvedInitial = cloneRoute(initialRoute);
    if (
      validExisting &&
      validExisting.route.view === 'replay' &&
      resolvedInitial.view === 'replay' &&
      validExisting.route.replayId === resolvedInitial.replayId
    ) {
      resolvedInitial = cloneRoute({
        ...resolvedInitial,
        ...(resolvedInitial.seriesReplayIds === undefined && validExisting.route.seriesReplayIds
          ? { seriesReplayIds: validExisting.route.seriesReplayIds }
          : {}),
        ...(resolvedInitial.perspectiveUserId === undefined && validExisting.route.perspectiveUserId
          ? { perspectiveUserId: validExisting.route.perspectiveUserId }
          : {}),
      });
    }
    this.minIndex = startIdx;
    this.currentIndex = startIdx;
    this.currentRoute = resolvedInitial;
    this.currentOverlay = null;
    this.pendingDismissToIndex = null;
    this.queuedActionAfterDismiss = null;
    this.entries.clear();
    this.entries.set(this.currentIndex, this.currentRoute);
    this.adapter.replaceState(
      {
        __mineduel: true,
        index: this.currentIndex,
        route: this.currentRoute,
        overlay: null,
      },
      routeToUrl(this.currentRoute),
    );
  }

  push(route: AppRoute): void {
    const next = cloneRoute(route);
    if (this.pendingDismissToIndex !== null) {
      this.queuedActionAfterDismiss = { type: 'push', route: next };
      return;
    }
    if (this.currentOverlay !== null) {
      if (routesEqual(this.currentRoute, next)) {
        this.dismissOverlay();
        return;
      }
      this.currentOverlay = null;
      this.currentRoute = next;
      this.entries.set(this.currentIndex, next);
      this.adapter.replaceState(
        {
          __mineduel: true,
          index: this.currentIndex,
          route: next,
          overlay: null,
        },
        routeToUrl(next),
      );
      return;
    }
    if (routesEqual(this.currentRoute, next)) {
      return;
    }
    this.currentIndex += 1;
    this.pruneForwardEntries();
    this.currentRoute = next;
    this.entries.set(this.currentIndex, next);
    this.adapter.pushState(
      {
        __mineduel: true,
        index: this.currentIndex,
        route: next,
        overlay: null,
      },
      routeToUrl(next),
    );
  }

  replace(route: AppRoute): void {
    const next = cloneRoute(route);
    if (this.pendingDismissToIndex !== null) {
      this.queuedActionAfterDismiss = { type: 'replace', route: next };
      return;
    }
    this.currentOverlay = null;
    this.currentRoute = next;
    this.entries.set(this.currentIndex, next);
    this.adapter.replaceState(
      {
        __mineduel: true,
        index: this.currentIndex,
        route: next,
        overlay: null,
      },
      routeToUrl(next),
    );
  }

  pushOverlay(kind: OverlayKind): void {
    if (this.pendingDismissToIndex !== null) {
      this.queuedActionAfterDismiss = { type: 'overlay', overlay: kind };
      return;
    }
    if (this.currentOverlay === kind) {
      return;
    }
    if (this.currentOverlay !== null) {
      this.currentOverlay = kind;
      this.adapter.replaceState(
        {
          __mineduel: true,
          index: this.currentIndex,
          route: this.currentRoute,
          overlay: kind,
        },
        routeToUrl(this.currentRoute),
      );
      return;
    }
    this.currentIndex += 1;
    this.pruneForwardEntries();
    this.currentOverlay = kind;
    this.entries.set(this.currentIndex, this.currentRoute);
    this.adapter.pushState(
      {
        __mineduel: true,
        index: this.currentIndex,
        route: this.currentRoute,
        overlay: kind,
      },
      routeToUrl(this.currentRoute),
    );
  }

  dismissOverlay(kind?: OverlayKind): void {
    if (this.currentOverlay === null) return;
    if (kind !== undefined && this.currentOverlay !== kind) return;
    this.currentOverlay = null;
    if (this.currentIndex > this.minIndex) {
      this.pendingDismissToIndex = this.currentIndex - 1;
      this.adapter.back();
    } else {
      this.adapter.replaceState(
        {
          __mineduel: true,
          index: this.currentIndex,
          route: this.currentRoute,
          overlay: null,
        },
        routeToUrl(this.currentRoute),
      );
    }
  }

  restoreBlockedNavigation(route: AppRoute): void {
    const restored = cloneRoute(route);
    this.currentIndex += 1;
    this.pruneForwardEntries();
    this.currentRoute = restored;
    this.currentOverlay = null;
    this.entries.set(this.currentIndex, restored);
    this.adapter.pushState(
      {
        __mineduel: true,
        index: this.currentIndex,
        route: restored,
        overlay: null,
      },
      routeToUrl(restored),
    );
  }

  goBackOrFallback(fallbackRoute: AppRoute, onFallback: (route: AppRoute) => void): void {
    if (this.pendingDismissToIndex !== null) {
      this.queuedActionAfterDismiss = { type: 'replace', route: cloneRoute(fallbackRoute) };
      return;
    }
    if (this.currentIndex > this.minIndex) {
      this.adapter.back();
      return;
    }
    const next = cloneRoute(fallbackRoute);
    this.replace(next);
    onFallback(next);
  }

  handlePopState(rawState: unknown, pathname: string, search: string): PopDecision {
    const target: HistoryEntryState = isHistoryEntryState(rawState)
      ? rawState
      : {
          __mineduel: true,
          index: this.minIndex,
          route: parseUrlToRoute(pathname, search),
          overlay: null,
        };

    if (this.pendingDismissToIndex !== null) {
      this.pendingDismissToIndex = null;
      this.currentIndex = target.index;
      this.currentRoute = cloneRoute(target.route);
      this.currentOverlay = target.overlay;
      this.entries.set(this.currentIndex, this.currentRoute);
      const queued = this.queuedActionAfterDismiss;
      this.queuedActionAfterDismiss = null;
      if (queued) {
        if (queued.type === 'push') {
          this.push(queued.route);
        } else if (queued.type === 'replace') {
          this.replace(queued.route);
        } else {
          this.pushOverlay(queued.overlay);
        }
      }
      return { type: 'noop' };
    }

    const previousRoute = this.currentRoute;
    const closedOverlay = this.currentOverlay;

    if (closedOverlay !== null && target.overlay === null && routesEqual(target.route, previousRoute)) {
      this.currentIndex = target.index;
      this.currentOverlay = null;
      return { type: 'close_overlay', overlay: closedOverlay };
    }

    // Never resurrect a closed/stale overlay when navigating Forward through history.
    if (target.overlay !== null && target.index > this.currentIndex) {
      const strippedRoute = cloneRoute(target.route);
      this.currentIndex = target.index;
      this.currentRoute = strippedRoute;
      this.currentOverlay = null;
      this.entries.set(this.currentIndex, strippedRoute);
      this.adapter.replaceState(
        {
          __mineduel: true,
          index: this.currentIndex,
          route: strippedRoute,
          overlay: null,
        },
        routeToUrl(strippedRoute),
      );
      if (routesEqual(previousRoute, strippedRoute)) {
        return { type: 'noop' };
      }
      return {
        type: 'navigate',
        route: strippedRoute,
        previousRoute,
        closedOverlay,
      };
    }

    const nextRoute = cloneRoute(target.route);
    this.currentIndex = target.index;
    this.currentRoute = nextRoute;
    this.currentOverlay = null;
    this.entries.set(this.currentIndex, nextRoute);
    return {
      type: 'navigate',
      route: nextRoute,
      previousRoute,
      closedOverlay,
    };
  }

  private pruneForwardEntries(): void {
    for (const key of this.entries.keys()) {
      if (key >= this.currentIndex) {
        this.entries.delete(key);
      }
    }
  }
}
