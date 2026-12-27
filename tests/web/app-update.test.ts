import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot } from '@minesweeper/client-sdk';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import {
  clearDismissedUpdateVersionCode,
  DISMISSED_APP_UPDATE_KEY,
  evaluateAppUpdate,
  fetchLatestAppVersion,
  getInstalledAndroidAppInfo,
  loadDismissedUpdateVersionCode,
  openAppUpdateDownload,
  saveDismissedUpdateVersionCode,
} from '../../apps/web/src/offline/appUpdate';
import { SettingsViewController } from '../../apps/web/src/views/settingsView';

function makeSnap(overrides: Partial<ClientSnapshot> = {}): ClientSnapshot {
  return {
    token: null,
    user: null,
    connectionStatus: 'CONNECTED',
    onlineCount: 1,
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

function makeFakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    localStorage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    },
  };
}

describe('Android APK update checker', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    (globalThis as { window?: unknown }).window = prevWindow;
  });

  it('returns null on web browsers and reads version info from the Android bridge', () => {
    (globalThis as { window?: unknown }).window = {};
    expect(getInstalledAndroidAppInfo()).toBeNull();

    (globalThis as { window?: unknown }).window = {
      MineDuelAndroid: {
        getAppVersionCode: () => 12,
        getAppVersionName: () => '1.0.12',
      },
    };
    expect(getInstalledAndroidAppInfo()).toEqual({ versionCode: 12, versionName: '1.0.12' });
  });

  it('evaluates optional, up-to-date, and required updates accurately', () => {
    expect(evaluateAppUpdate({ versionCode: 12, versionName: '1.0.12' }, { available: false })).toBeNull();

    const optional = evaluateAppUpdate(
      { versionCode: 12, versionName: '1.0.12' },
      {
        available: true,
        versionCode: 14,
        versionName: '1.0.14',
        downloadUrl: '/api/app-download',
        minSupportedVersionCode: 10,
      },
    );
    expect(optional?.updateAvailable).toBe(true);
    expect(optional?.required).toBe(false);

    const upToDate = evaluateAppUpdate(
      { versionCode: 14, versionName: '1.0.14' },
      {
        available: true,
        versionCode: 14,
        versionName: '1.0.14',
        downloadUrl: '/api/app-download',
        minSupportedVersionCode: 10,
      },
    );
    expect(upToDate?.updateAvailable).toBe(false);
    expect(upToDate?.required).toBe(false);

    const required = evaluateAppUpdate(
      { versionCode: 10, versionName: '1.0.10' },
      {
        available: true,
        versionCode: 14,
        versionName: '1.0.14',
        downloadUrl: '/api/app-download',
        minSupportedVersionCode: 12,
      },
    );
    expect(required?.updateAvailable).toBe(true);
    expect(required?.required).toBe(true);
  });

  it('persists dismissed versionCode safely and opens download via native bridge', async () => {
    const { map, localStorage } = makeFakeStorage();
    const openExternalUrl = vi.fn(() => true);
    (globalThis as { window?: unknown }).window = {
      localStorage,
      MineDuelAndroid: { openExternalUrl },
    };

    expect(loadDismissedUpdateVersionCode()).toBeNull();
    saveDismissedUpdateVersionCode(15);
    expect(map.get(DISMISSED_APP_UPDATE_KEY)).toBe('15');
    expect(loadDismissedUpdateVersionCode()).toBe(15);
    clearDismissedUpdateVersionCode();
    expect(loadDismissedUpdateVersionCode()).toBeNull();

    expect(openAppUpdateDownload('/api/app-download', 'https://mineduel.example')).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledWith('https://mineduel.example/api/app-download');
    expect(openAppUpdateDownload('javascript:alert(1)', 'https://mineduel.example')).toBe(false);

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          available: true,
          versionCode: 16,
          versionName: '1.0.16',
          downloadUrl: '/api/app-download',
          minSupportedVersionCode: 1,
          changelog: 'Fix update check',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const meta = await fetchLatestAppVersion('https://mineduel.example', fetchMock);
    expect(meta).toMatchObject({
      available: true,
      versionCode: 16,
      versionName: '1.0.16',
      changelog: 'Fix update check',
    });
  });

  it('hides App Updates row in Settings on web browsers and renders it on the Android APK', () => {
    const webSettings = new SettingsViewController({
      sound: new SoundEngine(),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      getInstalledAppInfo: () => null,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });
    expect(webSettings.render(makeSnap())).not.toContain('id="settings-app-update-row"');

    const apkSettings = new SettingsViewController({
      sound: new SoundEngine(),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      getInstalledAppInfo: () => ({ versionCode: 12, versionName: '1.0.12' }),
      getAppUpdateState: () => ({
        checking: false,
        statusText: 'Update available (v1.0.15)',
        updateAvailable: true,
        latestVersionName: '1.0.15',
      }),
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });
    const html = apkSettings.render(makeSnap());
    expect(html).toContain('id="settings-app-update-row"');
    expect(html).toContain('Installed v1.0.12 (build 12)');
    expect(html).toContain('Update available (v1.0.15)');
    expect(html).toContain('id="btn-settings-check-update"');
    expect(html).toContain('id="btn-settings-install-update"');
  });
});
