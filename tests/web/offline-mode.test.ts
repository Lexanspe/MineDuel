import { describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import { isLikelyNetworkError, NetworkStatusTracker } from '../../apps/web/src/offline/networkStatus';
import { canRegisterServiceWorker } from '../../apps/web/src/offline/registerSw';
import {
  buildWebManifestJson,
  classifySwRequest,
  generateServiceWorkerScript,
} from '../../apps/web/src/offline/swRules';
import {
  clearPendingSettingsSync,
  loadPendingSettingsSync,
  PENDING_SETTINGS_SYNC_KEY,
  savePendingSettingsSync,
} from '../../apps/web/src/settings/preferences';
import { AuthBarController } from '../../apps/web/src/views/authBar';
import { LobbyViewController } from '../../apps/web/src/views/lobbyView';
import { SettingsViewController } from '../../apps/web/src/views/settingsView';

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
});
