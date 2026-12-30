import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot } from '@minesweeper/client-sdk';
import { DEFAULT_SOUND_VOLUME, SoundEngine } from '../../apps/web/src/audio/soundEngine';
import { BoardRenderer } from '../../apps/web/src/canvas/boardRenderer';
import { decideBrandNavigation } from '../../apps/web/src/views/brandNav';
import {
  renderDebugCurveSvg,
  SETTINGS_PREVIEW_BOARD,
  SOUND_PREVIEW_ITEMS,
  SettingsViewController,
} from '../../apps/web/src/views/settingsView';
import {
  collectFeedbackContext,
  FeedbackModalController,
  MAX_FEEDBACK_LENGTH,
} from '../../apps/web/src/views/feedbackModal';
import {
  BOARD_COLOR_PRESETS,
  DEFAULT_COLORS_SYNCED,
  DEFAULT_DANGER_ALERT_ENABLED,
  DEFAULT_MATCH_PROGRESS_DISPLAY,
  DEFAULT_SITE_COLOR_PRESET,
  DEFAULT_SOLO_OPENING_CURVE,
  DEFAULT_SOLO_WIN_CURVE,
  applySiteColorPreset,
  applySyncedColorState,
  deriveSitePaletteFromBoardColors,
  hasStoredSoundVolume,
  loadBoardColors,
  loadColorsSynced,
  loadDangerAlertEnabled,
  loadDebugMode,
  loadMatchProgressDisplay,
  loadSiteColorPreset,
  loadSoloOpeningCurve,
  loadSoloWinCurve,
  matchBoardColorPreset,
  normalizeSoloOpeningCurve,
  normalizeSoloWinCurve,
  resolveSyncedColorState,
  saveColorsSynced,
  saveDangerAlertEnabled,
  saveDebugMode,
  saveMatchProgressDisplay,
  saveSiteColorPreset,
  saveSoloOpeningCurve,
  saveSoloWinCurve,
  saveSoundVolume,
  type BoardColors,
  type SoloAnimationCurveConfig,
  type SoloWinCurveConfig,
} from '../../apps/web/src/settings/preferences';

function makeSnapshot(userOverrides?: Partial<NonNullable<ClientSnapshot['user']>> | null): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: userOverrides === null ? null : 'tok',
    user:
      userOverrides === null
        ? null
        : {
            userId: 'u1',
            username: 'AlicePro',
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
            ...userOverrides,
          },
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };
}

function makeController(
  sound: SoundEngine,
  opts?: {
    anim?: boolean;
    chord?: boolean;
    uiTheme?: 'classic' | 'clean';
    boardColors?: BoardColors;
    numberColorMode?: 'colored' | 'monochrome';
    touchHover?: boolean;
  },
) {
  return new SettingsViewController({
    sound,
    isAnimationsEnabled: () => opts?.anim ?? true,
    getLeftClickChord: () => opts?.chord ?? true,
    ...(opts?.uiTheme ? { getUiTheme: () => opts.uiTheme! } : {}),
    ...(opts?.boardColors ? { getBoardColors: () => opts.boardColors! } : {}),
    ...(opts?.numberColorMode ? { getNumberColorMode: () => opts.numberColorMode! } : {}),
    ...(opts?.touchHover !== undefined ? { isTouchHoverEnabled: () => opts.touchHover! } : {}),
    onChangeSoundPreset: () => {},
    onChangeSoundVolume: () => {},
    onToggleAnimations: () => {},
    onToggleLeftClickChord: () => {},
    onToggleProfileVisibility: () => {},
    onBackToLobby: () => {},
  });
}

describe('SettingsViewController', () => {
  it('renders 3 tabs (Board, Audio, Account), swatches, sliding switches, and contextual back button', () => {
    const sound = new SoundEngine({ preset: 'thock', volume: 0.65, contextFactory: () => null });
    const ctrl = makeController(sound, { anim: true, chord: false });
    const html = ctrl.render(makeSnapshot());

    // Header has no blanket "Synced to account" pill and hides redundant "← Lobby"
    expect(html).not.toContain('Synced to account');
    expect(html).not.toContain('id="settings-sync-badge"');
    expect(html).not.toContain('id="btn-settings-back-lobby"');

    // Contextual back button appears when opened from an active match
    const inMatchCtrl = new SettingsViewController({
      sound,
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
      getBackLabel: () => '← Back to Match',
    });
    expect(inMatchCtrl.render(makeSnapshot())).toContain('>← Back to Match</button>');

    // 3 tabs with Board visible by default and Audio/Account hidden
    expect(html).toContain('id="tab-settings-board"');
    expect(html).toContain('id="tab-settings-audio"');
    expect(html).toContain('id="tab-settings-account"');
    expect(html).toMatch(/data-settings-panel="board"[^>]*role="tabpanel"[^>]*>/);
    expect(html).not.toMatch(/data-settings-panel="board"[^>]*hidden/);
    expect(html).toMatch(/data-settings-panel="audio"[^>]*hidden/);
    expect(html).toMatch(/data-settings-panel="account"[^>]*hidden/);

    // Audio tab presets, volume, and all 8 preview buttons + Synced label
    for (const label of ['Off', 'Mat / Tok', 'Thock', 'Soft Drop', 'Muted Retro']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('data-settings-preset="thock" aria-pressed="true"');
    expect(html).toContain('id="settings-sound-volume"');
    expect(html).toContain('value="65"');
    expect(html).toContain('>65%</span>');
    expect(html).toMatch(/id="settings-audio-scope">Synced</);
    expect(html).toMatch(/id="settings-volume-scope">Device</);
    expect(html).toMatch(/id="settings-account-scope">Synced</);

    for (const item of SOUND_PREVIEW_ITEMS) {
      expect(html).toContain(`data-preview="${item.key}"`);
      expect(html).toContain(`>${item.label}</button>`);
    }

    // Board tab style, color swatches, 4x4 preview, and number colors
    expect(html).toContain('Board Style');
    expect(html).toContain('id="btn-settings-theme-classic"');
    expect(html).toContain('data-settings-theme="classic"');
    expect(html).toContain('>Classic (Default)</button>');
    expect(html).toContain('id="btn-settings-theme-clean"');
    expect(html).toContain('data-settings-theme="clean"');
    expect(html).toMatch(/id="btn-settings-theme-classic"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/id="btn-settings-theme-clean"[^>]*aria-pressed="false"/);

    const cleanHtml = makeController(sound, { uiTheme: 'clean' }).render(makeSnapshot());
    expect(cleanHtml).toMatch(/id="btn-settings-theme-classic"[^>]*aria-pressed="false"/);
    expect(cleanHtml).toMatch(/id="btn-settings-theme-clean"[^>]*aria-pressed="true"/);
    expect(cleanHtml).toContain('rounded island contours');

    expect(html).toContain('id="settings-board-preview"');
    expect(html).toContain('id="swatch-color-unrevealed"');
    expect(html).toContain('id="swatch-color-revealed"');
    expect(html).toContain('id="settings-color-unrevealed"');
    expect(html).toContain('id="settings-color-revealed"');
    expect(html).toMatch(/id="btn-settings-reset-unrevealed"[^>]*disabled/);
    expect(html).toMatch(/id="btn-settings-reset-revealed"[^>]*disabled/);

    const customColorHtml = makeController(sound, {
      uiTheme: 'clean',
      boardColors: { unrevealed: '#455a64', revealed: '#f4f1ea' },
    }).render(makeSnapshot());
    expect(customColorHtml).toContain('id="swatch-color-unrevealed" style="background-color:#455a64"');
    expect(customColorHtml).toContain('id="swatch-color-revealed" style="background-color:#f4f1ea"');
    expect(customColorHtml).toContain('value="#455a64"');
    expect(customColorHtml).toContain('value="#f4f1ea"');
    expect(customColorHtml).not.toMatch(/id="btn-settings-reset-unrevealed"[^>]*disabled/);
    expect(customColorHtml).not.toMatch(/id="btn-settings-reset-revealed"[^>]*disabled/);

    expect(SETTINGS_PREVIEW_BOARD.width).toBe(4);
    expect(SETTINGS_PREVIEW_BOARD.height).toBe(4);
    expect(SETTINGS_PREVIEW_BOARD.cells).toHaveLength(16);
    expect(SETTINGS_PREVIEW_BOARD.cells).toContain('hidden');
    expect(SETTINGS_PREVIEW_BOARD.cells).toContain('revealed');
    expect(SETTINGS_PREVIEW_BOARD.cells).toContain('flagged');
    expect(Array.from(SETTINGS_PREVIEW_BOARD.values)).toEqual(
      expect.arrayContaining([0, 1, 2, 3]),
    );

    // Accessible sliding toggle switches
    expect(html).toMatch(/role="switch"[^>]*id="btn-settings-anim"[^>]*aria-checked="true"/);
    expect(html).toMatch(/role="switch"[^>]*id="btn-settings-chord"[^>]*aria-checked="false"/);
    expect(html).toMatch(/role="switch"[^>]*id="btn-settings-touch-hover"[^>]*aria-checked="true"/);

    expect(html).toContain('id="btn-settings-number-colored"');
    expect(html).toContain('id="btn-settings-number-monochrome"');
    expect(html).toMatch(/id="btn-settings-number-colored"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/id="btn-settings-number-monochrome"[^>]*aria-pressed="false"/);

    const monoAndNoHoverHtml = makeController(sound, {
      numberColorMode: 'monochrome',
      touchHover: false,
    }).render(makeSnapshot());
    expect(monoAndNoHoverHtml).toMatch(/id="btn-settings-number-colored"[^>]*aria-pressed="false"/);
    expect(monoAndNoHoverHtml).toMatch(/id="btn-settings-number-monochrome"[^>]*aria-pressed="true"/);
    expect(monoAndNoHoverHtml).toMatch(/id="btn-settings-touch-hover"[^>]*aria-checked="false"/);

    // Profile Visibility lives inside the Account panel
    const accountPanelStart = html.indexOf('data-settings-panel="account"');
    expect(accountPanelStart).toBeGreaterThan(-1);
    const accountPanelHtml = html.slice(accountPanelStart);
    expect(accountPanelHtml).toContain('id="btn-settings-visibility"');
    expect(accountPanelHtml).toContain('>Public</button>');
    expect(accountPanelHtml).toContain('id="settings-account-heading"');
    expect(accountPanelHtml).toContain('id="btn-settings-logout"');
    expect(accountPanelHtml).toContain('id="btn-settings-feedback"');
    expect(accountPanelHtml).toContain('Send Feedback');
    expect(accountPanelHtml).toContain('Registered account');
  });

  it('disables preview triggers when preset is off or volume is 0%, shows Device scope for guests, and guards visibility', () => {
    const offSound = new SoundEngine({ preset: 'off', volume: 0.55, contextFactory: () => null });
    const offCtrl = makeController(offSound);
    const offHtml = offCtrl.render(makeSnapshot({ isGuest: true, username: 'Guest-1234' }));

    expect(offHtml).toMatch(/id="settings-audio-scope">Device</);
    expect(offHtml).toMatch(/id="settings-account-scope">Device</);
    expect(offHtml).toContain('Registered account required');
    expect(offHtml).toContain('id="btn-settings-logout"');
    expect(offHtml).toContain('Guest session');
    expect(offHtml).not.toContain('id="btn-settings-visibility"');
    expect(offHtml).toMatch(/id="settings-sound-volume"[^>]*disabled/);
    const offMatches = offHtml.match(/class="btn btn-sm sound-preview-btn"[^>]*disabled/g) ?? [];
    expect(offMatches).toHaveLength(SOUND_PREVIEW_ITEMS.length);

    const zeroSound = new SoundEngine({ preset: 'mat_tok', volume: 0, contextFactory: () => null });
    const zeroCtrl = makeController(zeroSound);
    const zeroHtml = zeroCtrl.render(makeSnapshot(null));

    expect(zeroHtml).toMatch(/id="settings-audio-scope">Device</);
    expect(zeroHtml).toContain('Not signed in');
    expect(zeroHtml).not.toContain('id="btn-settings-logout"');
    expect(zeroHtml).not.toMatch(/id="settings-sound-volume"[^>]*disabled/);
    const zeroMatches = zeroHtml.match(/class="btn btn-sm sound-preview-btn"[^>]*disabled/g) ?? [];
    expect(zeroMatches).toHaveLength(SOUND_PREVIEW_ITEMS.length);
  });

  it('dispatches exact SoundEngine events and fatal flags for every preview trigger', () => {
    const sound = new SoundEngine({ preset: 'soft_drop', volume: 0.5, contextFactory: () => null });
    const unlockSpy = vi.spyOn(sound, 'unlock').mockReturnValue(true);
    const playSpy = vi.spyOn(sound, 'play').mockReturnValue(true);
    const ctrl = makeController(sound);

    for (const item of SOUND_PREVIEW_ITEMS) {
      expect(ctrl.triggerPreview(item.key)).toBe(true);
    }

    expect(unlockSpy).toHaveBeenCalledTimes(SOUND_PREVIEW_ITEMS.length);
    expect(playSpy.mock.calls).toEqual([
      ['reveal', { force: true }],
      ['cascade', { force: true }],
      ['flag', { force: true }],
      ['unflag', { force: true }],
      ['chord', { force: true }],
      ['mineHit', { fatal: false, force: true }],
      ['mineHit', { fatal: true, force: true }],
      ['win', { force: true }],
    ]);

    sound.setPreset('off');
    expect(ctrl.triggerPreview('reveal')).toBe(false);
    sound.setPreset('mat_tok');
    sound.setVolume(0);
    expect(ctrl.triggerPreview('win')).toBe(false);
  });

  it('closes Settings via brand navigation without altering unrelated decisions', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        viewingSettings: true,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: false,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: false,
      closeSettings: true,
      clearMatch: false,
      leaveRoom: false,
    });
  });

  it('renders Feedback modal with 1000-char limit, context summary, and inline status', () => {
    const ctx = collectFeedbackContext('clean', 'solo');
    expect(ctx.theme).toBe('clean');
    expect(ctx.mode).toBe('solo');
    expect(MAX_FEEDBACK_LENGTH).toBe(1000);

    const modal = new FeedbackModalController({
      apiBaseUrl: 'http://localhost:3000',
      getUiTheme: () => 'clean',
      getMode: () => 'solo',
      isAnimationsEnabled: () => false,
    });
    const html = modal.render();
    expect(html).toContain('id="feedback-message-input"');
    expect(html).toContain('maxlength="1000"');
    expect(html).toContain('id="btn-feedback-submit"');
    expect(html).toContain('id="btn-feedback-cancel"');
    expect(html).toContain('id="feedback-status"');
    expect(html).toContain('solo · clean');
  });

  it('keeps Settings 4x4 preview canvas at fixed 144x144px across repeated mobile re-renders', () => {
    vi.stubGlobal('window', {
      innerWidth: 390,
      devicePixelRatio: 2,
    });
    const noop = () => {};
    const fakeCtx = new Proxy(
      {
        measureText: () => ({ width: 10 }),
        createLinearGradient: () => ({ addColorStop: noop }),
      },
      {
        get(target, prop) {
          if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
          return noop;
        },
        set() {
          return true;
        },
      },
    );
    const style = { width: '144px', height: '144px', cursor: '' };
    const fakeCanvas = {
      width: 144,
      height: 144,
      style,
      get clientWidth() {
        return Number.parseInt(style.width, 10) || 0;
      },
      classList: {
        add: noop,
        remove: noop,
        toggle: () => false,
      },
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement;

    const renderer = new BoardRenderer(fakeCanvas, {
      interactive: false,
      maxWidthPx: 144,
      maxHeightPx: 144,
      callbacks: {
        isAnimationsEnabled: () => false,
      },
    });

    for (let i = 0; i < 6; i++) {
      renderer.setUiTheme(i % 2 === 0 ? 'classic' : 'clean');
      renderer.setBoardColors({ unrevealed: '#455a64', revealed: '#f4f1ea' });
      renderer.setNumberColorMode(i % 2 === 0 ? 'colored' : 'monochrome');
      renderer.render(SETTINGS_PREVIEW_BOARD);
      expect(style.width).toBe('144px');
      expect(style.height).toBe('144px');
      expect(fakeCanvas.width).toBe(288);
      expect(fakeCanvas.height).toBe(288);
    }

    renderer.destroy();
  });

  it('keeps Debug Mode OFF by default and shows both Solo curve controls, speed SVGs, and Preview buttons when ON', () => {
    const sound = new SoundEngine({ preset: 'off', volume: 0, contextFactory: () => null });
    const offCtrl = new SettingsViewController({
      sound,
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isDebugModeEnabled: () => false,
      getSoloWinCurve: () => DEFAULT_SOLO_WIN_CURVE,
      getSoloOpeningCurve: () => DEFAULT_SOLO_OPENING_CURVE,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });
    const offHtml = offCtrl.render(makeSnapshot());
    expect(offHtml).toContain('id="btn-settings-debug-mode"');
    expect(offHtml).toMatch(/id="settings-debug-panel"[^>]*hidden/);

    const customWin: SoloWinCurveConfig = { aggressiveness: 4.5, peakPositionPct: 65, durationMs: 1850 };
    const customOpening: SoloAnimationCurveConfig = { aggressiveness: 3.1, peakPositionPct: 35, durationMs: 750 };
    const onCtrl = new SettingsViewController({
      sound,
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isDebugModeEnabled: () => true,
      getSoloWinCurve: () => customWin,
      getSoloOpeningCurve: () => customOpening,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });
    const onHtml = onCtrl.render(makeSnapshot());
    expect(onHtml).not.toMatch(/id="settings-debug-panel"[^>]*hidden/);

    // Board tab is split into Appearance, Gameplay/Controls, and standalone bottom Debug in order (static Camera card removed).
    const idxAppearance = onHtml.indexOf('data-settings-section="appearance"');
    const idxGameplay = onHtml.indexOf('data-settings-section="gameplay"');
    const idxDebug = onHtml.indexOf('data-settings-section="debug"');
    const idxAudio = onHtml.indexOf('data-settings-panel="audio"');
    expect(idxAppearance).toBeGreaterThan(-1);
    expect(idxGameplay).toBeGreaterThan(idxAppearance);
    expect(idxDebug).toBeGreaterThan(idxGameplay);
    expect(idxAudio).toBeGreaterThan(idxDebug);
    expect(onHtml).not.toContain('data-settings-section="camera"');
    expect(onHtml).not.toContain('id="settings-section-camera"');

    const appearanceHtml = onHtml.slice(idxAppearance, idxGameplay);
    const gameplayHtml = onHtml.slice(idxGameplay, idxDebug);
    const debugHtml = onHtml.slice(idxDebug, idxAudio);

    expect(appearanceHtml).toContain('>Appearance</h2>');
    expect(appearanceHtml).toContain('id="btn-settings-theme-classic"');
    expect(appearanceHtml).toContain('id="settings-board-preview"');
    expect(appearanceHtml).toContain('id="btn-settings-number-colored"');
    expect(appearanceHtml).not.toContain('id="btn-settings-debug-mode"');

    expect(gameplayHtml).toContain('>Gameplay / Controls</h2>');
    expect(gameplayHtml).toContain('id="btn-settings-anim"');
    expect(gameplayHtml).toContain('id="btn-settings-chord"');
    expect(gameplayHtml).toContain('id="btn-settings-touch-hover"');
    expect(gameplayHtml).toContain('>Device</span>');
    expect(gameplayHtml).not.toContain('>Mobile</span>');
    expect(gameplayHtml).not.toContain('id="btn-settings-debug-mode"');

    expect(appearanceHtml).toContain('id="settings-color-presets"');
    for (const preset of BOARD_COLOR_PRESETS) {
      expect(appearanceHtml).toContain(`data-color-preset="${preset.id}"`);
    }
    expect(matchBoardColorPreset({ unrevealed: null, revealed: null })).toBe('default');
    expect(matchBoardColorPreset({ unrevealed: '#3D4652', revealed: '#22272E' })).toBe('slate');
    expect(matchBoardColorPreset({ unrevealed: '#123456', revealed: '#654321' })).toBeNull();
    expect(DEFAULT_SOUND_VOLUME).toBe(0.5);

    expect(debugHtml).toContain('>Debug</h2>');
    expect(debugHtml).toContain('id="btn-settings-debug-mode"');
    expect(debugHtml).toContain('id="settings-debug-panel"');
    expect(debugHtml).toContain('Solo Camera Curve Lab');
    expect(debugHtml).toContain('Solo Opening Camera Zoom/Pan');
    expect(debugHtml).toContain('Solo Endgame / Win Camera Motion');
    // Old flag/tile previews must be removed.
    expect(onHtml).not.toContain('debug-win-preview-strip');
    expect(onHtml).not.toContain('debug-opening-preview-grid');
    // Both subsections with all 6 sliders, camera preview viewports, Preview buttons, SVG speed graphs, and Reset buttons.
    for (const id of [
      'btn-settings-reset-debug-all',
      'btn-debug-preview-win',
      'btn-settings-reset-solo-win-curve',
      'debug-win-curve-svg',
      'debug-win-camera-stage',
      'debug-win-camera-board',
      'debug-win-camera-zoom',
      'settings-debug-win-aggressiveness',
      'settings-debug-win-peak',
      'settings-debug-win-duration',
      'btn-debug-preview-opening',
      'btn-settings-reset-solo-opening-curve',
      'debug-opening-curve-svg',
      'debug-opening-camera-stage',
      'debug-opening-camera-board',
      'debug-opening-camera-zoom',
      'settings-debug-opening-aggressiveness',
      'settings-debug-opening-peak',
      'settings-debug-opening-duration',
    ]) {
      expect(debugHtml).toContain(`id="${id}"`);
    }
    expect(onHtml).toContain('k=4.5 · peak 65% · 1850ms');
    expect(onHtml).toContain('k=3.1 · peak 35% · 750ms');

    // Speed-graph SVG includes bell velocity curve + playhead when cursorT provided.
    const svgWithHead = renderDebugCurveSvg(customWin, 0.5);
    expect(svgWithHead).toContain('<polyline');
    expect(svgWithHead).toContain('stroke="#f0f0ed"');

    // LocalStorage persistence & clamping for both curves.
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });
    expect(loadDebugMode()).toBe(false);
    saveDebugMode(true);
    expect(loadDebugMode()).toBe(true);
    expect(DEFAULT_SOLO_OPENING_CURVE).toEqual({
      aggressiveness: 3,
      peakPositionPct: 50,
      durationMs: 1000,
    });
    expect(DEFAULT_SOLO_WIN_CURVE).toEqual({
      aggressiveness: 3,
      peakPositionPct: 50,
      durationMs: 1000,
    });
    expect(loadSoloWinCurve()).toEqual(DEFAULT_SOLO_WIN_CURVE);
    expect(loadSoloOpeningCurve()).toEqual(DEFAULT_SOLO_OPENING_CURVE);
    saveSoloWinCurve({ aggressiveness: 99, peakPositionPct: -10, durationMs: 9999 });
    expect(loadSoloWinCurve()).toEqual({ aggressiveness: 8, peakPositionPct: 0, durationMs: 3000 });
    saveSoloOpeningCurve({ aggressiveness: 0.2, peakPositionPct: 120, durationMs: 50 });
    expect(loadSoloOpeningCurve()).toEqual({ aggressiveness: 1, peakPositionPct: 100, durationMs: 250 });
    expect(normalizeSoloWinCurve({ aggressiveness: Number.NaN, peakPositionPct: 120 })).toEqual({
      aggressiveness: DEFAULT_SOLO_WIN_CURVE.aggressiveness,
      peakPositionPct: 100,
      durationMs: DEFAULT_SOLO_WIN_CURVE.durationMs,
    });
    expect(normalizeSoloOpeningCurve({ aggressiveness: 3.3, peakPositionPct: 40 })).toEqual({
      aggressiveness: 3.3,
      peakPositionPct: 40,
      durationMs: DEFAULT_SOLO_OPENING_CURVE.durationMs,
    });
  });

  it('supports unified color preset with collapsible split Site UI & Board UI pickers and persistence', () => {
    const store = new Map<string, string>();
    const props = new Map<string, string>();
    const attrs = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    vi.stubGlobal('document', {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        style: {
          setProperty: (k: string, v: string) => props.set(k, v),
          removeProperty: (k: string) => props.delete(k),
        },
      },
    });

    expect(loadSiteColorPreset()).toBe(DEFAULT_SITE_COLOR_PRESET);
    expect(loadColorsSynced()).toBe(DEFAULT_COLORS_SYNCED);
    saveColorsSynced(false);
    saveSiteColorPreset('slate');
    expect(loadColorsSynced()).toBe(false);
    expect(loadSiteColorPreset()).toBe('slate');

    applySiteColorPreset('parchment');
    expect(attrs.get('data-site-theme')).toBe('parchment');
    expect(props.get('--bg')).toBe('#e8e2d5');
    applySiteColorPreset('default');
    expect(attrs.get('data-site-theme')).toBe('default');
    expect(props.has('--bg')).toBe(false);

    const sound = new SoundEngine();
    const syncedHtml = new SettingsViewController({
      sound,
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isColorsSynced: () => true,
      getSiteColorPreset: () => 'forest',
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    }).render(makeSnapshot());
    expect(syncedHtml).toContain('id="btn-settings-colors-synced"');
    expect(syncedHtml).toContain('Keep Site UI &amp; Board Colors Synced');
    expect(syncedHtml).toMatch(/id="btn-settings-colors-synced"[^>]*aria-checked="true"/);
    expect(syncedHtml).not.toContain('settings-split-colors-wrap is-open');
    expect(syncedHtml).toContain('id="settings-site-color-presets"');
    expect(syncedHtml).toContain('id="settings-board-color-presets"');

    const splitHtml = new SettingsViewController({
      sound,
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isColorsSynced: () => false,
      getSiteColorPreset: () => 'midnight',
      getBoardColors: () => ({ unrevealed: '#38463a', revealed: '#202821' }),
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    }).render(makeSnapshot());
    expect(splitHtml).toContain('settings-split-colors-wrap is-open');
    expect(splitHtml).toMatch(/data-site-color-preset="midnight" aria-pressed="true"/);
    expect(splitHtml).toMatch(/data-board-color-preset="forest" aria-pressed="true"/);
  });

  it('syncs UI and Board colors bidirectionally from a single source of truth and decouples when sync is off', () => {
    const store = new Map<string, string>();
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    vi.stubGlobal('document', {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        style: {
          setProperty: (k: string, v: string) => props.set(k, v),
          removeProperty: (k: string) => props.delete(k),
        },
      },
    });

    // 1. Board -> UI sync (custom hex): updates --accent and surface vars, sets data-site-theme="custom", persists.
    const customBoard: BoardColors = { unrevealed: '#52327a', revealed: '#221436' };
    const derived = deriveSitePaletteFromBoardColors(customBoard, 'classic');
    let state = applySyncedColorState(
      resolveSyncedColorState(
        {
          colorsSynced: true,
          siteColorPreset: 'default',
          boardColors: { unrevealed: null, revealed: null },
          uiTheme: 'classic',
        },
        { source: 'board', boardColors: customBoard },
      ),
    );
    expect(state.boardColors).toEqual(customBoard);
    expect(attrs.get('data-site-theme')).toBe('custom');
    expect(props.get('--bg')).toBe('#221436');
    expect(props.get('--accent')).toBe(derived.palette['--accent']);
    expect(props.get('--accent-hover')).toBe(derived.palette['--accent-hover']);
    expect(props.get('--accent-active')).toBe(derived.palette['--accent-active']);
    expect(props.get('--accent-fg')).toBe(derived.palette['--accent-fg']);
    expect(props.get('--accent-subtle')).toBe(derived.palette['--accent-subtle']);
    expect(loadBoardColors()).toEqual(customBoard);
    expect(loadColorsSynced()).toBe(true);

    // Reloading restores the synced custom theme cleanly from localStorage.
    attrs.clear();
    props.clear();
    const reloaded = applySyncedColorState(
      resolveSyncedColorState(
        {
          colorsSynced: loadColorsSynced(),
          siteColorPreset: loadSiteColorPreset(),
          boardColors: loadBoardColors(),
          uiTheme: 'classic',
        },
        { source: 'init' },
      ),
      { persist: false },
    );
    expect(reloaded.boardColors).toEqual(customBoard);
    expect(attrs.get('data-site-theme')).toBe('custom');
    expect(props.get('--accent')).toBe(derived.palette['--accent']);

    // Custom board colors leave no unified preset chip highlighted as active.
    const customHtml = new SettingsViewController({
      sound: new SoundEngine(),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isColorsSynced: () => true,
      getSiteColorPreset: () => 'forest',
      getBoardColors: () => customBoard,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    }).render(makeSnapshot());
    expect(customHtml).not.toMatch(/data-color-preset="[^"]+" aria-pressed="true"/);

    // 2. Board -> UI sync (named preset & reset to default).
    state = applySyncedColorState(
      resolveSyncedColorState(state, {
        source: 'board',
        boardColors: { unrevealed: '#3d4652', revealed: '#22272e' },
      }),
    );
    expect(state.siteColorPreset).toBe('slate');
    expect(attrs.get('data-site-theme')).toBe('slate');
    expect(props.get('--accent')).toBe('#68a7d8');
    expect(loadSiteColorPreset()).toBe('slate');

    state = applySyncedColorState(
      resolveSyncedColorState(state, {
        source: 'board',
        boardColors: { unrevealed: null, revealed: null },
      }),
    );
    expect(state.siteColorPreset).toBe('default');
    expect(attrs.get('data-site-theme')).toBe('default');
    expect(props.has('--accent')).toBe(false);

    // 3. UI -> Board sync: changing UI preset updates board colors and CSS vars.
    state = applySyncedColorState(
      resolveSyncedColorState(state, { source: 'ui', presetId: 'midnight' }),
    );
    expect(state.siteColorPreset).toBe('midnight');
    expect(state.boardColors).toEqual({ unrevealed: '#2f374a', revealed: '#1b202b' });
    expect(attrs.get('data-site-theme')).toBe('midnight');
    expect(props.get('--accent')).toBe('#6c9ee8');
    expect(loadBoardColors()).toEqual({ unrevealed: '#2f374a', revealed: '#1b202b' });

    // 4. Sync OFF decouples both directions with no side effects.
    state = applySyncedColorState(
      resolveSyncedColorState(state, { source: 'sync', synced: false }),
    );
    expect(state.colorsSynced).toBe(false);
    expect(loadColorsSynced()).toBe(false);

    state = applySyncedColorState(
      resolveSyncedColorState(state, { source: 'board', boardColors: customBoard }),
    );
    expect(state.boardColors).toEqual(customBoard);
    expect(state.siteColorPreset).toBe('midnight');
    expect(attrs.get('data-site-theme')).toBe('midnight');
    expect(props.get('--accent')).toBe('#6c9ee8');

    state = applySyncedColorState(
      resolveSyncedColorState(state, { source: 'ui', presetId: 'sandstone' }),
    );
    expect(state.siteColorPreset).toBe('sandstone');
    expect(state.boardColors).toEqual(customBoard);
    expect(attrs.get('data-site-theme')).toBe('sandstone');

    // 5. Turning Sync ON immediately aligns Board colors and DOM to active UI preset.
    state = applySyncedColorState(
      resolveSyncedColorState(state, { source: 'sync', synced: true }),
    );
    expect(state.colorsSynced).toBe(true);
    expect(state.siteColorPreset).toBe('sandstone');
    expect(state.boardColors).toEqual({ unrevealed: '#5a5247', revealed: '#2b2722' });
    expect(attrs.get('data-site-theme')).toBe('sandstone');
    expect(loadBoardColors()).toEqual({ unrevealed: '#5a5247', revealed: '#2b2722' });
  });

  it('persists Progress Bar display mode and 50%/70% Alerts & Sudden Death toggle under Gameplay (not Debug)', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });

    expect(loadMatchProgressDisplay()).toBe(DEFAULT_MATCH_PROGRESS_DISPLAY);
    expect(loadDangerAlertEnabled()).toBe(DEFAULT_DANGER_ALERT_ENABLED);

    saveMatchProgressDisplay('opponent');
    saveDangerAlertEnabled(false);
    expect(loadMatchProgressDisplay()).toBe('opponent');
    expect(loadDangerAlertEnabled()).toBe(false);

    saveMatchProgressDisplay('self');
    saveDangerAlertEnabled(true);
    expect(loadMatchProgressDisplay()).toBe('self');
    expect(loadDangerAlertEnabled()).toBe(true);

    let progressMode: 'both' | 'opponent' | 'self' = 'both';
    let dangerOn = true;
    const ctrl = new SettingsViewController({
      sound: new SoundEngine(),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      getMatchProgressDisplay: () => progressMode,
      isDangerAlertEnabled: () => dangerOn,
      onChangeMatchProgressDisplay: (m) => {
        progressMode = m;
      },
      onToggleDangerAlert: () => {
        dangerOn = !dangerOn;
      },
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });

    const html = ctrl.render(makeSnapshot());
    const idxGameplay = html.indexOf('data-settings-section="gameplay"');
    const idxDebug = html.indexOf('data-settings-section="debug"');
    const gameplayHtml = html.slice(idxGameplay, idxDebug);
    const debugHtml = html.slice(idxDebug);

    expect(gameplayHtml).toContain('seg-control seg-control-3');
    expect(gameplayHtml).toContain('data-settings-progress-display="both"');
    expect(gameplayHtml).toContain('data-settings-progress-display="opponent"');
    expect(gameplayHtml).toContain('data-settings-progress-display="self"');
    expect(gameplayHtml).toContain('id="btn-settings-danger-alert"');
    expect(gameplayHtml).toContain('50% / 70% Alerts &amp; Sudden Death');
    expect(gameplayHtml).toContain('One-shot cues when trailing past 50% / 70%, plus Sudden Death tension when close above 70%.');
    expect(gameplayHtml).toMatch(/id="settings-progress-scope">Synced</);
    expect(gameplayHtml).toMatch(/id="settings-danger-alert-scope">Synced</);
    expect(debugHtml).not.toContain('btn-settings-danger-alert');
    expect(debugHtml).not.toContain('data-settings-progress-display');

    // Guest sessions fall back to Device scope badge.
    const guestHtml = ctrl.render(makeSnapshot({ isGuest: true }));
    expect(guestHtml).toMatch(/id="settings-progress-scope">Device</);
    expect(guestHtml).toMatch(/id="settings-danger-alert-scope">Device</);

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.seg-control-3\s*\{\s*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);\s*\}/);

    // Verify bind wires callbacks cleanly.
    const listeners = new Map<string, () => void>();
    const makeBtn = (key: string, dataset: Record<string, string> = {}) => ({
      dataset,
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === 'click') listeners.set(key, fn);
      },
    });
    const oppBtn = makeBtn('opp', { settingsProgressDisplay: 'opponent' });
    const alertBtn = makeBtn('alert');
    const fakeRoot = {
      querySelector: (sel: string) => (sel === '#btn-settings-danger-alert' ? alertBtn : null),
      querySelectorAll: (sel: string) =>
        sel === '[data-settings-progress-display]' ? [oppBtn] : [],
    } as unknown as HTMLElement;
    ctrl.bind(fakeRoot);
    listeners.get('opp')?.();
    listeners.get('alert')?.();
    expect(progressMode).toBe('opponent');
    expect(dangerOn).toBe(false);
  });

  it('renders Daily Play Visibility controls for registered and guest users, wires bulk buttons, and cleans up feedback timer', () => {
    vi.useFakeTimers();
    const onChangeDefault = vi.fn();
    const onBulk = vi.fn();
    const ctrl = new SettingsViewController({
      sound: new SoundEngine(),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onChangeDailyDefaultPublic: onChangeDefault,
      onBulkUpdateDailyVisibility: onBulk,
      onBackToLobby: () => {},
    });

    const regHtml = ctrl.render(makeSnapshot({ dailyDefaultPublic: true }));
    expect(regHtml).toContain('Daily Play Visibility');
    expect(regHtml).toContain('id="btn-settings-daily-default-public"');
    expect(regHtml).toContain('id="btn-settings-daily-default-private"');
    expect(regHtml).toContain('id="btn-settings-daily-all-public"');
    expect(regHtml).toContain('id="btn-settings-daily-all-private"');
    expect(regHtml).toContain('Set All to Public');
    expect(regHtml).toContain('Set All to Private');
    expect(regHtml).toMatch(/id="btn-settings-daily-default-public"[^>]*aria-pressed="true"/);

    // Guest users can also manage Daily Play Visibility
    const guestHtml = ctrl.render(makeSnapshot({ isGuest: true, dailyDefaultPublic: false }));
    expect(guestHtml).toContain('id="btn-settings-daily-default-private"');
    expect(guestHtml).toMatch(/id="btn-settings-daily-default-private"[^>]*aria-pressed="true"/);
    expect(guestHtml).toContain('id="btn-settings-daily-all-public"');
    expect(guestHtml).toContain('id="btn-settings-daily-all-private"');

    // Signed-out users see sign-in guidance
    const signedOutHtml = ctrl.render(makeSnapshot(null));
    expect(signedOutHtml).toContain('Sign in or play as guest to manage');
    expect(signedOutHtml).not.toContain('id="btn-settings-daily-all-public"');

    // Bind wires default toggle & both bulk buttons
    const listeners = new Map<string, () => void>();
    const makeBtn = (key: string, dataset: Record<string, string> = {}) => ({
      dataset,
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === 'click') listeners.set(key, fn);
      },
    });
    const defPublicBtn = makeBtn('defPub', { settingsDailyDefault: 'public' });
    const defPrivateBtn = makeBtn('defPriv', { settingsDailyDefault: 'private' });
    const allPubBtn = makeBtn('allPub');
    const allPrivBtn = makeBtn('allPriv');
    const dailySlot = {
      querySelector: (sel: string) =>
        sel === '#btn-settings-daily-all-public'
          ? allPubBtn
          : sel === '#btn-settings-daily-all-private'
            ? allPrivBtn
            : null,
      querySelectorAll: (sel: string) =>
        sel === '[data-settings-daily-default]' ? [defPublicBtn, defPrivateBtn] : [],
    };
    const feedbackEl = { textContent: 'old', className: 'settings-daily-feedback' };
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#settings-daily-visibility-slot'
          ? dailySlot
          : sel === '#settings-daily-visibility-feedback'
            ? feedbackEl
            : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    ctrl.bind(fakeRoot);
    listeners.get('defPriv')?.();
    listeners.get('defPub')?.();
    listeners.get('allPub')?.();
    listeners.get('allPriv')?.();
    expect(onChangeDefault).toHaveBeenNthCalledWith(1, false);
    expect(onChangeDefault).toHaveBeenNthCalledWith(2, true);
    expect(onBulk).toHaveBeenNthCalledWith(1, true);
    expect(onBulk).toHaveBeenNthCalledWith(2, false);

    // Confirmation feedback renders with is-ok and destroy() cleans up its timer
    ctrl.setDailyBulkState(null, 'All existing Daily plays set to Private (2 updated).', 'ok');
    const fbHtml = ctrl.render(makeSnapshot());
    expect(fbHtml).toContain('class="settings-daily-feedback is-ok"');
    expect(fbHtml).toContain('All existing Daily plays set to Private (2 updated).');

    ctrl.destroy();
    feedbackEl.textContent = 'should-stay';
    vi.advanceTimersByTime(5000);
    expect(feedbackEl.textContent).toBe('should-stay');
    vi.useRealTimers();
  });

  it('keeps master volume device-local with initial server fallback while keeping sound preset synced', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });

    expect(hasStoredSoundVolume()).toBe(false);
    saveSoundVolume(0);
    expect(hasStoredSoundVolume()).toBe(true);
    saveSoundVolume(0.35);
    expect(hasStoredSoundVolume()).toBe(true);
    store.set('ms_comp_sound_volume', 'not-a-number');
    expect(hasStoredSoundVolume()).toBe(false);

    const mainSrc = readFileSync(resolve(process.cwd(), 'apps/web/src/main.ts'), 'utf8');
    expect(mainSrc).not.toMatch(/scheduleSettingsSync\(\s*\{[^}]*soundVolume/);
    expect(mainSrc).toContain('scheduleSettingsSync({ soundPreset: preset }, 0);');
    expect(mainSrc).toMatch(/if\s*\(!hasStoredSoundVolume\(\)\)\s*\{\s*soundEngine\.setVolume\(settings\.soundVolume\);\s*saveSoundVolume\(settings\.soundVolume\);\s*\}/);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});
