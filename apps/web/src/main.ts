import { GameClient, type ClientSnapshot } from '@minesweeper/client-sdk';
import type { UserSettings } from '@minesweeper/protocol';
import { createBrowserSocket, createBrowserStorage } from './adapters/browserTransport';
import { SoundEngine } from './audio/soundEngine';
import {
  loadAnimationsEnabled,
  loadBoardColors,
  loadLeftClickChord,
  loadNumberColorMode,
  loadSoundPreset,
  loadSoundVolume,
  loadTouchHoverHighlight,
  loadUiTheme,
  saveAnimationsEnabled,
  saveBoardColors,
  saveLeftClickChord,
  saveNumberColorMode,
  saveSoundPreset,
  saveSoundVolume,
  saveTouchHoverHighlight,
  saveUiTheme,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from './settings/preferences';
import './styles.css';
import { AuthBarController } from './views/authBar';
import { decideBrandNavigation, type PrimaryTab } from './views/brandNav';
import { FeedbackModalController } from './views/feedbackModal';
import { escapeHtml, formatTimeMs, modeLabel } from './views/format';
import { isEditableEventTarget, isImeComposingKeyEvent } from './views/inputGuard';
import { LobbyViewController } from './views/lobbyView';
import { MatchViewController } from './views/matchView';
import { ProfileViewController } from './views/profileView';
import { ReplayViewController } from './views/replayView';
import { RoomViewController } from './views/roomView';
import { getSettingsBackLabel, SettingsViewController } from './views/settingsView';
import { SoloRunStore } from './solo/soloStorage';
import { SoloViewController } from './views/soloView';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');

// Mount a stable shell once so topbar, errors, main view, and bottom nav update independently without flickering.
root.innerHTML = `
  <div class="app-shell">
    <div id="slot-topbar"></div>
    <div id="slot-error"></div>
    <main id="slot-main"></main>
    <nav id="slot-bottom-nav" class="bottom-nav" aria-label="Primary navigation" hidden></nav>
    <div id="slot-modal"></div>
    <div id="slot-feedback-modal"></div>
  </div>
`;
const appShell = root.querySelector('.app-shell') as HTMLElement;
const topbarSlot = root.querySelector('#slot-topbar') as HTMLElement;
const errorSlot = root.querySelector('#slot-error') as HTMLElement;
const mainSlot = root.querySelector('#slot-main') as HTMLElement;
const bottomNavSlot = root.querySelector('#slot-bottom-nav') as HTMLElement;
const modalSlot = root.querySelector('#slot-modal') as HTMLElement;
const feedbackModalSlot = root.querySelector('#slot-feedback-modal') as HTMLElement;

const apiBaseUrl = window.location.origin;
const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsBaseUrl = `${wsProtocol}//${window.location.host}/ws`;

const client = new GameClient({
  apiBaseUrl,
  wsBaseUrl,
  socketFactory: createBrowserSocket,
  storage: createBrowserStorage(),
});

const parseProfileRoute = (pathname: string): { isProfile: boolean; username: string | null } => {
  if (pathname === '/profile' || pathname === '/profile/') {
    return { isProfile: true, username: null };
  }
  if (pathname.startsWith('/profile/')) {
    const raw = pathname.slice('/profile/'.length).replace(/\/+$/, '');
    if (!raw) return { isProfile: true, username: null };
    try {
      return { isProfile: true, username: decodeURIComponent(raw) };
    } catch {
      return { isProfile: true, username: raw };
    }
  }
  return { isProfile: false, username: null };
};

const urlParams = new URLSearchParams(window.location.search);
let pendingRoomCode = urlParams.get('room')?.trim().toUpperCase() || null;
const initialProfileRoute = parseProfileRoute(window.location.pathname);
const initialIsSolo = window.location.pathname === '/solo' || window.location.pathname === '/solo/';
const initialIsSettings =
  window.location.pathname === '/settings' || window.location.pathname === '/settings/';
let viewingReplay = false;
let viewingProfile = initialProfileRoute.isProfile;
let viewingSolo = initialIsSolo;
let viewingSettings = initialIsSettings;
let initialProfileUsername: string | null = initialProfileRoute.username;
let lastRenderedView: 'lobby' | 'room' | 'match' | 'replay' | 'profile' | 'solo' | 'settings' | null = null;
let lastMatchId: string | null = null;
let lastSoloMountKey = '';
let activeTab: PrimaryTab = 'play';
let currentNavTab: PrimaryTab | null = 'play';
let lastTopbarKey = '';
let lastBottomNavKey = '';
let lastErrorKey = '';
let lastLobbyKey = '';
let lastModalKey = '';
let confirmModal: 'leave_match' | 'leave_queue' | null = null;
let errorExitTimer: ReturnType<typeof setTimeout> | null = null;
let modalExitTimer: ReturnType<typeof setTimeout> | null = null;
let settingsExitTimer: ReturnType<typeof setTimeout> | null = null;
let enableAnimations = loadAnimationsEnabled();
let leftClickChord = loadLeftClickChord();
let uiTheme: UiTheme = loadUiTheme();
let boardColors: BoardColors = loadBoardColors();
let numberColorMode: NumberColorMode = loadNumberColorMode();
let touchHoverEnabled = loadTouchHoverHighlight();
let hydratedSettingsUserId: string | null = null;
let settingsHydrateReqId = 0;
let settingsSyncTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSettingsPatch: Partial<UserSettings> = {};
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

const flushSettingsSync = (): void => {
  if (settingsSyncTimer) {
    clearTimeout(settingsSyncTimer);
    settingsSyncTimer = null;
  }
  const patch = pendingSettingsPatch;
  pendingSettingsPatch = {};
  if (Object.keys(patch).length === 0) return;
  const snap = client.getSnapshot();
  if (!snap.token || !snap.user || snap.user.isGuest) return;
  void client.updateSettings(patch).catch(() => {
    // Offline or transient sync failure: keep localStorage values cleanly.
  });
};

const scheduleSettingsSync = (patch: Partial<UserSettings>, delayMs = 300): void => {
  const snap = client.getSnapshot();
  if (!snap.token || !snap.user || snap.user.isGuest) return;
  pendingSettingsPatch = { ...pendingSettingsPatch, ...patch };
  if (settingsSyncTimer) clearTimeout(settingsSyncTimer);
  if (delayMs <= 0) {
    flushSettingsSync();
    return;
  }
  settingsSyncTimer = setTimeout(() => {
    flushSettingsSync();
  }, delayMs);
};

const applyLocalLeftClickChord = (enabled: boolean, syncRemote: boolean): void => {
  leftClickChord = enabled;
  saveLeftClickChord(enabled);
  matchView.setLeftClickChord(enabled);
  soloView.setLeftClickChord(enabled);
  if (syncRemote) {
    scheduleSettingsSync({ leftClickChord: enabled }, 0);
  }
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const hydrateServerSettings = async (userId: string): Promise<void> => {
  const reqId = ++settingsHydrateReqId;
  try {
    const { settings } = await client.fetchSettings();
    const cur = client.getSnapshot();
    if (reqId !== settingsHydrateReqId || !cur.user || cur.user.isGuest || cur.user.userId !== userId) {
      return;
    }
    soundEngine.setPreset(settings.soundPreset);
    saveSoundPreset(settings.soundPreset);
    soundEngine.setVolume(settings.soundVolume);
    saveSoundVolume(settings.soundVolume);

    enableAnimations = settings.enableAnimations;
    saveAnimationsEnabled(enableAnimations);
    document.documentElement.classList.toggle('no-animations', !enableAnimations);

    applyLocalLeftClickChord(settings.leftClickChord, false);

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
  } catch {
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
  } else if (lastRenderedView === 'solo') {
    soloView.setAnimationsEnabled(enableAnimations, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const setUiTheme = (nextTheme: UiTheme): void => {
  if (uiTheme === nextTheme) return;
  uiTheme = nextTheme;
  saveUiTheme(nextTheme);
  applyUiThemeAttribute(nextTheme);

  if (lastRenderedView === 'match') {
    matchView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setUiTheme(nextTheme, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const setBoardColors = (nextColors: BoardColors): void => {
  boardColors = {
    unrevealed: nextColors.unrevealed,
    revealed: nextColors.revealed,
  };
  saveBoardColors(boardColors);

  if (lastRenderedView === 'replay') {
    replayView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setBoardColors(boardColors, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const setNumberColorMode = (nextMode: NumberColorMode): void => {
  if (numberColorMode === nextMode) return;
  numberColorMode = nextMode;
  saveNumberColorMode(nextMode);

  if (lastRenderedView === 'match') {
    matchView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'replay') {
    replayView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'solo') {
    soloView.setNumberColorMode(nextMode, mainSlot);
  } else if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const toggleTouchHover = (): void => {
  touchHoverEnabled = !touchHoverEnabled;
  saveTouchHoverHighlight(touchHoverEnabled);
  matchView.setTouchHoverEnabled(touchHoverEnabled);
  soloView.setTouchHoverEnabled(touchHoverEnabled);
  if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
    settingsView.patch(mainSlot, client.getSnapshot());
  }
};

const triggerMainEnter = (): void => {
  if (!enableAnimations) {
    mainSlot.classList.remove('view-enter');
    return;
  }
  mainSlot.classList.remove('view-enter');
  void mainSlot.offsetWidth;
  mainSlot.classList.add('view-enter');
};

const render = (): void => {
  const snap = client.getSnapshot();
  const activeView: 'lobby' | 'room' | 'match' | 'replay' | 'profile' | 'solo' | 'settings' = viewingSettings
    ? 'settings'
    : viewingReplay
      ? 'replay'
      : snap.match
        ? 'match'
        : snap.room
          ? 'room'
          : viewingSolo
            ? 'solo'
            : viewingProfile
              ? 'profile'
              : 'lobby';
  const inGameplay = activeView === 'match' || (activeView === 'solo' && soloView.isPlaying());
  appShell.classList.toggle('in-match', inGameplay);
  appShell.classList.toggle('in-replay', activeView === 'replay');
  if (activeView !== 'match') appShell.classList.remove('focus-mode');
  if (!inGameplay) {
    appShell.classList.remove('has-result', 'result-transitioning');
  }

  currentNavTab =
    activeView === 'lobby'
      ? activeTab
      : activeView === 'solo' && !soloView.isPlaying()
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
  }

  const hideBottomNav = inGameplay || activeView === 'replay';
  bottomNavSlot.hidden = hideBottomNav;
  if (!hideBottomNav) {
    const bottomNavKey = authBar.getBottomNavKey();
    if (bottomNavKey !== lastBottomNavKey || !bottomNavSlot.innerHTML) {
      lastBottomNavKey = bottomNavKey;
      bottomNavSlot.innerHTML = authBar.renderBottomNav();
      authBar.bindBottomNav(bottomNavSlot);
    }
  }

  // 2. Update error banner only when error changes (smooth exit when cleared).
  const errorKey = snap.lastError ? `${snap.lastError.code}:${snap.lastError.atMs}` : '';
  if (errorKey !== lastErrorKey) {
    lastErrorKey = errorKey;
    if (errorExitTimer) {
      clearTimeout(errorExitTimer);
      errorExitTimer = null;
    }
    if (snap.lastError) {
      errorSlot.innerHTML = `
        <div class="toast-error">
          <span><strong>${escapeHtml(snap.lastError.code)}:</strong> ${escapeHtml(snap.lastError.message)}</span>
          <button class="btn btn-sm" id="btn-dismiss-error">Dismiss</button>
        </div>
      `;
      errorSlot.querySelector('#btn-dismiss-error')?.addEventListener('click', () => client.clearError());
    } else {
      const existingToast = errorSlot.querySelector('.toast-error');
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
  if (viewChanged) {
    if (lastRenderedView === 'match') matchView.destroy();
    if (lastRenderedView === 'replay') replayView.destroy();
    if (lastRenderedView === 'lobby') lobbyView.destroy();
    if (lastRenderedView === 'room') roomView.destroy();
    if (lastRenderedView === 'profile') profileView.destroy();
    if (lastRenderedView === 'solo') soloView.destroy();
    if (lastRenderedView === 'settings') settingsView.destroy();
    lastRenderedView = activeView;
    lastLobbyKey = '';
    if (activeView !== 'match') lastMatchId = null;
    if (activeView !== 'solo') lastSoloMountKey = '';
  }

  if (activeView === 'match' && snap.match) {
    if (!viewChanged && lastMatchId === snap.match.matchId && mainSlot.querySelector('#match-board-canvas')) {
      matchView.syncMatchState(mainSlot, snap);
      return;
    }
    lastMatchId = snap.match.matchId;
    mainSlot.innerHTML = matchView.render(snap);
    matchView.bind(mainSlot);
    triggerMainEnter();
    return;
  }

  if (activeView === 'lobby') {
    lobbyView.ensureLoaded(snap.user?.userId ?? null);
    const lobbyKey = lobbyView.getRenderKey(snap);
    if (!viewChanged && lobbyKey === lastLobbyKey && mainSlot.querySelector('#queue-dock-shell')) {
      lobbyView.patchQueueDock(mainSlot, snap);
      lobbyView.patchOnlineCount(mainSlot, snap);
      return;
    }
    lastLobbyKey = lobbyKey;
    mainSlot.innerHTML = lobbyView.render(snap);
    lobbyView.bind(mainSlot);
    lobbyView.syncQueueTicker(snap, mainSlot);
    if (viewChanged) triggerMainEnter();
    return;
  }

  if (activeView === 'replay') {
    mainSlot.innerHTML = replayView.render();
    replayView.bind(mainSlot);
    if (viewChanged) triggerMainEnter();
    return;
  }

  if (activeView === 'profile') {
    mainSlot.innerHTML = profileView.render(snap);
    profileView.bind(mainSlot);
    if (viewChanged) triggerMainEnter();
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

  if (activeView === 'settings') {
    if (!viewChanged && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, snap);
      return;
    }
    mainSlot.innerHTML = settingsView.render(snap);
    settingsView.bind(mainSlot);
    if (viewChanged && enableAnimations) {
      mainSlot.querySelector('#settings-root')?.classList.add('settings-enter');
    }
    return;
  }

  // room view
  mainSlot.innerHTML = roomView.render(snap);
  roomView.bind(mainSlot);
  if (viewChanged) triggerMainEnter();
};

const clearRoomQueryParam = (): void => {
  pendingRoomCode = null;
  if (window.location.search || window.location.pathname !== '/') {
    window.history.replaceState({}, '', '/');
  }
};

const closeConfirmModal = (): void => {
  if (!confirmModal) return;
  confirmModal = null;
  renderConfirmModal(client.getSnapshot());
};

const renderConfirmModal = (snap: ClientSnapshot): void => {
  if (confirmModal === 'leave_match' && (!snap.match || snap.match.matchEnded !== null)) {
    confirmModal = null;
  } else if (confirmModal === 'leave_queue' && snap.queueMode === null) {
    confirmModal = null;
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
  const title = isLeaveMatch ? 'Leave Active Match?' : 'Cancel Matchmaking Queue?';
  const body = isLeaveMatch
    ? isBo1
      ? 'Leaving now will forfeit this match and return you to the lobby.'
      : 'Leaving now will forfeit the current round and exit this match view. The series continues running on the server.'
    : `You are currently searching for ${snap.queueRanked === false ? 'an Unranked' : 'a Ranked'} ${escapeHtml(modeLabel(snap.queueMode!))} match. Cancel matchmaking or keep searching?`;
  const cancelLabel = isLeaveMatch ? 'Stay in Match' : 'Keep Searching';
  const acceptLabel = isLeaveMatch ? 'Forfeit & Leave' : 'Cancel Queue';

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
      const cur = client.getSnapshot();
      client.forfeitMatch();
      if (cur.room) client.leaveRoom();
      client.clearMatchView();
      viewingReplay = false;
      viewingProfile = false;
      viewingSolo = false;
      viewingSettings = false;
      activeTab = 'play';
      lobbyView.setActiveTab('play');
      clearRoomQueryParam();
      void lobbyView.refreshData();
      render();
      setTimeout(() => {
        void client.refreshProfile();
        void lobbyView.refreshData();
      }, 300);
      return;
    }

    if (confirmModal === 'leave_queue') {
      client.leaveQueue();
      confirmModal = null;
      renderConfirmModal(client.getSnapshot());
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
  if (ev.key === 'Escape' && confirmModal !== null) {
    closeConfirmModal();
  }
});

const openReplay = (replayId: string, seriesReplayIds?: readonly string[]): void => {
  viewingReplay = true;
  void replayView.load(replayId, seriesReplayIds);
};

const cancelSettingsExit = (): void => {
  if (settingsExitTimer !== null) {
    clearTimeout(settingsExitTimer);
    settingsExitTimer = null;
  }
};

const openSolo = (pushUrl = true): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    confirmModal = 'leave_match';
    renderConfirmModal(snap);
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  } else if (snap.room) {
    client.leaveRoom();
  }
  viewingReplay = false;
  viewingProfile = false;
  viewingSettings = false;
  confirmModal = null;
  viewingSolo = true;
  if (pushUrl) window.history.pushState({}, '', '/solo');
  soloView.openMenu();
};

const resumeSolo = (pushUrl = true): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    confirmModal = 'leave_match';
    renderConfirmModal(snap);
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  } else if (snap.room) {
    client.leaveRoom();
  }
  viewingReplay = false;
  viewingProfile = false;
  viewingSettings = false;
  confirmModal = null;
  viewingSolo = true;
  if (pushUrl) window.history.pushState({}, '', '/solo');
  if (!soloView.resumeSavedRun()) {
    soloView.openMenu();
  }
};

const finishCloseSettings = (restoreUrl: boolean): void => {
  viewingSettings = false;
  if (restoreUrl) {
    const snap = client.getSnapshot();
    if (!snap.match && !snap.room && !viewingReplay && !viewingSolo && !viewingProfile) {
      if (window.location.pathname === '/settings' || window.location.pathname === '/settings/') {
        window.history.replaceState({}, '', '/');
      }
    }
  }
  render();
};

const closeSettings = (restoreUrl = true): void => {
  if (settingsExitTimer !== null) return;
  const settingsRoot = mainSlot.querySelector('#settings-root');
  if (!enableAnimations || lastRenderedView !== 'settings' || !settingsRoot) {
    finishCloseSettings(restoreUrl);
    return;
  }
  settingsRoot.classList.remove('settings-enter');
  settingsRoot.classList.add('settings-exit');
  settingsExitTimer = setTimeout(() => {
    settingsExitTimer = null;
    finishCloseSettings(restoreUrl);
  }, 155);
};

const openSettings = (pushUrl = true): void => {
  if (viewingSettings) {
    closeSettings(true);
    return;
  }
  cancelSettingsExit();
  const snap = client.getSnapshot();
  viewingSettings = true;
  confirmModal = null;
  settingsView.setVisibilityBusy(false, '');
  if (
    pushUrl &&
    !snap.match &&
    !snap.room &&
    !viewingReplay &&
    window.location.pathname !== '/settings'
  ) {
    window.history.pushState({}, '', '/settings');
  }
  render();
};

const openProfile = (username?: string, pushUrl = true): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  // Never interrupt a live active match when clicking profile links.
  if (snap.match && snap.match.matchEnded === null) {
    confirmModal = 'leave_match';
    renderConfirmModal(snap);
    return;
  }
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  } else if (snap.room) {
    client.leaveRoom();
  }
  viewingReplay = false;
  viewingSolo = false;
  viewingSettings = false;
  confirmModal = null;
  viewingProfile = true;

  if (!username) {
    if (snap.user && !snap.user.isGuest) {
      const target = snap.user.username;
      if (pushUrl) window.history.pushState({}, '', `/profile/${encodeURIComponent(target)}`);
      profileView.open(target);
    } else {
      if (pushUrl) window.history.pushState({}, '', '/profile');
      profileView.openGuestGuard();
    }
    return;
  }

  if (pushUrl) window.history.pushState({}, '', `/profile/${encodeURIComponent(username)}`);
  profileView.open(username);
};

window.addEventListener('popstate', () => {
  cancelSettingsExit();
  if (window.location.pathname === '/settings' || window.location.pathname === '/settings/') {
    openSettings(false);
    return;
  }
  if (window.location.pathname === '/solo' || window.location.pathname === '/solo/') {
    openSolo(false);
    return;
  }
  const route = parseProfileRoute(window.location.pathname);
  if (route.isProfile) {
    openProfile(route.username ?? undefined, false);
  } else {
    viewingProfile = false;
    viewingSolo = false;
    viewingSettings = false;
    viewingReplay = false;
    render();
  }
});

const selectTab = (tab: PrimaryTab): void => {
  cancelSettingsExit();
  const snap = client.getSnapshot();
  if (snap.match && snap.match.matchEnded === null) {
    confirmModal = 'leave_match';
    renderConfirmModal(snap);
    return;
  }
  confirmModal = null;
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingSettings = false;
  if (snap.match && snap.match.matchEnded !== null) {
    if (snap.room) client.leaveRoom();
    client.clearMatchView();
  } else if (snap.room) {
    client.leaveRoom();
  }
  activeTab = tab;
  lobbyView.setActiveTab(tab);
  clearRoomQueryParam();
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
    !viewingSettings &&
    !snap.match &&
    !snap.room &&
    activeTab !== 'play'
  ) {
    activeTab = 'play';
    lobbyView.setActiveTab('play');
    render();
    return;
  }
  const decision = decideBrandNavigation({
    viewingReplay,
    viewingProfile,
    viewingSolo,
    viewingSettings,
    hasActiveMatch: Boolean(snap.match && snap.match.matchEnded === null),
    hasEndedMatch: Boolean(snap.match && snap.match.matchEnded !== null),
    hasRoom: Boolean(snap.room),
    inQueue: snap.queueMode !== null,
  });

  if (decision.action === 'noop') return;

  if (decision.action === 'confirm_leave_match') {
    confirmModal = 'leave_match';
    renderConfirmModal(snap);
    return;
  }

  if (decision.action === 'confirm_leave_queue') {
    confirmModal = 'leave_queue';
    renderConfirmModal(snap);
    return;
  }

  confirmModal = null;
  if (decision.closeReplay) viewingReplay = false;
  if (decision.closeProfile) viewingProfile = false;
  if (decision.closeSolo) viewingSolo = false;
  if (decision.closeSettings) viewingSettings = false;
  if (decision.leaveRoom) client.leaveRoom();
  if (decision.clearMatch) client.clearMatchView();
  activeTab = 'play';
  lobbyView.setActiveTab('play');
  clearRoomQueryParam();
  void lobbyView.refreshData();
  render();
};

const handleLogout = (): void => {
  cancelSettingsExit();
  if (settingsSyncTimer) {
    clearTimeout(settingsSyncTimer);
    settingsSyncTimer = null;
  }
  pendingSettingsPatch = {};
  settingsHydrateReqId++;
  hydratedSettingsUserId = null;
  viewingReplay = false;
  viewingProfile = false;
  viewingSolo = false;
  viewingSettings = false;
  activeTab = 'play';
  lobbyView.setActiveTab('play');
  confirmModal = null;
  clearRoomQueryParam();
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
);
const settingsView = new SettingsViewController({
  sound: soundEngine,
  isAnimationsEnabled: () => enableAnimations,
  getLeftClickChord: () => leftClickChord,
  getUiTheme: () => uiTheme,
  getBoardColors: () => boardColors,
  getNumberColorMode: () => numberColorMode,
  isTouchHoverEnabled: () => touchHoverEnabled,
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
    scheduleSettingsSync({ soundVolume: volume }, commit ? 0 : 300);
    if (commit) {
      soundEngine.preview();
    }
    if (lastRenderedView === 'settings' && mainSlot.querySelector('#settings-root')) {
      settingsView.patch(mainSlot, client.getSnapshot());
    }
  },
  onChangeUiTheme: (theme) => setUiTheme(theme),
  onChangeBoardColors: (colors) => setBoardColors(colors),
  onChangeNumberColorMode: (mode) => setNumberColorMode(mode),
  onToggleTouchHover: toggleTouchHover,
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
          err instanceof Error ? err.message : 'Failed to update visibility',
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
      viewingProfile,
    });
  },
  onLogout: () => {
    client.logout();
    handleLogout();
  },
  onOpenFeedback: () => feedbackModal.open(),
});
const getSoloBestSummary = (): string | null => {
  const scope = client.getSnapshot().user?.userId ?? 'guest_local';
  const wins = soloStore.listRuns(scope).filter((r) => r.won);
  if (wins.length === 0) return null;
  const intNg = wins
    .filter((r) => r.preset === 'intermediate' && r.mode === 'no_guess')
    .sort((a, b) => a.finalTimeMs - b.finalTimeMs);
  const best = intNg[0] ?? [...wins].sort((a, b) => a.finalTimeMs - b.finalTimeMs)[0]!;
  const presetLabel =
    best.preset === 'beginner'
      ? 'Beg'
      : best.preset === 'intermediate'
        ? 'Int'
        : best.preset === 'expert'
          ? 'Exp'
          : `${best.boardConfig.width}×${best.boardConfig.height}`;
  return `Best ${formatTimeMs(best.finalTimeMs, 2)} · ${presetLabel}`;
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
);
const roomView = new RoomViewController(client, render, () => enableAnimations);
const toggleUiTheme = (): void => {
  setUiTheme(uiTheme === 'clean' ? 'classic' : 'clean');
};
const matchView = new MatchViewController(
  client,
  openReplay,
  () => {
    viewingReplay = false;
    viewingProfile = false;
    confirmModal = null;
    const cur = client.getSnapshot();
    if (cur.room) client.leaveRoom();
    client.clearMatchView();
    clearRoomQueryParam();
    void lobbyView.refreshData();
    render();
  },
  () => enableAnimations,
  (username) => openProfile(username),
  soundEngine,
  (mode, isRanked) => {
    viewingReplay = false;
    viewingProfile = false;
    viewingSettings = false;
    confirmModal = null;
    const cur = client.getSnapshot();
    if (cur.room) client.leaveRoom();
    client.clearMatchView();
    clearRoomQueryParam();
    void lobbyView.refreshData();
    const after = client.getSnapshot();
    if (after.user && (!isRanked || !after.user.isGuest)) {
      client.joinQueue(mode, isRanked);
    }
    render();
  },
  () => uiTheme,
  () => openSettings(),
  toggleUiTheme,
  goHome,
  () => numberColorMode,
  () => touchHoverEnabled,
);
const profileView = new ProfileViewController(
  client,
  goHome,
  (username) => openProfile(username),
  openReplay,
  (mode) => authBar.openModal(mode),
  render,
  () => enableAnimations,
  () => {
    settingsView.setActiveTab('account');
    openSettings(true);
  },
);
const soloView = new SoloViewController(
  client,
  soloStore,
  goHome,
  (replay, seedCtx) => {
    viewingReplay = true;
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
);
const replayView = new ReplayViewController(
  client,
  () => {
    viewingReplay = false;
    render();
  },
  render,
  () => enableAnimations,
  (seedCtx) => {
    viewingReplay = false;
    viewingProfile = false;
    viewingSolo = true;
    window.history.replaceState({}, '', '/solo');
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
);

const tryJoinPendingRoom = (snap: ClientSnapshot): void => {
  if (!pendingRoomCode) return;
  if (snap.connectionStatus === 'CONNECTED' && snap.user && !snap.room && !snap.match) {
    const code = pendingRoomCode;
    pendingRoomCode = null;
    viewingProfile = false;
    viewingSolo = false;
    viewingSettings = false;
    client.joinRoom(code);
  }
};

let prevSnap: ClientSnapshot | null = null;
let prevConnectionStatus = client.getSnapshot().connectionStatus;
let prevSubMatchId: string | null = client.getSnapshot().match?.matchId ?? null;
const isPresenceOnlyChange = (prev: ClientSnapshot, next: ClientSnapshot): boolean =>
  prev.onlineCount !== next.onlineCount &&
  prev.connectionStatus === next.connectionStatus &&
  prev.user === next.user &&
  prev.token === next.token &&
  prev.queueMode === next.queueMode &&
  prev.queueRanked === next.queueRanked &&
  prev.queueJoinedAtMs === next.queueJoinedAtMs &&
  prev.queueSize === next.queueSize &&
  prev.room === next.room &&
  prev.match === next.match &&
  prev.lastError === next.lastError &&
  prev.serverClockOffsetMs === next.serverClockOffsetMs;

client.subscribe((snap) => {
  const prev = prevSnap;
  prevSnap = snap;
  if (prev !== null && isPresenceOnlyChange(prev, snap)) {
    authBar.patchOnlineCount(topbarSlot, snap);
    if (lastRenderedView === 'lobby') {
      lobbyView.patchOnlineCount(mainSlot, snap);
    }
    return;
  }
  const nextMatchId = snap.match?.matchId ?? null;
  if (snap.match || snap.room) {
    viewingProfile = false;
    viewingSolo = false;
  }
  if (nextMatchId !== null && nextMatchId !== prevSubMatchId) {
    viewingSettings = false;
  }
  prevSubMatchId = nextMatchId;
  if (snap.user && !snap.user.isGuest && snap.token) {
    if (hydratedSettingsUserId !== snap.user.userId) {
      hydratedSettingsUserId = snap.user.userId;
      void hydrateServerSettings(snap.user.userId);
    }
  } else if (!snap.user || snap.user.isGuest) {
    hydratedSettingsUserId = null;
  }
  if (snap.connectionStatus === 'CONNECTED' && prevConnectionStatus !== 'CONNECTED') {
    void soloView.syncCloud();
  }
  prevConnectionStatus = snap.connectionStatus;
  // Keep URL synced when entering a room so links are always copyable.
  if (snap.room && window.location.search !== `?room=${snap.room.roomCode}`) {
    window.history.replaceState({}, '', `/?room=${snap.room.roomCode}`);
  }
  tryJoinPendingRoom(snap);
  render();
});

window.addEventListener('online', () => {
  void soloView.syncCloud();
});

async function bootstrap(): Promise<void> {
  const restored = await client.restoreSession();
  // Deep-link support: if opening /?room=CODE while signed out, jump straight in as Guest!
  if (!restored && pendingRoomCode) {
    try {
      await client.loginAsGuest();
    } catch {
      // Leave on landing screen if guest creation fails
    }
  }
  if (!client.getSnapshot().token) {
    client.connectPresence();
  }
  if (viewingSolo) {
    soloView.openMenu();
  } else if (viewingProfile) {
    if (initialProfileUsername) {
      profileView.open(initialProfileUsername);
      initialProfileUsername = null;
    } else {
      const u = client.getSnapshot().user;
      if (u && !u.isGuest) {
        window.history.replaceState({}, '', `/profile/${encodeURIComponent(u.username)}`);
        profileView.open(u.username);
      } else {
        profileView.openGuestGuard();
      }
    }
  }
  void soloView.syncCloud();
  render();
}

void bootstrap();
