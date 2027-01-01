import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot } from '@minesweeper/client-sdk';
import type { SoundRecipeKey } from '../../apps/web/src/audio/types';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import { getContrastRatio } from '../../apps/web/src/canvas/boardColors';
import {
  addCustomColorPreset,
  applyManualBoardColorEdit,
  applyManualSiteColorEdit,
  applySiteColorPreset,
  deleteCustomColorPreset,
  getDefaultBoardColors,
  loadBoardColorPreset,
  loadBoardColors,
  loadColorsSynced,
  loadCustomColorPresets,
  loadSiteColorPreset,
  resolveActiveColorPresetId,
  saveBoardColors,
  saveColorsSynced,
  saveSiteColorPreset,
  WINTER_THEME_ROLLOUT_STORAGE_KEY,
} from '../../apps/web/src/settings/preferences';
import { SoloGameSession } from '../../apps/web/src/solo/soloEngine';
import { DebugLabViewController } from '../../apps/web/src/views/debugLabView';
import { SettingsViewController } from '../../apps/web/src/views/settingsView';
import { WINTER_SFX_DEFINITIONS } from '../../apps/web/src/winter/winterAudio';
import {
  pickNextAutoPlayMove,
  WINTER_AUTOPLAY_BOARD_CONFIG,
  WINTER_AUTOPLAY_FINISH_HOLD_MS,
  WinterAutoPlayBoardController,
} from '../../apps/web/src/winter/winterAutoPlayBoard';
import {
  getActiveWinterBoardTheme,
  resolveWinterBoardPalette,
} from '../../apps/web/src/winter/winterBoardFx';
import { WinterLabPanelController } from '../../apps/web/src/winter/winterLabPanel';
import { runWinterDefaultMigration } from '../../apps/web/src/winter/winterMigration';
import {
  getWinterPalette,
  WINTER_PALETTE_MAP,
  WINTER_PALETTES,
} from '../../apps/web/src/winter/winterPalettes';
import { filterWinterPresets, WINTER_PRESETS } from '../../apps/web/src/winter/winterPresets';
import {
  getEffectiveDefaultBoardColors,
  resolveWinterTheme,
  WinterThemeEngine,
} from '../../apps/web/src/winter/winterThemeEngine';
import {
  WINTER_ACCENT_OVERLAYS,
  WINTER_BOARD_PATTERNS,
  WINTER_CATEGORIES,
  WINTER_FAIL_ANIMS,
  WINTER_FLAG_ANIMS,
  WINTER_REVEAL_ANIMS,
  WINTER_SFX_PACKS,
  WINTER_SNOW_EFFECTS,
  WINTER_SURFACE_STYLES,
  WINTER_THEME_STORAGE_KEY,
  WINTER_WIN_ANIMS,
} from '../../apps/web/src/winter/winterTypes';

const KEPT_PRESET_IDS = [
  'deep_polar_night',
  'black_ice_mirror',
  'frozen_fjord',
  'alpine_whiteout',
  'midnight_comet',
  'starlit_snowfield',
  'cedar_and_snow',
  'lantern_alley',
  'blizzard_rush',
  'evergreen_forest',
] as const;

const ALL_RECIPE_KEYS: readonly SoundRecipeKey[] = [
  'reveal',
  'cascade',
  'flag',
  'unflag',
  'chord',
  'mineHitPenalty',
  'mineHitFatal',
  'win',
  'warn50',
  'warn70',
  'suddenDeathEntry',
  'warn90LeadGap',
];

function createMockAudioContext() {
  const mkParam = (value = 0) => ({
    value,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  let param = mkParam();
  const makeNode = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    frequency: mkParam(1000),
    Q: mkParam(1),
    gain: mkParam(1),
    threshold: mkParam(-6),
    knee: mkParam(8),
    ratio: mkParam(12),
    attack: mkParam(0.002),
    release: mkParam(0.06),
    type: 'lowpass',
    buffer: null as unknown,
    onended: null as (() => void) | null,
    start: vi.fn(),
    stop: vi.fn(),
  });
  const ctx = {
    sampleRate: 44100,
    currentTime: 0,
    state: 'running',
    destination: makeNode(),
    resume: vi.fn(async () => {}),
    createBuffer: vi.fn((_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    })),
    createBufferSource: vi.fn(() => makeNode()),
    createOscillator: vi.fn(() => makeNode()),
    createBiquadFilter: vi.fn(() => {
      const n = makeNode();
      if (!ctx._firstFilter) ctx._firstFilter = n;
      return n;
    }),
    createGain: vi.fn(() => {
      const n = makeNode();
      ctx._gains.push(n);
      return n;
    }),
    createDynamicsCompressor: vi.fn(() => makeNode()),
    createConvolver: vi.fn(() => makeNode()),
    _firstFilter: null as ReturnType<typeof makeNode> | null,
    _gains: [] as Array<ReturnType<typeof makeNode>>,
  };
  param = mkParam();
  return ctx;
}

function createFakeDomEnvironment() {
  const store = new Map<string, string>();
  const attrs = new Map<string, string>();
  const styles = new Map<string, string>();
  const elements = new Map<string, Record<string, unknown>>();
  const docListeners = new Map<string, Array<() => void>>();

  const makeEl = (id = '') => {
    const classSet = new Set<string>();
    const el: Record<string, unknown> = {
      id,
      hidden: false,
      innerHTML: '',
      isConnected: true,
      style: {
        width: '',
        height: '',
        transform: '',
        cursor: '',
        setProperty: (k: string, v: string) => styles.set(k, v),
        removeProperty: (k: string) => styles.delete(k),
      },
      classList: {
        add: (...names: string[]) => names.forEach((n) => classSet.add(n)),
        remove: (...names: string[]) => names.forEach((n) => classSet.delete(n)),
        toggle: (name: string, force?: boolean) => {
          const next = force ?? !classSet.has(name);
          if (next) classSet.add(name);
          else classSet.delete(name);
          return next;
        },
        contains: (name: string) => classSet.has(name),
      },
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      getContext: () => null,
      querySelector: (sel: string) => {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) ?? null;
        return null;
      },
    };
    if (id) elements.set(id, el);
    return el;
  };

  const docEl = makeEl('html');
  const body = {
    prepend: (el: Record<string, unknown>) => {
      if (typeof el.id === 'string') elements.set(el.id, el);
    },
    appendChild: (el: Record<string, unknown>) => {
      if (typeof el.id === 'string') elements.set(el.id, el);
    },
  };

  const createElement = () => {
    const el = makeEl();
    Object.defineProperty(el, 'innerHTML', {
      get: () => (el._html as string) ?? '',
      set: (v: string) => {
        el._html = v;
        if (v.includes('winter-snow-canvas')) {
          makeEl('winter-snow-canvas');
        }
        if (v.includes('winter-accent-overlay')) {
          makeEl('winter-accent-overlay');
        }
      },
    });
    return el;
  };

  const doc = {
    hidden: false,
    documentElement: docEl,
    body,
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement,
    addEventListener: (ev: string, fn: () => void) => {
      const list = docListeners.get(ev) ?? [];
      list.push(fn);
      docListeners.set(ev, list);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      const list = docListeners.get(ev) ?? [];
      docListeners.set(
        ev,
        list.filter((entry) => entry !== fn),
      );
    },
    dispatchEvent: (ev: string) => {
      const list = docListeners.get(ev) ?? [];
      for (const fn of [...list]) fn();
    },
  };

  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal('document', doc);

  return { store, attrs, styles, elements, doc, docListeners };
}

function makeFakeCanvas(): HTMLCanvasElement {
  const ctx = new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      measureText: () => ({ width: 8 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
        return () => {};
      },
      set(target, prop, val) {
        (target as Record<PropertyKey, unknown>)[prop] = val;
        return true;
      },
    },
  );
  return {
    width: 252,
    height: 252,
    style: { width: '', height: '', transform: '', cursor: '', pointerEvents: '', touchAction: '' },
    classList: {
      add: vi.fn(),
      remove: vi.fn(),
      toggle: vi.fn(),
      contains: () => false,
    },
    clientWidth: 252,
    clientHeight: 252,
    parentElement: null,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 252, height: 252 }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    closest: () => null,
  } as unknown as HTMLCanvasElement;
}

function makeSnapshot(): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: 'tok',
    user: {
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

describe('Winter Theme Lab (10 Kept Presets & Settings Integration)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('retains only the 10 requested presets across 4 categories with valid catalog references', () => {
    expect(WINTER_PRESETS.map((p) => p.id)).toEqual([...KEPT_PRESET_IDS]);
    expect(WINTER_PALETTES.map((p) => p.id)).toEqual([...KEPT_PRESET_IDS]);
    expect(WINTER_CATEGORIES.map((c) => c.id)).toEqual(['arctic', 'aurora', 'cozy', 'experimental']);

    const catIds = new Set(WINTER_CATEGORIES.map((c) => c.id));
    const surfaceIds = new Set(WINTER_SURFACE_STYLES.map((o) => o.id));
    const patternIds = new Set(WINTER_BOARD_PATTERNS.map((o) => o.id));
    const snowIds = new Set(WINTER_SNOW_EFFECTS.map((o) => o.id));
    const revIds = new Set(WINTER_REVEAL_ANIMS.map((o) => o.id));
    const flagIds = new Set(WINTER_FLAG_ANIMS.map((o) => o.id));
    const winIds = new Set(WINTER_WIN_ANIMS.map((o) => o.id));
    const failIds = new Set(WINTER_FAIL_ANIMS.map((o) => o.id));
    const sfxIds = new Set(WINTER_SFX_PACKS.map((o) => o.id));
    const accentIds = new Set(WINTER_ACCENT_OVERLAYS.map((o) => o.id));

    for (const preset of WINTER_PRESETS) {
      expect(catIds.has(preset.category)).toBe(true);
      expect(WINTER_PALETTE_MAP.has(preset.paletteId)).toBe(true);
      expect(surfaceIds.has(preset.surfaceStyle)).toBe(true);
      expect(patternIds.has(preset.boardPattern)).toBe(true);
      expect(snowIds.has(preset.snowEffect)).toBe(true);
      expect(revIds.has(preset.revealAnim)).toBe(true);
      expect(flagIds.has(preset.flagAnim)).toBe(true);
      expect(winIds.has(preset.winAnim)).toBe(true);
      expect(failIds.has(preset.failAnim)).toBe(true);
      expect(sfxIds.has(preset.sfxPack)).toBe(true);
      expect(accentIds.has(preset.accentOverlay)).toBe(true);
    }

    expect(filterWinterPresets(WINTER_PRESETS, { category: 'arctic' })).toHaveLength(4);
    expect(filterWinterPresets(WINTER_PRESETS, { category: 'aurora' })).toHaveLength(2);
    expect(filterWinterPresets(WINTER_PRESETS, { category: 'cozy' })).toHaveLength(2);
    expect(filterWinterPresets(WINTER_PRESETS, { category: 'experimental' })).toHaveLength(2);
  });

  it('maintains strong contrast across all 10 palettes and mixes independently with custom board colors', () => {
    for (const palette of WINTER_PALETTES) {
      expect(getContrastRatio(palette.text, palette.bg), `${palette.id} text/bg`).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.text, palette.surface), `${palette.id} text/surface`).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.accentFg, palette.accent), `${palette.id} accentFg/accent`).toBeGreaterThanOrEqual(4.5);
      expect(
        getContrastRatio(palette.boardUnrevealed, palette.boardRevealed),
        `${palette.id} tile separation`,
      ).toBeGreaterThanOrEqual(1.25);

      const resolved = resolveWinterTheme({
        enabled: true,
        presetId: palette.id,
        overrides: {},
        intensity: {
          snowDensity: 1,
          snowSpeed: 1,
          glowStrength: 1,
          sfxVolumeScale: 1,
          animSnappiness: 1,
          reducedMotion: false,
        },
        favorites: [],
      });
      const boardPal = resolveWinterBoardPalette('classic', 'colored', resolved);
      for (let d = 1; d <= 8; d++) {
        expect(
          getContrastRatio(boardPal.digitColors[d]!, boardPal.revealed),
          `${palette.id} digit ${d}`,
        ).toBeGreaterThanOrEqual(3.2);
      }

      for (const custom of [
        { unrevealed: '#c9c1b2', revealed: '#e8e2d5' },
        { unrevealed: '#38463a', revealed: '#202821' },
      ]) {
        const mixed = resolveWinterBoardPalette('classic', 'colored', resolved, custom);
        expect(mixed.unrevealed).toBe(custom.unrevealed);
        expect(mixed.revealed).toBe(custom.revealed);
        for (let d = 1; d <= 8; d++) {
          expect(
            getContrastRatio(mixed.digitColors[d]!, mixed.revealed),
            `${palette.id} mixed digit ${d}`,
          ).toBeGreaterThanOrEqual(3.2);
        }
      }
    }

    const overridden = resolveWinterTheme({
      enabled: true,
      presetId: 'deep_polar_night',
      overrides: { paletteId: 'evergreen_forest' },
      intensity: {
        snowDensity: 1,
        snowSpeed: 1,
        glowStrength: 1,
        sfxVolumeScale: 1,
        animSnappiness: 1,
        reducedMotion: false,
      },
      favorites: [],
    });
    expect(overridden.hasPaletteOverride).toBe(true);
    const overBoard = resolveWinterBoardPalette('classic', 'colored', overridden, {
      unrevealed: '#c9c1b2',
      revealed: '#e8e2d5',
    });
    expect(overBoard.unrevealed).toBe(getWinterPalette('evergreen_forest').boardUnrevealed);
    expect(overBoard.revealed).toBe(getWinterPalette('evergreen_forest').boardRevealed);
  });

  it('covers all 12 sound events in all 8 procedural Winter SFX packs and respects master volume/off', () => {
    const activePackIds = Object.keys(WINTER_SFX_DEFINITIONS) as Array<keyof typeof WINTER_SFX_DEFINITIONS>;
    expect(activePackIds.length).toBe(8);
    for (const packId of activePackIds) {
      const def = WINTER_SFX_DEFINITIONS[packId];
      for (const key of ALL_RECIPE_KEYS) {
        expect(def.events[key]?.voices.length, `${packId}:${key}`).toBeGreaterThan(0);
      }
    }

    const fakeCtx = createMockAudioContext();
    const engine = new SoundEngine({
      preset: 'mat_tok',
      volume: 0.6,
      contextFactory: () => fakeCtx as unknown as AudioContext,
      rng: () => 0.5,
    });

    engine.setWinterSfx('glass_icicles', 1.2);
    expect(engine.getWinterSfx()).toEqual({ packId: 'glass_icicles', volumeScale: 1.2 });
    expect(engine.play('reveal', { force: true })).toBe(true);
    expect(fakeCtx._firstFilter?.frequency.value).toBe(WINTER_SFX_DEFINITIONS.glass_icicles.masterLowpassHz);

    engine.setWinterSfx('glacier_thud', 1.0);
    expect(fakeCtx._firstFilter?.frequency.setValueAtTime).toHaveBeenCalledWith(
      WINTER_SFX_DEFINITIONS.glacier_thud.masterLowpassHz,
      0,
    );

    engine.setPreset('off');
    expect(engine.play('reveal', { force: true })).toBe(false);

    engine.setPreset('mat_tok');
    engine.setVolume(0);
    expect(engine.play('reveal', { force: true })).toBe(false);

    engine.setVolume(0.5);
    engine.setWinterSfx(null);
    expect(engine.getWinterSfx()).toBeNull();
    expect(engine.play('reveal', { force: true })).toBe(true);
  });

  it('defaults Winter Theme to enabled for new users, handles removed-preset fallback, and mixes independently with site colors', () => {
    const env = createFakeDomEnvironment();
    const restoreSpy = vi.fn();
    let useExternalSiteColors = false;
    let externalLight = false;

    // 1. Brand-new user with empty localStorage gets Winter Theme enabled by default with its colors.
    const fresh = new WinterThemeEngine();
    fresh.init({ onRestoreDefaultTheme: restoreSpy });
    expect(fresh.isEnabled()).toBe(true);
    expect(fresh.getState().presetId).toBe('deep_polar_night');
    expect(env.attrs.get('data-winter-theme')).toBe('active');
    expect(env.styles.get('--bg')).toBe(getWinterPalette('deep_polar_night').bg);
    fresh.destroy();

    // 2. Stored removed preset falls back cleanly to disabled / deep_polar_night and re-persists cleaned state.
    env.attrs.clear();
    env.styles.clear();
    env.store.set(
      WINTER_THEME_STORAGE_KEY,
      JSON.stringify({
        enabled: true,
        presetId: 'borealis_emerald',
        overrides: { paletteId: 'borealis_emerald', boardPattern: 'honeycomb_frost' },
        intensity: { snowDensity: 1.1, snowSpeed: 1, glowStrength: 1, sfxVolumeScale: 1, animSnappiness: 1, reducedMotion: false },
        favorites: ['borealis_emerald', 'alpine_whiteout'],
      }),
    );

    const engine = new WinterThemeEngine();
    engine.init({
      onRestoreDefaultTheme: restoreSpy,
      shouldUseExternalSiteColors: () => useExternalSiteColors,
      isExternalSiteLight: () => externalLight,
    });

    expect(engine.isEnabled()).toBe(false);
    expect(engine.getState().presetId).toBe('deep_polar_night');
    expect(engine.getState().overrides).toEqual({});
    expect(engine.getState().favorites).toEqual(['alpine_whiteout']);
    expect(env.attrs.has('data-winter-theme')).toBe(false);
    expect(getActiveWinterBoardTheme()).toBeNull();

    const persistedFallback = JSON.parse(env.store.get(WINTER_THEME_STORAGE_KEY)!) as Record<string, unknown>;
    expect(persistedFallback.enabled).toBe(false);
    expect(persistedFallback.presetId).toBe('deep_polar_night');
    expect(persistedFallback.favorites).toEqual(['alpine_whiteout']);

    // Selecting a kept preset applies live with its full palette when no custom site color is active.
    engine.selectPreset('midnight_comet');
    expect(engine.isEnabled()).toBe(true);
    expect(env.attrs.get('data-winter-theme')).toBe('active');
    expect(env.attrs.get('data-winter-preset')).toBe('midnight_comet');
    expect(env.styles.get('--bg')).toBe(getWinterPalette('midnight_comet').bg);

    // Enabling an external standard Site UI Color keeps Winter FX active while restoring external site vars.
    restoreSpy.mockClear();
    useExternalSiteColors = true;
    externalLight = true;
    engine.applyToDom();
    expect(env.attrs.get('data-winter-theme')).toBe('active');
    expect(env.attrs.get('data-winter-light')).toBe('true');
    expect(env.styles.has('--winter-glow')).toBe(true);
    expect(restoreSpy).toHaveBeenCalledTimes(1);

    // Explicit palette override in Debug Lab overrides external site color.
    restoreSpy.mockClear();
    engine.setOverride('paletteId', 'evergreen_forest');
    expect(env.styles.get('--bg')).toBe(getWinterPalette('evergreen_forest').bg);
    expect(restoreSpy).not.toHaveBeenCalled();

    // Reset persists enabled: false so reloading keeps Winter Theme off.
    engine.resetToDefault();
    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(engine.isEnabled()).toBe(false);
    expect(env.attrs.has('data-winter-theme')).toBe(false);
    expect(env.styles.has('--winter-glow')).toBe(false);
    expect(env.styles.has('--bg')).toBe(false);

    const reloadedOff = new WinterThemeEngine();
    reloadedOff.init({ onRestoreDefaultTheme: restoreSpy });
    expect(reloadedOff.isEnabled()).toBe(false);

    engine.destroy();
    reloadedOff.destroy();
  });

  it('runs one-time winterThemeRolloutV2 migration, saves custom colors without duplicates, preserves colorsSynced and favorites, sets deep_polar_night, and never overwrites later choices', () => {
    // A. Fresh/default user -> enables Winter Theme, saves 0 custom presets, never overwrites later choices.
    {
      const env = createFakeDomEnvironment();
      const res = runWinterDefaultMigration('classic');
      expect(res.migrated).toBe(true);
      expect(res.savedCustomPresets).toEqual([]);
      expect(env.store.get(WINTER_THEME_ROLLOUT_STORAGE_KEY)).toBe('1');
      const storedWinter = JSON.parse(env.store.get(WINTER_THEME_STORAGE_KEY)!) as { enabled: boolean; presetId: string };
      expect(storedWinter.enabled).toBe(true);
      expect(storedWinter.presetId).toBe('deep_polar_night');
      // User switches Winter Theme off and picks Forest afterward; repeat migration is a strict no-op.
      env.store.set(
        WINTER_THEME_STORAGE_KEY,
        JSON.stringify({ enabled: false, presetId: 'deep_polar_night', overrides: {}, intensity: {}, favorites: [] }),
      );
      saveSiteColorPreset('forest');
      saveBoardColors({ unrevealed: '#38463a', revealed: '#202821' });
      expect(runWinterDefaultMigration('classic')).toEqual({ migrated: false, savedCustomPresets: [] });
      expect(JSON.parse(env.store.get(WINTER_THEME_STORAGE_KEY)!).enabled).toBe(false);
      expect(loadSiteColorPreset()).toBe('forest');
      expect(loadBoardColors()).toEqual({ unrevealed: '#38463a', revealed: '#202821' });
    }

    // B. Synced custom hex user -> saves Custom #1 (or Custom #2 when #1 already exists), resets colors to Default, activates Winter Theme.
    {
      createFakeDomEnvironment();
      saveColorsSynced(true);
      saveBoardColors({ unrevealed: '#455a64', revealed: '#1c262b' });
      const res = runWinterDefaultMigration('classic');
      expect(res.migrated).toBe(true);
      expect(res.savedCustomPresets).toHaveLength(1);
      expect(res.savedCustomPresets[0]).toMatchObject({
        slot: 'unified',
        label: 'Custom #1',
        unrevealed: '#455a64',
        revealed: '#1c262b',
      });
      expect(loadColorsSynced()).toBe(true);
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });
      expect(runWinterDefaultMigration('classic')).toEqual({ migrated: false, savedCustomPresets: [] });
      expect(loadCustomColorPresets()).toHaveLength(1);

      // Incrementing when Custom #1 already holds a different palette.
      const env2 = createFakeDomEnvironment();
      addCustomColorPreset('unified', { unrevealed: '#123456', revealed: '#010203' });
      saveColorsSynced(true);
      saveBoardColors({ unrevealed: '#455a64', revealed: '#1c262b' });
      const res2 = runWinterDefaultMigration('classic');
      expect(res2.migrated).toBe(true);
      expect(res2.savedCustomPresets).toHaveLength(1);
      expect(res2.savedCustomPresets[0]?.label).toBe('Custom #2');
      expect(env2.store.get(WINTER_THEME_ROLLOUT_STORAGE_KEY)).toBe('1');
    }

    // C. Synced built-in preset user (forest) or already-saved matching custom preset -> saves 0 duplicates, resets to Default.
    {
      createFakeDomEnvironment();
      saveColorsSynced(true);
      saveSiteColorPreset('forest');
      saveBoardColors({ unrevealed: '#38463a', revealed: '#202821' });
      const res = runWinterDefaultMigration('classic');
      expect(res.migrated).toBe(true);
      expect(res.savedCustomPresets).toEqual([]);
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });

      createFakeDomEnvironment();
      addCustomColorPreset('unified', { unrevealed: '#52327a', revealed: '#221436' });
      saveColorsSynced(true);
      saveBoardColors({ unrevealed: '#52327a', revealed: '#221436' });
      const dupRes = runWinterDefaultMigration('classic');
      expect(dupRes.migrated).toBe(true);
      expect(dupRes.savedCustomPresets).toEqual([]);
      expect(loadCustomColorPresets()).toHaveLength(1);
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });
    }

    // D. Independent user with built-in Site UI (midnight) + custom Board -> saves ONLY Board #1, preserves colorsSynced=false, resets both to Default.
    {
      createFakeDomEnvironment();
      saveColorsSynced(false);
      saveSiteColorPreset('midnight');
      saveBoardColors({ unrevealed: '#52327a', revealed: '#221436' });
      const res = runWinterDefaultMigration('classic');
      expect(res.migrated).toBe(true);
      expect(res.savedCustomPresets).toHaveLength(1);
      expect(res.savedCustomPresets[0]).toMatchObject({
        slot: 'board',
        label: 'Board #1',
        unrevealed: '#52327a',
        revealed: '#221436',
      });
      expect(loadColorsSynced()).toBe(false);
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });
      expect(runWinterDefaultMigration('classic').migrated).toBe(false);
    }

    // E. Independent user with carried-over unified custom preset as Site UI + custom Board -> saves Site UI #1 and Board #1, skips duplicates if already present.
    {
      createFakeDomEnvironment();
      const carried = addCustomColorPreset('unified', { unrevealed: '#355c7d', revealed: '#182430' });
      saveColorsSynced(false);
      saveSiteColorPreset(carried!.id);
      saveBoardColors({ unrevealed: '#2b5876', revealed: '#16222a' });
      const res = runWinterDefaultMigration('classic');
      expect(res.migrated).toBe(true);
      expect(res.savedCustomPresets).toHaveLength(2);
      expect(res.savedCustomPresets[0]).toMatchObject({
        slot: 'site',
        label: 'Site UI #1',
        unrevealed: '#355c7d',
        revealed: '#182430',
      });
      expect(res.savedCustomPresets[1]).toMatchObject({
        slot: 'board',
        label: 'Board #1',
        unrevealed: '#2b5876',
        revealed: '#16222a',
      });
      expect(loadColorsSynced()).toBe(false);
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });

      // When matching 'site' and 'board' presets already exist, no duplicates are created.
      createFakeDomEnvironment();
      const existingSite = addCustomColorPreset('site', { unrevealed: '#355c7d', revealed: '#182430' });
      addCustomColorPreset('board', { unrevealed: '#2b5876', revealed: '#16222a' });
      saveColorsSynced(false);
      saveSiteColorPreset(existingSite!.id);
      saveBoardColors({ unrevealed: '#2b5876', revealed: '#16222a' });
      const dupRes = runWinterDefaultMigration('classic');
      expect(dupRes.migrated).toBe(true);
      expect(dupRes.savedCustomPresets).toEqual([]);
      expect(loadCustomColorPresets()).toHaveLength(2);
    }

    // F. Device with legacy rollout flags still runs winterThemeRolloutV2 once and sets deep_polar_night.
    {
      // F1. Legacy ms_comp_winter_default_migrated_v1='1' with Winter Theme disabled -> enables deep_polar_night and resets colors to Default.
      const env = createFakeDomEnvironment();
      env.store.set('ms_comp_winter_default_migrated_v1', '1');
      env.store.set(
        WINTER_THEME_STORAGE_KEY,
        JSON.stringify({ enabled: false, presetId: 'frozen_fjord', overrides: {}, intensity: {}, favorites: [] }),
      );
      saveSiteColorPreset('slate');
      saveBoardColors({ unrevealed: '#3d4652', revealed: '#22272e' });
      const res = runWinterDefaultMigration('classic');
      expect(res.migrated).toBe(true);
      expect(res.savedCustomPresets).toEqual([]);
      expect(env.store.get(WINTER_THEME_ROLLOUT_STORAGE_KEY)).toBe('1');
      expect(JSON.parse(env.store.get(WINTER_THEME_STORAGE_KEY)!)).toMatchObject({
        enabled: true,
        presetId: 'deep_polar_night',
      });
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });

      // F2. Previous winterThemeRolloutV1='1' with frozen_fjord enabled -> switches to default deep_polar_night, resets colors to Default, preserves favorites, and never overwrites later choices.
      const env2 = createFakeDomEnvironment();
      env2.store.set('winterThemeRolloutV1', '1');
      env2.store.set(
        WINTER_THEME_STORAGE_KEY,
        JSON.stringify({ enabled: true, presetId: 'frozen_fjord', overrides: {}, intensity: {}, favorites: ['alpine_whiteout'] }),
      );
      saveSiteColorPreset('sandstone');
      saveBoardColors({ unrevealed: '#5a5247', revealed: '#2b2722' });
      const res2 = runWinterDefaultMigration('classic');
      expect(res2.migrated).toBe(true);
      expect(res2.savedCustomPresets).toEqual([]);
      expect(env2.store.get(WINTER_THEME_ROLLOUT_STORAGE_KEY)).toBe('1');
      expect(JSON.parse(env2.store.get(WINTER_THEME_STORAGE_KEY)!)).toMatchObject({
        enabled: true,
        presetId: 'deep_polar_night',
        favorites: ['alpine_whiteout'],
      });
      expect(loadSiteColorPreset()).toBe('default');
      expect(loadBoardColors()).toEqual({ unrevealed: null, revealed: null });

      // Switching back to frozen_fjord afterward is never overwritten by subsequent calls.
      env2.store.set(
        WINTER_THEME_STORAGE_KEY,
        JSON.stringify({ enabled: true, presetId: 'frozen_fjord', overrides: {}, intensity: {}, favorites: ['alpine_whiteout'] }),
      );
      expect(runWinterDefaultMigration('classic')).toEqual({ migrated: false, savedCustomPresets: [] });
      expect(JSON.parse(env2.store.get(WINTER_THEME_STORAGE_KEY)!)).toMatchObject({
        enabled: true,
        presetId: 'frozen_fjord',
      });
    }
  });

  it('supports creating, applying, and deleting custom presets across unified, site, and board slots', () => {
    const env = createFakeDomEnvironment();
    const u1 = addCustomColorPreset('unified', { unrevealed: '#455a64', revealed: '#1f2933' });
    const u2 = addCustomColorPreset('unified', { unrevealed: '#6b4c7a', revealed: '#24192b' });
    const s1 = addCustomColorPreset('site', { unrevealed: '#355c7d', revealed: '#182430' });
    const b1 = addCustomColorPreset('board', { unrevealed: '#7b5e3c', revealed: '#291f14' });

    expect(u1?.label).toBe('Custom #1');
    expect(u2?.label).toBe('Custom #2');
    expect(s1?.label).toBe('Site UI #1');
    expect(b1?.label).toBe('Board #1');

    // Applying a custom site preset derives CSS variables and sets data-site-theme.
    applySiteColorPreset(s1!.id, 'classic');
    expect(env.attrs.get('data-site-theme')).toBe(s1!.id);
    expect(env.styles.get('--bg')).toBe('#182430');

    deleteCustomColorPreset(u1!.id);
    expect(loadCustomColorPresets().map((p) => p.label)).toEqual(['Custom #2', 'Site UI #1', 'Board #1']);
  });

  it('auto-plays 9x9 boards cleanly through reveals/flags/chords, waits 3s after win, and pauses on hidden/destroy', () => {
    let sawReveal = false;
    let sawFlag = false;
    let sawChord = false;
    for (let i = 0; i < 5; i++) {
      const session = new SoloGameSession({
        mode: 'no_guess',
        boardConfig: { ...WINTER_AUTOPLAY_BOARD_CONFIG },
        startTimerImmediately: false,
      });
      let steps = 0;
      while (!session.isFinished() && steps < 300) {
        const move = pickNextAutoPlayMove(session, { x: 4, y: 4 });
        expect(move).not.toBeNull();
        const out =
          move!.type === 'reveal'
            ? session.reveal(move!.x, move!.y)
            : move!.type === 'flag'
              ? session.toggleFlag(move!.x, move!.y)
              : session.chord(move!.x, move!.y);
        expect(out.event).not.toBe('mineHit');
        if (move!.type === 'reveal') sawReveal = true;
        if (move!.type === 'flag') sawFlag = true;
        if (move!.type === 'chord') sawChord = true;
        steps++;
      }
      expect(session.getSnapshot().status).toBe('FINISHED');
    }
    expect(sawReveal).toBe(true);
    expect(sawFlag).toBe(true);
    expect(sawChord).toBe(true);

    vi.useFakeTimers();
    const env = createFakeDomEnvironment();
    const canvas = makeFakeCanvas();
    const ctrl = new WinterAutoPlayBoardController({
      interactive: false,
      isAnimationsEnabled: () => false,
    });
    expect(ctrl.attach(canvas)).toBe(true);

    const firstSession = ctrl.getSession()!;
    let guard = 0;
    while (!firstSession.isFinished() && guard < 300) {
      ctrl.stepOnce();
      guard++;
    }
    expect(firstSession.isFinished()).toBe(true);

    vi.advanceTimersByTime(WINTER_AUTOPLAY_FINISH_HOLD_MS - 10);
    expect(ctrl.getSession()).toBe(firstSession);

    vi.advanceTimersByTime(10);
    const secondSession = ctrl.getSession()!;
    expect(secondSession).not.toBe(firstSession);
    expect(secondSession.isFinished()).toBe(false);

    env.doc.hidden = true;
    env.doc.dispatchEvent('visibilitychange');
    expect(secondSession.isAwaitingFirstClick()).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(secondSession.isAwaitingFirstClick()).toBe(true);

    env.doc.hidden = false;
    env.doc.dispatchEvent('visibilitychange');
    vi.advanceTimersByTime(600);
    expect(secondSession.isAwaitingFirstClick()).toBe(false);

    ctrl.setPaused(true);
    expect(ctrl.isPaused()).toBe(true);
    const movesBefore = secondSession.getMoves().length;
    vi.advanceTimersByTime(5000);
    expect(secondSession.getMoves().length).toBe(movesBefore);

    ctrl.destroy();
    expect(env.docListeners.get('visibilitychange') ?? []).toHaveLength(0);
  });

  it('renders non-interactive Winter preview board and custom preset Create New slots inside Settings > Board', () => {
    const onSelectWinterPreset = vi.fn();
    const ctrl = new SettingsViewController({
      sound: new SoundEngine({ preset: 'off', volume: 0, contextFactory: () => null }),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      getCustomColorPresets: () => [
        { id: 'custom_unified_1', slot: 'unified', label: 'Custom #1', unrevealed: '#455a64', revealed: '#1f2933' },
        { id: 'custom_site_1', slot: 'site', label: 'Site UI #1', unrevealed: '#355c7d', revealed: '#182430' },
        { id: 'custom_board_1', slot: 'board', label: 'Board #1', unrevealed: '#7b5e3c', revealed: '#291f14' },
      ],
      getActiveWinterPresetId: () => 'frozen_fjord',
      onSelectWinterPreset,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });

    const html = ctrl.render(makeSnapshot());
    const idxAppearance = html.indexOf('data-settings-section="appearance"');
    const idxWinter = html.indexOf('data-settings-section="winter"');
    const idxGameplay = html.indexOf('data-settings-section="gameplay"');
    expect(idxAppearance).toBeGreaterThan(-1);
    expect(idxWinter).toBeGreaterThan(idxAppearance);
    expect(idxGameplay).toBeGreaterThan(idxWinter);

    const appearanceHtml = html.slice(idxAppearance, idxWinter);
    const winterHtml = html.slice(idxWinter, idxGameplay);

    // Three right-aligned Create New buttons + saved presets in their exact grids.
    expect(appearanceHtml).toContain('id="btn-create-preset-unified"');
    expect(appearanceHtml).toContain('id="btn-create-preset-site"');
    expect(appearanceHtml).toContain('id="btn-create-preset-board"');
    expect(appearanceHtml).toContain('data-color-preset="custom_unified_1"');
    expect(appearanceHtml).toContain('>Custom #1</span>');
    expect(appearanceHtml).toContain('data-site-color-preset="custom_site_1"');
    expect(appearanceHtml).toContain('>Site UI #1</span>');
    expect(appearanceHtml).toContain('data-board-color-preset="custom_board_1"');
    expect(appearanceHtml).toContain('>Board #1</span>');
    expect(appearanceHtml).toContain('id="settings-site-color-primary"');
    expect(appearanceHtml).toContain('id="settings-site-color-bg"');
    expect(appearanceHtml).not.toContain('settings-preset-creator');

    // Preview board must NOT use the interactive .board-viewport / .is-live wrapper.
    expect(winterHtml).toContain('id="settings-winter-preview-canvas"');
    expect(winterHtml).not.toContain('board-viewport');
    expect(winterHtml).not.toContain('is-live');
    expect(winterHtml).not.toContain('data-winter-fx=');
    expect(winterHtml).not.toContain('data-winter-sfx-test=');

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    const winterPreviewCss = css.slice(css.indexOf('.settings-winter-preview-stage'));
    expect(winterPreviewCss).toContain('pointer-events: none;');
    expect(winterPreviewCss).toContain('touch-action: pan-y;');
    expect(winterPreviewCss).toContain('aspect-ratio: 1 / 1;');

    const listeners = new Map<string, () => void>();
    const makeBtn = (preset: string) => ({
      dataset: { settingsWinterPreset: preset },
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === 'click') listeners.set(preset, fn);
      },
    });
    const fakeRoot = {
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel === '[data-settings-winter-preset]'
          ? [makeBtn('off'), makeBtn('alpine_whiteout')]
          : [],
    } as unknown as HTMLElement;
    ctrl.bind(fakeRoot);
    listeners.get('alpine_whiteout')?.();
    listeners.get('off')?.();
    expect(onSelectWinterPreset).toHaveBeenNthCalledWith(1, 'alpine_whiteout');
    expect(onSelectWinterPreset).toHaveBeenNthCalledWith(2, null);
    ctrl.destroy();

    const panel = new WinterLabPanelController(() => true);
    const panelHtml = panel.render();
    for (const id of KEPT_PRESET_IDS) {
      expect(panelHtml).toContain(`data-winter-preset="${id}"`);
    }
    expect(panelHtml).toContain('id="winter-sandbox-canvas"');
    panel.destroy();

    const debugLab = new DebugLabViewController(() => {}, () => true);
    const labHtml = debugLab.render();
    expect(labHtml).toContain('id="tab-debug-winter"');
    expect(labHtml).toContain('id="tab-debug-scenarios"');
    debugLab.destroy();
  });

  it('links Default color preset swatches and pickers live to the active Winter Theme and reverts on Off', () => {
    const polar = getWinterPalette('deep_polar_night');
    const fjord = getWinterPalette('frozen_fjord');
    const whiteout = getWinterPalette('alpine_whiteout');
    const classicDefaults = getDefaultBoardColors('classic');

    expect(getEffectiveDefaultBoardColors('classic', 'deep_polar_night')).toEqual({
      unrevealed: polar.boardUnrevealed,
      revealed: polar.boardRevealed,
    });
    expect(getEffectiveDefaultBoardColors('classic', 'frozen_fjord')).toEqual({
      unrevealed: fjord.boardUnrevealed,
      revealed: fjord.boardRevealed,
    });
    expect(getEffectiveDefaultBoardColors('classic', null)).toEqual(classicDefaults);

    let activeWinter: string | null = 'deep_polar_night';
    const ctrl = new SettingsViewController({
      sound: new SoundEngine({ preset: 'off', volume: 0, contextFactory: () => null }),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      isColorsSynced: () => true,
      getSiteColorPreset: () => 'default',
      getBoardColors: () => ({ unrevealed: null, revealed: null }),
      getActiveWinterPresetId: () => activeWinter,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });

    const polarHtml = ctrl.render(makeSnapshot());
    expect(polarHtml).toContain(`data-color-preset="default" aria-pressed="true"`);
    expect(polarHtml).toContain(`style="background-color:${polar.boardUnrevealed}"`);
    expect(polarHtml).toContain(`style="background-color:${polar.boardRevealed}"`);
    expect(polarHtml).toContain(`id="settings-color-unrevealed-hex">${polar.boardUnrevealed}</span>`);
    expect(polarHtml).toContain(`id="settings-color-revealed-hex">${polar.boardRevealed}</span>`);
    expect(polarHtml).toContain(`id="settings-site-color-primary-hex">${polar.boardUnrevealed}</span>`);
    expect(polarHtml).toContain(`id="settings-site-color-bg-hex">${polar.boardRevealed}</span>`);

    const makeEl = () => ({
      innerHTML: '',
      textContent: '',
      value: '',
      disabled: false,
      hidden: false,
      style: { backgroundColor: '' },
      classList: { toggle: vi.fn() },
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: vi.fn(),
    });
    const nodes = new Map<string, ReturnType<typeof makeEl>>([
      ['#settings-color-presets', makeEl()],
      ['#settings-site-color-presets', makeEl()],
      ['#settings-board-color-presets', makeEl()],
      ['#settings-color-unrevealed', makeEl()],
      ['#swatch-color-unrevealed', makeEl()],
      ['#settings-color-unrevealed-hex', makeEl()],
      ['#settings-color-revealed', makeEl()],
      ['#swatch-color-revealed', makeEl()],
      ['#settings-color-revealed-hex', makeEl()],
      ['#settings-site-color-primary', makeEl()],
      ['#swatch-site-color-primary', makeEl()],
      ['#settings-site-color-primary-hex', makeEl()],
      ['#settings-site-color-bg', makeEl()],
      ['#swatch-site-color-bg', makeEl()],
      ['#settings-site-color-bg-hex', makeEl()],
    ]);
    const fakeRoot = {
      querySelector: (sel: string) => nodes.get(sel) ?? null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    // Switching Winter Theme updates Default swatch chips & pickers live.
    activeWinter = 'alpine_whiteout';
    ctrl.patch(fakeRoot, makeSnapshot());
    expect(nodes.get('#settings-color-presets')!.innerHTML).toContain(
      `background-color:${whiteout.boardUnrevealed}`,
    );
    expect(nodes.get('#settings-site-color-presets')!.innerHTML).toContain(
      `background-color:${whiteout.boardRevealed}`,
    );
    expect(nodes.get('#settings-board-color-presets')!.innerHTML).toContain(
      `background-color:${whiteout.boardUnrevealed}`,
    );
    expect(nodes.get('#settings-color-unrevealed')!.value).toBe(whiteout.boardUnrevealed);
    expect(nodes.get('#settings-color-revealed-hex')!.textContent).toBe(whiteout.boardRevealed);
    expect(nodes.get('#settings-site-color-primary')!.value).toBe(whiteout.boardUnrevealed);
    expect(nodes.get('#settings-site-color-bg-hex')!.textContent).toBe(whiteout.boardRevealed);

    // Turning Winter Theme Off reverts Default to standard MineDuel palette.
    activeWinter = null;
    ctrl.patch(fakeRoot, makeSnapshot());
    expect(nodes.get('#settings-color-presets')!.innerHTML).toContain(
      `background-color:${classicDefaults.unrevealed}`,
    );
    expect(nodes.get('#settings-color-unrevealed')!.value).toBe(classicDefaults.unrevealed);
    expect(nodes.get('#settings-color-revealed-hex')!.textContent).toBe(classicDefaults.revealed);
    expect(nodes.get('#settings-site-color-primary-hex')!.textContent).toBe(classicDefaults.unrevealed);
    expect(nodes.get('#settings-site-color-bg-hex')!.textContent).toBe(classicDefaults.revealed);
    ctrl.destroy();
  });

  it('auto-creates Custom #N / Site UI #N / Board #N on manual edits and updates active custom presets in-place', () => {
    createFakeDomEnvironment();
    const polar = getWinterPalette('deep_polar_night');
    const effDefaults = { unrevealed: polar.boardUnrevealed, revealed: polar.boardRevealed };

    // 1. No-op edit matching effective Winter defaults creates nothing.
    const noop = applyManualBoardColorEdit(
      {
        colorsSynced: true,
        siteColorPreset: 'default',
        boardColorPreset: 'default',
        boardColors: { unrevealed: null, revealed: null },
        customPresets: [],
      },
      effDefaults,
      effDefaults,
    );
    expect(noop.changed).toBe(false);
    expect(loadCustomColorPresets()).toHaveLength(0);

    // 2. Synced edit from Default auto-creates Custom #1 preserving untouched Winter channel.
    const first = applyManualBoardColorEdit(
      {
        colorsSynced: true,
        siteColorPreset: 'default',
        boardColorPreset: 'default',
        boardColors: { unrevealed: null, revealed: null },
        customPresets: [],
      },
      { unrevealed: '#355c7d', revealed: polar.boardRevealed },
      effDefaults,
    );
    expect(first.changed).toBe(true);
    expect(first.createdPreset).toMatchObject({
      slot: 'unified',
      label: 'Custom #1',
      unrevealed: '#355c7d',
      revealed: polar.boardRevealed,
    });
    expect(first.siteColorPreset).toBe(first.createdPreset!.id);
    expect(loadCustomColorPresets()).toHaveLength(1);

    // 3. Subsequent drag updates Custom #1 in-place (no #2 spam).
    const drag = applyManualBoardColorEdit(
      {
        colorsSynced: true,
        siteColorPreset: first.siteColorPreset,
        boardColorPreset: first.boardColorPreset,
        boardColors: first.boardColors,
        customPresets: first.customPresets,
      },
      { unrevealed: '#457096', revealed: polar.boardRevealed },
      effDefaults,
    );
    expect(drag.changed).toBe(true);
    expect(drag.createdPreset).toBeNull();
    expect(drag.updatedPreset).toMatchObject({
      id: first.createdPreset!.id,
      label: 'Custom #1',
      unrevealed: '#457096',
    });
    expect(loadCustomColorPresets()).toHaveLength(1);

    // 4. Switching to built-in Slate and editing auto-creates Custom #2.
    const second = applyManualBoardColorEdit(
      {
        colorsSynced: true,
        siteColorPreset: 'slate',
        boardColorPreset: 'slate',
        boardColors: { unrevealed: '#3d4652', revealed: '#22272e' },
        customPresets: drag.customPresets,
      },
      { unrevealed: '#4d5866', revealed: '#22272e' },
      effDefaults,
    );
    expect(second.createdPreset?.label).toBe('Custom #2');
    expect(loadCustomColorPresets()).toHaveLength(2);

    // 5. Independent Site UI edit creates Site UI #1 and updates it in-place.
    const site1 = applyManualSiteColorEdit(
      {
        colorsSynced: false,
        siteColorPreset: 'midnight',
        boardColorPreset: 'default',
        boardColors: { unrevealed: null, revealed: null },
        customPresets: second.customPresets,
      },
      { unrevealed: '#3f51b5', revealed: '#1b202b' },
      effDefaults,
    );
    expect(site1.createdPreset?.label).toBe('Site UI #1');
    expect(site1.siteColorPreset).toBe(site1.createdPreset!.id);
    const site1Drag = applyManualSiteColorEdit(
      {
        colorsSynced: false,
        siteColorPreset: site1.siteColorPreset,
        boardColorPreset: 'default',
        boardColors: { unrevealed: null, revealed: null },
        customPresets: site1.customPresets,
      },
      { unrevealed: '#5c6bc0', revealed: '#1b202b' },
      effDefaults,
    );
    expect(site1Drag.createdPreset).toBeNull();
    expect(site1Drag.updatedPreset?.unrevealed).toBe('#5c6bc0');

    // 6. Independent Board edit creates Board #1 and updates it in-place.
    const board1 = applyManualBoardColorEdit(
      {
        colorsSynced: false,
        siteColorPreset: site1Drag.siteColorPreset,
        boardColorPreset: 'forest',
        boardColors: { unrevealed: '#38463a', revealed: '#202821' },
        customPresets: site1Drag.customPresets,
      },
      { unrevealed: '#4c6650', revealed: '#202821' },
      effDefaults,
    );
    expect(board1.createdPreset?.label).toBe('Board #1');
    expect(board1.boardColorPreset).toBe(board1.createdPreset!.id);
    const board1Drag = applyManualBoardColorEdit(
      {
        colorsSynced: false,
        siteColorPreset: board1.siteColorPreset,
        boardColorPreset: board1.boardColorPreset,
        boardColors: board1.boardColors,
        customPresets: board1.customPresets,
      },
      { unrevealed: '#55755a', revealed: '#202821' },
      effDefaults,
    );
    expect(board1Drag.createdPreset).toBeNull();
    expect(board1Drag.updatedPreset?.unrevealed).toBe('#55755a');
  });

  it('clones active colors immediately on Create New and keeps cloned presets highlighted even when matching built-in hexes', () => {
    const onCreateCustomColorPreset = vi.fn();
    const fjord = getWinterPalette('frozen_fjord');
    let activeWinter: string | null = 'frozen_fjord';
    let sitePreset = 'default';
    let boardColors = { unrevealed: null as string | null, revealed: null as string | null };

    const ctrl = new SettingsViewController({
      sound: new SoundEngine({ preset: 'off', volume: 0, contextFactory: () => null }),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      getSiteColorPreset: () => sitePreset,
      getBoardColors: () => boardColors,
      getActiveWinterPresetId: () => activeWinter,
      onCreateCustomColorPreset,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
    });

    const clickHandlers = new Map<string, () => void>();
    const makeCreateBtn = (slot: string) => ({
      dataset: { createColorPreset: slot },
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === 'click') clickHandlers.set(slot, fn);
      },
    });
    const fakeRoot = {
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel === '[data-create-color-preset]'
          ? [makeCreateBtn('unified'), makeCreateBtn('site'), makeCreateBtn('board')]
          : [],
    } as unknown as HTMLElement;
    ctrl.bind(fakeRoot);

    // On Default + Frozen Fjord, all three Create New buttons clone Frozen Fjord's palette.
    clickHandlers.get('unified')?.();
    clickHandlers.get('site')?.();
    clickHandlers.get('board')?.();
    expect(onCreateCustomColorPreset).toHaveBeenNthCalledWith(1, 'unified', {
      unrevealed: fjord.boardUnrevealed,
      revealed: fjord.boardRevealed,
    });
    expect(onCreateCustomColorPreset).toHaveBeenNthCalledWith(2, 'site', {
      unrevealed: fjord.boardUnrevealed,
      revealed: fjord.boardRevealed,
    });
    expect(onCreateCustomColorPreset).toHaveBeenNthCalledWith(3, 'board', {
      unrevealed: fjord.boardUnrevealed,
      revealed: fjord.boardRevealed,
    });

    // When Winter Theme is Off and built-in Slate is selected, Create New clones Slate;
    // explicit ID resolution highlights the clone even while hexes still match Slate.
    activeWinter = null;
    sitePreset = 'slate';
    boardColors = { unrevealed: '#3d4652', revealed: '#22272e' };
    clickHandlers.get('unified')?.();
    expect(onCreateCustomColorPreset).toHaveBeenNthCalledWith(4, 'unified', {
      unrevealed: '#3d4652',
      revealed: '#22272e',
    });

    const customPresets = [
      { id: 'custom_unified_1', slot: 'unified' as const, label: 'Custom #1', unrevealed: '#3d4652', revealed: '#22272e' },
      { id: 'custom_board_1', slot: 'board' as const, label: 'Board #1', unrevealed: '#3d4652', revealed: '#22272e' },
    ];
    expect(
      resolveActiveColorPresetId('unified', {
        colorsSynced: true,
        siteColorPreset: 'custom_unified_1',
        boardColorPreset: null,
        boardColors,
        customPresets,
      }),
    ).toBe('custom_unified_1');
    expect(
      resolveActiveColorPresetId('board', {
        colorsSynced: false,
        siteColorPreset: 'default',
        boardColorPreset: 'custom_board_1',
        boardColors,
        customPresets,
      }),
    ).toBe('custom_board_1');

    ctrl.destroy();
  });
});
