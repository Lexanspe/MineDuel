import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SoundRecipeKey } from '../../apps/web/src/audio/types';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import { getContrastRatio } from '../../apps/web/src/canvas/boardColors';
import { DebugLabViewController } from '../../apps/web/src/views/debugLabView';
import { WINTER_SFX_DEFINITIONS } from '../../apps/web/src/winter/winterAudio';
import { resolveWinterBoardPalette, getActiveWinterBoardTheme } from '../../apps/web/src/winter/winterBoardFx';
import { WinterLabPanelController } from '../../apps/web/src/winter/winterLabPanel';
import { getWinterPalette, WINTER_PALETTES, WINTER_PALETTE_MAP } from '../../apps/web/src/winter/winterPalettes';
import { filterWinterPresets, WINTER_PRESETS } from '../../apps/web/src/winter/winterPresets';
import { WinterThemeEngine, resolveWinterTheme } from '../../apps/web/src/winter/winterThemeEngine';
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
  const filter = makeNode();
  const gain = makeNode();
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
      if (!ctx._gains) ctx._gains = [];
      ctx._gains.push(n);
      return n;
    }),
    createDynamicsCompressor: vi.fn(() => makeNode()),
    createConvolver: vi.fn(() => makeNode()),
    _firstFilter: null as ReturnType<typeof makeNode> | null,
    _gains: [] as Array<ReturnType<typeof makeNode>>,
    _unused: filter,
    _unusedGain: gain,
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

  const origCreateElement = () => {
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
  vi.stubGlobal('document', {
    hidden: false,
    documentElement: docEl,
    body,
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement: origCreateElement,
    addEventListener: (ev: string, fn: () => void) => {
      const list = docListeners.get(ev) ?? [];
      list.push(fn);
      docListeners.set(ev, list);
    },
    removeEventListener: vi.fn(),
  });

  return { store, attrs, styles, elements };
}

describe('Winter Theme Lab', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defines >= 45 unique, diverse presets across all 6 categories with valid catalog references', () => {
    expect(WINTER_PRESETS.length).toBeGreaterThanOrEqual(45);
    expect(WINTER_PRESETS.length).toBe(48);

    const ids = new Set(WINTER_PRESETS.map((p) => p.id));
    const names = new Set(WINTER_PRESETS.map((p) => p.name));
    expect(ids.size).toBe(WINTER_PRESETS.length);
    expect(names.size).toBe(WINTER_PRESETS.length);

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

    const usedPalettes = new Set<string>();
    const usedPatterns = new Set<string>();
    const usedSnow = new Set<string>();
    const usedSfx = new Set<string>();
    const usedAccents = new Set<string>();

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
      expect(preset.vibe.length).toBeGreaterThan(15);

      usedPalettes.add(preset.paletteId);
      usedPatterns.add(preset.boardPattern);
      usedSnow.add(preset.snowEffect);
      usedSfx.add(preset.sfxPack);
      usedAccents.add(preset.accentOverlay);
    }

    // Ensure genuine variety across palettes and modular layers
    expect(usedPalettes.size).toBe(48);
    expect(usedPatterns.size).toBeGreaterThanOrEqual(10);
    expect(usedSnow.size).toBeGreaterThanOrEqual(10);
    expect(usedSfx.size).toBeGreaterThanOrEqual(8);
    expect(usedAccents.size).toBeGreaterThanOrEqual(8);

    for (const cat of WINTER_CATEGORIES) {
      const count = WINTER_PRESETS.filter((p) => p.category === cat.id).length;
      expect(count).toBeGreaterThanOrEqual(6);
    }
  });

  it('maintains strong UI and board digit contrast across all 48 palettes', () => {
    expect(WINTER_PALETTES.length).toBe(48);
    for (const palette of WINTER_PALETTES) {
      expect(getContrastRatio(palette.text, palette.bg), `${palette.id} text/bg`).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.text, palette.surface), `${palette.id} text/surface`).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.accentFg, palette.accent), `${palette.id} accentFg/accent`).toBeGreaterThanOrEqual(4.5);
      expect(palette.boardUnrevealed).not.toBe(palette.boardRevealed);
      expect(
        getContrastRatio(palette.boardUnrevealed, palette.boardRevealed),
        `${palette.id} tile separation`,
      ).toBeGreaterThanOrEqual(1.25);

      const resolved = resolveWinterTheme({
        enabled: true,
        presetId: WINTER_PRESETS[0]!.id,
        overrides: { paletteId: palette.id },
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
    }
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

    // Respects master preset === 'off'
    engine.setPreset('off');
    expect(engine.play('reveal', { force: true })).toBe(false);

    // Respects volume === 0
    engine.setPreset('mat_tok');
    engine.setVolume(0);
    expect(engine.play('reveal', { force: true })).toBe(false);

    // Restores cleanly when cleared
    engine.setVolume(0.5);
    engine.setWinterSfx(null);
    expect(engine.getWinterSfx()).toBeNull();
    expect(engine.play('reveal', { force: true })).toBe(true);
  });

  it('persists state in localStorage, supports overrides/stepping/favorites/JSON export, and restores cleanly on reset', () => {
    const env = createFakeDomEnvironment();
    const restoreSpy = vi.fn();
    const engine = new WinterThemeEngine();
    engine.init({ allowInitialEnable: true, onRestoreDefaultTheme: restoreSpy });

    // Disabled by default: zero DOM pollution
    expect(engine.isEnabled()).toBe(false);
    expect(env.attrs.has('data-winter-theme')).toBe(false);
    expect(getActiveWinterBoardTheme()).toBeNull();

    // Select preset -> applies live and persists
    engine.selectPreset('borealis_emerald');
    expect(engine.isEnabled()).toBe(true);
    expect(env.attrs.get('data-winter-theme')).toBe('active');
    expect(env.attrs.get('data-winter-preset')).toBe('borealis_emerald');
    expect(env.styles.get('--bg')).toBe(getWinterPalette('borealis_emerald').bg);
    expect(getActiveWinterBoardTheme()?.preset.id).toBe('borealis_emerald');
    expect(env.store.has(WINTER_THEME_STORAGE_KEY)).toBe(true);

    // Override single layer & toggle favorite
    engine.setOverride('boardPattern', 'honeycomb_frost');
    engine.setOverride('sfxPack', 'music_box_frost');
    engine.toggleFavorite('borealis_emerald');
    expect(engine.getResolved().hasOverrides).toBe(true);
    expect(engine.getResolved().boardPattern).toBe('honeycomb_frost');
    expect(engine.getState().favorites).toEqual(['borealis_emerald']);

    // Export JSON includes overrides
    const exported = JSON.parse(engine.exportConfigJson()) as Record<string, unknown>;
    expect(exported.presetId).toBe('borealis_emerald');
    expect(exported.boardPattern).toBe('honeycomb_frost');
    expect(exported.sfxPack).toBe('music_box_frost');
    expect(exported.hasOverrides).toBe(true);

    // Step preset wraps within candidate list
    engine.stepPreset(1, ['borealis_emerald', 'aurora_violet']);
    expect(engine.getState().presetId).toBe('aurora_violet');
    expect(engine.getResolved().hasOverrides).toBe(false);

    // Randomize mix sets overrides
    engine.randomizeMix();
    expect(engine.getResolved().hasOverrides).toBe(true);

    // Persistence reload check
    const reloaded = new WinterThemeEngine();
    reloaded.init({ allowInitialEnable: true, onRestoreDefaultTheme: restoreSpy });
    expect(reloaded.isEnabled()).toBe(true);
    expect(reloaded.getState().favorites).toEqual(['borealis_emerald']);

    // Reset to default removes all winter attributes/CSS vars and calls restore callback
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

  it('filters presets by category, favorites, and search query and renders inside Debug Lab cleanly', () => {
    expect(filterWinterPresets(WINTER_PRESETS, { category: 'cozy' })).toHaveLength(8);
    expect(
      filterWinterPresets(WINTER_PRESETS, { category: 'all', query: 'blueprint' }).map((p) => p.id),
    ).toContain('frozen_blueprint');
    expect(
      filterWinterPresets(WINTER_PRESETS, {
        category: 'favorites',
        favorites: ['deep_polar_night', 'cabin_fireplace'],
      }),
    ).toHaveLength(2);

    const panel = new WinterLabPanelController(() => true);
    const panelHtml = panel.render();
    expect(panelHtml).toContain('id="btn-winter-enable"');
    expect(panelHtml).toContain('id="btn-winter-reset"');
    expect(panelHtml).toContain('id="btn-winter-prev"');
    expect(panelHtml).toContain('id="btn-winter-next"');
    expect(panelHtml).toContain('id="btn-winter-rand-preset"');
    expect(panelHtml).toContain('id="btn-winter-rand-mix"');
    expect(panelHtml).toContain('id="btn-winter-copy-json"');
    expect(panelHtml).toContain('id="winter-sandbox-canvas"');
    expect(panelHtml).toContain('data-winter-fx="win"');
    expect(panelHtml).toContain('data-winter-sfx-test="chord"');
    expect(panelHtml).toContain('id="winter-search-input"');
    expect(panelHtml).toContain('data-winter-preset="deep_polar_night"');
    expect(panelHtml).toContain('data-winter-preset="frosty_terminal"');
    panel.destroy();

    const debugLab = new DebugLabViewController(() => {}, () => true);
    const labHtml = debugLab.render();
    expect(labHtml).toContain('id="tab-debug-winter"');
    expect(labHtml).toContain('id="tab-debug-scenarios"');
    expect(labHtml).toContain('data-debug-panel="winter"');
    expect(labHtml).toContain('data-debug-panel="scenarios"');
    debugLab.destroy();
  });
});
