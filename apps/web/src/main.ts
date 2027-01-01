import { GameClient, type ClientSnapshot } from '@minesweeper/client-sdk';
import type { UserSettings } from '@minesweeper/protocol';
import { createBrowserSocket, createBrowserStorage } from './adapters/browserTransport';
import { SoundEngine } from './audio/soundEngine';
import {
  addCustomColorPreset,
  applyManualBoardColorEdit,
  applyManualSiteColorEdit,
  applySyncedColorState,
  clearPendingSettingsSync,
  DEFAULT_BOARD_COLORS,
  DEFAULT_MATCH_WIPE_SPEED,
  DEFAULT_SITE_COLOR_PRESET,
  DEFAULT_SOLO_OPENING_CURVE,
  DEFAULT_SOLO_WIN_CURVE,
  deleteCustomColorPreset,
  deriveSitePaletteFromBoardColors,
  findCustomColorPreset,
  hasStoredSoundVolume,
  isBuiltInSiteColorPresetId,
  loadAnimationsEnabled,
  loadBoardColorPreset,
  loadBoardColors,
  loadColorsSynced,
  loadCustomColorPresets,
  loadDangerAlertEnabled,
  loadDebugMode,
  loadLeftClickChord,
  loadMatchProgressDisplay,
  loadMatchWipeSpeed,
  loadNumberColorMode,
  loadPendingSettingsSync,
  loadSiteColorPreset,
  loadSoloOpeningCurve,
  loadSoloSelectionPrefs,
  loadSoloWinCurve,
  loadSoundPreset,
  loadSoundVolume,
  loadTouchHoverHighlight,
  loadUiTheme,
  matchBoardColorPreset,
  normalizeHexColor,
  normalizeMatchWipeSpeed,
  normalizeSoloOpeningCurve,
  normalizeSoloWinCurve,
  resolveColorPresetPair,
  resolveSyncedColorState,
  saveAnimationsEnabled,
  saveBoardColorPreset,
  saveBoardColors,
  saveDangerAlertEnabled,
  saveDebugMode,
  saveLeftClickChord,
  saveMatchProgressDisplay,
  saveMatchWipeSpeed,
  saveNumberColorMode,
  savePendingSettingsSync,
  saveSiteColorPreset,
  saveSoloOpeningCurve,
  saveSoloWinCurve,
  saveSoundPreset,
  saveSoundVolume,
  saveTouchHoverHighlight,
  saveUiTheme,
  type BoardColors,
  type ColorUpdateAction,
  type CustomColorPreset,
  type MatchProgressDisplay,
  type NumberColorMode,
  type SoloAnimationCurveConfig,
  type SoloWinCurveConfig,
  type UiTheme,
} from './settings/preferences';
import './styles.css';
import {
  HistoryRouter,
  parseUrlToRoute,
  type AppRoute,
  type OverlayKind,
} from './navigation/historyRouter';
import { AuthBarController } from './views/authBar';
import {
  decideBrandNavigation,
  isPlaySubMenuView,
  shouldShowMobilePlayCta,
  shouldToggleProfileOff,
  type ActiveViewKind,
  type PrimaryTab,
} from './views/brandNav';
import { DailyViewController } from './views/dailyView';
import { DebugLabViewController } from './views/debugLabView';
import { FeedbackModalController } from './views/feedbackModal';
import { escapeHtml, formatTimeMs, modeLabel } from './views/format';
import { isEditableEventTarget, isImeComposingKeyEvent } from './views/inputGuard';
import { LobbyViewController } from './views/lobbyView';
import { MatchViewController } from './views/matchView';
import {
  computeWipeTimings,
  MatchWipeTransitionController,
  registerCoreWipeTransition,
  runWipeTransition,
} from './views/matchWipeTransition';
import { ProfileViewController } from './views/profileView';
import { ReplayViewController } from './views/replayView';
import { RoomViewController } from './views/roomView';
import { TournamentViewController } from './views/tournamentView';
import { getSettingsBackLabel, SettingsViewController } from './views/settingsView';
import { filterPersonalLeaderboard, SoloRunStore } from './solo/soloStorage';
import {
  evaluateAppUpdate,
  fetchLatestAppVersion,
  getInstalledAndroidAppInfo,
  loadDismissedUpdateVersionCode,
  openAppUpdateDownload,
  saveDismissedUpdateVersionCode,
  type AppUpdateCheckResult,
} from './offline/appUpdate';
import {
  formatOfflineAwareError,
  isLikelyNetworkError,
  NetworkStatusTracker,
  probeServerHealth,
} from './offline/networkStatus';
import { registerServiceWorker } from './offline/registerSw';
import { attachGlobalBreadcrumbListeners, BreadcrumbTracker } from './telemetry/breadcrumbs';
import { SoloViewController } from './views/soloView';
import { runWinterDefaultMigration } from './winter/winterMigration';
import { getEffectiveDefaultBoardColors, winterThemeEngine } from './winter/winterThemeEngine';

registerServiceWorker();

const networkStatus = new NetworkStatusTracker();
networkStatus.attachWindowListeners();

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');

// Mount a stable shell once so topbar, errors, main view, and bottom nav update independently without flickering.
root.innerHTML = `
  <div class="app-shell">
    <div id="slot-topbar"></div>
    <div id="slot-app-update"></div>
    <div id="slot-error"></div>
    <main id="slot-main"></main>
    <nav id="slot-bottom-nav" class="bottom-nav" aria-label="Primary navigation" hidden></nav>
    <div id="slot-toast" class="conn-toast-slot" aria-live="polite" aria-atomic="true"></div>
    <div id="slot-modal"></div>
    <div id="slot-feedback-modal"></div>
  </div>
`;
const appShell = root.querySelector('.app-shell') as HTMLElement;
const topbarSlot = root.querySelector('#slot-topbar') as HTMLElement;
const appUpdateSlot = root.querySelector('#slot-app-update') as HTMLElement;
const errorSlot = root.querySelector('#slot-error') as HTMLElement;
const mainSlot = root.querySelector('#slot-main') as HTMLElement;
const bottomNavSlot = root.querySelector('#slot-bottom-nav') as HTMLElement;
const toastSlot = root.querySelector('#slot-toast') as HTMLElement;
const modalSlot = root.querySelector('#slot-modal') as HTMLElement;
const feedbackModalSlot = root.querySelector('#slot-feedback-modal') as HTMLElement;

// Persistent root-level transition layer outside #app so view swaps never unmount or cut off animations.
let transitionLayer = document.getElementById('transition-layer');
if (!transitionLayer) {
  transitionLayer = document.createElement('div');
  transitionLayer.id = 'transition-layer';
  transitionLayer.className = 'transition-layer';
  transitionLayer.innerHTML = `
    <div id="slot-match-found-banner" class="match-found-banner-root" aria-live="polite" hidden></div>
    <div id="slot-match-wipe" class="match-wipe-root" aria-hidden="true"></div>
  `;
  document.body.appendChild(transitionLayer);
}
const matchFoundBannerSlot = transitionLayer.querySelector('#slot-match-found-banner') as HTMLElement;
const matchWipeSlot = transitionLayer.querySelector('#slot-match-wipe') as HTMLElement;
const matchWipe = new MatchWipeTransitionController(matchWipeSlot, () => matchWipeSpeed);
registerCoreWipeTransition(matchWipe);

const runCoreWipe = (opts: {
  onCovered: () => void;
  subtitle?: string;
  force?: boolean;
  onComplete?: () => void;
}): boolean =>
  runWipeTransition({
    animate: enableAnimations && !prefersReducedMotion(),
    speed: matchWipeSpeed,
    ...opts,
  });

const apiBaseUrl = window.location.origin;
const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsBaseUrl = `${wsProtocol}//${window.location.host}/ws`;

const breadcrumbs = new BreadcrumbTracker(40);
attachGlobalBreadcrumbListeners(breadcrumbs);
let lastBreadcrumbView = '';
let lastBreadcrumbErrorAtMs = 0;
let lastBreadcrumbQueueKey = '';
let lastBreadcrumbRoundEndKey = '';
let lastBreadcrumbMatchEndId = '';

const client = new GameClient({
  apiBaseUrl,
  wsBaseUrl,
  socketFactory: createBrowserSocket,
  storage: createBrowserStorage(),
});
// Hydrate cached signed-in user synchronously so the very first render has the user offline.
client.hydrateCachedSession();

const router = new HistoryRouter();
const initialRoute = parseUrlToRoute(window.location.pathname, window.location.search);
let pendingRoomCode = initialRoute.view === 'room' ? initialRoute.roomCode : null;
let pendingTournamentCode =
  initialRoute.view === 'tournament' &&
  new URLSearchParams(window.location.search).has('tournament')
    ? initialRoute.code
    : null;
let viewingRoom = initialRoute.view === 'room';
let viewingTournament = initialRoute.view === 'tournament';
let viewingTournamentCode: string | null =
  initialRoute.view === 'tournament' ? initialRoute.code : null;
let viewingReplay = initialRoute.view === 'replay';
let viewingProfile = initialRoute.view === 'profile';
let viewingSolo = initialRoute.view === 'solo';
let viewingDaily = initialRoute.view === 'daily';
let viewingSettings = initialRoute.view === 'settings';
let viewingDebugLab = initialRoute.view === 'debug_lab';
let initialProfileUsername: string | null =
  initialRoute.view === 'profile' ? initialRoute.username : null;
let initialReplayId: string | null =
  initialRoute.view === 'replay' ? initialRoute.replayId : null;
let lastRenderedView: ActiveViewKind | null = null;
let lastMatchId: string | null = null;
let activePreMatchId: string | null = null;
let preMatchWipeStarted = false;
let preMatchCovered = false;
let preMatchBannerTimer: ReturnType<typeof setInterval> | null = null;
let lastMatchBannerSeconds: number | null = null;
let lastSoloMountKey = '';
let lastDailyMountKey = '';
let lastTournamentRenderKey = '';

const clearPreMatchBanner = (): void => {
  if (preMatchBannerTimer !== null) {
    clearInterval(preMatchBannerTimer);
    preMatchBannerTimer = null;
  }
  lastMatchBannerSeconds = null;
  matchFoundBannerSlot.hidden = true;
  matchFoundBannerSlot.innerHTML = '';
};

const showMatchFoundPill = (seconds: number): void => {
  const clamped = Math.min(3, Math.max(1, seconds));
  const secEl = matchFoundBannerSlot.querySelector('#match-found-sec');
  if (secEl && !matchFoundBannerSlot.hidden) {
    if (lastMatchBannerSeconds !== clamped) {
      lastMatchBannerSeconds = clamped;
      secEl.textContent = String(clamped);
    }
    return;
  }
  lastMatchBannerSeconds = clamped;
  matchFoundBannerSlot.hidden = false;
  matchFoundBannerSlot.innerHTML = `
    <div class="match-found-pill" role="status">
      <span class="match-found-dot" aria-hidden="true"></span>
      <span class="match-found-label">Match found</span>
      <span class="match-found-sep" aria-hidden="true">·</span>
      <span class="match-found-timer mono">Joining in <span id="match-found-sec">${clamped}</span></span>
    </div>
  `;
  const pill = matchFoundBannerSlot.querySelector('.match-found-pill') as HTMLElement | null;
  if (pill) {
    void pill.offsetWidth;
    pill.classList.add('is-visible');
  }
};

const triggerPreMatchWipe = (targetMatchId: string, bestOf: number): void => {
  if (preMatchWipeStarted) return;
  preMatchWipeStarted = true;
  preMatchCovered = false;
  if (preMatchBannerTimer !== null) {
    clearInterval(preMatchBannerTimer);
    preMatchBannerTimer = null;
  }
  runCoreWipe({
    force: true,
    subtitle: bestOf > 1 ? 'ROUND 1' : undefined,
    onCovered: () => {
      if (activePreMatchId !== targetMatchId) return;
      preMatchCovered = true;
      clearPreMatchBanner();
      const latest = client.getSnapshot();
      if (latest.match && latest.match.matchId === targetMatchId) {
        render();
      }
    },
  });
};
let lastProfileRenderKey = '';
let activeTab: PrimaryTab = initialRoute.view === 'lobby' ? initialRoute.tab : 'home';
let currentNavTab: PrimaryTab | null = activeTab;
router.init(initialRoute);
const hydratedInitialRoute = router.getCurrentRoute();
let initialReplaySeriesIds: readonly string[] | undefined =
  hydratedInitialRoute.view === 'replay' ? hydratedInitialRoute.seriesReplayIds : undefined;
let initialReplayPerspectiveUserId: string | undefined =
  hydratedInitialRoute.view === 'replay' ? hydratedInitialRoute.perspectiveUserId : undefined;
let lastTopbarKey = '';
let lastBottomNavKey = '';
let lastErrorKey = '';
let lastLobbyKey = '';
let lastLobbyStructureKey = '';
let lastRenderedLobbyTab: PrimaryTab | null = null;
let lastRenderedProfileTarget: string | null = null;
let mainEnterTimer: ReturnType<typeof setTimeout> | null = null;
let mainEnterEndHandler: ((ev: AnimationEvent) => void) | null = null;
let lastModalKey = '';
let confirmModal: 'leave_match' | 'leave_queue' | null = null;
let errorExitTimer: ReturnType<typeof setTimeout> | null = null;
let modalExitTimer: ReturnType<typeof setTimeout> | null = null;
let settingsExitTimer: ReturnType<typeof setTimeout> | null = null;
let toastHoldTimer: ReturnType<typeof setTimeout> | null = null;
let toastExitTimer: ReturnType<typeof setTimeout> | null = null;
let offlineExitTimer: ReturnType<typeof setTimeout> | null = null;
let wasOffline = networkStatus.isOffline();
let offlineBarLeaving = false;

const installedAndroidApp = getInstalledAndroidAppInfo();
let appUpdateResult: AppUpdateCheckResult | null = null;
let appUpdateChecking = false;
let appUpdateStatusText = '';
let hasCheckedAppUpdate = false;
let dismissedUpdateVersionCode = loadDismissedUpdateVersionCode();
let lastAppUpdateKey = '';

const renderAppUpdateBanner = (inGameplay: boolean): void => {
  if (!installedAndroidApp || !appUpdateResult || !appUpdateResult.updateAvailable) {
    if (lastAppUpdateKey !== '') {
      lastAppUpdateKey = '';
      appUpdateSlot.innerHTML = '';
    }
    return;
  }
  const { latest, required } = appUpdateResult;
  if (!required && (dismissedUpdateVersionCode === latest.versionCode || inGameplay)) {
    if (lastAppUpdateKey !== '') {
      lastAppUpdateKey = '';
      appUpdateSlot.innerHTML = '';
    }
    return;
  }
  const key = `${required ? 'req' : 'opt'}:${latest.versionCode}:${latest.versionName}:${latest.changelog ?? ''}`;
  if (key === lastAppUpdateKey) return;
  lastAppUpdateKey = key;

  const changelogHtml = latest.changelog
    ? `<div class="muted app-update-banner-changelog">${escapeHtml(latest.changelog)}</div>`
    : '';
  if (required) {
    appUpdateSlot.innerHTML = `
      <div class="modal-backdrop" id="app-update-modal-backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="app-update-modal-title">
          <div class="card-title">
            <span id="app-update-modal-title">Update required (v${escapeHtml(latest.versionName)})</span>
          </div>
          <p class="muted" style="margin:0 0 12px;font-size:13px">A newer version of MineDuel is required to continue playing online.</p>
          ${changelogHtml}
          <div class="row" style="justify-content:flex-end;margin-top:14px">
            <button type="button" class="btn btn-primary btn-sm" id="btn-app-update-install">Update</button>
          </div>
        </div>
      </div>
    `;
    appUpdateSlot.querySelector('#btn-app-update-install')?.addEventListener('click', () => {
      openAppUpdateDownload(latest.downloadUrl, apiBaseUrl);
    });
    return;
  }

  appUpdateSlot.innerHTML = `
    <div class="app-update-banner" role="status" aria-live="polite">
      <div class="app-update-banner-meta">
        <span class="app-update-banner-title">Update available (v${escapeHtml(latest.versionName)})</span>
        ${changelogHtml}
      </div>
      <div class="app-update-banner-actions">
        <button type="button" class="btn btn-primary btn-sm" id="btn-app-update-install">Update</button>
        <button type="button" class="btn btn-sm" id="btn-app-update-later">Later</button>
      </div>
    </div>
  `;
  appUpdateSlot.querySelector('#btn-app-update-install')?.addEventListener('click', () => {
    openAppUpdateDownload(latest.downloadUrl, apiBaseUrl);
  });
  appUpdateSlot.querySelector('#btn-app-update-later')?.addEventListener('click', () => {
    dismissedUpdateVersionCode = latest.versionCode;
    saveDismissedUpdateVersionCode(latest.versionCode);
    renderAppUpdateBanner(inGameplay);
  });
};

const checkForAppUpdate = async (manual = false): Promise<void> => {
  if (!installedAndroidApp || appUpdateChecking) return;
  if (networkStatus.isOffline()) {
    if (manual) {
      appUpdateStatusText = "You're offline. Connect to check for updates.";
      if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
        settingsView.patch(mainSlot, client.getSnapshot());
      }
    }
    return;
  }
  appUpdateChecking = true;
  appUpdateStatusText = '';
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
  try {
    const latest = await fetchLatestAppVersion(apiBaseUrl);
    hasCheckedAppUpdate = true;
    appUpdateResult = evaluateAppUpdate(installedAndroidApp, latest);
    if (!latest.available) {
      appUpdateStatusText = manual ? 'No release published yet' : '';
    } else if (appUpdateResult?.updateAvailable) {
      appUpdateStatusText = `Update available (v${latest.versionName})`;
    } else {
      appUpdateStatusText = manual ? "You're up to date" : '';
    }
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
      if (manual) appUpdateStatusText = "You're offline. Connect to check for updates.";
    } else if (manual) {
      appUpdateStatusText = 'Could not check for updates';
    }
  } finally {
    appUpdateChecking = false;
    const inGameplay =
      lastRenderedView === 'match' || (lastRenderedView === 'solo' && soloView.isPlaying());
    renderAppUpdateBanner(inGameplay);
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  }
};

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const clearConnectionToast = (): void => {
  if (toastHoldTimer !== null) {
    clearTimeout(toastHoldTimer);
    toastHoldTimer = null;
  }
  if (toastExitTimer !== null) {
    clearTimeout(toastExitTimer);
    toastExitTimer = null;
  }
  toastSlot.innerHTML = '';
};

const showConnectionToast = (message: string): void => {
  clearConnectionToast();
  toastSlot.innerHTML = `<div class="conn-toast" role="status"><span class="conn-toast-dot" aria-hidden="true"></span><span>${escapeHtml(message)}</span></div>`;
  toastHoldTimer = setTimeout(() => {
    toastHoldTimer = null;
    const toast = toastSlot.querySelector('.conn-toast');
    if (!toast) return;
    if (enableAnimations && !prefersReducedMotion()) {
      toast.classList.add('is-leaving');
      toastExitTimer = setTimeout(() => {
        toastExitTimer = null;
        toastSlot.innerHTML = '';
      }, 260);
    } else {
      toastSlot.innerHTML = '';
    }
  }, 2200);
};
let enableAnimations = loadAnimationsEnabled();
let leftClickChord = loadLeftClickChord();
let uiTheme: UiTheme = loadUiTheme();
runWinterDefaultMigration(uiTheme);
let customColorPresets: CustomColorPreset[] = loadCustomColorPresets();
let boardColors: BoardColors = loadBoardColors();
let colorsSynced = loadColorsSynced();
let siteColorPreset: string = loadSiteColorPreset();
let boardColorPreset: string | null = loadBoardColorPreset(customColorPresets);
const initialColorState = applySyncedColorState(
  resolveSyncedColorState(
    { colorsSynced, siteColorPreset, boardColors, uiTheme },
    { source: 'init' },
  ),
  { persist: false },
);
colorsSynced = initialColorState.colorsSynced;
siteColorPreset = initialColorState.siteColorPreset;
boardColors = initialColorState.boardColors;
let numberColorMode: NumberColorMode = loadNumberColorMode();
let touchHoverEnabled = loadTouchHoverHighlight();
let matchProgressDisplay: MatchProgressDisplay = loadMatchProgressDisplay();
let dangerAlertEnabled = loadDangerAlertEnabled();
let debugModeEnabled = loadDebugMode();
if (viewingDebugLab && !debugModeEnabled) {
  viewingDebugLab = false;
}
let soloWinCurve: SoloWinCurveConfig = loadSoloWinCurve();
let soloOpeningCurve: SoloAnimationCurveConfig = loadSoloOpeningCurve();
let matchWipeSpeed = loadMatchWipeSpeed();
let hydratedSettingsUserId: string | null = null;
let settingsHydrateReqId = 0;
let settingsSyncTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSettingsPatch: Partial<UserSettings> = loadPendingSettingsSync();
document.documentElement.classList.toggle('no-animations', !enableAnimations);
const applyUiThemeAttribute = (theme: UiTheme): void => {
  if (theme === 'clean') {
    document.documentElement.setAttribute('data-ui-theme', 'clean');
    appShell.setAttribute('data-ui-theme', 'clean');
  } else {
    document.documentElement.removeAttribute('data-ui-theme');
    appShell.removeAttribute('data-ui-theme');
  }
};
applyUiThemeAttribute(uiTheme);
const soundEngine = new SoundEngine({
  preset: loadSoundPreset(),
  volume: loadSoundVolume(),
});
const hasCustomSiteColor = (): boolean =>
  colorsSynced
    ? Boolean(normalizeHexColor(boardColors.unrevealed) || normalizeHexColor(boardColors.revealed))
    : siteColorPreset !== 'default';
const isExternalSiteLight = (): boolean => {
  if (colorsSynced) {
    return deriveSitePaletteFromBoardColors(boardColors, uiTheme).isLight;
  }
  if (siteColorPreset === 'parchment') return true;
  const custom = findCustomColorPreset(siteColorPreset, customColorPresets);
  if (custom && (custom.slot === 'site' || custom.slot === 'unified')) {
    return deriveSitePaletteFromBoardColors(
      { unrevealed: custom.unrevealed, revealed: custom.revealed },
      uiTheme,
    ).isLight;
  }
  return false;
};

winterThemeEngine.init({
  soundEngine,
  allowInitialEnable: true,
  shouldUseExternalSiteColors: hasCustomSiteColor,
  isExternalSiteLight,
  onRestoreDefaultTheme: () => {
    applySyncedColorState(
      { colorsSynced, siteColorPreset, boardColors, uiTheme },
      { persist: false },
    );
  },
});
winterThemeEngine.subscribe(() => {
  if (lastRenderedView === 'match') {
    matchView.refreshTheme(mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'daily') {
    dailyView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'debug_lab') {
    debugLabView.refreshTheme(mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
});

const hasStoredAuthToken = (): boolean => {
  try {
    return Boolean(window.localStorage.getItem('ms_comp_token'));
  } catch {
    return false;
  }
};

const flushSettingsSync = async (): Promise<void> => {
  if (settingsSyncTimer) {
    clearTimeout(settingsSyncTimer);
    settingsSyncTimer = null;
  }
  const patch = { ...pendingSettingsPatch };
  if (Object.keys(patch).length === 0) return;
  const snap = client.getSnapshot();
  if (!snap.token || !snap.user || snap.user.isGuest || networkStatus.isOffline()) return;
  try {
    await client.updateSettings(patch);
    const remaining: Partial<UserSettings> = {};
    for (const [k, v] of Object.entries(pendingSettingsPatch) as Array<[keyof UserSettings, UserSettings[keyof UserSettings]]>) {
      if (patch[k] !== v) {
        (remaining as Record<string, unknown>)[k] = v;
      }
    }
    pendingSettingsPatch = remaining;
    savePendingSettingsSync(pendingSettingsPatch);
    networkStatus.reportNetworkSuccess();
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  } catch (err) {
    pendingSettingsPatch = { ...patch, ...pendingSettingsPatch };
    savePendingSettingsSync(pendingSettingsPatch);
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  }
};

const scheduleSettingsSync = (patch: Partial<UserSettings>, delayMs = 300): void => {
  const snap = client.getSnapshot();
  const isRegistered = Boolean(snap.user && !snap.user.isGuest);
  const canQueueOffline = !snap.user && hasStoredAuthToken();
  if (!isRegistered && !canQueueOffline) return;
  pendingSettingsPatch = { ...pendingSettingsPatch, ...patch };
  savePendingSettingsSync(pendingSettingsPatch);
  if (settingsSyncTimer) clearTimeout(settingsSyncTimer);
  if (!snap.token || !isRegistered || networkStatus.isOffline()) {
    return;
  }
  if (delayMs <= 0) {
    void flushSettingsSync();
    return;
  }
  settingsSyncTimer = setTimeout(() => {
    void flushSettingsSync();
  }, delayMs);
};

const applyLocalLeftClickChord = (enabled: boolean, syncRemote: boolean): void => {
  leftClickChord = enabled;
  saveLeftClickChord(enabled);
  matchView.setLeftClickChord(enabled);
  soloView.setLeftClickChord(enabled);
  dailyView.setLeftClickChord(enabled);
  if (syncRemote) {
    scheduleSettingsSync({ leftClickChord: enabled }, 0);
  }
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const applyLocalMatchProgressDisplay = (mode: MatchProgressDisplay, syncRemote: boolean): void => {
  matchProgressDisplay = mode;
  saveMatchProgressDisplay(mode);
  if (syncRemote) {
    scheduleSettingsSync({ matchProgressDisplay: mode }, 0);
  }
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  } else if (lastRenderedView === 'match') {
    matchView.syncProgressPreferences(mainSlot);
  }
};

const applyLocalDangerAlertEnabled = (enabled: boolean, syncRemote: boolean): void => {
  dangerAlertEnabled = enabled;
  saveDangerAlertEnabled(enabled);
  if (syncRemote) {
    scheduleSettingsSync({ dangerAlertEnabled: enabled }, 0);
  }
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  } else if (lastRenderedView === 'match') {
    matchView.syncProgressPreferences(mainSlot);
  }
};

const hydrateServerSettings = async (userId: string): Promise<void> => {
  if (networkStatus.isOffline()) return;
  const reqId = ++settingsHydrateReqId;
  try {
    if (Object.keys(pendingSettingsPatch).length > 0) {
      await flushSettingsSync();
    }
    const { settings } = await client.fetchSettings();
    networkStatus.reportNetworkSuccess();
    const cur = client.getSnapshot();
    if (reqId !== settingsHydrateReqId || !cur.user || cur.user.isGuest || cur.user.userId !== userId) {
      return;
    }
    if (pendingSettingsPatch.soundPreset === undefined) {
      soundEngine.setPreset(settings.soundPreset);
      saveSoundPreset(settings.soundPreset);
    }
    if (!hasStoredSoundVolume()) {
      soundEngine.setVolume(settings.soundVolume);
      saveSoundVolume(settings.soundVolume);
    }
    if (pendingSettingsPatch.enableAnimations === undefined) {
      enableAnimations = settings.enableAnimations;
      saveAnimationsEnabled(enableAnimations);
      document.documentElement.classList.toggle('no-animations', !enableAnimations);
    }
    if (pendingSettingsPatch.leftClickChord === undefined) {
      applyLocalLeftClickChord(settings.leftClickChord, false);
    }
    if (pendingSettingsPatch.matchProgressDisplay === undefined) {
      applyLocalMatchProgressDisplay(settings.matchProgressDisplay, false);
    }
    if (pendingSettingsPatch.dangerAlertEnabled === undefined) {
      applyLocalDangerAlertEnabled(settings.dangerAlertEnabled, false);
    }
    const lobbySyncPatch: { lastLobbyMode?: 'no_guess' | 'classic'; lastLobbyRanked?: boolean | null } = {};
    if (pendingSettingsPatch.lastLobbyMode === undefined && settings.lastLobbyMode !== undefined) {
      lobbySyncPatch.lastLobbyMode = settings.lastLobbyMode;
    }
    if (pendingSettingsPatch.lastLobbyRanked === undefined && settings.lastLobbyRanked !== undefined) {
      lobbySyncPatch.lastLobbyRanked = settings.lastLobbyRanked;
    }
    if (Object.keys(lobbySyncPatch).length > 0) {
      lobbyView.applySyncedSelections(lobbySyncPatch);
    }
    const soloSyncPatch: {
      mode?: 'no_guess' | 'classic';
      preset?: 'beginner' | 'intermediate' | 'expert' | 'custom';
      customWidth?: number;
      customHeight?: number;
      customMines?: number;
    } = {};
    if (pendingSettingsPatch.lastSoloMode === undefined && settings.lastSoloMode !== undefined) {
      soloSyncPatch.mode = settings.lastSoloMode;
    }
    if (pendingSettingsPatch.lastSoloPreset === undefined && settings.lastSoloPreset !== undefined) {
      soloSyncPatch.preset = settings.lastSoloPreset;
    }
    if (
      pendingSettingsPatch.lastSoloCustomWidth === undefined &&
      settings.lastSoloCustomWidth !== undefined
    ) {
      soloSyncPatch.customWidth = settings.lastSoloCustomWidth;
    }
    if (
      pendingSettingsPatch.lastSoloCustomHeight === undefined &&
      settings.lastSoloCustomHeight !== undefined
    ) {
      soloSyncPatch.customHeight = settings.lastSoloCustomHeight;
    }
    if (
      pendingSettingsPatch.lastSoloCustomMines === undefined &&
      settings.lastSoloCustomMines !== undefined
    ) {
      soloSyncPatch.customMines = settings.lastSoloCustomMines;
    }
    if (Object.keys(soloSyncPatch).length > 0) {
      soloView.applySyncedSelections(soloSyncPatch);
    }

    if (lastRenderedView === 'match') {
      matchView.setAnimationsEnabled(enableAnimations, mainSlot);
    } else if (lastRenderedView === 'replay') {
      replayView.setAnimationsEnabled(enableAnimations, mainSlot);
    } else if (lastRenderedView === 'solo') {
      soloView.setAnimationsEnabled(enableAnimations, mainSlot);
    } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, cur);
    }
    render();
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
    // Offline or unavailable: keep latest local preferences silently.
  }
};

const unlockAudioOnce = (ev: Event): void => {
  if (ev.type === 'keydown') {
    const keyEv = ev as KeyboardEvent;
    if (isEditableEventTarget(keyEv.target) || isImeComposingKeyEvent(keyEv)) return;
  }
  soundEngine.unlock();
};
window.addEventListener('pointerdown', unlockAudioOnce, { once: true, passive: true });
window.addEventListener('keydown', unlockAudioOnce, { once: true, passive: true });

const toggleAnimations = (): void => {
  enableAnimations = !enableAnimations;
  saveAnimationsEnabled(enableAnimations);
  scheduleSettingsSync({ enableAnimations }, 0);
  document.documentElement.classList.toggle('no-animations', !enableAnimations);

  if (lastRenderedView === 'match') {
    matchView.setAnimationsEnabled(enableAnimations, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setAnimationsEnabled(enableAnimations, mainSlot);
  } else if (lastRenderedView === 'debug_lab') {
    debugLabView.setAnimationsEnabled(enableAnimations, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setAnimationsEnabled(enableAnimations, mainSlot);
  } else if (lastRenderedView === 'daily') {
    dailyView.setAnimationsEnabled(enableAnimations, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const setUiTheme = (nextTheme: UiTheme): void => {
  if (uiTheme === nextTheme) return;
  uiTheme = nextTheme;
  saveUiTheme(nextTheme);
  applyUiThemeAttribute(nextTheme);
  if (colorsSynced && matchBoardColorPreset(boardColors) === null) {
    applySyncedColorState(
      { colorsSynced, siteColorPreset, boardColors, uiTheme },
      { persist: false },
    );
    if (winterThemeEngine.isEnabled()) {
      winterThemeEngine.applyToDom();
    }
  }

  if (lastRenderedView === 'match') {
    matchView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'debug_lab') {
    debugLabView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'daily') {
    dailyView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const getCurrentEffectiveDefaultColors = (): { readonly unrevealed: string; readonly revealed: string } =>
  getEffectiveDefaultBoardColors(
    uiTheme,
    winterThemeEngine.isEnabled() ? winterThemeEngine.getState().presetId : null,
  );

const refreshActiveBoardViews = (): void => {
  if (lastRenderedView === 'match') {
    matchView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'debug_lab') {
    debugLabView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'daily') {
    dailyView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const applyColorChange = (action: ColorUpdateAction): void => {
  const next = applySyncedColorState(
    resolveSyncedColorState(
      { colorsSynced, siteColorPreset, boardColors, uiTheme },
      action,
    ),
  );
  colorsSynced = next.colorsSynced;
  siteColorPreset = next.siteColorPreset;
  boardColors = next.boardColors;
  if (winterThemeEngine.isEnabled()) {
    winterThemeEngine.applyToDom();
  }
  refreshActiveBoardViews();
};

const setNumberColorMode = (nextMode: NumberColorMode): void => {
  if (numberColorMode === nextMode) return;
  numberColorMode = nextMode;
  saveNumberColorMode(nextMode);

  if (lastRenderedView === 'match') {
    matchView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'debug_lab') {
    debugLabView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'daily') {
    dailyView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const toggleTouchHover = (): void => {
  touchHoverEnabled = !touchHoverEnabled;
  saveTouchHoverHighlight(touchHoverEnabled);
  matchView.setTouchHoverEnabled(touchHoverEnabled);
  soloView.setTouchHoverEnabled(touchHoverEnabled);
  dailyView.setTouchHoverEnabled(touchHoverEnabled);
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const clearMainEnter = (): void => {
  if (mainEnterTimer !== null) {
    clearTimeout(mainEnterTimer);
    mainEnterTimer = null;
  }
  if (mainEnterEndHandler !== null) {
    mainSlot.removeEventListener('animationend', mainEnterEndHandler);
    mainEnterEndHandler = null;
  }
  mainSlot.classList.remove('view-enter');
};

const triggerMainEnter = (): void => {
  clearMainEnter();
  if (!enableAnimations) return;
  void mainSlot.offsetWidth;
  mainSlot.classList.add('view-enter');
  mainEnterEndHandler = (ev: AnimationEvent) => {
    if (ev.target === mainSlot) clearMainEnter();
  };
  mainSlot.addEventListener('animationend', mainEnterEndHandler);
  mainEnterTimer = setTimeout(clearMainEnter, 240);
};

const resolveActiveView = (snap: ClientSnapshot): ActiveViewKind =>
  viewingSettings
    ? 'settings'
    : viewingDebugLab && debugModeEnabled
      ? 'debug_lab'
      : viewingReplay
        ? 'replay'
        : snap.match
          ? 'match'
          : viewingRoom && snap.room
            ? 'room'
            : viewingTournament
              ? 'tournament'
              : viewingDaily
                ? 'daily'
                : viewingSolo
                  ? 'solo'
                  : viewingProfile
                    ? 'profile'
                    : 'lobby';

const render = (): void => {
  const snap = client.getSnapshot();
  const activeView = resolveActiveView(snap);
  // Sync pre-match "Match found" notification pill during server join window.
  const pmf = snap.pendingMatchFound ?? null;
  if (pmf && !snap.match) {
    if (activePreMatchId !== pmf.matchId) {
      activePreMatchId = pmf.matchId;
      preMatchWipeStarted = false;
      preMatchCovered = false;
      const enterMs = computeWipeTimings(matchWipeSpeed).enterMs;
      const remMs = Math.max(0, pmf.joinAtMs - client.getServerNowMs());
      showMatchFoundPill(Math.ceil(remMs / 1000));
      if (remMs <= enterMs) {
        triggerPreMatchWipe(pmf.matchId, pmf.bestOf);
      } else {
        if (preMatchBannerTimer !== null) clearInterval(preMatchBannerTimer);
        preMatchBannerTimer = setInterval(() => {
          if (activePreMatchId !== pmf.matchId || preMatchWipeStarted) {
            if (preMatchBannerTimer !== null) {
              clearInterval(preMatchBannerTimer);
              preMatchBannerTimer = null;
            }
            return;
          }
          const latestPmf = client.getSnapshot().pendingMatchFound;
          if (!latestPmf || latestPmf.matchId !== pmf.matchId) {
            if (preMatchBannerTimer !== null) {
              clearInterval(preMatchBannerTimer);
              preMatchBannerTimer = null;
            }
            return;
          }
          const curRem = Math.max(0, latestPmf.joinAtMs - client.getServerNowMs());
          if (curRem <= computeWipeTimings(matchWipeSpeed).enterMs) {
            showMatchFoundPill(1);
            triggerPreMatchWipe(pmf.matchId, pmf.bestOf);
            return;
          }
          showMatchFoundPill(Math.ceil(curRem / 1000));
        }, 80);
      }
    }
  } else if (activeView !== 'match' && !pmf && activePreMatchId !== null) {
    activePreMatchId = null;
    preMatchWipeStarted = false;
    preMatchCovered = false;
    clearPreMatchBanner();
    matchWipe.cancel();
  }

  let isWaitingForPreMatchCover = false;
  if (activeView === 'match' && snap.match) {
    const mId = snap.match.matchId;
    if (activePreMatchId === mId) {
      if (preMatchCovered) {
        activePreMatchId = null;
        preMatchWipeStarted = false;
        preMatchCovered = false;
        clearPreMatchBanner();
      } else {
        isWaitingForPreMatchCover = true;
      }
    } else if (
      lastMatchId !== mId &&
      snap.match.phase === 'COUNTDOWN' &&
      snap.match.roundNumber === 1
    ) {
      activePreMatchId = mId;
      preMatchWipeStarted = false;
      preMatchCovered = false;
      isWaitingForPreMatchCover = true;
    }
  }

  const inGameplay =
    (activeView === 'match' && !isWaitingForPreMatchCover) ||
    (activeView === 'solo' && soloView.isPlaying()) ||
    (activeView === 'daily' && dailyView.isPlaying());
  appShell.classList.toggle('in-match', inGameplay);
  winterThemeEngine.setInGameplay(inGameplay);
  appShell.classList.toggle('in-replay', activeView === 'replay');
  appShell.classList.toggle('has-offline-bar', networkStatus.isOffline() || offlineBarLeaving);
  renderAppUpdateBanner(inGameplay);
  if (activeView !== 'match' || isWaitingForPreMatchCover) appShell.classList.remove('focus-mode');
  if (!inGameplay) {
    appShell.classList.remove('has-result', 'result-transitioning');
  }

  const inPlaySubMenu = isPlaySubMenuView(activeView, inGameplay);
  appShell.classList.toggle('in-play-submenu', inPlaySubMenu);

  currentNavTab =
    activeView === 'lobby'
      ? activeTab
      : inPlaySubMenu
        ? 'play'
        : null;

  // 1. Update topbar only when its state changes (never disturbs active board or queue dock).
  const topbarKey = authBar.getRenderKey(snap);
  if (topbarKey !== lastTopbarKey) {
    lastTopbarKey = topbarKey;
    topbarSlot.innerHTML = authBar.render(snap);
    authBar.bind(topbarSlot);
  } else {
    authBar.patchOnlineCount(topbarSlot, snap);
    authBar.patchActiveState(topbarSlot);
  }

  const hideBottomNav = inGameplay || activeView === 'replay' || activeView === 'debug_lab';
  const showMobilePlayCta =
    !hideBottomNav &&
    !authBar.isMoreMenuOpen() &&
    shouldShowMobilePlayCta({
      activeView,
      activeTab,
      inGameplay,
      isQueued: snap.queueMode !== null && !networkStatus.isOffline(),
    });
  appShell.classList.toggle('has-mobile-play-cta', showMobilePlayCta);
  bottomNavSlot.hidden = hideBottomNav;
  if (!hideBottomNav) {
    const bottomNavKey = authBar.getBottomNavKey();
    if (bottomNavKey !== lastBottomNavKey || !bottomNavSlot.innerHTML) {
      lastBottomNavKey = bottomNavKey;
      bottomNavSlot.innerHTML = authBar.renderBottomNav();
      authBar.bindBottomNav(bottomNavSlot);
    }
  }
  authBar.syncQueueTicker(topbarSlot, bottomNavSlot, snap);

  // 2. Update error banner or non-fatal room notice banner.
  const suppressOfflineToast =
    networkStatus.isOffline() &&
    snap.lastError !== null &&
    snap.lastError.code !== 'ROOM_KICKED';
  const visibleError = suppressOfflineToast ? null : snap.lastError;
  const visibleNotice = !visibleError && snap.roomNotice ? snap.roomNotice : null;
  const errorKey = visibleError
    ? `err:${visibleError.code}:${visibleError.atMs}`
    : visibleNotice
      ? `notice:${visibleNotice.atMs}:${visibleNotice.message}`
      : '';
  if (errorKey !== lastErrorKey) {
    lastErrorKey = errorKey;
    if (errorExitTimer) {
      clearTimeout(errorExitTimer);
      errorExitTimer = null;
    }
    if (visibleError) {
      const isRoomBanned = visibleError.code === 'ROOM_BANNED';
      const friendlyCodes = new Set([
        'ROOM_KICKED',
        'ROOM_BANNED',
        'ALREADY_IN_QUEUE',
        'ALREADY_IN_MATCH',
        'ALREADY_IN_ROOM',
      ]);
      const errText = friendlyCodes.has(visibleError.code)
        ? escapeHtml(visibleError.message)
        : `<strong>${escapeHtml(visibleError.code)}:</strong> ${escapeHtml(visibleError.message)}`;
      const cancelQueueBtn =
        visibleError.code === 'ALREADY_IN_QUEUE'
          ? '<button class="btn btn-sm" id="btn-error-cancel-queue">Cancel Queue</button>'
          : '';
      const toastClass = isRoomBanned ? 'toast-warn' : 'toast-error';
      errorSlot.innerHTML = `
        <div class="${toastClass}"${isRoomBanned ? ' role="status"' : ''}>
          <span>${errText}</span>
          <div class="row" style="gap:6px;flex-shrink:0">
            ${cancelQueueBtn}
            <button class="btn btn-sm" id="btn-dismiss-error">Dismiss</button>
          </div>
        </div>
      `;
      errorSlot.querySelector('#btn-error-cancel-queue')?.addEventListener('click', () => {
        client.leaveQueue();
        client.clearError();
      });
      errorSlot.querySelector('#btn-dismiss-error')?.addEventListener('click', () => client.clearError());
    } else if (visibleNotice) {
      errorSlot.innerHTML = `
        <div class="toast-info" role="status">
          <span>${escapeHtml(visibleNotice.message)}</span>
          <button class="btn btn-sm" id="btn-dismiss-room-notice">Dismiss</button>
        </div>
      `;
      errorSlot.querySelector('#btn-dismiss-room-notice')?.addEventListener('click', () => client.clearRoomNotice());
    } else {
      const existingToast = errorSlot.querySelector('.toast-error, .toast-warn, .toast-info');
      if (enableAnimations && existingToast) {
        existingToast.classList.add('is-leaving');
        errorExitTimer = setTimeout(() => {
          errorExitTimer = null;
          if (lastErrorKey === '') errorSlot.innerHTML = '';
        }, 130);
      } else {
        errorSlot.innerHTML = '';
      }
    }
  }

  // 3. Keep confirmation modal synced without touching #slot-main.
  renderConfirmModal(snap);

  // 4. Handle view transitions cleanly.
  const viewChanged = activeView !== lastRenderedView;
  if (viewChanged && !isWaitingForPreMatchCover) {
    if (activeView === 'match' && lastRenderedView === 'replay') {
      replayView.dismissInspectForTransition(mainSlot);
    }
    if (lastRenderedView === 'match') matchView.destroy();
    if (lastRenderedView === 'replay') replayView.destroy();
    if (lastRenderedView === 'lobby') lobbyView.destroy();
    if (lastRenderedView === 'room') roomView.destroy();
    if (lastRenderedView === 'tournament') tournamentView.destroy();
    if (lastRenderedView === 'profile') profileView.destroy();
    if (lastRenderedView === 'solo') soloView.destroy();
    if (lastRenderedView === 'daily') dailyView.destroy();
    if (lastRenderedView === 'settings') settingsView.destroy();
    if (lastRenderedView === 'debug_lab') debugLabView.destroy();
    lastRenderedView = activeView;
    lastLobbyKey = '';
    lastLobbyStructureKey = '';
    if (activeView !== 'lobby') lastRenderedLobbyTab = null;
    if (activeView !== 'profile') lastRenderedProfileTarget = null;
    if (activeView !== 'match') lastMatchId = null;
    if (activeView !== 'solo') lastSoloMountKey = '';
    if (activeView !== 'daily') lastDailyMountKey = '';
    if (activeView !== 'tournament') lastTournamentRenderKey = '';
  }
  const viewBreadcrumb =
    activeView === 'lobby'
      ? `lobby:${activeTab}`
      : activeView === 'solo'
        ? `solo:${soloView.isPlaying() ? 'play' : 'menu'}`
        : activeView;
  if (viewBreadcrumb !== lastBreadcrumbView && !isWaitingForPreMatchCover) {
    lastBreadcrumbView = viewBreadcrumb;
    breadcrumbs.record('nav', 'view', viewBreadcrumb);
  }

  if (activeView === 'match' && snap.match) {
    if (isWaitingForPreMatchCover) {
      if (!preMatchWipeStarted) {
        triggerPreMatchWipe(snap.match.matchId, snap.match.bestOf);
      }
      return;
    }
    if (!viewChanged && lastMatchId === snap.match.matchId && mainSlot.querySelector('#match-board-canvas')) {
      matchView.syncMatchState(mainSlot, snap);
      return;
    }
    lastMatchId = snap.match.matchId;
    mainSlot.innerHTML = matchView.render(snap);
    matchView.bind(mainSlot);
    if (!matchWipe.isActive()) triggerMainEnter();
    return;
  }

  if (activeView === 'lobby') {
    if (lobbyView.getActiveTab() !== activeTab) {
      lobbyView.setActiveTab(activeTab);
    }
    lobbyView.ensureLoaded(snap.user?.userId ?? null);
    const lobbyKey = lobbyView.getRenderKey(snap);
    const lobbyStructKey = lobbyView.getStructureKey(snap);
    const lobbyTabChanged = !viewChanged && activeTab !== lastRenderedLobbyTab;
    const isLobbyMounted = Boolean(
      mainSlot.querySelector('#home-tab-root, #play-tab-root, #leaderboard-tab-root, #history-tab-root'),
    );
    if (!viewChanged && !lobbyTabChanged && isLobbyMounted) {
      if (lobbyKey === lastLobbyKey) {
        lobbyView.patchQueueDock(mainSlot, snap);
        lobbyView.patchOnlineCount(mainSlot, snap);
        return;
      }
      if (lobbyStructKey === lastLobbyStructureKey) {
        lastLobbyKey = lobbyKey;
        lobbyView.patchData(mainSlot, snap);
        return;
      }
    }
    lastLobbyKey = lobbyKey;
    lastLobbyStructureKey = lobbyStructKey;
    lastRenderedLobbyTab = activeTab;
    mainSlot.innerHTML = lobbyView.render(snap);
    lobbyView.bind(mainSlot);
    lobbyView.syncQueueTicker(snap, mainSlot);
    if ((viewChanged || lobbyTabChanged) && !matchWipe.isActive()) triggerMainEnter();
    return;
  }

  if (activeView === 'replay') {
    if (!viewChanged && replayView.isInspectOpen() && mainSlot.querySelector('#replay-inspect-overlay')) {
      return;
    }
    mainSlot.innerHTML = replayView.render();
    replayView.bind(mainSlot);
    if (viewChanged) triggerMainEnter();
    return;
  }

  if (activeView === 'debug_lab') {
    mainSlot.innerHTML = debugLabView.render();
    debugLabView.bind(mainSlot);
    if (viewChanged) triggerMainEnter();
    return;
  }

  if (activeView === 'profile') {
    const profileKey = profileView.getRenderKey(snap);
    const profileTarget =
      profileView.getTargetUsername()?.toLowerCase() ?? (snap.user?.isGuest ? '__guest__' : '');
    const profileTargetChanged =
      !viewChanged && lastRenderedProfileTarget !== null && profileTarget !== lastRenderedProfileTarget;
    if (!viewChanged && !profileTargetChanged && profileKey === lastProfileRenderKey && mainSlot.querySelector('#profile-root')) {
      profileView.patch(mainSlot, snap);
      return;
    }
    lastProfileRenderKey = profileKey;
    lastRenderedProfileTarget = profileTarget;
    mainSlot.innerHTML = profileView.render(snap);
    profileView.bind(mainSlot);
    if (profileView.shouldAnimateEnter()) {
      profileView.markEnterAnimated();
    }
    if ((viewChanged || profileTargetChanged) && !matchWipe.isActive()) triggerMainEnter();
    return;
  }

  if (activeView === 'solo') {
    const soloMountKey = soloView.getMountKey();
    if (!viewChanged && soloMountKey === lastSoloMountKey) {
      if (soloMountKey === 'menu' && mainSlot.querySelector('#solo-menu-root')) {
        soloView.patchMenu(mainSlot);
      }
      return;
    }
    lastSoloMountKey = soloMountKey;
    mainSlot.innerHTML = soloView.render(snap);
    soloView.bind(mainSlot);
    if (viewChanged) triggerMainEnter();
    return;
  }

  if (activeView === 'daily') {
    const dailyMountKey = dailyView.getMountKey();
    if (!viewChanged && dailyMountKey === lastDailyMountKey) {
      if (dailyMountKey === 'overview' && mainSlot.querySelector('#daily-overview-root')) {
        dailyView.patchOverview(mainSlot, snap);
        return;
      }
      if (dailyMountKey.startsWith('play:') && mainSlot.querySelector('#daily-play-root')) {
        return;
      }
    }
    lastDailyMountKey = dailyMountKey;
    mainSlot.innerHTML = dailyView.render(snap);
    dailyView.bind(mainSlot);
    if (viewChanged && !matchWipe.isActive()) triggerMainEnter();
    return;
  }

  if (activeView === 'tournament') {
    const tKey = tournamentView.getRenderKey(snap);
    if (
      !viewChanged &&
      tKey === lastTournamentRenderKey &&
      mainSlot.querySelector('.tournament-page')
    ) {
      return;
    }
    lastTournamentRenderKey = tKey;
    mainSlot.innerHTML = tournamentView.render(snap);
    tournamentView.bind(mainSlot);
    if (viewChanged && !matchWipe.isActive()) triggerMainEnter();
    return;
  }

  if (activeView === 'settings') {
    if (!viewChanged && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, snap);
      return;
    }
    mainSlot.innerHTML = settingsView.render(snap);
    settingsView.bind(mainSlot);
    if (viewChanged && !matchWipe.isActive()) triggerMainEnter();
    return;
  }

  // room view
  mainSlot.innerHTML = roomView.render(snap);
  roomView.bind(mainSlot);
  if (viewChanged) triggerMainEnter();
};

const clearRoomQueryParam = (): void => {
  pendingRoomCode = null;
};

const overlayKindForConfirm = (kind: 'leave_match' | 'leave_queue'): OverlayKind =>
  kind === 'leave_match' ? 'confirm_leave_match' : 'confirm_leave_queue';

const openConfirmModal = (kind: 'leave_match' | 'leave_queue'): void => {
  if (confirmModal === kind) {
    renderConfirmModal(client.getSnapshot());
    return;
  }
  confirmModal = kind;
  breadcrumbs.record('modal', 'open', kind);
  router.pushOverlay(overlayKindForConfirm(kind));
  renderConfirmModal(client.getSnapshot());
};

const closeConfirmModal = (fromHistory = false): void => {
  if (!confirmModal) return;
  const kind = overlayKindForConfirm(confirmModal);
  const prevConfirm = confirmModal;
  confirmModal = null;
  breadcrumbs.record('modal', 'close', prevConfirm);
  if (!fromHistory) {
    router.dismissOverlay(kind);
  }
  renderConfirmModal(client.getSnapshot());
};

const closeOverlaySilently = (overlay: OverlayKind): void => {
  switch (overlay) {
    case 'feedback':
      feedbackModal.close(true);
      break;
    case 'replay_inspect':
      replayView.closeInspectFromHistory(mainSlot);
      break;
    case 'auth':
      authBar.closeModal(true);
      break;
    case 'confirm_leave_match':
    case 'confirm_leave_queue':
      confirmModal = null;
      renderConfirmModal(client.getSnapshot());
      break;
  }
};

const closeAllOverlaysSilently = (): void => {
  feedbackModal.close(true);
  replayView.closeInspectFromHistory(mainSlot);
  authBar.closeModal(true);
  authBar.closeMoreMenu();
  confirmModal = null;
};

const renderConfirmModal = (snap: ClientSnapshot): void => {
  if (confirmModal === 'leave_match' && (!snap.match || snap.match.matchEnded !== null)) {
    confirmModal = null;
    router.dismissOverlay('confirm_leave_match');
  } else if (confirmModal === 'leave_queue' && snap.queueMode === null) {
    confirmModal = null;
    router.dismissOverlay('confirm_leave_queue');
  }

  const modalKey =
    confirmModal === 'leave_match'
      ? `leave_match|${snap.match?.bestOf ?? 1}`
      : confirmModal === 'leave_queue'
        ? `leave_queue|${snap.queueMode ?? ''}`
        : '';
  if (modalKey === lastModalKey) return;
  lastModalKey = modalKey;
  if (modalExitTimer) {
    clearTimeout(modalExitTimer);
    modalExitTimer = null;
  }

  if (!confirmModal) {
    const backdrop = modalSlot.querySelector('.modal-backdrop');
    if (enableAnimations && backdrop) {
      backdrop.classList.add('is-leaving');
      backdrop.querySelector('.modal')?.classList.add('is-leaving');
      modalExitTimer = setTimeout(() => {
        modalExitTimer = null;
        if (lastModalKey === '') modalSlot.innerHTML = '';
      }, 120);
    } else {
      modalSlot.innerHTML = '';
    }
    return;
  }

  const isLeaveMatch = confirmModal === 'leave_match';
  const isBo1 = (snap.match?.bestOf ?? 1) === 1;
  const title = isLeaveMatch
    ? isBo1
      ? 'Forfeit Match?'
      : 'Forfeit Series?'
    : 'Cancel Matchmaking Queue?';
  const body = isLeaveMatch
    ? isBo1
      ? 'Forfeiting will award the match win to your opponent and return you to the lobby.'
      : `Forfeiting will forfeit the entire Bo${snap.match!.bestOf} series, award the match win to your opponent, and return you to the lobby.`
    : `You are currently searching for ${snap.queueRanked === false ? 'an Unranked' : 'a Ranked'} ${escapeHtml(modeLabel(snap.queueMode!))} match. Cancel matchmaking or keep searching?`;
  const cancelLabel = isLeaveMatch ? 'Keep Playing' : 'Keep Searching';
  const acceptLabel = isLeaveMatch ? (isBo1 ? 'Forfeit Match' : 'Forfeit Series') : 'Cancel Queue';

  modalSlot.innerHTML = `
    <div class="modal-backdrop" id="confirm-modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
        <div class="card-title">
          <span id="confirm-modal-title">${title}</span>
          <button class="btn btn-sm" type="button" id="btn-confirm-close" aria-label="Close dialog">✕</button>
        </div>
        <div class="stack">
          <p class="muted" style="margin:0;font-size:13px">${body}</p>
          <div class="row">
            <button class="btn btn-sm" type="button" id="btn-confirm-cancel">${cancelLabel}</button>
            <button class="btn btn-danger btn-sm" type="button" id="btn-confirm-accept">${acceptLabel}</button>
          </div>
        </div>
      </div>
    </div>
  `;

  modalSlot.querySelector('#confirm-modal-backdrop')?.addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeConfirmModal();
  });
  modalSlot.querySelector('#btn-confirm-close')?.addEventListener('click', () => closeConfirmModal());
  modalSlot.querySelector('#btn-confirm-cancel')?.addEventListener('click', () => closeConfirmModal());
  modalSlot.querySelector('#btn-confirm-accept')?.addEventListener('click', () => {
    if (confirmModal === 'leave_match') {
      confirmModal = null;
      renderConfirmModal(client.getSnapshot());
      runCoreWipe({
        onCovered: () => {
          const cur = client.getSnapshot();
          client.forfeitMatch();
          if (cur.room) client.leaveRoom();
          client.clearMatchView();
          viewingRoom = false;
          viewingTournament = false;
          viewingReplay = false;
          viewingProfile = false;
          viewingSolo = false;
          viewingSettings = false;
          activeTab = 'play';
          lobbyView.setActiveTab('play');
          clearRoomQueryParam();
          router.push({ view: 'lobby', tab: 'play' });
          void lobbyView.refreshData();
          render();
          setTimeout(() => {
            void client.refreshProfile();
            void lobbyView.refreshData();
          }, 300);
        },
      });
      return;
    }

    if (confirmModal === 'leave_queue') {
      client.leaveQueue();
      closeConfirmModal(false);
    }
  });
};

window.addEventListener('keydown', (ev) => {
  if (
    isEditableEventTarget(ev.target) ||
    isImeComposingKeyEvent(ev) ||
    authBar.isModalOpen() ||
    feedbackModal.isModalOpen()
  ) {
    return;
  }
  if (ev.key === 'Escape' && authBar.isMoreMenuOpen()) {
    authBar.closeMoreMenu();
    return;
  }
  if (ev.key === 'Escape' && confirmModal !== null) {
    closeConfirmModal();
  }
});

const applyRoute = (route: AppRoute): void => {
  soloView.cancelExitAnimation(mainSlot);
  cancelSettingsExit();
  closeAllOverlaysSilently();
  const snap = client.getSnapshot();

  const leavingEndedMatch = Boolean(
    snap.match &&
      snap.match.matchEnded !== null &&
      route.view !== 'match' &&
      route.view !== 'replay' &&
      route.view !== 'settings',
  );
  if (leavingEndedMatch) {
    client.clearMatchView();
  }

  switch (route.view) {
    case 'lobby':
      viewingRoom = false;
      viewingTournament = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingDaily = false;
      viewingSettings = false;
      viewingDebugLab = false;
      activeTab = route.tab;
      lobbyView.setActiveTab(route.tab);
      clearRoomQueryParam();
      if (snap.match && snap.match.matchEnded === null) {
        router.replace({ view: 'match', matchId: snap.match.matchId });
      } else if (route.tab === 'leaderboard' || route.tab === 'history') {
        void lobbyView.refreshData();
      }
      render();
      return;
    case 'settings':
      viewingSettings = true;
      settingsView.setVisibilityBusy(false, '');
      render();
      return;
    case 'profile':
      viewingRoom = false;
      viewingTournament = false;
      viewingReplay = false;
      viewingSolo = false;
      viewingSettings = false;
      viewingDebugLab = false;
      viewingProfile = true;
      if (route.username) {
        profileView.open(route.username);
      } else if (snap.user && !snap.user.isGuest) {
        profileView.open(snap.user.username);
      } else {
        profileView.openGuestGuard();
      }
      return;
    case 'solo':
      viewingRoom = false;
      viewingTournament = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingDaily = false;
      viewingSettings = false;
      viewingDebugLab = false;
      viewingSolo = true;
      if (route.subView === 'play') {
        if (soloView.isPlaying()) {
          render();
        } else if (!soloView.resumeSavedRun(false)) {
          router.replace({ view: 'solo', subView: 'menu' });
          soloView.openMenu(false);
        }
      } else {
        soloView.openMenu(false);
      }
      return;
    case 'daily':
      viewingRoom = false;
      viewingTournament = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingSettings = false;
      viewingDebugLab = false;
      viewingDaily = true;
      if (route.subView === 'play' && dailyView.isPlaying()) {
        render();
      } else {
        if (route.subView === 'play') {
          router.replace({ view: 'daily', subView: 'overview' });
        }
        dailyView.openOverview(false);
      }
      return;
    case 'tournament':
      viewingRoom = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingDaily = false;
      viewingSettings = false;
      viewingDebugLab = false;
      viewingTournament = true;
      viewingTournamentCode = route.code;
      if (route.code) {
        tournamentView.openCode(route.code, true);
      } else {
        tournamentView.openHub(true);
      }
      return;
    case 'replay':
      viewingSettings = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingDaily = false;
      viewingDebugLab = false;
      if (route.replayId) {
        viewingReplay = true;
        void replayView.load(route.replayId, route.seriesReplayIds, route.perspectiveUserId);
      } else if (replayView.hasReplay()) {
        viewingReplay = true;
        render();
      } else {
        viewingReplay = false;
        activeTab = 'play';
        lobbyView.setActiveTab('play');
        router.replace({ view: 'lobby', tab: 'play' });
        render();
      }
      return;
    case 'room':
      viewingRoom = true;
      viewingTournament = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingDaily = false;
      viewingSettings = false;
      viewingDebugLab = false;
      if (!snap.room || snap.room.roomCode !== route.roomCode) {
        if (snap.activeRoom?.roomCode === route.roomCode) {
          client.reclaimRoom(route.roomCode);
        } else {
          pendingRoomCode = route.roomCode;
          tryJoinPendingRoom(snap);
        }
      }
      render();
      return;
    case 'match':
      viewingRoom = false;
      viewingTournament = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingDaily = false;
      viewingSettings = false;
      viewingDebugLab = false;
      if (!snap.match) {
        activeTab = 'play';
        lobbyView.setActiveTab('play');
        router.replace({ view: 'lobby', tab: 'play' });
      }
      render();
      return;
    case 'debug_lab':
      viewingRoom = false;
      viewingTournament = false;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingDaily = false;
      viewingSettings = false;
      if (!debugModeEnabled) {
        viewingDebugLab = false;
        activeTab = 'play';
        lobbyView.setActiveTab('play');
        router.replace({ view: 'lobby', tab: 'play' });
      } else {
        viewingDebugLab = true;
      }
      render();
      return;
  }
};

const navigateBackOrFallback = (fallback: AppRoute = { view: 'lobby', tab: 'home' }): void => {
  router.goBackOrFallback(fallback, (route) => applyRoute(route));
};

const openReplay = (
  replayId: string,
  seriesReplayIds?: readonly string[],
  perspectiveUserId?: string,
): void => {
  const cur = client.getSnapshot();
  if (cur.match && cur.match.matchEnded === null) {
    return;
  }
  cancelSettingsExit();
  viewingSettings = false;
  viewingDebugLab = false;
  viewingReplay = true;
  router.push({
    view: 'replay',
    replayId,
    seriesReplayIds,
    ...(perspectiveUserId ? { perspectiveUserId } : {}),
  });
  void replayView.load(replayId, seriesReplayIds, perspectiveUserId);
};

const cancelSettingsExit = (): void => {
  if (settingsExitTimer !== null) {
    clearTimeout(settingsExitTimer);
    settingsExitTimer = null;
  }
};

const recordSoloActivity = (): void => {
  if (!networkStatus.isOffline() && client.getSnapshot().token) {
    void client.recordDailyActivity();
  }
};

const openTournament = (code?: string | null, pushUrl = true): void => {
  const normalizedCode = code?.trim().toUpperCase() || null;
  if (
    viewingTournament &&
    viewingTournamentCode === normalizedCode &&
    !viewingSettings &&
    !viewingReplay &&
    !viewingSolo &&
    !viewingProfile &&
    !viewingDaily &&
    !viewingDebugLab &&
    !viewingRoom
  ) {
    return;
  }
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  }
  closeAllOverlaysSilently();
  viewingRoom = false;
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingDaily = false;
  viewingSettings = false;
  viewingDebugLab = false;
  viewingTournament = true;
  viewingTournamentCode = normalizedCode;
  if (pushUrl) {
    router.push({ view: 'tournament', code: normalizedCode });
  }
  if (normalizedCode) {
    tournamentView.openCode(normalizedCode, true);
  } else {
    tournamentView.openHub(true);
  }
};

const openDaily = (pushUrl = true): void => {
  if (
    viewingDaily &&
    !dailyView.isPlaying() &&
    !viewingSettings &&
    !viewingReplay &&
    !viewingSolo &&
    !viewingProfile &&
    !viewingTournament &&
    !viewingDebugLab &&
    !viewingRoom
  ) {
    return;
  }
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  }
  closeAllOverlaysSilently();
  viewingRoom = false;
  viewingTournament = false;
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingSettings = false;
  viewingDebugLab = false;
  viewingDaily = true;
  if (pushUrl) {
    router.push({ view: 'daily', subView: 'overview' });
  }
  dailyView.openOverview(false);
};

const openSolo = (pushUrl = true): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  }
  closeAllOverlaysSilently();
  viewingRoom = false;
  viewingTournament = false;
  viewingReplay = false;
  viewingProfile = false;
  viewingDaily = false;
  viewingSettings = false;
  viewingDebugLab = false;
  viewingSolo = true;
  recordSoloActivity();
  if (pushUrl) {
    router.push({ view: 'solo', subView: 'menu' });
  }
  soloView.openMenu(false);
};

const resumeSolo = (pushUrl = true): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  }
  closeAllOverlaysSilently();
  viewingRoom = false;
  viewingTournament = false;
  viewingReplay = false;
  viewingProfile = false;
  viewingDaily = false;
  viewingSettings = false;
  viewingDebugLab = false;
  viewingSolo = true;
  recordSoloActivity();
  if (!soloView.resumeSavedRun(false)) {
    if (pushUrl) router.push({ view: 'solo', subView: 'menu' });
    soloView.openMenu(false);
    return;
  }
  if (pushUrl) {
    router.push({ view: 'solo', subView: 'play' });
  }
};

const finishCloseSettings = (useHistoryBack: boolean): void => {
  if (useHistoryBack) {
    router.goBackOrFallback({ view: 'lobby', tab: 'play' }, (fallback) => applyRoute(fallback));
    return;
  }
  viewingSettings = false;
  render();
};

const closeSettings = (useHistoryBack = true): void => {
  cancelSettingsExit();
  finishCloseSettings(useHistoryBack);
};

const openSettings = (pushUrl = true): void => {
  if (viewingSettings) {
    return;
  }
  cancelSettingsExit();
  closeAllOverlaysSilently();
  viewingSettings = true;
  settingsView.setVisibilityBusy(false, '');
  settingsView.setDailyDefaultBusy(false, '');
  settingsView.setDailyBulkState(null, '');
  if (pushUrl) {
    router.push({ view: 'settings' });
  }
  render();
};

const openProfile = (username?: string, pushUrl = true): void => {
  const curSnap = client.getSnapshot();
  if (
    !username &&
    viewingProfile &&
    !viewingSettings &&
    !viewingReplay &&
    !viewingSolo &&
    !viewingDaily &&
    !viewingTournament &&
    !viewingDebugLab &&
    (curSnap.user && !curSnap.user.isGuest
      ? profileView.getTargetUsername()?.toLowerCase() === curSnap.user.username.toLowerCase()
      : true)
  ) {
    return;
  }
  if (shouldToggleProfileOff(viewingProfile, username)) {
    navigateBackOrFallback({ view: 'lobby', tab: 'play' });
    return;
  }
  cancelSettingsExit();
  const snap = client.getSnapshot();
  // Never interrupt a live active match when clicking profile links.
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  }
  closeAllOverlaysSilently();
  viewingRoom = false;
  viewingTournament = false;
  viewingReplay = false;
  viewingSolo = false;
  viewingDaily = false;
  viewingSettings = false;
  viewingDebugLab = false;
  viewingProfile = true;

  if (!username) {
    if (snap.user && !snap.user.isGuest) {
      const target = snap.user.username;
      if (pushUrl) router.push({ view: 'profile', username: target });
      profileView.open(target);
    } else {
      if (pushUrl) router.push({ view: 'profile', username: null });
      profileView.openGuestGuard();
    }
    return;
  }

  if (pushUrl) router.push({ view: 'profile', username });
  profileView.open(username);
};

window.addEventListener('popstate', () => {
  const decision = router.handlePopState(
    window.history.state,
    window.location.pathname,
    window.location.search,
  );
  if (decision.type === 'noop') return;
  if (decision.type === 'close_overlay') {
    closeOverlaySilently(decision.overlay);
    return;
  }
  if (decision.closedOverlay) {
    closeOverlaySilently(decision.closedOverlay);
  }
  const snap = client.getSnapshot();
  if (
    snap.match &&
    snap.match.matchEnded === null &&
    !viewingSettings &&
    !viewingReplay &&
    decision.route.view !== 'match' &&
    decision.route.view !== 'settings'
  ) {
    router.restoreBlockedNavigation({ view: 'match', matchId: snap.match.matchId });
    openConfirmModal('leave_match');
    return;
  }
  const isLeavingSoloPlay =
    lastRenderedView === 'solo' &&
    viewingSolo &&
    !viewingSettings &&
    !viewingReplay &&
    soloView.isPlaying() &&
    !(decision.route.view === 'solo' && decision.route.subView === 'play') &&
    decision.route.view !== 'settings' &&
    decision.route.view !== 'replay';
  if (
    isLeavingSoloPlay &&
    soloView.animateExitPlay(mainSlot, () => {
      applyRoute(decision.route);
    })
  ) {
    return;
  }
  applyRoute(decision.route);
});

const selectTab = (tab: PrimaryTab): void => {
  const snap = client.getSnapshot();
  if (
    activeTab === tab &&
    !viewingRoom &&
    !viewingTournament &&
    !viewingReplay &&
    !viewingProfile &&
    !viewingSolo &&
    !viewingDaily &&
    !viewingSettings &&
    !viewingDebugLab &&
    !snap.match
  ) {
    return;
  }
  cancelSettingsExit();
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  closeAllOverlaysSilently();
  viewingRoom = false;
  viewingTournament = false;
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingDaily = false;
  viewingSettings = false;
  viewingDebugLab = false;
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  }
  activeTab = tab;
  lobbyView.setActiveTab(tab);
  clearRoomQueryParam();
  router.push({ view: 'lobby', tab });
  if (tab === 'leaderboard' || tab === 'history') {
    void lobbyView.refreshData();
  }
  render();
};

const goHome = (): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (
    !viewingReplay &&
    !viewingProfile &&
    !viewingSolo &&
    !viewingDaily &&
    !viewingTournament &&
    !viewingSettings &&
    !viewingDebugLab &&
    !snap.match &&
    !snap.room &&
    activeTab !== 'home'
  ) {
    activeTab = 'home';
    lobbyView.setActiveTab('home');
    router.push({ view: 'lobby', tab: 'home' });
    render();
    return;
  }
  const decision = decideBrandNavigation({
    viewingReplay,
    viewingProfile,
    viewingSolo,
    viewingDaily,
    viewingTournament,
    viewingSettings,
    viewingDebugLab,
    hasActiveMatch: Boolean(snap.match && snap.match.matchEnded === null),
    hasEndedMatch: Boolean(snap.match && snap.match.matchEnded !== null),
    hasRoom: viewingRoom && Boolean(snap.room),
    inQueue: snap.queueMode !== null,
  });

  if (decision.action === 'noop') return;

  if (decision.action === 'confirm_leave_match') {
    openConfirmModal('leave_match');
    return;
  }

  if (decision.action === 'confirm_leave_queue') {
    openConfirmModal('leave_queue');
    return;
  }

  const finishGoHome = () => {
    closeAllOverlaysSilently();
    viewingRoom = false;
    if (decision.closeReplay) viewingReplay = false;
    if (decision.closeProfile) viewingProfile = false;
    if (decision.closeSolo) viewingSolo = false;
    if (decision.closeDaily) viewingDaily = false;
    if (decision.closeTournament) viewingTournament = false;
    if (decision.closeSettings) viewingSettings = false;
    if (decision.closeDebugLab) viewingDebugLab = false;
    if (decision.leaveRoom) client.leaveRoom();
    if (decision.clearMatch) client.clearMatchView();
    activeTab = 'home';
    lobbyView.setActiveTab('home');
    clearRoomQueryParam();
    router.push({ view: 'lobby', tab: 'home' });
    void lobbyView.refreshData();
    render();
  };

  if (decision.clearMatch) {
    runCoreWipe({ onCovered: finishGoHome });
    return;
  }

  finishGoHome();
};

const handleLogout = (): void => {
  cancelSettingsExit();
  if (settingsSyncTimer) {
    clearTimeout(settingsSyncTimer);
    settingsSyncTimer = null;
  }
  pendingSettingsPatch = {};
  clearPendingSettingsSync();
  settingsHydrateReqId++;
  hydratedSettingsUserId = null;
  dailyView.invalidateCache(true);
  closeAllOverlaysSilently();
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingDaily = false;
  viewingSettings = false;
  viewingDebugLab = false;
  activeTab = 'home';
  lobbyView.setActiveTab('home');
  clearRoomQueryParam();
  router.replace({ view: 'lobby', tab: 'home' });
  client.connectPresence();
  render();
};

const soloStore = new SoloRunStore(createBrowserStorage());
const feedbackModal = new FeedbackModalController({
  apiBaseUrl,
  getUiTheme: () => uiTheme,
  getMode: () => {
    const snap = client.getSnapshot();
    if (snap.match || snap.room) return 'match';
    if (viewingSolo) return 'solo';
    return 'lobby';
  },
  isAnimationsEnabled: () => enableAnimations,
  isOffline: () => networkStatus.isOffline(),
  getBreadcrumbs: () => breadcrumbs.getAll(),
  getAuthInfo: () => {
    const snap = client.getSnapshot();
    if (!snap.user || !snap.token) return null;
    return { username: snap.user.username, token: snap.token };
  },
  onOpen: () => {
    breadcrumbs.record('modal', 'open', 'feedback');
    router.pushOverlay('feedback');
  },
  onClose: () => {
    breadcrumbs.record('modal', 'close', 'feedback');
    router.dismissOverlay('feedback');
  },
});
feedbackModal.attach(feedbackModalSlot);

const authBar = new AuthBarController(
  client,
  goHome,
  render,
  () => enableAnimations,
  toggleAnimations,
  handleLogout,
  () => openProfile(),
  () => {
    const u = client.getSnapshot().user;
    return Boolean(
      viewingProfile &&
        !viewingReplay &&
        !viewingSettings &&
        u &&
        !u.isGuest &&
        profileView.getTargetUsername()?.toLowerCase() === u.username.toLowerCase(),
    );
  },
  () => openSettings(),
  () => viewingSettings,
  () => feedbackModal.open(),
  () => currentNavTab,
  (tab) => selectTab(tab),
  () => {
    breadcrumbs.record('modal', 'open', 'auth');
    router.pushOverlay('auth');
  },
  () => {
    breadcrumbs.record('modal', 'close', 'auth');
    router.dismissOverlay('auth');
  },
  () => debugModeEnabled,
  () => viewingDebugLab && !viewingSettings && !viewingReplay,
  () => openDebugLab(),
  () => networkStatus.isOffline(),
  () => networkStatus.isReconnecting(),
  () => {
    void networkStatus.attemptReconnect();
  },
  () => offlineBarLeaving,
  (err) => {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  },
  () => viewingDaily && !viewingSettings && !viewingReplay,
  () => openDaily(),
  () => lobbyView.getLoginStreak(),
  () => {
    const snap = client.getSnapshot();
    const activeView = resolveActiveView(snap);
    const inGameplay =
      activeView === 'match' ||
      (activeView === 'solo' && soloView.isPlaying()) ||
      (activeView === 'daily' && dailyView.isPlaying());
    return shouldShowMobilePlayCta({
      activeView,
      activeTab,
      inGameplay,
      isQueued: snap.queueMode !== null && !networkStatus.isOffline(),
    });
  },
  () => selectTab('play'),
  () => viewingTournament && !viewingSettings && !viewingReplay,
  () => openTournament(null),
  () => openSolo(),
);
const openDebugLab = (pushUrl = true): void => {
  if (!debugModeEnabled) return;
  if (
    viewingDebugLab &&
    !viewingSettings &&
    !viewingReplay &&
    !viewingRoom &&
    !viewingProfile &&
    !viewingSolo &&
    !viewingDaily &&
    !viewingTournament
  ) {
    return;
  }
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    openConfirmModal('leave_match');
    return;
  }
  closeAllOverlaysSilently();
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingDaily = false;
  viewingTournament = false;
  viewingSettings = false;
  viewingDebugLab = true;
  if (pushUrl) {
    router.push({ view: 'debug_lab' });
  }
  render();
};
const performLogout = (): void => {
  client.logout();
  handleLogout();
};

const settingsView = new SettingsViewController({
  sound: soundEngine,
  isAnimationsEnabled: () => enableAnimations,
  getLeftClickChord: () => leftClickChord,
  getUiTheme: () => uiTheme,
  getBoardColors: () => boardColors,
  getSiteColorPreset: () => siteColorPreset,
  getBoardColorPreset: () => boardColorPreset,
  isColorsSynced: () => colorsSynced,
  getNumberColorMode: () => numberColorMode,
  isTouchHoverEnabled: () => touchHoverEnabled,
  isDebugModeEnabled: () => debugModeEnabled,
  isOffline: () => networkStatus.isOffline(),
  hasPendingSettingsSync: () => Object.keys(pendingSettingsPatch).length > 0,
  getSoloWinCurve: () => soloWinCurve,
  getSoloOpeningCurve: () => soloOpeningCurve,
  onChangeSoundPreset: (preset) => {
    saveSoundPreset(preset);
    soundEngine.setPreset(preset);
    scheduleSettingsSync({ soundPreset: preset }, 0);
    soundEngine.preview();
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onChangeSoundVolume: (volume, commit) => {
    soundEngine.setVolume(volume);
    saveSoundVolume(volume);
    if (commit) {
      soundEngine.preview();
    }
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onChangeUiTheme: (theme) => setUiTheme(theme),
  onChangeBoardColors: (colors) => {
    if (colors.unrevealed === null && colors.revealed === null) {
      boardColorPreset = 'default';
      saveBoardColorPreset('default');
    } else {
      boardColorPreset = null;
      saveBoardColorPreset(null);
      if (colorsSynced && !isBuiltInSiteColorPresetId(siteColorPreset)) {
        siteColorPreset = DEFAULT_SITE_COLOR_PRESET;
      }
    }
    applyColorChange({ source: 'board', boardColors: colors });
  },
  onEditBoardColors: (editedColors) => {
    const res = applyManualBoardColorEdit(
      {
        colorsSynced,
        siteColorPreset,
        boardColorPreset,
        boardColors,
        customPresets: customColorPresets,
      },
      editedColors,
      getCurrentEffectiveDefaultColors(),
    );
    if (!res.changed) return;
    customColorPresets = [...res.customPresets];
    siteColorPreset = res.siteColorPreset;
    boardColorPreset = res.boardColorPreset;
    boardColors = res.boardColors;
    saveBoardColorPreset(boardColorPreset);
    applySyncedColorState({ colorsSynced, siteColorPreset, boardColors, uiTheme });
    if (winterThemeEngine.isEnabled()) {
      winterThemeEngine.applyToDom();
    }
    refreshActiveBoardViews();
  },
  onEditSiteColors: (editedColors) => {
    const res = applyManualSiteColorEdit(
      {
        colorsSynced,
        siteColorPreset,
        boardColorPreset,
        boardColors,
        customPresets: customColorPresets,
      },
      editedColors,
      getCurrentEffectiveDefaultColors(),
    );
    if (!res.changed) return;
    customColorPresets = [...res.customPresets];
    siteColorPreset = res.siteColorPreset;
    applySyncedColorState({ colorsSynced, siteColorPreset, boardColors, uiTheme });
    if (winterThemeEngine.isEnabled()) {
      winterThemeEngine.applyToDom();
    }
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onChangeBoardColorPreset: (presetId) => {
    const pair = resolveColorPresetPair(presetId, customColorPresets);
    if (!pair) return;
    boardColorPreset = presetId;
    saveBoardColorPreset(presetId);
    applyColorChange({ source: 'board', boardColors: pair });
  },
  onChangeUnifiedColorPreset: (presetId) => {
    boardColorPreset = isBuiltInSiteColorPresetId(presetId) ? presetId : null;
    saveBoardColorPreset(boardColorPreset);
    applyColorChange({ source: 'unified', presetId });
  },
  onToggleColorsSynced: () => {
    if (!colorsSynced) {
      boardColorPreset = isBuiltInSiteColorPresetId(siteColorPreset) ? siteColorPreset : null;
      saveBoardColorPreset(boardColorPreset);
    }
    applyColorChange({ source: 'sync', synced: !colorsSynced });
  },
  onChangeSiteColorPreset: (presetId) => applyColorChange({ source: 'ui', presetId }),
  getCustomColorPresets: () => customColorPresets,
  onCreateCustomColorPreset: (slot, colors, label) => {
    const created = addCustomColorPreset(slot, colors, label);
    if (!created) return;
    customColorPresets = loadCustomColorPresets();
    if (slot === 'unified') {
      colorsSynced = true;
      siteColorPreset = created.id;
      boardColorPreset = null;
      boardColors = { unrevealed: created.unrevealed, revealed: created.revealed };
      saveBoardColorPreset(null);
      applySyncedColorState({ colorsSynced, siteColorPreset, boardColors, uiTheme });
      if (winterThemeEngine.isEnabled()) {
        winterThemeEngine.applyToDom();
      }
      refreshActiveBoardViews();
    } else if (slot === 'site') {
      applyColorChange({ source: 'ui', presetId: created.id });
    } else {
      boardColorPreset = created.id;
      saveBoardColorPreset(created.id);
      applyColorChange({
        source: 'board',
        boardColors: { unrevealed: created.unrevealed, revealed: created.revealed },
      });
    }
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onDeleteCustomColorPreset: (id) => {
    customColorPresets = deleteCustomColorPreset(id);
    if (siteColorPreset === id) {
      if (colorsSynced) {
        boardColorPreset = 'default';
        saveBoardColorPreset('default');
        applyColorChange({ source: 'unified', presetId: 'default' });
      } else {
        applyColorChange({ source: 'ui', presetId: 'default' });
      }
    } else if (boardColorPreset === id) {
      boardColorPreset = 'default';
      saveBoardColorPreset('default');
      applyColorChange({ source: 'board', boardColors: DEFAULT_BOARD_COLORS });
    } else if (winterThemeEngine.isEnabled()) {
      winterThemeEngine.applyToDom();
    }
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onChangeNumberColorMode: (mode) => setNumberColorMode(mode),
  getActiveWinterPresetId: () =>
    winterThemeEngine.isEnabled() ? winterThemeEngine.getState().presetId : null,
  onSelectWinterPreset: (presetId) => {
    if (presetId) {
      siteColorPreset = DEFAULT_SITE_COLOR_PRESET;
      boardColorPreset = 'default';
      boardColors = { ...DEFAULT_BOARD_COLORS };
      saveSiteColorPreset(siteColorPreset);
      saveBoardColorPreset(boardColorPreset);
      saveBoardColors(boardColors);
      winterThemeEngine.selectPreset(presetId);
    } else {
      winterThemeEngine.setEnabled(false);
    }
  },
  onToggleTouchHover: toggleTouchHover,
  getMatchProgressDisplay: () => matchProgressDisplay,
  onChangeMatchProgressDisplay: (mode) => applyLocalMatchProgressDisplay(mode, true),
  isDangerAlertEnabled: () => dangerAlertEnabled,
  onToggleDangerAlert: () => applyLocalDangerAlertEnabled(!dangerAlertEnabled, true),
  onToggleDebugMode: () => {
    debugModeEnabled = !debugModeEnabled;
    saveDebugMode(debugModeEnabled);
    if (!debugModeEnabled) {
      viewingDebugLab = false;
    }
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
    render();
  },
  onChangeSoloWinCurve: (curve) => {
    soloWinCurve = normalizeSoloWinCurve(curve);
    saveSoloWinCurve(soloWinCurve);
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onResetSoloWinCurve: () => {
    soloWinCurve = { ...DEFAULT_SOLO_WIN_CURVE };
    saveSoloWinCurve(soloWinCurve);
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onChangeSoloOpeningCurve: (curve) => {
    soloOpeningCurve = normalizeSoloOpeningCurve(curve);
    saveSoloOpeningCurve(soloOpeningCurve);
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onResetSoloOpeningCurve: () => {
    soloOpeningCurve = { ...DEFAULT_SOLO_OPENING_CURVE };
    saveSoloOpeningCurve(soloOpeningCurve);
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  getMatchWipeSpeed: () => matchWipeSpeed,
  onChangeMatchWipeSpeed: (speed) => {
    matchWipeSpeed = normalizeMatchWipeSpeed(speed);
    saveMatchWipeSpeed(matchWipeSpeed);
  },
  onResetMatchWipeSpeed: () => {
    matchWipeSpeed = DEFAULT_MATCH_WIPE_SPEED;
    saveMatchWipeSpeed(matchWipeSpeed);
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onPreviewMatchWipe: () => {
    matchWipe.play({
      animate: enableAnimations && !prefersReducedMotion(),
      speed: matchWipeSpeed,
      subtitle: 'ROUND 1',
    });
  },
  onToggleAnimations: toggleAnimations,
  onToggleLeftClickChord: () => applyLocalLeftClickChord(!leftClickChord, true),
  onToggleProfileVisibility: () => {
    const curUser = client.getSnapshot().user;
    if (!curUser || curUser.isGuest) return;
    const nextPublic = !(curUser.isProfilePublic !== false);
    settingsView.setVisibilityBusy(true, '');
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
    void client
      .updateProfileVisibility(nextPublic)
      .then(() => {
        settingsView.setVisibilityBusy(false, '');
      })
      .catch((err) => {
        settingsView.setVisibilityBusy(
          false,
          formatOfflineAwareError(
            err,
            "You're offline. Connect to update profile visibility.",
            'Failed to update visibility',
            networkStatus.isOffline(),
          ),
        );
      })
      .finally(() => {
        if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
          settingsView.patch(mainSlot, client.getSnapshot());
        }
      });
  },
  onChangeDailyDefaultPublic: (isPublic) => {
    const curUser = client.getSnapshot().user;
    if (!curUser) return;
    if ((curUser.dailyDefaultPublic !== false) === isPublic) return;
    settingsView.setDailyDefaultBusy(true, '');
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
    void client
      .setDailyDefaultVisibility(isPublic)
      .then(() => {
        settingsView.setDailyDefaultBusy(
          false,
          '',
          `Future Daily plays will default to ${isPublic ? 'Public' : 'Private'}.`,
        );
      })
      .catch((err) => {
        settingsView.setDailyDefaultBusy(
          false,
          formatOfflineAwareError(
            err,
            "You're offline. Connect to update Daily visibility.",
            'Failed to update default Daily visibility',
            networkStatus.isOffline(),
          ),
        );
      })
      .finally(() => {
        if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
          settingsView.patch(mainSlot, client.getSnapshot());
        }
      });
  },
  onBulkUpdateDailyVisibility: (isPublic) => {
    const curUser = client.getSnapshot().user;
    if (!curUser) return;
    settingsView.setDailyBulkState(isPublic ? 'public' : 'private', '');
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
    void client
      .setAllDailyVisibility(isPublic)
      .then((res) => {
        const msg =
          res.updatedReplays > 0
            ? isPublic
              ? `All existing Daily plays set to Public (${res.updatedReplays} updated).`
              : `All existing Daily plays set to Private and removed from leaderboards (${res.updatedReplays} updated).`
            : 'No existing Daily plays found to update.';
        settingsView.setDailyBulkState(null, msg, 'ok');
        dailyView.invalidateCache();
        void lobbyView.refreshData();
      })
      .catch((err) => {
        settingsView.setDailyBulkState(
          null,
          formatOfflineAwareError(
            err,
            "You're offline. Connect to update Daily plays.",
            'Failed to update existing Daily plays',
            networkStatus.isOffline(),
          ),
          'error',
        );
      })
      .finally(() => {
        if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
          settingsView.patch(mainSlot, client.getSnapshot());
        }
      });
  },
  onBackToLobby: () => closeSettings(),
  getBackLabel: () => {
    const snap = client.getSnapshot();
    return getSettingsBackLabel({
      hasActiveMatch: Boolean(snap.match && snap.match.matchEnded === null),
      hasEndedMatch: Boolean(snap.match && snap.match.matchEnded !== null),
      hasRoom: Boolean(snap.room),
      viewingReplay,
      viewingSolo,
      viewingDaily,
      viewingTournament,
      viewingProfile,
      viewingDebugLab,
    });
  },
  onLogout: performLogout,
  onOpenFeedback: () => feedbackModal.open(),
  getInstalledAppInfo: () => installedAndroidApp,
  getAppUpdateState: () => ({
    checking: appUpdateChecking,
    statusText: appUpdateStatusText,
    updateAvailable: Boolean(appUpdateResult?.updateAvailable),
    latestVersionName: appUpdateResult?.latest.versionName ?? null,
  }),
  onCheckForAppUpdate: () => {
    void checkForAppUpdate(true);
  },
  onOpenAppUpdate: () => {
    if (appUpdateResult?.latest) {
      openAppUpdateDownload(appUpdateResult.latest.downloadUrl, apiBaseUrl);
    }
  },
});
const getSoloBestSummary = (): string | null => {
  const scope = client.getSnapshot().user?.userId ?? 'guest_local';
  const prefs = loadSoloSelectionPrefs();
  const customConfig =
    prefs.preset === 'custom'
      ? {
          width: prefs.customWidth,
          height: prefs.customHeight,
          mines: prefs.customMines,
        }
      : undefined;
  const best = filterPersonalLeaderboard(
    soloStore.listRuns(scope),
    prefs.preset,
    prefs.mode,
    customConfig,
  )[0];
  return best ? `Best ${formatTimeMs(best.finalTimeMs, 2)}` : null;
};

const lobbyView = new LobbyViewController(
  client,
  openReplay,
  render,
  (mode) => authBar.openModal(mode),
  () => enableAnimations,
  (username) => openProfile(username),
  () => openSolo(),
  getSoloBestSummary,
  () => selectTab('play'),
  () => soloView.getSavedActiveRun(),
  () => resumeSolo(),
  () => networkStatus.isOffline(),
  (err) => {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  },
  () => networkStatus.reportNetworkSuccess(),
  () => networkStatus.isReconnecting(),
  () => {
    void networkStatus.attemptReconnect();
  },
  (patch) => {
    scheduleSettingsSync(patch, 0);
  },
  (roomCode) => {
    client.clearRoomNotice();
    const cur = client.getSnapshot();
    if (cur.room?.roomCode === roomCode) {
      closeAllOverlaysSilently();
      viewingRoom = true;
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingSettings = false;
      viewingDebugLab = false;
      router.push({ view: 'room', roomCode });
      render();
      return;
    }
    client.reclaimRoom(roomCode);
  },
  () => {
    viewingRoom = false;
    client.leaveRoom();
    clearRoomQueryParam();
    render();
  },
  () => openDaily(),
  () => selectTab('history'),
);
lobbyView.setActiveTab(activeTab);
const roomView = new RoomViewController(
  client,
  render,
  () => enableAnimations,
  () => {
    viewingRoom = false;
    client.leaveRoom();
    clearRoomQueryParam();
    navigateBackOrFallback({ view: 'lobby', tab: 'home' });
  },
  () => {
    const back = router.peekBackRoute();
    if (!back || (back.view !== 'room' && back.view !== 'match')) {
      navigateBackOrFallback({ view: 'lobby', tab: 'play' });
      return;
    }
    selectTab('play');
  },
  () => {
    client.convertRoomToTournament();
  },
);
const toggleUiTheme = (): void => {
  setUiTheme(uiTheme === 'clean' ? 'classic' : 'clean');
};
const matchView = new MatchViewController(
  client,
  (replayId, seriesReplayIds, perspectiveUserId) => {
    runCoreWipe({
      onCovered: () => {
        const cur = client.getSnapshot();
        if (cur.match && cur.match.matchEnded === null) {
          return;
        }
        cancelSettingsExit();
        closeAllOverlaysSilently();
        viewingRoom = false;
        viewingProfile = false;
        viewingSolo = false;
        viewingSettings = false;
        viewingDebugLab = false;
        viewingReplay = true;
        client.clearMatchView();
        router.push({
          view: 'replay',
          replayId,
          seriesReplayIds,
          ...(perspectiveUserId ? { perspectiveUserId } : {}),
        });
        void replayView.load(replayId, seriesReplayIds, perspectiveUserId);
        render();
      },
    });
  },
  () => {
    runCoreWipe({
      onCovered: () => {
        closeAllOverlaysSilently();
        viewingRoom = false;
        viewingTournament = false;
        viewingReplay = false;
        viewingProfile = false;
        const cur = client.getSnapshot();
        if (cur.room) client.leaveRoom();
        client.clearMatchView();
        clearRoomQueryParam();
        router.push({ view: 'lobby', tab: 'play' });
        void lobbyView.refreshData();
        render();
      },
    });
  },
  () => enableAnimations,
  (username) => openProfile(username),
  soundEngine,
  (mode, isRanked) => {
    runCoreWipe({
      onCovered: () => {
        closeAllOverlaysSilently();
        viewingRoom = false;
        viewingTournament = false;
        viewingReplay = false;
        viewingProfile = false;
        viewingSettings = false;
        const cur = client.getSnapshot();
        if (cur.room) client.leaveRoom();
        client.clearMatchView();
        clearRoomQueryParam();
        router.push({ view: 'lobby', tab: 'play' });
        void lobbyView.refreshData();
        const after = client.getSnapshot();
        if (after.user && (!isRanked || !after.user.isGuest)) {
          client.joinQueue(mode, isRanked);
        }
        render();
      },
    });
  },
  () => uiTheme,
  () => openSettings(),
  toggleUiTheme,
  goHome,
  () => numberColorMode,
  () => touchHoverEnabled,
  () => matchProgressDisplay,
  () => dangerAlertEnabled,
  matchWipe,
  () => {
    runCoreWipe({
      onCovered: () => {
        const cur = client.getSnapshot();
        closeAllOverlaysSilently();
        viewingReplay = false;
        viewingProfile = false;
        viewingSolo = false;
        viewingSettings = false;
        viewingDebugLab = false;
        client.clearMatchView();
        if (cur.room) {
          viewingRoom = true;
          router.push({ view: 'room', roomCode: cur.room.roomCode });
        } else {
          viewingRoom = false;
          clearRoomQueryParam();
          router.push({ view: 'lobby', tab: 'play' });
          void lobbyView.refreshData();
        }
        render();
      },
    });
  },
  (tournamentCode) => {
    runCoreWipe({
      onCovered: () => {
        closeAllOverlaysSilently();
        viewingRoom = false;
        viewingReplay = false;
        viewingProfile = false;
        viewingSolo = false;
        viewingDaily = false;
        viewingSettings = false;
        viewingDebugLab = false;
        client.clearMatchView();
        viewingTournament = true;
        viewingTournamentCode = tournamentCode;
        router.push({ view: 'tournament', code: tournamentCode });
        tournamentView.openCode(tournamentCode, true);
        render();
      },
    });
  },
);
const profileView = new ProfileViewController(
  client,
  () => navigateBackOrFallback({ view: 'lobby', tab: 'play' }),
  (username) => openProfile(username),
  openReplay,
  (mode) => authBar.openModal(mode),
  render,
  () => enableAnimations,
  () => {
    settingsView.setActiveTab('account');
    openSettings(true);
  },
  performLogout,
  () => networkStatus.isOffline(),
  (err) => {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  },
  () => networkStatus.reportNetworkSuccess(),
  () => {
    void networkStatus.attemptReconnect().then((ok) => {
      if (ok) profileView.retryLoad();
    });
  },
);
const soloView = new SoloViewController(
  client,
  soloStore,
  () => {
    const back = router.peekBackRoute();
    if (!back || (back.view !== 'solo' && back.view !== 'match')) {
      navigateBackOrFallback({ view: 'lobby', tab: 'play' });
      return;
    }
    selectTab('play');
  },
  (replay, seedCtx) => {
    viewingReplay = true;
    router.push({ view: 'replay', replayId: null });
    replayView.loadLocalReplay(replay, seedCtx);
  },
  render,
  () => enableAnimations,
  soundEngine,
  () => uiTheme,
  () => openSettings(),
  toggleUiTheme,
  () => boardColors,
  () => feedbackModal.open(),
  () => numberColorMode,
  () => touchHoverEnabled,
  () => {
    recordSoloActivity();
    router.push({ view: 'solo', subView: 'play' });
  },
  () => {
    recordSoloActivity();
    const back = router.peekBackRoute();
    if (back && back.view === 'solo' && back.subView === 'menu') {
      navigateBackOrFallback({ view: 'solo', subView: 'menu' });
      return;
    }
    router.push({ view: 'solo', subView: 'menu' });
    soloView.openMenu(false);
  },
  (patch, debounceMs) => {
    scheduleSettingsSync(
      {
        ...(patch.mode !== undefined ? { lastSoloMode: patch.mode } : {}),
        ...(patch.preset !== undefined ? { lastSoloPreset: patch.preset } : {}),
        ...(patch.customWidth !== undefined ? { lastSoloCustomWidth: patch.customWidth } : {}),
        ...(patch.customHeight !== undefined ? { lastSoloCustomHeight: patch.customHeight } : {}),
        ...(patch.customMines !== undefined ? { lastSoloCustomMines: patch.customMines } : {}),
      },
      debounceMs,
    );
  },
);
const dailyView = new DailyViewController(
  client,
  () => {
    viewingDaily = false;
    activeTab = 'home';
    lobbyView.setActiveTab('home');
    router.push({ view: 'lobby', tab: 'home' });
    void lobbyView.refreshData();
    render();
  },
  (replayId, perspectiveUserId) => {
    viewingDaily = false;
    openReplay(replayId, undefined, perspectiveUserId);
  },
  (username) => {
    viewingDaily = false;
    openProfile(username);
  },
  (mode) => authBar.openModal(mode),
  render,
  () => enableAnimations,
  soundEngine,
  () => uiTheme,
  () => openSettings(),
  toggleUiTheme,
  () => boardColors,
  () => numberColorMode,
  () => touchHoverEnabled,
  () => router.push({ view: 'daily', subView: 'play' }),
  () => router.replace({ view: 'daily', subView: 'overview' }),
  () => networkStatus.isOffline(),
  (err) => {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  },
  () => networkStatus.reportNetworkSuccess(),
);
const tournamentView = new TournamentViewController(
  client,
  render,
  openReplay,
  (username) => openProfile(username),
  () => openTournament(null, true),
  (code) => openTournament(code, true),
  () => navigateBackOrFallback({ view: 'lobby', tab: 'home' }),
  () => enableAnimations,
  () => networkStatus.isOffline(),
  (err) => {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  },
  () => networkStatus.reportNetworkSuccess(),
);
const replayView = new ReplayViewController(
  client,
  () => {
    const back = router.peekBackRoute();
    if (back && back.view === 'tournament') {
      closeAllOverlaysSilently();
      viewingReplay = false;
      viewingRoom = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingSettings = false;
      viewingDebugLab = false;
      const cur = client.getSnapshot();
      if (cur.match && cur.match.matchEnded !== null) {
        client.clearMatchView();
      }
      navigateBackOrFallback({ view: 'tournament', code: back.code });
      return;
    }
    closeAllOverlaysSilently();
    viewingReplay = false;
    viewingRoom = false;
    viewingTournament = false;
    viewingProfile = false;
    viewingSolo = false;
    viewingSettings = false;
    viewingDebugLab = false;
    const cur = client.getSnapshot();
    if (cur.match && cur.match.matchEnded !== null) {
      client.clearMatchView();
    }
    activeTab = 'home';
    lobbyView.setActiveTab('home');
    clearRoomQueryParam();
    router.push({ view: 'lobby', tab: 'home' });
    void lobbyView.refreshData();
    render();
  },
  render,
  () => enableAnimations,
  (seedCtx) => {
    closeAllOverlaysSilently();
    viewingReplay = false;
    viewingProfile = false;
    viewingSolo = true;
    router.replace({ view: 'solo', subView: 'play' });
    soloView.startRun({
      mode: seedCtx.mode,
      boardConfig: seedCtx.boardConfig,
      seed: seedCtx.seed,
      startCell: seedCtx.startCell,
      isSeedReplay: true,
    });
  },
  () => uiTheme,
  () => boardColors,
  () => numberColorMode,
  () => {
    breadcrumbs.record('modal', 'open', 'replay_inspect');
    router.pushOverlay('replay_inspect');
  },
  () => {
    breadcrumbs.record('modal', 'close', 'replay_inspect');
    router.dismissOverlay('replay_inspect');
  },
  (replayId, seriesReplayIds, perspectiveUserId) => {
    router.replace({
      view: 'replay',
      replayId,
      seriesReplayIds,
      ...(perspectiveUserId ? { perspectiveUserId } : {}),
    });
  },
  () => authBar.isModalOpen() || feedbackModal.isModalOpen() || confirmModal !== null,
  () => networkStatus.isOffline(),
  (err) => {
    if (isLikelyNetworkError(err)) {
      networkStatus.reportNetworkFailure();
    }
  },
  () => networkStatus.reportNetworkSuccess(),
  () => {
    void networkStatus.attemptReconnect().then((ok) => {
      if (ok) replayView.retryLoad();
    });
  },
);
const debugLabView = new DebugLabViewController(
  () => navigateBackOrFallback({ view: 'lobby', tab: 'play' }),
  () => enableAnimations,
  soundEngine,
  () => uiTheme,
  () => boardColors,
  () => numberColorMode,
  () => dangerAlertEnabled,
  () => authBar.isModalOpen() || feedbackModal.isModalOpen() || confirmModal !== null,
  toggleUiTheme,
);

const tryJoinPendingRoom = (snap: ClientSnapshot): void => {
  if (!pendingRoomCode) return;
  if (snap.connectionStatus === 'CONNECTED' && snap.user && !snap.room && !snap.match) {
    const code = pendingRoomCode;
    pendingRoomCode = null;
    viewingProfile = false;
    viewingSolo = false;
    viewingDaily = false;
    viewingTournament = false;
    viewingSettings = false;
    client.joinRoom(code);
  }
};

const tryJoinPendingTournament = (snap: ClientSnapshot): void => {
  if (!pendingTournamentCode) return;
  if (snap.connectionStatus === 'CONNECTED' && snap.user && !snap.match) {
    const code = pendingTournamentCode;
    pendingTournamentCode = null;
    viewingProfile = false;
    viewingSolo = false;
    viewingDaily = false;
    viewingRoom = false;
    viewingSettings = false;
    viewingTournament = true;
    viewingTournamentCode = code;
    client.joinTournament(code);
  }
};

let prevSnap: ClientSnapshot | null = null;
let prevConnectionStatus = client.getSnapshot().connectionStatus;
let prevSubMatchId: string | null = client.getSnapshot().match?.matchId ?? null;
let prevSubRoomCode: string | null = client.getSnapshot().room?.roomCode ?? null;
let prevSubTournamentCode: string | null = client.getSnapshot().tournament?.tournamentCode ?? null;
const isLivePatchOnlyChange = (prev: ClientSnapshot, next: ClientSnapshot): boolean =>
  (prev.onlineCount !== next.onlineCount || prev.queueEstimatedWaitMs !== next.queueEstimatedWaitMs) &&
  prev.connectionStatus === next.connectionStatus &&
  prev.user === next.user &&
  prev.token === next.token &&
  prev.queueMode === next.queueMode &&
  prev.queueRanked === next.queueRanked &&
  prev.queueJoinedAtMs === next.queueJoinedAtMs &&
  prev.queueSize === next.queueSize &&
  prev.room === next.room &&
  prev.activeRoom === next.activeRoom &&
  prev.roomNotice === next.roomNotice &&
  prev.tournament === next.tournament &&
  prev.activeTournament === next.activeTournament &&
  prev.tournamentNotice === next.tournamentNotice &&
  prev.match === next.match &&
  prev.pendingMatchFound === next.pendingMatchFound &&
  prev.lastError === next.lastError &&
  prev.serverClockOffsetMs === next.serverClockOffsetMs;

client.subscribe((snap) => {
  const prev = prevSnap;
  prevSnap = snap;
  if (prev !== null && isLivePatchOnlyChange(prev, snap)) {
    if (prev.onlineCount !== snap.onlineCount) {
      authBar.patchOnlineCount(topbarSlot, snap);
    }
    if (lastRenderedView === 'lobby') {
      if (prev.queueEstimatedWaitMs !== snap.queueEstimatedWaitMs) {
        lobbyView.patchQueueDock(mainSlot, snap);
      } else if (prev.onlineCount !== snap.onlineCount) {
        lobbyView.patchOnlineCount(mainSlot, snap);
      }
    }
    return;
  }
  const nextMatchId = snap.match?.matchId ?? null;
  const nextRoomCode = snap.room?.roomCode ?? null;
  const nextTournamentCode = snap.tournament?.tournamentCode ?? null;
  if (prev !== null) {
    if (prev.connectionStatus !== snap.connectionStatus && snap.connectionStatus === 'RECONNECTING') {
      const vis = typeof document !== 'undefined' ? document.visibilityState : 'unknown';
      const closeInfo = client.getLastWsCloseInfo();
      const parts = [`vis=${vis}`];
      if (closeInfo && Number.isFinite(closeInfo.code) && closeInfo.code > 0) {
        parts.push(`code=${closeInfo.code}`);
      }
      breadcrumbs.record('network', 'ws_reconnect', parts.join(' '));
    }
    if (snap.lastError && snap.lastError.atMs !== lastBreadcrumbErrorAtMs) {
      lastBreadcrumbErrorAtMs = snap.lastError.atMs;
      breadcrumbs.record('error', 'client_error', `${snap.lastError.code}: ${snap.lastError.message}`);
    }
    const nextQueueKey = snap.queueMode
      ? `${snap.queueRanked === false ? 'unranked' : 'ranked'}:${snap.queueMode}`
      : '';
    if (nextQueueKey !== lastBreadcrumbQueueKey) {
      if (nextQueueKey) {
        breadcrumbs.record('action', 'queue_join', nextQueueKey);
      } else if (lastBreadcrumbQueueKey) {
        breadcrumbs.record('action', 'queue_leave', lastBreadcrumbQueueKey);
      }
      lastBreadcrumbQueueKey = nextQueueKey;
    }
    if (nextRoomCode !== null && nextRoomCode !== prevSubRoomCode) {
      breadcrumbs.record('action', 'room_enter', nextRoomCode);
    } else if (nextRoomCode === null && prevSubRoomCode !== null) {
      breadcrumbs.record('action', 'room_leave', prevSubRoomCode);
    }
    if (nextMatchId !== null && nextMatchId !== prevSubMatchId && snap.match) {
      breadcrumbs.record(
        'game',
        'match_start',
        `${snap.match.mode}:${snap.match.boardConfig.width}x${snap.match.boardConfig.height}`,
      );
    }
    if (snap.match?.lastRoundEnded) {
      const rKey = `${snap.match.matchId}:r${snap.match.lastRoundEnded.roundNumber}`;
      if (rKey !== lastBreadcrumbRoundEndKey) {
        lastBreadcrumbRoundEndKey = rKey;
        breadcrumbs.record('game', 'round_end', `${snap.match.lastRoundEnded.reason}`);
      }
    }
    if (snap.match?.matchEnded && snap.match.matchId !== lastBreadcrumbMatchEndId) {
      lastBreadcrumbMatchEndId = snap.match.matchId;
      const ended = snap.match.matchEnded;
      breadcrumbs.record('game', 'match_end', `${ended.mode}:${ended.winnerUserId ? 'decided' : 'draw'}`);
    }
  }
  if (snap.match || snap.room) {
    viewingProfile = false;
    viewingSolo = false;
    viewingDaily = false;
  }
  if (nextTournamentCode !== null && nextTournamentCode !== prevSubTournamentCode && nextMatchId === null) {
    viewingTournament = true;
    viewingTournamentCode = nextTournamentCode;
    viewingRoom = false;
    viewingReplay = false;
    viewingProfile = false;
    viewingSolo = false;
    viewingDaily = false;
    viewingSettings = false;
    viewingDebugLab = false;
    tournamentView.openCode(nextTournamentCode, false);
    if (router.getCurrentRoute().view === 'tournament') {
      router.replace({ view: 'tournament', code: nextTournamentCode });
    } else {
      router.push({ view: 'tournament', code: nextTournamentCode });
    }
  }
  if (nextRoomCode !== null && nextRoomCode !== prevSubRoomCode && nextMatchId === null) {
    viewingRoom = true;
    viewingTournament = false;
    viewingReplay = false;
    viewingProfile = false;
    viewingSolo = false;
    viewingDaily = false;
    viewingSettings = false;
    viewingDebugLab = false;
    if (router.getCurrentRoute().view === 'room') {
      router.replace({ view: 'room', roomCode: nextRoomCode });
    } else {
      router.push({ view: 'room', roomCode: nextRoomCode });
    }
  } else if (
    nextRoomCode === null &&
    prevSubRoomCode !== null &&
    nextMatchId === null &&
    nextTournamentCode === null &&
    !viewingTournament
  ) {
    viewingRoom = false;
    clearRoomQueryParam();
    if (router.getCurrentRoute().view === 'room') {
      router.replace({ view: 'lobby', tab: activeTab });
    }
  } else if (nextMatchId === null && prevSubMatchId !== null && snap.room !== null) {
    viewingRoom = true;
    if (router.getCurrentRoute().view !== 'room') {
      router.push({ view: 'room', roomCode: snap.room.roomCode });
    }
  }
  if (nextMatchId !== null && nextMatchId !== prevSubMatchId) {
    closeAllOverlaysSilently();
    viewingReplay = false;
    viewingDebugLab = false;
    viewingProfile = false;
    viewingSolo = false;
    viewingDaily = false;
    viewingSettings = false;
    if (router.getCurrentRoute().view === 'match') {
      router.replace({ view: 'match', matchId: nextMatchId });
    } else {
      router.push({ view: 'match', matchId: nextMatchId });
    }
  }
  prevSubRoomCode = nextRoomCode;
  prevSubTournamentCode = nextTournamentCode;
  prevSubMatchId = nextMatchId;
  if (snap.user && !snap.user.isGuest && snap.token) {
    if (hydratedSettingsUserId !== snap.user.userId) {
      hydratedSettingsUserId = snap.user.userId;
      void hydrateServerSettings(snap.user.userId);
    }
  } else if (!snap.user || snap.user.isGuest) {
    hydratedSettingsUserId = null;
  }
  if ((prev?.user?.userId ?? null) !== (snap.user?.userId ?? null)) {
    dailyView.invalidateCache(snap.user === null);
  }
  if (snap.connectionStatus === 'CONNECTED' && prevConnectionStatus !== 'CONNECTED') {
    networkStatus.reportNetworkSuccess();
    void flushSettingsSync();
    void soloView.syncCloud();
  }
  prevConnectionStatus = snap.connectionStatus;
  tryJoinPendingRoom(snap);
  tryJoinPendingTournament(snap);
  render();
});

const handleReconnectOnline = async (): Promise<void> => {
  const restored = await client.restoreSession();
  const after = client.getSnapshot();
  if (!restored && !after.token) {
    client.connectPresence();
  } else if (after.token && after.connectionStatus === 'DISCONNECTED') {
    client.connectSocket();
  }
  void flushSettingsSync();
  void soloView.syncCloud();
  if (installedAndroidApp && !hasCheckedAppUpdate) {
    void checkForAppUpdate(false);
  }
  if (lastRenderedView === 'lobby' && (activeTab === 'home' || activeTab === 'leaderboard' || activeTab === 'history')) {
    void lobbyView.refreshData();
  }
  if (lastRenderedView === 'profile') {
    profileView.retryLoad();
  }
  if (lastRenderedView === 'replay' && !replayView.hasReplay()) {
    replayView.retryLoad();
  }
  if (lastRenderedView === 'daily' && !dailyView.isPlaying()) {
    void dailyView.loadOverview();
  }
  if (lastRenderedView === 'tournament') {
    const viewingCode = tournamentView.getViewingCode();
    if (viewingCode) {
      void tournamentView.refreshDetail(viewingCode);
    } else {
      void tournamentView.refreshHub();
    }
  }
  render();
};

networkStatus.configureReconnect({
  probe: () => probeServerHealth(apiBaseUrl),
  onReconnected: () => {
    void handleReconnectOnline();
  },
});

networkStatus.subscribe((offline, _reconnecting) => {
  if (offline) {
    if (offlineExitTimer !== null) {
      clearTimeout(offlineExitTimer);
      offlineExitTimer = null;
    }
    offlineBarLeaving = false;
    wasOffline = true;
    clearConnectionToast();
    render();
    return;
  }
  if (wasOffline) {
    wasOffline = false;
    showConnectionToast('Back online');
    if (enableAnimations && !prefersReducedMotion()) {
      offlineBarLeaving = true;
      if (offlineExitTimer !== null) {
        clearTimeout(offlineExitTimer);
      }
      offlineExitTimer = setTimeout(() => {
        offlineExitTimer = null;
        offlineBarLeaving = false;
        render();
      }, 280);
    } else {
      offlineBarLeaving = false;
    }
  }
  render();
});

async function bootstrap(): Promise<void> {
  if (!networkStatus.isOffline()) {
    const restored = await client.restoreSession();
    // Deep-link support: if opening /?room=CODE or /?tournament=CODE while signed out, jump straight in as Guest!
    if (!restored && !client.getSnapshot().token && (pendingRoomCode || pendingTournamentCode)) {
      try {
        await client.loginAsGuest();
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          networkStatus.reportNetworkFailure();
        }
        // Leave on landing screen if guest creation fails
      }
    }
    if (!restored && client.getSnapshot().token) {
      const reachable = await probeServerHealth(apiBaseUrl);
      if (!reachable) {
        networkStatus.reportNetworkFailure();
      }
    } else if (!client.getSnapshot().token && !networkStatus.isOffline()) {
      client.connectPresence();
    }
  } else {
    networkStatus.ensureProbeScheduled();
  }
  if (initialRoute.view === 'lobby') {
    lobbyView.setActiveTab(initialRoute.tab);
    if (!networkStatus.isOffline() && initialRoute.tab !== 'play') {
      void lobbyView.refreshData();
    }
  } else if (viewingSolo) {
    if (initialRoute.view === 'solo' && initialRoute.subView === 'play') {
      if (!soloView.resumeSavedRun(false)) {
        router.replace({ view: 'solo', subView: 'menu' });
        soloView.openMenu(false);
      }
    } else {
      soloView.openMenu(false);
    }
  } else if (viewingDaily) {
    if (initialRoute.view === 'daily' && initialRoute.subView === 'play') {
      router.replace({ view: 'daily', subView: 'overview' });
    }
    dailyView.openOverview(false);
  } else if (viewingTournament) {
    if (viewingTournamentCode) {
      if (!pendingTournamentCode) {
        tournamentView.openCode(viewingTournamentCode, true);
      }
    } else {
      tournamentView.openHub(true);
    }
  } else if (viewingReplay) {
    if (initialReplayId) {
      const targetId = initialReplayId;
      const targetSeries = initialReplaySeriesIds;
      const targetPerspective = initialReplayPerspectiveUserId;
      initialReplayId = null;
      initialReplaySeriesIds = undefined;
      initialReplayPerspectiveUserId = undefined;
      void replayView.load(targetId, targetSeries, targetPerspective);
    } else {
      viewingReplay = false;
      activeTab = 'play';
      lobbyView.setActiveTab('play');
      router.replace({ view: 'lobby', tab: 'play' });
    }
  } else if (viewingProfile) {
    if (initialProfileUsername) {
      profileView.open(initialProfileUsername);
      initialProfileUsername = null;
    } else {
      const u = client.getSnapshot().user;
      if (u && !u.isGuest) {
        router.replace({ view: 'profile', username: u.username });
        profileView.open(u.username);
      } else {
        profileView.openGuestGuard();
      }
    }
  } else if (initialRoute.view === 'match' && !client.getSnapshot().match) {
    activeTab = 'play';
    lobbyView.setActiveTab('play');
    router.replace({ view: 'lobby', tab: 'play' });
  }
  if (!networkStatus.isOffline()) {
    void soloView.syncCloud();
    if (installedAndroidApp) {
      void checkForAppUpdate(false);
    }
  }
  render();
}

void bootstrap();
