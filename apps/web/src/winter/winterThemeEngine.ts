import type { SoundEngine } from '../audio/soundEngine';
import {
  getDefaultBoardColors,
  SITE_THEME_CSS_VARS,
  syncNativeThemeChrome,
  type UiTheme,
} from '../settings/preferences';
import { setActiveWinterBoardTheme } from './winterBoardFx';
import { getWinterPalette, WINTER_PALETTES } from './winterPalettes';
import { getWinterPreset, WINTER_PRESET_MAP, WINTER_PRESETS } from './winterPresets';
import { WinterSnowCanvasController } from './winterSnowCanvas';
import {
  clampWinterIntensity,
  DEFAULT_WINTER_INTENSITY,
  WINTER_ACCENT_OVERLAYS,
  WINTER_BOARD_PATTERNS,
  WINTER_FAIL_ANIMS,
  WINTER_FLAG_ANIMS,
  WINTER_REVEAL_ANIMS,
  WINTER_SFX_PACKS,
  WINTER_SNOW_EFFECTS,
  WINTER_SURFACE_STYLES,
  WINTER_THEME_STORAGE_KEY,
  WINTER_WIN_ANIMS,
  type ResolvedWinterTheme,
  type WinterIntensityConfig,
  type WinterLayerOverrides,
  type WinterThemeState,
} from './winterTypes';

const WINTER_FX_CSS_VARS = [
  '--winter-glow',
  '--winter-glow-2',
  '--winter-frost-tint',
  '--winter-glow-strength',
  '--winter-anim-scale',
] as const;

const WINTER_SEMANTIC_CSS_VARS = [
  '--danger',
  '--info',
  '--warn',
  '--win',
  '--win-border',
  '--win-subtle',
  '--win-solid',
  '--win-fg',
  '--result-win',
  '--result-loss',
] as const;

const CORNER_CRYSTALS_SVG = `
  <svg class="winter-corner-svg is-tl" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6 L68 68M6 6 L88 22M6 6 L22 88M28 28 L46 22M28 28 L22 46M48 48 L64 42M48 48 L42 64M38 14 L46 26M14 38 L26 46"/>
  </svg>
  <svg class="winter-corner-svg is-tr" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6 L68 68M6 6 L88 22M6 6 L22 88M28 28 L46 22M28 28 L22 46M48 48 L64 42M48 48 L42 64M38 14 L46 26M14 38 L26 46"/>
  </svg>
  <svg class="winter-corner-svg is-bl" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6 L68 68M6 6 L88 22M6 6 L22 88M28 28 L46 22M28 28 L22 46M48 48 L64 42M48 48 L42 64M38 14 L46 26M14 38 L26 46"/>
  </svg>
  <svg class="winter-corner-svg is-br" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6 L68 68M6 6 L88 22M6 6 L22 88M28 28 L46 22M28 28 L22 46M48 48 L64 42M48 48 L42 64M38 14 L46 26M14 38 L26 46"/>
  </svg>
`;

const ICICLE_BORDER_SVG = `
  <svg class="winter-icicle-strip" viewBox="0 0 480 28" preserveAspectRatio="none" aria-hidden="true">
    <path fill="currentColor" d="M0 0 H480 V4 L468 20 L460 5 L446 14 L438 4 L424 26 L414 4 L398 16 L390 4 L374 22 L364 4 L344 12 L334 4 L318 27 L306 4 L288 15 L278 4 L262 21 L252 4 L236 13 L228 4 L212 25 L200 4 L182 14 L172 4 L156 22 L144 4 L128 12 L120 4 L104 26 L92 4 L74 15 L64 4 L48 20 L38 4 L22 13 L12 4 L0 16 Z"/>
  </svg>
`;

function defaultWinterState(): WinterThemeState {
  return {
    enabled: true,
    presetId: WINTER_PRESETS[0]!.id,
    overrides: {},
    intensity: { ...DEFAULT_WINTER_INTENSITY },
    favorites: [],
  };
}

function sanitizeOverrides(raw: unknown): { overrides: WinterLayerOverrides; changed: boolean } {
  if (!raw || typeof raw !== 'object') return { overrides: {}, changed: false };
  const src = raw as Record<string, unknown>;
  const out: WinterLayerOverrides = {};
  let changed = false;
  if (typeof src.paletteId === 'string') {
    if (WINTER_PALETTES.some((p) => p.id === src.paletteId)) {
      out.paletteId = src.paletteId;
    } else {
      changed = true;
    }
  }
  if (typeof src.surfaceStyle === 'string' && WINTER_SURFACE_STYLES.some((o) => o.id === src.surfaceStyle)) {
    out.surfaceStyle = src.surfaceStyle as WinterLayerOverrides['surfaceStyle'];
  } else if (src.surfaceStyle !== undefined) {
    changed = true;
  }
  if (typeof src.boardPattern === 'string' && WINTER_BOARD_PATTERNS.some((o) => o.id === src.boardPattern)) {
    out.boardPattern = src.boardPattern as WinterLayerOverrides['boardPattern'];
  } else if (src.boardPattern !== undefined) {
    changed = true;
  }
  if (typeof src.snowEffect === 'string' && WINTER_SNOW_EFFECTS.some((o) => o.id === src.snowEffect)) {
    out.snowEffect = src.snowEffect as WinterLayerOverrides['snowEffect'];
  } else if (src.snowEffect !== undefined) {
    changed = true;
  }
  if (typeof src.revealAnim === 'string' && WINTER_REVEAL_ANIMS.some((o) => o.id === src.revealAnim)) {
    out.revealAnim = src.revealAnim as WinterLayerOverrides['revealAnim'];
  } else if (src.revealAnim !== undefined) {
    changed = true;
  }
  if (typeof src.flagAnim === 'string' && WINTER_FLAG_ANIMS.some((o) => o.id === src.flagAnim)) {
    out.flagAnim = src.flagAnim as WinterLayerOverrides['flagAnim'];
  } else if (src.flagAnim !== undefined) {
    changed = true;
  }
  if (typeof src.winAnim === 'string' && WINTER_WIN_ANIMS.some((o) => o.id === src.winAnim)) {
    out.winAnim = src.winAnim as WinterLayerOverrides['winAnim'];
  } else if (src.winAnim !== undefined) {
    changed = true;
  }
  if (typeof src.failAnim === 'string' && WINTER_FAIL_ANIMS.some((o) => o.id === src.failAnim)) {
    out.failAnim = src.failAnim as WinterLayerOverrides['failAnim'];
  } else if (src.failAnim !== undefined) {
    changed = true;
  }
  if (typeof src.hoverGlow === 'boolean') {
    out.hoverGlow = src.hoverGlow;
  } else if (src.hoverGlow !== undefined) {
    changed = true;
  }
  if (typeof src.sfxPack === 'string' && WINTER_SFX_PACKS.some((o) => o.id === src.sfxPack)) {
    out.sfxPack = src.sfxPack as WinterLayerOverrides['sfxPack'];
  } else if (src.sfxPack !== undefined) {
    changed = true;
  }
  if (typeof src.accentOverlay === 'string' && WINTER_ACCENT_OVERLAYS.some((o) => o.id === src.accentOverlay)) {
    out.accentOverlay = src.accentOverlay as WinterLayerOverrides['accentOverlay'];
  } else if (src.accentOverlay !== undefined) {
    changed = true;
  }
  return { overrides: out, changed };
}

export function resolveWinterTheme(state: WinterThemeState): ResolvedWinterTheme {
  const preset = getWinterPreset(state.presetId);
  const ov = state.overrides;
  const hasPaletteOverride =
    typeof ov.paletteId === 'string' && WINTER_PALETTES.some((p) => p.id === ov.paletteId);
  const palette = getWinterPalette(hasPaletteOverride ? ov.paletteId! : preset.paletteId);
  const hasOverrides = Object.keys(ov).length > 0;
  return {
    enabled: state.enabled,
    preset,
    palette,
    surfaceStyle: ov.surfaceStyle ?? preset.surfaceStyle,
    boardPattern: ov.boardPattern ?? preset.boardPattern,
    snowEffect: ov.snowEffect ?? preset.snowEffect,
    revealAnim: ov.revealAnim ?? preset.revealAnim,
    flagAnim: ov.flagAnim ?? preset.flagAnim,
    winAnim: ov.winAnim ?? preset.winAnim,
    failAnim: ov.failAnim ?? preset.failAnim,
    hoverGlow: ov.hoverGlow ?? preset.hoverGlow,
    sfxPack: ov.sfxPack ?? preset.sfxPack,
    accentOverlay: ov.accentOverlay ?? preset.accentOverlay,
    hasOverrides,
    hasPaletteOverride,
    intensity: clampWinterIntensity(state.intensity),
  };
}

function randomPick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export interface WinterThemeInitOptions {
  soundEngine?: SoundEngine;
  onRestoreDefaultTheme?: () => void;
  allowInitialEnable?: boolean;
  shouldUseExternalSiteColors?: () => boolean;
  isExternalSiteLight?: () => boolean;
}

export class WinterThemeEngine {
  private state: WinterThemeState = defaultWinterState();
  private soundEngine: SoundEngine | null = null;
  private onRestoreDefaultTheme: (() => void) | null = null;
  private shouldUseExternalSiteColors: (() => boolean) | null = null;
  private isExternalSiteLight: (() => boolean) | null = null;
  private readonly snowCanvas = new WinterSnowCanvasController();
  private readonly listeners = new Set<(resolved: ResolvedWinterTheme) => void>();
  private backdropEl: HTMLElement | null = null;
  private fxLayerEl: HTMLElement | null = null;
  private accentEl: HTMLElement | null = null;
  private inGameplay = false;
  private initialized = false;

  private loadFromStorage(): { state: WinterThemeState; sanitized: boolean } {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { state: defaultWinterState(), sanitized: false };
    }
    try {
      const raw = window.localStorage.getItem(WINTER_THEME_STORAGE_KEY);
      if (!raw) return { state: defaultWinterState(), sanitized: false };
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const rawPresetId = typeof parsed.presetId === 'string' ? parsed.presetId : '';
      const hasValidPreset = rawPresetId.length > 0 && WINTER_PRESET_MAP.has(rawPresetId);
      const rawFavorites = Array.isArray(parsed.favorites) ? parsed.favorites : [];
      const favorites = Array.from(
        new Set(
          rawFavorites.filter(
            (id): id is string => typeof id === 'string' && WINTER_PRESET_MAP.has(id),
          ),
        ),
      );
      const favoritesSanitized =
        Array.isArray(parsed.favorites) && favorites.length !== rawFavorites.length;

      if (!hasValidPreset) {
        return {
          state: {
            enabled: false,
            presetId: WINTER_PRESETS[0]!.id,
            overrides: {},
            intensity: clampWinterIntensity(parsed.intensity as Partial<WinterIntensityConfig> | undefined),
            favorites,
          },
          sanitized: Boolean(parsed.enabled) || rawPresetId.length > 0 || favoritesSanitized || Boolean(parsed.overrides),
        };
      }

      const { overrides, changed: overridesChanged } = sanitizeOverrides(parsed.overrides);
      return {
        state: {
          enabled: Boolean(parsed.enabled),
          presetId: rawPresetId,
          overrides,
          intensity: clampWinterIntensity(parsed.intensity as Partial<WinterIntensityConfig> | undefined),
          favorites,
        },
        sanitized: overridesChanged || favoritesSanitized,
      };
    } catch {
      return { state: defaultWinterState(), sanitized: false };
    }
  }

  private persist(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(WINTER_THEME_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore storage quota errors
    }
  }

  init(opts: WinterThemeInitOptions = {}): void {
    this.soundEngine = opts.soundEngine ?? null;
    this.onRestoreDefaultTheme = opts.onRestoreDefaultTheme ?? null;
    this.shouldUseExternalSiteColors = opts.shouldUseExternalSiteColors ?? null;
    this.isExternalSiteLight = opts.isExternalSiteLight ?? null;
    const loaded = this.loadFromStorage();
    this.state = loaded.state;
    const allowInitialEnable = opts.allowInitialEnable ?? true;
    if (!allowInitialEnable && this.state.enabled) {
      this.state = { ...this.state, enabled: false };
    }
    if (loaded.sanitized) {
      this.persist();
    }
    this.initialized = true;
    if (this.state.enabled) {
      this.applyToDom();
    } else {
      setActiveWinterBoardTheme(null);
      this.soundEngine?.setWinterSfx(null);
    }
  }

  getState(): WinterThemeState {
    return {
      enabled: this.state.enabled,
      presetId: this.state.presetId,
      overrides: { ...this.state.overrides },
      intensity: { ...this.state.intensity },
      favorites: [...this.state.favorites],
    };
  }

  getResolved(): ResolvedWinterTheme {
    return resolveWinterTheme(this.state);
  }

  isEnabled(): boolean {
    return this.state.enabled;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  subscribe(listener: (resolved: ResolvedWinterTheme) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const resolved = this.getResolved();
    for (const listener of this.listeners) {
      listener(resolved);
    }
  }

  private ensureLayers(): void {
    if (typeof document === 'undefined' || !document.body) return;
    if (!this.backdropEl || !this.backdropEl.isConnected) {
      let existing = document.getElementById('winter-backdrop-layer');
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'winter-backdrop-layer';
        existing.setAttribute('aria-hidden', 'true');
        document.body.prepend(existing);
      }
      this.backdropEl = existing;
    }
    if (!this.fxLayerEl || !this.fxLayerEl.isConnected) {
      let existing = document.getElementById('winter-fx-layer');
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'winter-fx-layer';
        existing.setAttribute('aria-hidden', 'true');
        existing.innerHTML = `<canvas id="winter-snow-canvas"></canvas><div id="winter-accent-overlay"></div>`;
        document.body.appendChild(existing);
      }
      this.fxLayerEl = existing;
      this.accentEl = existing.querySelector('#winter-accent-overlay') as HTMLElement | null;
      const canvas = existing.querySelector('#winter-snow-canvas') as HTMLCanvasElement | null;
      if (canvas) {
        this.snowCanvas.attach(canvas);
      }
    }
  }

  applyToDom(): void {
    if (!this.state.enabled) {
      this.clearFromDom(true);
      return;
    }
    const resolved = this.getResolved();
    setActiveWinterBoardTheme(resolved);
    this.soundEngine?.setWinterSfx(resolved.sfxPack, resolved.intensity.sfxVolumeScale);

    if (typeof document === 'undefined' || !document.documentElement) return;
    const rootEl = document.documentElement;
    const p = resolved.palette;
    const useExternalSite = Boolean(
      !resolved.hasPaletteOverride && this.shouldUseExternalSiteColors?.(),
    );
    const isLightShell = useExternalSite
      ? Boolean(this.isExternalSiteLight?.())
      : p.isLight;

    rootEl.setAttribute('data-winter-theme', 'active');
    rootEl.setAttribute('data-winter-preset', resolved.preset.id);
    rootEl.setAttribute('data-winter-surface', resolved.surfaceStyle);
    rootEl.setAttribute('data-winter-accent', resolved.accentOverlay);
    rootEl.setAttribute('data-winter-snow', resolved.snowEffect);
    rootEl.setAttribute('data-winter-light', isLightShell ? 'true' : 'false');
    rootEl.setAttribute('data-winter-reduced-motion', resolved.intensity.reducedMotion ? 'true' : 'false');

    const fxVars: Record<string, string> = {
      '--winter-glow': p.glowColor,
      '--winter-glow-2': p.secondaryGlow,
      '--winter-frost-tint': p.frostTint,
      '--winter-glow-strength': String(resolved.intensity.glowStrength),
      '--winter-anim-scale': String(resolved.intensity.animSnappiness),
    };
    for (const [key, val] of Object.entries(fxVars)) {
      rootEl.style.setProperty(key, val);
    }

    if (useExternalSite) {
      for (const key of WINTER_SEMANTIC_CSS_VARS) {
        rootEl.style.removeProperty(key);
      }
      this.onRestoreDefaultTheme?.();
    } else {
      const siteVars: Record<string, string> = {
        '--bg': p.bg,
        '--surface': p.surface,
        '--surface-hover': p.surfaceHover,
        '--surface-inset': p.surfaceInset,
        '--border': p.border,
        '--border-strong': p.borderStrong,
        '--text': p.text,
        '--text-muted': p.textMuted,
        '--text-dim': p.textDim,
        '--accent': p.accent,
        '--accent-hover': p.accentHover,
        '--accent-active': p.accentActive,
        '--accent-fg': p.accentFg,
        '--accent-subtle': p.accentSubtle,
        '--loss-text': p.lossText,
        '--danger': p.danger,
        '--info': p.info,
        '--warn': p.warn,
        '--win': p.accentHover,
        '--win-border': p.accent,
        '--win-subtle': p.accentSubtle,
        '--win-solid': p.accent,
        '--win-fg': p.accentFg,
        '--result-win': p.accent,
        '--result-loss': p.danger,
      };
      for (const [key, val] of Object.entries(siteVars)) {
        rootEl.style.setProperty(key, val);
      }
      syncNativeThemeChrome(p.bg, p.bg, p.isLight);
    }

    this.ensureLayers();
    if (this.fxLayerEl) {
      this.fxLayerEl.hidden = false;
      this.fxLayerEl.classList.toggle('is-gameplay', this.inGameplay);
    }
    if (this.backdropEl) {
      this.backdropEl.hidden = false;
    }
    if (this.accentEl) {
      if (resolved.accentOverlay === 'corner_frost_crystals') {
        this.accentEl.innerHTML = CORNER_CRYSTALS_SVG;
      } else if (resolved.accentOverlay === 'icicle_borders') {
        this.accentEl.innerHTML = ICICLE_BORDER_SVG;
      } else {
        this.accentEl.innerHTML = '';
      }
    }
    this.snowCanvas.setInGameplay(this.inGameplay);
    this.snowCanvas.apply(resolved);
  }

  clearFromDom(restoreDefault: boolean): void {
    setActiveWinterBoardTheme(null);
    this.soundEngine?.setWinterSfx(null);
    this.snowCanvas.apply(null);
    if (this.accentEl) {
      this.accentEl.innerHTML = '';
    }
    if (this.fxLayerEl) {
      this.fxLayerEl.hidden = true;
      this.fxLayerEl.classList.remove('is-gameplay');
    }
    if (this.backdropEl) {
      this.backdropEl.hidden = true;
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      const rootEl = document.documentElement;
      rootEl.removeAttribute('data-winter-theme');
      rootEl.removeAttribute('data-winter-preset');
      rootEl.removeAttribute('data-winter-surface');
      rootEl.removeAttribute('data-winter-accent');
      rootEl.removeAttribute('data-winter-snow');
      rootEl.removeAttribute('data-winter-light');
      rootEl.removeAttribute('data-winter-reduced-motion');
      for (const key of SITE_THEME_CSS_VARS) {
        rootEl.style.removeProperty(key);
      }
      for (const key of WINTER_FX_CSS_VARS) {
        rootEl.style.removeProperty(key);
      }
      for (const key of WINTER_SEMANTIC_CSS_VARS) {
        rootEl.style.removeProperty(key);
      }
    }
    if (restoreDefault && this.onRestoreDefaultTheme) {
      this.onRestoreDefaultTheme();
    }
  }

  setInGameplay(inGameplay: boolean): void {
    if (this.inGameplay === inGameplay) return;
    this.inGameplay = inGameplay;
    this.snowCanvas.setInGameplay(inGameplay);
    if (this.fxLayerEl) {
      this.fxLayerEl.classList.toggle('is-gameplay', inGameplay);
    }
  }

  setEnabled(enabled: boolean): void {
    this.state = { ...this.state, enabled };
    this.persist();
    if (enabled) {
      this.applyToDom();
    } else {
      this.clearFromDom(true);
    }
    this.emit();
  }

  resetToDefault(): void {
    this.state = {
      ...this.state,
      enabled: false,
      overrides: {},
      intensity: { ...DEFAULT_WINTER_INTENSITY },
    };
    this.persist();
    this.clearFromDom(true);
    this.emit();
  }

  selectPreset(presetId: string): void {
    const preset = getWinterPreset(presetId);
    this.state = {
      ...this.state,
      enabled: true,
      presetId: preset.id,
      overrides: {},
      intensity: clampWinterIntensity({
        ...DEFAULT_WINTER_INTENSITY,
        ...(preset.defaultIntensity ?? {}),
        reducedMotion: this.state.intensity.reducedMotion,
      }),
    };
    this.persist();
    this.applyToDom();
    this.emit();
  }

  stepPreset(delta: number, candidateIds?: readonly string[]): void {
    const list =
      candidateIds && candidateIds.length > 0
        ? candidateIds
        : WINTER_PRESETS.map((p) => p.id);
    const curIdx = Math.max(0, list.indexOf(this.state.presetId));
    const nextIdx = (curIdx + delta + list.length) % list.length;
    this.selectPreset(list[nextIdx]!);
  }

  randomizePreset(): void {
    const pool = WINTER_PRESETS.filter((p) => p.id !== this.state.presetId);
    const picked = randomPick(pool.length > 0 ? pool : WINTER_PRESETS);
    this.selectPreset(picked.id);
  }

  randomizeMix(): void {
    const nextOverrides: WinterLayerOverrides = {
      paletteId: randomPick(WINTER_PALETTES).id,
      surfaceStyle: randomPick(WINTER_SURFACE_STYLES).id,
      boardPattern: randomPick(WINTER_BOARD_PATTERNS).id,
      snowEffect: randomPick(WINTER_SNOW_EFFECTS).id,
      revealAnim: randomPick(WINTER_REVEAL_ANIMS).id,
      flagAnim: randomPick(WINTER_FLAG_ANIMS).id,
      winAnim: randomPick(WINTER_WIN_ANIMS).id,
      failAnim: randomPick(WINTER_FAIL_ANIMS).id,
      hoverGlow: Math.random() > 0.35,
      sfxPack: randomPick(WINTER_SFX_PACKS).id,
      accentOverlay: randomPick(WINTER_ACCENT_OVERLAYS).id,
    };
    this.state = {
      ...this.state,
      enabled: true,
      overrides: nextOverrides,
    };
    this.persist();
    this.applyToDom();
    this.emit();
  }

  setOverride<K extends keyof WinterLayerOverrides>(
    key: K,
    value: WinterLayerOverrides[K] | null,
  ): void {
    const nextOverrides: WinterLayerOverrides = { ...this.state.overrides };
    if (value === null || value === undefined) {
      delete nextOverrides[key];
    } else {
      nextOverrides[key] = value;
    }
    this.state = {
      ...this.state,
      enabled: true,
      overrides: nextOverrides,
    };
    this.persist();
    this.applyToDom();
    this.emit();
  }

  clearOverrides(): void {
    this.state = { ...this.state, overrides: {} };
    this.persist();
    if (this.state.enabled) {
      this.applyToDom();
    }
    this.emit();
  }

  setIntensity(patch: Partial<WinterIntensityConfig>): void {
    this.state = {
      ...this.state,
      intensity: clampWinterIntensity({ ...this.state.intensity, ...patch }),
    };
    this.persist();
    if (this.state.enabled) {
      this.applyToDom();
    }
    this.emit();
  }

  toggleFavorite(presetId: string): void {
    if (!WINTER_PRESET_MAP.has(presetId)) return;
    const set = new Set(this.state.favorites);
    if (set.has(presetId)) set.delete(presetId);
    else set.add(presetId);
    this.state = { ...this.state, favorites: Array.from(set) };
    this.persist();
    this.emit();
  }

  exportConfigJson(): string {
    const r = this.getResolved();
    return JSON.stringify(
      {
        enabled: r.enabled,
        presetId: r.preset.id,
        presetName: r.preset.name,
        category: r.preset.category,
        paletteId: r.palette.id,
        surfaceStyle: r.surfaceStyle,
        boardPattern: r.boardPattern,
        snowEffect: r.snowEffect,
        revealAnim: r.revealAnim,
        flagAnim: r.flagAnim,
        winAnim: r.winAnim,
        failAnim: r.failAnim,
        hoverGlow: r.hoverGlow,
        sfxPack: r.sfxPack,
        accentOverlay: r.accentOverlay,
        intensity: r.intensity,
        hasOverrides: r.hasOverrides,
      },
      null,
      2,
    );
  }

  destroy(): void {
    this.snowCanvas.destroy();
    this.listeners.clear();
    if (this.initialized) {
      setActiveWinterBoardTheme(null);
      this.soundEngine?.setWinterSfx(null);
    }
    this.backdropEl = null;
    this.fxLayerEl = null;
    this.accentEl = null;
    this.initialized = false;
  }
}

export const winterThemeEngine = new WinterThemeEngine();

export function getEffectiveDefaultBoardColors(
  uiTheme: UiTheme,
  activeWinterPresetId: string | null,
): { readonly unrevealed: string; readonly revealed: string } {
  if (activeWinterPresetId) {
    const palette =
      winterThemeEngine.isInitialized() &&
      winterThemeEngine.isEnabled() &&
      winterThemeEngine.getState().presetId === activeWinterPresetId
        ? winterThemeEngine.getResolved().palette
        : getWinterPalette(getWinterPreset(activeWinterPresetId).paletteId);
    return {
      unrevealed: palette.boardUnrevealed,
      revealed: palette.boardRevealed,
    };
  }
  return getDefaultBoardColors(uiTheme);
}
