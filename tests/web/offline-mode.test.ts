import { describe, expect, it, vi } from 'vitest';
import { createMemoryStorage, GameClient, type ClientSnapshot } from '@minesweeper/client-sdk';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import {
  formatOfflineAwareError,
  isLikelyNetworkError,
  NetworkStatusTracker,
} from '../../apps/web/src/offline/networkStatus';
import { canRegisterServiceWorker } from '../../apps/web/src/offline/registerSw';
import {
  buildWebManifestJson,
  classifySwRequest,
  generateServiceWorkerScript,
} from '../../apps/web/src/offline/swRules';
import {
  applySiteColorPreset,
  clearPendingSettingsSync,
  loadPendingSettingsSync,
  PENDING_SETTINGS_SYNC_KEY,
  savePendingSettingsSync,
} from '../../apps/web/src/settings/preferences';
import { SoloRunStore } from '../../apps/web/src/solo/soloStorage';
import { AuthBarController } from '../../apps/web/src/views/authBar';
import { LobbyViewController } from '../../apps/web/src/views/lobbyView';
import { ProfileViewController } from '../../apps/web/src/views/profileView';
import { ReplayViewController } from '../../apps/web/src/views/replayView';
import { SettingsViewController } from '../../apps/web/src/views/settingsView';
import { SoloViewController } from '../../apps/web/src/views/soloView';

function makeSnap(overrides: Partial<ClientSnapshot> = {}): ClientSnapshot {
  return {
    token: null,
    user: null,
    connectionStatus: 'DISCONNECTED',
    onlineCount: 42,
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    ...overrides,
  };
}

function makeFakeLocalStorage() {
  const store = new Map<string, string>();
  return {
    store,
    storage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
}

describe('Offline Mode & Service Worker', () => {
  it('classifies requests into bypass, navigation, and static asset strategies', () => {
    const origin = 'https://mineduel.example';
    expect(classifySwRequest(new URL(`${origin}/api/leaderboard`), origin, 'GET')).toBe('bypass');
    expect(classifySwRequest(new URL(`${origin}/api/feedback`), origin, 'POST')).toBe('bypass');
    expect(classifySwRequest(new URL(`${origin}/ws`), origin, 'GET')).toBe('bypass');
    expect(classifySwRequest(new URL(`${origin}/ws/presence`), origin, 'GET')).toBe('bypass');
    expect(classifySwRequest(new URL(`${origin}/sw.js`), origin, 'GET')).toBe('bypass');
    expect(classifySwRequest(new URL('https://other.example/assets/a.js'), origin, 'GET')).toBe('bypass');
    expect(classifySwRequest(new URL(`${origin}/assets/index-abc123.js`), origin, 'POST')).toBe('bypass');
    expect(classifySwRequest(new URL('chrome-extension://abc/app.js'), origin, 'GET')).toBe('bypass');

    expect(classifySwRequest(new URL(`${origin}/`), origin, 'GET', 'navigate')).toBe('navigation');
    expect(classifySwRequest(new URL(`${origin}/index.html`), origin, 'GET')).toBe('navigation');
    expect(classifySwRequest(new URL(`${origin}/solo`), origin, 'GET')).toBe('navigation');
    expect(classifySwRequest(new URL(`${origin}/settings`), origin, 'GET')).toBe('navigation');
    expect(classifySwRequest(new URL(`${origin}/profile/Alice`), origin, 'GET')).toBe('navigation');

    expect(classifySwRequest(new URL(`${origin}/assets/index-abc123.js`), origin, 'GET')).toBe('asset');
    expect(classifySwRequest(new URL(`${origin}/assets/index-abc123.css`), origin, 'GET')).toBe('asset');
    expect(classifySwRequest(new URL(`${origin}/manifest.webmanifest`), origin, 'GET')).toBe('asset');
    expect(classifySwRequest(new URL(`${origin}/fonts/plex.woff2`), origin, 'GET')).toBe('asset');
  });

  it('generates valid manifest JSON and self-contained service worker script', () => {
    const manifest = JSON.parse(buildWebManifestJson()) as Record<string, unknown>;
    expect(manifest.name).toBe('MineDuel');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#262522');
    expect(manifest.theme_color).toBe('#262522');

    const sw = generateServiceWorkerScript({
      cacheVersion: 'mineduel-v1-deadbeef',
      precacheUrls: ['./', './index.html', './manifest.webmanifest', './assets/index-123.js'],
    });
    expect(sw).toContain("const CACHE_NAME = \"mineduel-v1-deadbeef\"");
    expect(sw).toContain('./assets/index-123.js');
    expect(sw).toContain('skipWaiting()');
    expect(sw).toContain('clients.claim()');
    expect(sw).toContain('caches.delete(key)');
    expect(sw).toContain("pathname.startsWith('/api/')");
    expect(sw).toContain("pathname === '/ws'");
    expect(sw).toContain("pathname === '/sw.js'");
    expect(sw).toContain("caches.match('./index.html')");
    expect(sw).toContain('caches.match(event.request)');
  });

  it('gates service worker registration to production HTTPS or localhost', () => {
    expect(
      canRegisterServiceWorker({
        isProd: true,
        hasServiceWorker: true,
        protocol: 'https:',
        hostname: 'mineduel.example',
      }),
    ).toBe(true);
    expect(
      canRegisterServiceWorker({
        isProd: true,
        hasServiceWorker: true,
        protocol: 'http:',
        hostname: 'localhost',
      }),
    ).toBe(true);
    expect(
      canRegisterServiceWorker({
        isProd: true,
        hasServiceWorker: true,
        protocol: 'http:',
        hostname: '127.0.0.1',
      }),
    ).toBe(true);
    expect(
      canRegisterServiceWorker({
        isProd: false,
        hasServiceWorker: true,
        protocol: 'https:',
        hostname: 'mineduel.example',
      }),
    ).toBe(false);
    expect(
      canRegisterServiceWorker({
        isProd: true,
        hasServiceWorker: true,
        protocol: 'file:',
        hostname: '',
      }),
    ).toBe(false);
    expect(
      canRegisterServiceWorker({
        isProd: true,
        hasServiceWorker: true,
        protocol: 'http:',
        hostname: '192.168.1.5',
      }),
    ).toBe(false);
  });

  it('tracks offline/online transitions cleanly and detects network errors', () => {
    const tracker = new NetworkStatusTracker(true);
    const events: boolean[] = [];
    const unsubscribe = tracker.subscribe((offline) => events.push(offline));

    expect(tracker.isOffline()).toBe(false);
    tracker.reportNetworkFailure();
    tracker.reportNetworkFailure(); // duplicate does not re-emit
    expect(tracker.isOffline()).toBe(true);
    tracker.reportNetworkSuccess();
    expect(tracker.isOffline()).toBe(false);
    tracker.reportNavigatorStatus(false);
    expect(tracker.isOffline()).toBe(true);
    tracker.reportNavigatorStatus(true);
    expect(tracker.isOffline()).toBe(false);
    expect(events).toEqual([true, false, true, false]);

    unsubscribe();
    tracker.reportNavigatorStatus(false);
    expect(events).toEqual([true, false, true, false]);

    expect(isLikelyNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isLikelyNetworkError(new Error('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isLikelyNetworkError(new Error('Invalid credentials'))).toBe(false);
  });

  it('persists, validates, and clears pending offline settings sync patches safely', () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const { store, storage } = makeFakeLocalStorage();
    (globalThis as { window?: unknown }).window = { localStorage: storage };
    try {
      expect(loadPendingSettingsSync()).toEqual({});

      savePendingSettingsSync({
        soundPreset: 'thock',
        soundVolume: 1.5,
        enableAnimations: false,
        leftClickChord: true,
        matchProgressDisplay: 'opponent',
        dangerAlertEnabled: false,
      });
      expect(loadPendingSettingsSync()).toEqual({
        soundPreset: 'thock',
        soundVolume: 1,
        enableAnimations: false,
        leftClickChord: true,
        matchProgressDisplay: 'opponent',
        dangerAlertEnabled: false,
      });

      // Corrupted JSON recovers cleanly without throwing.
      store.set(PENDING_SETTINGS_SYNC_KEY, '{bad json');
      expect(loadPendingSettingsSync()).toEqual({});

      // Invalid fields are dropped.
      store.set(
        PENDING_SETTINGS_SYNC_KEY,
        JSON.stringify({ soundPreset: 'bogus', matchProgressDisplay: 'invalid', leftClickChord: false }),
      );
      expect(loadPendingSettingsSync()).toEqual({ leftClickChord: false });

      clearPendingSettingsSync();
      expect(store.has(PENDING_SETTINGS_SYNC_KEY)).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('renders unobtrusive Offline indicators and gates online-only UI while keeping Solo and local Settings active', () => {
    let offline = true;
    let pendingSync = true;
    const fakeClient = {
      getSnapshot: () => makeSnap(),
      getServerNowMs: () => Date.now(),
      fetchLeaderboard: vi.fn(),
      fetchRecentMatches: vi.fn(),
    } as unknown as GameClient;

    const authBar = new AuthBarController(
      fakeClient,
      () => {},
      () => {},
      () => true,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => 'play',
      () => {},
      undefined,
      undefined,
      () => false,
      () => false,
      () => {},
      () => offline,
    );
    const offlineAuthKey = authBar.getRenderKey(makeSnap());
    const authOfflineHtml = authBar.render(makeSnap());
    expect(authOfflineHtml).toContain('id="topbar-conn-status"');
    expect(authOfflineHtml).toContain('Offline');
    expect(authOfflineHtml).toMatch(/id="online-players-indicator"[^>]*hidden/);
    expect(authOfflineHtml).toMatch(/id="btn-open-login"[^>]*disabled/);

    const lobby = new LobbyViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => true,
      undefined,
      () => {},
      () => null,
      () => {},
      () => null,
      () => {},
      () => offline,
    );
    lobby.setActiveTab('play');
    const playHtml = lobby.render(makeSnap());
    expect(playHtml).toContain('Offline — connect to play online');
    expect(playHtml).toMatch(/id="btn-play-find-match"[^>]*disabled/);
    expect(playHtml).toMatch(/id="btn-create-room"[^>]*disabled/);
    expect(playHtml).toMatch(/id="join-room-code"[^>]*disabled/);
    expect(playHtml).toMatch(/id="btn-join-room"[^>]*disabled/);
    expect(playHtml).toMatch(/id="btn-hero-guest"[^>]*disabled/);
    expect(playHtml).toContain('Offline Ready');
    expect(playHtml).not.toMatch(/id="btn-open-solo"[^>]*disabled/);

    lobby.setActiveTab('leaderboard');
    const lbHtml = lobby.render(makeSnap());
    expect(lbHtml).toContain('Offline — connect to view the leaderboard.');
    expect(lbHtml).toMatch(/id="btn-refresh-data"[^>]*disabled/);
    void lobby.refreshData();
    expect(fakeClient.fetchLeaderboard).not.toHaveBeenCalled();

    lobby.setActiveTab('history');
    const histHtml = lobby.render(makeSnap());
    expect(histHtml).toContain('Offline — connect to view online match history.');
    expect(histHtml).toMatch(/id="btn-history-signin"[^>]*disabled/);

    const settings = new SettingsViewController({
      sound: new SoundEngine(),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isOffline: () => offline,
      hasPendingSettingsSync: () => pendingSync,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });
    const settingsHtml = settings.render(
      makeSnap({
        token: 'tok',
        user: {
          userId: 'u1',
          username: 'Alice',
          isGuest: false,
          noGuessElo: 1200,
          classicElo: 1200,
          noGuessWins: 0,
          noGuessLosses: 0,
          noGuessDraws: 0,
          classicWins: 0,
          classicLosses: 0,
          classicDraws: 0,
          isProfilePublic: true,
          createdAtMs: 0,
        },
      }),
    );
    expect(settingsHtml).toContain('Offline — local changes pending sync.');
    expect(settingsHtml).toMatch(/id="btn-settings-visibility"[^>]*disabled/);
    expect(settingsHtml).toMatch(/id="btn-settings-feedback"[^>]*disabled/);
    expect(settingsHtml).not.toMatch(/id="btn-settings-theme-clean"[^>]*disabled/);

    // Restoring online restores normal chrome cleanly.
    offline = false;
    pendingSync = false;
    expect(authBar.getRenderKey(makeSnap())).not.toBe(offlineAuthKey);
    const authOnlineHtml = authBar.render(makeSnap());
    expect(authOnlineHtml).not.toContain('id="topbar-conn-status"');
    expect(authOnlineHtml).not.toMatch(/id="btn-open-login"[^>]*disabled/);
    lobby.setActiveTab('play');
    const playOnlineHtml = lobby.render(makeSnap({ connectionStatus: 'CONNECTED', user: { userId: 'u1', username: 'Alice', isGuest: false, noGuessElo: 1200, classicElo: 1200, noGuessWins: 0, noGuessLosses: 0, noGuessDraws: 0, classicWins: 0, classicLosses: 0, classicDraws: 0, isProfilePublic: true, createdAtMs: 0 } }));
    expect(playOnlineHtml).not.toContain('Offline — connect to play online');
    expect(playOnlineHtml).not.toMatch(/id="btn-play-find-match"[^>]*disabled/);
  });

  it('syncs meta theme-color and Android native system bar bridge for site theme presets', () => {
    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevWin = (globalThis as { window?: unknown }).window;
    const attrs = new Map<string, string>();
    const styles = new Map<string, string>();
    const metaEl = { name: 'theme-color', content: '' };
    const bridgeSpy = vi.fn();

    (globalThis as { document?: unknown }).document = {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        style: {
          setProperty: (k: string, v: string) => styles.set(k, v),
          removeProperty: (k: string) => styles.delete(k),
        },
      },
      querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? metaEl : null),
      createElement: () => metaEl,
      head: { appendChild: () => {} },
    };
    (globalThis as { window?: unknown }).window = {
      MineDuelAndroid: { setSystemBarsColor: bridgeSpy },
    };

    try {
      applySiteColorPreset('midnight');
      expect(metaEl.content).toBe('#171c26');
      expect(bridgeSpy).toHaveBeenLastCalledWith('#171c26', '#171c26', false);

      applySiteColorPreset('slate');
      expect(metaEl.content).toBe('#1f242b');
      expect(bridgeSpy).toHaveBeenLastCalledWith('#1f242b', '#1f242b', false);

      applySiteColorPreset('default');
      expect(metaEl.content).toBe('#262522');
      expect(bridgeSpy).toHaveBeenLastCalledWith('#262522', '#262522', false);

      applySiteColorPreset('parchment');
      expect(metaEl.content).toBe('#e8e2d5');
      expect(bridgeSpy).toHaveBeenLastCalledWith('#e8e2d5', '#e8e2d5', true);
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
      (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('preserves cached signed-in user offline and clears only on 401/403 or logout', async () => {
    const storage = createMemoryStorage();
    const user = {
      userId: 'u_cached',
      username: 'Lexanspe',
      isGuest: false,
      noGuessElo: 1300,
      classicElo: 1200,
      noGuessWins: 5,
      noGuessLosses: 2,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      isProfilePublic: true,
      createdAtMs: 1,
    };
    const fakeSocket = () => ({
      isOpen: false,
      send: () => {},
      close: () => {},
      onOpen: () => {},
      onMessage: () => {},
      onClose: () => {},
      onError: () => {},
    });

    const fetchMock = vi.fn<typeof fetch>();
    const client = new GameClient({
      apiBaseUrl: 'https://mineduel.example',
      wsBaseUrl: 'wss://mineduel.example/ws',
      socketFactory: fakeSocket,
      storage,
      fetchImpl: fetchMock,
    });

    // Successful login saves both token and cached user profile.
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ token: 'tok_123', user }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await client.login('Lexanspe', 'secret123');
    expect(storage.getItem('ms_comp_token')).toBe('tok_123');
    expect(JSON.parse(storage.getItem('ms_comp_user') ?? 'null')).toMatchObject({
      userId: 'u_cached',
      username: 'Lexanspe',
    });

    // Offline client hydrates cached user immediately without calling fetch.
    const offlineFetch = vi.fn<typeof fetch>();
    const offlineClient = new GameClient({
      apiBaseUrl: 'https://mineduel.example',
      wsBaseUrl: 'wss://mineduel.example/ws',
      socketFactory: fakeSocket,
      storage,
      fetchImpl: offlineFetch,
    });
    expect(offlineClient.hydrateCachedSession()).toBe(true);
    expect(offlineClient.getSnapshot().user?.username).toBe('Lexanspe');
    expect(offlineFetch).not.toHaveBeenCalled();

    // Network error during restoreSession preserves cached user & token.
    offlineFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await offlineClient.restoreSession()).toBe(false);
    expect(offlineClient.getSnapshot().user?.username).toBe('Lexanspe');
    expect(storage.getItem('ms_comp_token')).toBe('tok_123');

    // Transient 503 preserves cached user & token.
    offlineFetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    expect(await offlineClient.restoreSession()).toBe(false);
    expect(offlineClient.getSnapshot().user?.username).toBe('Lexanspe');
    expect(storage.getItem('ms_comp_token')).toBe('tok_123');

    // Real 401 clears stored token, cached user, and active user state.
    offlineFetch.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));
    expect(await offlineClient.restoreSession()).toBe(false);
    expect(offlineClient.getSnapshot().user).toBeNull();
    expect(offlineClient.getSnapshot().token).toBeNull();
    expect(storage.getItem('ms_comp_token')).toBeNull();
    expect(storage.getItem('ms_comp_user')).toBeNull();

    // Explicit logout clears both token and cached user.
    storage.setItem('ms_comp_token', 'tok_456');
    storage.setItem('ms_comp_user', JSON.stringify(user));
    offlineClient.hydrateCachedSession();
    offlineClient.logout();
    expect(storage.getItem('ms_comp_token')).toBeNull();
    expect(storage.getItem('ms_comp_user')).toBeNull();
    expect(offlineClient.getSnapshot().user).toBeNull();
  });

  it('supports manual Reconnect, periodic backoff probing, and preserves signed-in offline UI', async () => {
    vi.useFakeTimers();
    const prevDoc = (globalThis as { document?: unknown }).document;
    let visState: 'visible' | 'hidden' = 'visible';
    (globalThis as { document?: unknown }).document = {
      get visibilityState() {
        return visState;
      },
    };
    try {
      const tracker = new NetworkStatusTracker(false);
      const probe = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const onReconnected = vi.fn();
      const states: Array<{ offline: boolean; reconnecting: boolean }> = [];
      tracker.subscribe((offline, reconnecting) => states.push({ offline, reconnecting }));
      tracker.configureReconnect({ probe, onReconnected, delaysMs: [5000, 7500] });

      // Manual attempt while server still unreachable stays offline and schedules retry.
      expect(await tracker.attemptReconnect()).toBe(false);
      expect(tracker.isOffline()).toBe(true);
      expect(tracker.isReconnecting()).toBe(false);
      expect(onReconnected).not.toHaveBeenCalled();

      // When hidden, scheduled timer pauses without probing.
      visState = 'hidden';
      await vi.advanceTimersByTimeAsync(10000);
      expect(probe).toHaveBeenCalledTimes(1);

      // Next visible manual/auto probe succeeds -> exits offline mode & calls onReconnected.
      visState = 'visible';
      expect(await tracker.attemptReconnect()).toBe(true);
      expect(tracker.isOffline()).toBe(false);
      expect(tracker.isReconnecting()).toBe(false);
      expect(onReconnected).toHaveBeenCalledTimes(1);
      expect(states.some((s) => s.reconnecting)).toBe(true);
      tracker.destroy();
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
      vi.useRealTimers();
    }

    // Signed-in cached user stays visible offline without guest/sign-in prompts, with Reconnect button.
    const onRetry = vi.fn();
    let reconnecting = false;
    const cachedUserSnap = makeSnap({
      token: 'tok',
      connectionStatus: 'DISCONNECTED',
      user: {
        userId: 'u1',
        username: 'Lexanspe',
        isGuest: false,
        noGuessElo: 1200,
        classicElo: 1200,
        noGuessWins: 0,
        noGuessLosses: 0,
        noGuessDraws: 0,
        classicWins: 0,
        classicLosses: 0,
        classicDraws: 0,
        isProfilePublic: true,
        createdAtMs: 0,
      },
    });
    const fakeClient = {
      getSnapshot: () => cachedUserSnap,
      getServerNowMs: () => Date.now(),
      clearError: vi.fn(),
    } as unknown as GameClient;

    const authBar = new AuthBarController(
      fakeClient,
      () => {},
      () => {},
      () => true,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => 'play',
      () => {},
      undefined,
      undefined,
      () => false,
      () => false,
      () => {},
      () => true,
      () => reconnecting,
      onRetry,
    );
    const barHtml = authBar.render(cachedUserSnap);
    expect(barHtml).toContain('Lexanspe');
    expect(barHtml).not.toContain('id="btn-open-login"');
    expect(barHtml).toContain('id="topbar-conn-status"');
    expect(barHtml).toContain('id="btn-offline-reconnect"');
    expect(barHtml).toContain('Reconnect');

    reconnecting = true;
    const barSpinHtml = authBar.render(cachedUserSnap);
    expect(barSpinHtml).toContain('Connecting...');
    expect(barSpinHtml).toMatch(/id="btn-offline-reconnect"[^>]*disabled/);

    reconnecting = false;
    const lobby = new LobbyViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => true,
      undefined,
      () => {},
      () => null,
      () => {},
      () => null,
      () => {},
      () => true,
      undefined,
      undefined,
      () => reconnecting,
      onRetry,
    );
    lobby.setActiveTab('play');
    const lobbyHtml = lobby.render(cachedUserSnap);
    expect(lobbyHtml).not.toContain('id="btn-hero-guest"');
    expect(lobbyHtml).not.toContain('id="btn-hero-register"');
    expect(lobbyHtml).toContain('id="btn-lobby-reconnect"');
    expect(lobbyHtml).toContain('Offline — connect to play online');
  });

  it('formats offline-aware errors without leaking raw Failed to fetch', () => {
    expect(
      formatOfflineAwareError(
        new TypeError('Failed to fetch'),
        "You're offline. Connect to load your profile.",
        'Failed to load profile',
      ),
    ).toBe("You're offline. Connect to load your profile.");
    expect(
      formatOfflineAwareError(
        new Error('NetworkError when attempting to fetch resource.'),
        "You're offline. Connect to load this replay.",
        'Failed to load replay',
      ),
    ).toBe("You're offline. Connect to load this replay.");
    expect(
      formatOfflineAwareError(
        new Error('Profile not found'),
        "You're offline. Connect to load your profile.",
        'Failed to load profile',
      ),
    ).toBe('Profile not found');
    expect(
      formatOfflineAwareError(
        new Error('Server hiccup'),
        "You're offline. Connect to load your profile.",
        'Failed to load profile',
        true,
      ),
    ).toBe("You're offline. Connect to load your profile.");
    expect(
      formatOfflineAwareError(
        'unknown',
        "You're offline.",
        'Authentication failed',
      ),
    ).toBe('Authentication failed');
  });

  it('keeps offline bar outside .topbar-left and stabilizes exit key during WS transitions', () => {
    let connStatus: ClientSnapshot['connectionStatus'] = 'DISCONNECTED';
    let offline = true;
    let offlineLeaving = false;
    const makeUserSnap = () =>
      makeSnap({
        token: 'tok',
        connectionStatus: connStatus,
        user: {
          userId: 'u1',
          username: 'Lexanspe',
          isGuest: false,
          noGuessElo: 1200,
          classicElo: 1200,
          noGuessWins: 0,
          noGuessLosses: 0,
          noGuessDraws: 0,
          classicWins: 0,
          classicLosses: 0,
          classicDraws: 0,
          isProfilePublic: true,
          createdAtMs: 0,
        },
      });
    const fakeClient = {
      getSnapshot: makeUserSnap,
      getServerNowMs: () => Date.now(),
      clearError: vi.fn(),
    } as unknown as GameClient;

    const authBar = new AuthBarController(
      fakeClient,
      () => {},
      () => {},
      () => true,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => 'play',
      () => {},
      undefined,
      undefined,
      () => false,
      () => false,
      () => {},
      () => offline,
      () => false,
      () => {},
      () => offlineLeaving,
    );

    const offlineHtml = authBar.render(makeUserSnap());
    const leftBlock = offlineHtml.match(/<div class="topbar-left">([\s\S]*?)<\/div>/)?.[1] ?? '';
    expect(leftBlock).not.toContain('id="topbar-conn-status"');
    expect(leftBlock).not.toContain('id="btn-offline-reconnect"');
    expect(offlineHtml).toContain('id="topbar-offline-bar"');
    expect(offlineHtml).toContain('id="topbar-conn-status"');
    expect(offlineHtml).toContain('id="btn-offline-reconnect"');

    // Leaving state renders .is-leaving and keeps render key stable across WS transitions.
    offline = false;
    offlineLeaving = true;
    connStatus = 'CONNECTING';
    const keyConnecting = authBar.getRenderKey(makeUserSnap());
    connStatus = 'CONNECTED';
    const keyConnected = authBar.getRenderKey(makeUserSnap());
    expect(keyConnecting).toBe(keyConnected);

    const leavingHtml = authBar.render(makeUserSnap());
    expect(leavingHtml).toContain('class="topbar-offline-bar is-leaving"');
    expect(leavingHtml).not.toContain('id="btn-offline-reconnect"');
  });

  it('shows cached username and friendly offline message with Retry in Profile view', async () => {
    const user = {
      userId: 'u1',
      username: 'Lexanspe',
      isGuest: false,
      noGuessElo: 1200,
      classicElo: 1200,
      noGuessWins: 0,
      noGuessLosses: 0,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      isProfilePublic: true,
      createdAtMs: 0,
    };
    const snap = makeSnap({ token: 'tok', user });
    let offline = false;
    const onNetworkError = vi.fn();
    const fetchProfile = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const fetchProfileMatches = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const fakeClient = {
      getSnapshot: () => snap,
      fetchProfile,
      fetchProfileMatches,
    } as unknown as GameClient;

    const profileView = new ProfileViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
      () => offline,
      onNetworkError,
    );

    profileView.open('Lexanspe');
    await Promise.resolve();
    await Promise.resolve();

    expect(onNetworkError).toHaveBeenCalled();
    const html = profileView.render(snap);
    expect(html).toContain('Lexanspe');
    expect(html).toContain('Offline');
    expect(html).toContain("You're offline. Connect to load your profile.");
    expect(html).toContain('id="btn-profile-retry"');
    expect(html).toContain('id="btn-profile-logout"');
    expect(html).not.toContain('Failed to fetch');
    expect(html).not.toContain('toast-error');

    // When already offline, skips network call and still displays cached username.
    offline = true;
    fetchProfile.mockClear();
    profileView.open('Lexanspe');
    expect(fetchProfile).not.toHaveBeenCalled();
    const offlineHtml = profileView.render(snap);
    expect(offlineHtml).toContain('Lexanspe');
    expect(offlineHtml).toContain('id="btn-profile-retry"');
    expect(offlineHtml).not.toContain('Failed to fetch');
  });

  it('shows friendly offline message with Retry in Replay view', async () => {
    let offline = false;
    const onNetworkError = vi.fn();
    const fetchReplay = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const fakeClient = {
      getSnapshot: () => makeSnap(),
      fetchReplay,
    } as unknown as GameClient;

    const replayView = new ReplayViewController(
      fakeClient,
      () => {},
      () => {},
      () => true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => offline,
      onNetworkError,
    );

    await replayView.load('r_123');
    expect(onNetworkError).toHaveBeenCalled();
    const errHtml = replayView.render();
    expect(errHtml).toContain("You're offline. Connect to load this replay.");
    expect(errHtml).toContain('id="btn-replay-retry"');
    expect(errHtml).toContain('id="btn-replay-back"');
    expect(errHtml).not.toContain('Failed to fetch');
    expect(errHtml).not.toContain('toast-error');

    // Pre-offline short-circuit avoids calling fetchReplay.
    offline = true;
    fetchReplay.mockClear();
    await replayView.load('r_456');
    expect(fetchReplay).not.toHaveBeenCalled();
    expect(replayView.render()).toContain("You're offline. Connect to load this replay.");
  });

  it('animates Solo play exit, overrides callback on rapid call, and cancels cleanly', async () => {
    vi.useFakeTimers();
    const makeClassList = () => {
      const set = new Set<string>();
      return {
        add: (...cls: string[]) => cls.forEach((c) => set.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => set.delete(c)),
        contains: (c: string) => set.has(c),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          return next;
        },
      };
    };
    const playLayout = { classList: makeClassList() };
    playLayout.classList.add('solo-board-enter');
    const header = { classList: makeClassList() };
    const controls = { classList: makeClassList() };
    const fakeRoot = {
      querySelector: (sel: string) => {
        if (sel === '.solo-play-layout') return playLayout;
        if (sel === '#solo-clean-header') return header;
        if (sel === '.board-controls-bar') return controls;
        return null;
      },
    } as unknown as HTMLElement;

    const fakeClient = {
      getSnapshot: () => makeSnap(),
      fetchSoloRuns: vi.fn().mockResolvedValue([]),
    } as unknown as GameClient;
    const soloView = new SoloViewController(
      fakeClient,
      new SoloRunStore(createMemoryStorage()),
      () => {},
      () => {},
      () => {},
      () => true,
    );
    try {
      soloView.startRun();
      expect(soloView.isPlaying()).toBe(true);

      const cb1 = vi.fn();
      const cb2 = vi.fn();
      expect(soloView.animateExitPlay(fakeRoot, cb1)).toBe(true);
      expect(playLayout.classList.contains('solo-board-enter')).toBe(false);
      expect(playLayout.classList.contains('solo-board-exit')).toBe(true);
      expect(header.classList.contains('solo-chrome-exit')).toBe(true);
      expect(controls.classList.contains('solo-chrome-exit')).toBe(true);

      // Rapid second back replaces callback without restarting timer.
      expect(soloView.animateExitPlay(fakeRoot, cb2)).toBe(true);
      await vi.advanceTimersByTimeAsync(190);
      expect(cb1).not.toHaveBeenCalled();
      expect(cb2).toHaveBeenCalledTimes(1);

      // Cancel clears classes and prevents callback firing.
      const cb3 = vi.fn();
      expect(soloView.animateExitPlay(fakeRoot, cb3)).toBe(true);
      soloView.cancelExitAnimation(fakeRoot);
      expect(playLayout.classList.contains('solo-board-exit')).toBe(false);
      expect(header.classList.contains('solo-chrome-exit')).toBe(false);
      expect(controls.classList.contains('solo-chrome-exit')).toBe(false);
      await vi.advanceTimersByTimeAsync(250);
      expect(cb3).not.toHaveBeenCalled();
    } finally {
      soloView.destroy();
      vi.useRealTimers();
    }
  });
});
