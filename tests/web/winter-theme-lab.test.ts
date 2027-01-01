import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot } from '@minesweeper/client-sdk';
import type { SoundRecipeKey } from '../../apps/web/src/audio/types';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import { getContrastRatio } from '../../apps/web/src/canvas/boardColors';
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
import {
  getWinterPalette,
  WINTER_PALETTE_MAP,
  WINTER_PALETTES,
} from '../../apps/web/src/winter/winterPalettes';
import { filterWinterPresets, WINTER_PRESETS } from '../../apps/web/src/winter/winterPresets';
import {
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

      // Mixing with standard light (Parchment) & dark (Forest) board colors keeps digits readable.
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

    // Explicit palette override in Debug Lab takes precedence over custom boardColors.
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

  it('persists state, cleanly falls back if a removed preset was saved, and mixes independently with site colors', () => {
    const env = createFakeDomEnvironment();
    const restoreSpy = vi.fn();
    let useExternalSiteColors = false;
    let externalLight = false;

    // Seed localStorage with a removed preset ID and a mix of valid/removed favorites & palette override.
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

    // Removed preset falls back cleanly to disabled / deep_polar_night and re-persists cleaned state.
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

    // Persistence reload defaults allowInitialEnable to true (available in normal Settings).
    const reloaded = new WinterThemeEngine();
    reloaded.init({ onRestoreDefaultTheme: restoreSpy });
    expect(reloaded.isEnabled()).toBe(true);
    expect(reloaded.getState().presetId).toBe('midnight_comet');

    // Reset removes all winter DOM attributes and CSS vars cleanly.
    reloaded.resetToDefault();
    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(reloaded.isEnabled()).toBe(false);
    expect(env.attrs.has('data-winter-theme')).toBe(false);
    expect(env.styles.has('--winter-glow')).toBe(false);
    expect(env.styles.has('--bg')).toBe(false);
    expect(getActiveWinterBoardTheme()).toBeNull();

    engine.destroy();
    reloaded.destroy();
  });

  it('auto-plays 9x9 boards cleanly through reveals/flags/chords, waits 3s after win, and pauses on hidden/destroy', () => {
    // 1. Solver verification: plays 5 9x9 No-Guess boards to a clean win with zero mine hits.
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

    // 2. Controller lifecycle: 3s reset hold after finish, visibility pause, and destroy cleanup.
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

    // Still showing finished board just before 3000ms.
    vi.advanceTimersByTime(WINTER_AUTOPLAY_FINISH_HOLD_MS - 10);
    expect(ctrl.getSession()).toBe(firstSession);

    // At 3000ms, resets and starts a fresh 9x9 board.
    vi.advanceTimersByTime(10);
    const secondSession = ctrl.getSession()!;
    expect(secondSession).not.toBe(firstSession);
    expect(secondSession.isFinished()).toBe(false);

    // Hiding tab pauses auto-play; unhiding resumes it.
    env.doc.hidden = true;
    env.doc.dispatchEvent('visibilitychange');
    expect(secondSession.isAwaitingFirstClick()).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(secondSession.isAwaitingFirstClick()).toBe(true);

    env.doc.hidden = false;
    env.doc.dispatchEvent('visibilitychange');
    vi.advanceTimersByTime(600);
    expect(secondSession.isAwaitingFirstClick()).toBe(false);

    // setPaused stops progression and destroy removes visibilitychange listener cleanly.
    ctrl.setPaused(true);
    expect(ctrl.isPaused()).toBe(true);
    const movesBefore = secondSession.getMoves().length;
    vi.advanceTimersByTime(5000);
    expect(secondSession.getMoves().length).toBe(movesBefore);

    ctrl.destroy();
    expect(env.docListeners.get('visibilitychange') ?? []).toHaveLength(0);
  });

  it('renders Winter Theme section in Settings > Board separately from color presets with a clean buttonless preview', () => {
    const onSelectWinterPreset = vi.fn();
    const ctrl = new SettingsViewController({
      sound: new SoundEngine({ preset: 'off', volume: 0, contextFactory: () => null }),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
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

    // Standard color presets remain completely separate from Winter presets.
    expect(appearanceHtml).not.toContain('data-settings-winter-preset');
    expect(winterHtml).toContain('id="btn-settings-winter-off"');
    expect(winterHtml).toContain('data-settings-winter-preset="off"');
    for (const id of KEPT_PRESET_IDS) {
      expect(winterHtml).toContain(`data-settings-winter-preset="${id}"`);
    }
    expect(winterHtml).toMatch(/data-settings-winter-preset="frozen_fjord"[^>]*aria-pressed="true"/);

    // Clean preview board in Settings has zero extra controls.
    expect(winterHtml).toContain('id="settings-winter-preview-canvas"');
    expect(winterHtml).not.toContain('data-winter-fx=');
    expect(winterHtml).not.toContain('data-winter-sfx-test=');
    expect(winterHtml).not.toContain('btn-winter-sandbox-new');
    expect(winterHtml).not.toContain('btn-winter-sandbox-style');
    expect(winterHtml).not.toContain('Trigger Board FX');
    expect(winterHtml).not.toContain('Test Sound');
    expect(winterHtml).not.toContain('New 9×9');

    // Bind wires selecting a preset and turning Winter Theme off.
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

    // Debug Lab still keeps the interactive sandbox and shows all 10 presets.
    const panel = new WinterLabPanelController(() => true);
    const panelHtml = panel.render();
    for (const id of KEPT_PRESET_IDS) {
      expect(panelHtml).toContain(`data-winter-preset="${id}"`);
    }
    expect(panelHtml).not.toContain('data-winter-preset="borealis_emerald"');
    expect(panelHtml).not.toContain('data-winter-preset="frosty_terminal"');
    expect(panelHtml).toContain('id="winter-sandbox-canvas"');
    expect(panelHtml).toContain('data-winter-fx="win"');
    expect(panelHtml).toContain('data-winter-sfx-test="chord"');
    panel.destroy();

    const debugLab = new DebugLabViewController(() => {}, () => true);
    const labHtml = debugLab.render();
    expect(labHtml).toContain('id="tab-debug-winter"');
    expect(labHtml).toContain('id="tab-debug-scenarios"');
    debugLab.destroy();
  });
});
