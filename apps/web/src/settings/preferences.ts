import {
  CUSTOM_BOARD_LIMITS,
  type GameMode,
  type MatchProgressDisplay,
  type SoloPresetId,
  type UserSettings,
} from '@minesweeper/protocol';
import { isSoundPresetId } from '../audio/presets';
import { DEFAULT_SOUND_PRESET, DEFAULT_SOUND_VOLUME } from '../audio/soundEngine';
import type { SoundPresetId } from '../audio/types';

export type { MatchProgressDisplay };

const ANIM_STORAGE_KEY = 'ms_comp_anim';
const INPUT_MODE_STORAGE_KEY = 'ms_comp_input_mode';
const SOUND_PRESET_STORAGE_KEY = 'ms_comp_sound_preset';
const SOUND_VOLUME_STORAGE_KEY = 'ms_comp_sound_volume';
const LEFT_CHORD_STORAGE_KEY = 'ms_comp_left_chord';
const UI_THEME_STORAGE_KEY = 'ms_comp_ui_theme';
const BOARD_COLOR_UNREVEALED_STORAGE_KEY = 'ms_comp_board_color_unrevealed';
const BOARD_COLOR_REVEALED_STORAGE_KEY = 'ms_comp_board_color_revealed';
const SITE_COLOR_PRESET_STORAGE_KEY = 'ms_comp_site_color_preset';
const BOARD_COLOR_PRESET_STORAGE_KEY = 'ms_comp_board_color_preset';
const COLORS_SYNCED_STORAGE_KEY = 'ms_comp_colors_synced';
const NUMBER_COLOR_MODE_STORAGE_KEY = 'ms_comp_number_color_mode';
const TOUCH_HOVER_HIGHLIGHT_STORAGE_KEY = 'ms_comp_touch_hover_highlight';
const MATCH_PROGRESS_DISPLAY_STORAGE_KEY = 'ms_comp_match_progress_display';
const DANGER_ALERT_STORAGE_KEY = 'ms_comp_danger_alert';
const DEBUG_MODE_STORAGE_KEY = 'ms_comp_debug_mode';
const MATCH_WIPE_SPEED_STORAGE_KEY = 'ms_comp_match_wipe_speed';
const SOLO_WIN_CURVE_STORAGE_KEY = 'ms_comp_solo_win_curve';
const SOLO_OPENING_CURVE_STORAGE_KEY = 'ms_comp_solo_opening_curve';
const LOBBY_MODE_STORAGE_KEY = 'ms_comp_lobby_mode';
const LOBBY_RANKED_STORAGE_KEY = 'ms_comp_lobby_ranked';
const SOLO_PREFS_STORAGE_KEY = 'ms_comp_solo_prefs';
export const PENDING_SETTINGS_SYNC_KEY = 'ms_comp_pending_settings_sync';
export const CUSTOM_COLOR_PRESETS_STORAGE_KEY = 'ms_comp_custom_color_presets_v1';
export const WINTER_DEFAULT_MIGRATION_STORAGE_KEY = 'ms_comp_winter_default_migrated_v1';

export type CustomColorPresetSlot = 'unified' | 'site' | 'board';

export interface CustomColorPreset {
  readonly id: string;
  readonly slot: CustomColorPresetSlot;
  readonly label: string;
  readonly unrevealed: string;
  readonly revealed: string;
}

export interface SoloSelectionPrefs {
  readonly mode: GameMode;
  readonly preset: SoloPresetId;
  readonly customWidth: number;
  readonly customHeight: number;
  readonly customMines: number;
}

export const DEFAULT_SOLO_SELECTION_PREFS: SoloSelectionPrefs = Object.freeze({
  mode: 'no_guess',
  preset: 'intermediate',
  customWidth: 16,
  customHeight: 16,
  customMines: 40,
});

export type BoardInputMode = 'reveal' | 'flag';
export type UiTheme = 'classic' | 'clean';
export type NumberColorMode = 'colored' | 'monochrome';

export interface BoardColors {
  readonly unrevealed: string | null;
  readonly revealed: string | null;
}

export interface SoloAnimationCurveConfig {
  readonly aggressiveness: number;
  readonly peakPositionPct: number;
  readonly durationMs: number;
}

export type SoloWinCurveConfig = SoloAnimationCurveConfig;

export const DEFAULT_UI_THEME: UiTheme = 'classic';
export const DEFAULT_NUMBER_COLOR_MODE: NumberColorMode = 'colored';
export const DEFAULT_TOUCH_HOVER_HIGHLIGHT = true;
export const DEFAULT_MATCH_PROGRESS_DISPLAY: MatchProgressDisplay = 'both';
export const DEFAULT_DANGER_ALERT_ENABLED = true;
export const DEFAULT_DEBUG_MODE = false;
export const DEFAULT_MATCH_WIPE_SPEED = 1.0;
export const MATCH_WIPE_MIN_SPEED = 0.5;
export const MATCH_WIPE_MAX_SPEED = 2.0;
export const DEFAULT_SITE_COLOR_PRESET = 'default';
export const DEFAULT_COLORS_SYNCED = true;
export const SOLO_WIN_CURVE_MIN_AGGRESSIVENESS = 1;
export const SOLO_WIN_CURVE_MAX_AGGRESSIVENESS = 8;
export const SOLO_WIN_CURVE_MIN_PEAK_PCT = 0;
export const SOLO_WIN_CURVE_MAX_PEAK_PCT = 100;
export const SOLO_CURVE_MIN_DURATION_MS = 250;
export const SOLO_CURVE_MAX_DURATION_MS = 3000;
export const DEFAULT_SOLO_WIN_CURVE: SoloAnimationCurveConfig = {
  aggressiveness: 3.0,
  peakPositionPct: 50,
  durationMs: 1000,
};
export const DEFAULT_SOLO_OPENING_CURVE: SoloAnimationCurveConfig = {
  aggressiveness: 3.0,
  peakPositionPct: 50,
  durationMs: 1000,
};
export const DEFAULT_BOARD_COLORS: BoardColors = {
  unrevealed: null,
  revealed: null,
};

export interface BoardColorPreset {
  readonly id: string;
  readonly label: string;
  readonly unrevealed: string | null;
  readonly revealed: string | null;
}

export const BOARD_COLOR_PRESETS: readonly BoardColorPreset[] = Object.freeze([
  Object.freeze({ id: 'default', label: 'Default', unrevealed: null, revealed: null }),
  Object.freeze({ id: 'slate', label: 'Slate', unrevealed: '#3d4652', revealed: '#22272e' }),
  Object.freeze({ id: 'forest', label: 'Forest', unrevealed: '#38463a', revealed: '#202821' }),
  Object.freeze({ id: 'sandstone', label: 'Sandstone', unrevealed: '#5a5247', revealed: '#2b2722' }),
  Object.freeze({ id: 'midnight', label: 'Midnight', unrevealed: '#2f374a', revealed: '#1b202b' }),
  Object.freeze({ id: 'parchment', label: 'Parchment', unrevealed: '#c9c1b2', revealed: '#e8e2d5' }),
]);

export interface SiteThemePalette {
  readonly '--bg': string;
  readonly '--surface': string;
  readonly '--surface-hover': string;
  readonly '--surface-inset': string;
  readonly '--border': string;
  readonly '--border-strong': string;
  readonly '--text': string;
  readonly '--text-muted': string;
  readonly '--text-dim': string;
  readonly '--accent': string;
  readonly '--accent-hover': string;
  readonly '--accent-active': string;
  readonly '--accent-fg': string;
  readonly '--accent-subtle': string;
  readonly '--loss-text': string;
}

const SITE_THEME_PALETTES: Readonly<Record<string, SiteThemePalette>> = Object.freeze({
  default: Object.freeze({
    '--bg': '#262522',
    '--surface': '#302e2b',
    '--surface-hover': '#3a3834',
    '--surface-inset': '#22211e',
    '--border': 'rgba(255, 255, 255, 0.08)',
    '--border-strong': 'rgba(255, 255, 255, 0.16)',
    '--text': '#f0f0ed',
    '--text-muted': '#b9b8b4',
    '--text-dim': '#8c8a85',
    '--accent': '#81b64c',
    '--accent-hover': '#93c55f',
    '--accent-active': '#6f9f40',
    '--accent-fg': '#151811',
    '--accent-subtle': 'rgba(129, 182, 76, 0.16)',
    '--loss-text': '#f49b99',
  }),
  slate: Object.freeze({
    '--bg': '#1f242b',
    '--surface': '#282f38',
    '--surface-hover': '#313a45',
    '--surface-inset': '#191d23',
    '--border': 'rgba(205, 217, 229, 0.1)',
    '--border-strong': 'rgba(205, 217, 229, 0.2)',
    '--text': '#e8eef5',
    '--text-muted': '#a7b5c4',
    '--text-dim': '#7c8b9c',
    '--accent': '#68a7d8',
    '--accent-hover': '#80b7e2',
    '--accent-active': '#5290c2',
    '--accent-fg': '#101820',
    '--accent-subtle': 'rgba(104, 167, 216, 0.18)',
    '--loss-text': '#f49b99',
  }),
  forest: Object.freeze({
    '--bg': '#1e251f',
    '--surface': '#273128',
    '--surface-hover': '#313d32',
    '--surface-inset': '#181e19',
    '--border': 'rgba(218, 232, 218, 0.1)',
    '--border-strong': 'rgba(218, 232, 218, 0.18)',
    '--text': '#edf2ec',
    '--text-muted': '#aebdae',
    '--text-dim': '#829482',
    '--accent': '#81b64c',
    '--accent-hover': '#93c55f',
    '--accent-active': '#6f9f40',
    '--accent-fg': '#131910',
    '--accent-subtle': 'rgba(129, 182, 76, 0.18)',
    '--loss-text': '#f49b99',
  }),
  sandstone: Object.freeze({
    '--bg': '#29251f',
    '--surface': '#342f28',
    '--surface-hover': '#403a31',
    '--surface-inset': '#211d18',
    '--border': 'rgba(242, 229, 208, 0.1)',
    '--border-strong': 'rgba(242, 229, 208, 0.18)',
    '--text': '#f4ede2',
    '--text-muted': '#c3b8a6',
    '--text-dim': '#968a78',
    '--accent': '#cfa258',
    '--accent-hover': '#ddb46f',
    '--accent-active': '#b88b43',
    '--accent-fg': '#1d170d',
    '--accent-subtle': 'rgba(207, 162, 88, 0.18)',
    '--loss-text': '#f49b99',
  }),
  midnight: Object.freeze({
    '--bg': '#171c26',
    '--surface': '#202634',
    '--surface-hover': '#293142',
    '--surface-inset': '#12161f',
    '--border': 'rgba(196, 210, 238, 0.1)',
    '--border-strong': 'rgba(196, 210, 238, 0.2)',
    '--text': '#eaeff8',
    '--text-muted': '#a5b2c9',
    '--text-dim': '#7785a0',
    '--accent': '#6c9ee8',
    '--accent-hover': '#86b0ee',
    '--accent-active': '#5486d0',
    '--accent-fg': '#0f1624',
    '--accent-subtle': 'rgba(108, 158, 232, 0.18)',
    '--loss-text': '#f59a9e',
  }),
  parchment: Object.freeze({
    '--bg': '#e8e2d5',
    '--surface': '#f3eee4',
    '--surface-hover': '#ded6c5',
    '--surface-inset': '#dbd3c2',
    '--border': 'rgba(42, 37, 29, 0.14)',
    '--border-strong': 'rgba(42, 37, 29, 0.26)',
    '--text': '#25211b',
    '--text-muted': '#5b5347',
    '--text-dim': '#776e60',
    '--accent': '#558732',
    '--accent-hover': '#49762a',
    '--accent-active': '#3d6322',
    '--accent-fg': '#f6f7f2',
    '--accent-subtle': 'rgba(85, 135, 50, 0.15)',
    '--loss-text': '#b22926',
  }),
});

export const SITE_THEME_CSS_VARS: readonly (keyof SiteThemePalette)[] = Object.freeze([
  '--bg',
  '--surface',
  '--surface-hover',
  '--surface-inset',
  '--border',
  '--border-strong',
  '--text',
  '--text-muted',
  '--text-dim',
  '--accent',
  '--accent-hover',
  '--accent-active',
  '--accent-fg',
  '--accent-subtle',
  '--loss-text',
]);

function isCustomColorPresetSlot(value: unknown): value is CustomColorPresetSlot {
  return value === 'unified' || value === 'site' || value === 'board';
}

export function loadCustomColorPresets(): CustomColorPreset[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_COLOR_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: CustomColorPreset[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      const slot = rec.slot;
      const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 24) : '';
      const unrevealed = normalizeHexColor(rec.unrevealed);
      const revealed = normalizeHexColor(rec.revealed);
      if (!id || seenIds.has(id) || !isCustomColorPresetSlot(slot) || !label || !unrevealed || !revealed) {
        continue;
      }
      seenIds.add(id);
      out.push({ id, slot, label, unrevealed, revealed });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveCustomColorPresets(presets: readonly CustomColorPreset[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CUSTOM_COLOR_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage access errors
  }
}

export function nextCustomColorPresetMeta(
  slot: CustomColorPresetSlot,
  existing: readonly CustomColorPreset[],
): { readonly id: string; readonly label: string } {
  const prefix = slot === 'unified' ? 'Custom' : slot === 'site' ? 'Site UI' : 'Board';
  const slotPresets = existing.filter((p) => p.slot === slot);
  const usedIds = new Set(existing.map((p) => p.id));
  const usedLabels = new Set(slotPresets.map((p) => p.label.toLowerCase()));
  let n = 1;
  while (
    usedIds.has(`custom_${slot}_${n}`) ||
    usedLabels.has(`${prefix} #${n}`.toLowerCase())
  ) {
    n++;
  }
  return { id: `custom_${slot}_${n}`, label: `${prefix} #${n}` };
}

export function findCustomColorPreset(
  presetId: string,
  presets?: readonly CustomColorPreset[],
): CustomColorPreset | null {
  const list = presets ?? loadCustomColorPresets();
  return list.find((p) => p.id === presetId) ?? null;
}

export function addCustomColorPreset(
  slot: CustomColorPresetSlot,
  colors: { readonly unrevealed: string; readonly revealed: string },
  customLabel?: string,
): CustomColorPreset | null {
  const unrevealed = normalizeHexColor(colors.unrevealed);
  const revealed = normalizeHexColor(colors.revealed);
  if (!unrevealed || !revealed) return null;
  const existing = loadCustomColorPresets();
  const meta = nextCustomColorPresetMeta(slot, existing);
  const trimmedLabel = (customLabel ?? '').trim().slice(0, 24);
  const created: CustomColorPreset = {
    id: meta.id,
    slot,
    label: trimmedLabel || meta.label,
    unrevealed,
    revealed,
  };
  saveCustomColorPresets([...existing, created]);
  return created;
}

export function updateCustomColorPreset(
  id: string,
  colors: { readonly unrevealed: string; readonly revealed: string },
): CustomColorPreset | null {
  const unrevealed = normalizeHexColor(colors.unrevealed);
  const revealed = normalizeHexColor(colors.revealed);
  if (!unrevealed || !revealed) return null;
  const existing = loadCustomColorPresets();
  const idx = existing.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  const updated: CustomColorPreset = {
    ...existing[idx]!,
    unrevealed,
    revealed,
  };
  const next = [...existing];
  next[idx] = updated;
  saveCustomColorPresets(next);
  return updated;
}

export function deleteCustomColorPreset(id: string): CustomColorPreset[] {
  const next = loadCustomColorPresets().filter((p) => p.id !== id);
  saveCustomColorPresets(next);
  return next;
}

export function isBoardColorPresetId(
  value: unknown,
  customPresets?: readonly CustomColorPreset[],
): value is string {
  if (typeof value !== 'string') return false;
  if (BOARD_COLOR_PRESETS.some((p) => p.id === value)) return true;
  const custom = findCustomColorPreset(value, customPresets);
  return Boolean(custom && custom.slot === 'board');
}

export function loadBoardColorPreset(customPresets?: readonly CustomColorPreset[]): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const stored = window.localStorage.getItem(BOARD_COLOR_PRESET_STORAGE_KEY);
    if (isBoardColorPresetId(stored, customPresets)) return stored;
  } catch {
    // ignore storage access errors
  }
  return null;
}

export function saveBoardColorPreset(presetId: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (presetId && isBoardColorPresetId(presetId)) {
      window.localStorage.setItem(BOARD_COLOR_PRESET_STORAGE_KEY, presetId);
    } else {
      window.localStorage.removeItem(BOARD_COLOR_PRESET_STORAGE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
}

export function resolveColorPresetPair(
  presetId: string,
  customPresets?: readonly CustomColorPreset[],
): { readonly unrevealed: string | null; readonly revealed: string | null } | null {
  const builtIn = BOARD_COLOR_PRESETS.find((p) => p.id === presetId);
  if (builtIn) {
    return { unrevealed: builtIn.unrevealed, revealed: builtIn.revealed };
  }
  const custom = findCustomColorPreset(presetId, customPresets);
  if (custom) {
    return { unrevealed: custom.unrevealed, revealed: custom.revealed };
  }
  return null;
}

export function matchColorPresetInSlot(
  colors: BoardColors,
  slot: 'unified' | 'board',
  customPresets: readonly CustomColorPreset[],
): string | null {
  const builtIn = matchBoardColorPreset(colors);
  if (builtIn) return builtIn;
  const unrev = normalizeHexColor(colors.unrevealed);
  const rev = normalizeHexColor(colors.revealed);
  if (!unrev || !rev) return null;
  const found = customPresets.find(
    (p) => p.slot === slot && p.unrevealed === unrev && p.revealed === rev,
  );
  return found ? found.id : null;
}

export function resolveActiveColorPresetId(
  slot: CustomColorPresetSlot,
  opts: {
    readonly colorsSynced: boolean;
    readonly siteColorPreset: string;
    readonly boardColorPreset?: string | null;
    readonly boardColors: BoardColors;
    readonly customPresets: readonly CustomColorPreset[];
  },
): string | null {
  if (slot === 'site') {
    if (isBuiltInSiteColorPresetId(opts.siteColorPreset)) return opts.siteColorPreset;
    return opts.customPresets.some(
      (p) => p.id === opts.siteColorPreset && p.slot === 'site',
    )
      ? opts.siteColorPreset
      : null;
  }
  const unrev = normalizeHexColor(opts.boardColors.unrevealed);
  const rev = normalizeHexColor(opts.boardColors.revealed);
  if (slot === 'unified') {
    if (!opts.colorsSynced) return null;
    if (unrev && rev) {
      const explicit = opts.customPresets.find(
        (p) =>
          p.id === opts.siteColorPreset &&
          p.slot === 'unified' &&
          p.unrevealed === unrev &&
          p.revealed === rev,
      );
      if (explicit) return explicit.id;
    }
    return matchColorPresetInSlot(opts.boardColors, 'unified', opts.customPresets);
  }
  if (unrev && rev && opts.boardColorPreset) {
    const explicit = opts.customPresets.find(
      (p) =>
        p.id === opts.boardColorPreset &&
        p.slot === 'board' &&
        p.unrevealed === unrev &&
        p.revealed === rev,
    );
    if (explicit) return explicit.id;
  }
  return matchColorPresetInSlot(opts.boardColors, 'board', opts.customPresets);
}

export function getActiveSlotColorPair(
  slot: CustomColorPresetSlot,
  opts: {
    readonly siteColorPreset: string;
    readonly boardColors: BoardColors;
    readonly customPresets: readonly CustomColorPreset[];
    readonly effectiveDefaults: { readonly unrevealed: string; readonly revealed: string };
  },
): { readonly unrevealed: string; readonly revealed: string } {
  if (slot === 'site') {
    if (opts.siteColorPreset === DEFAULT_SITE_COLOR_PRESET) {
      return {
        unrevealed: opts.effectiveDefaults.unrevealed,
        revealed: opts.effectiveDefaults.revealed,
      };
    }
    const pair = resolveColorPresetPair(opts.siteColorPreset, opts.customPresets);
    return {
      unrevealed: pair?.unrevealed ?? opts.effectiveDefaults.unrevealed,
      revealed: pair?.revealed ?? opts.effectiveDefaults.revealed,
    };
  }
  return {
    unrevealed: normalizeHexColor(opts.boardColors.unrevealed) ?? opts.effectiveDefaults.unrevealed,
    revealed: normalizeHexColor(opts.boardColors.revealed) ?? opts.effectiveDefaults.revealed,
  };
}

export interface ManualBoardColorEditState {
  readonly colorsSynced: boolean;
  readonly siteColorPreset: string;
  readonly boardColorPreset: string | null;
  readonly boardColors: BoardColors;
  readonly customPresets: readonly CustomColorPreset[];
}

export interface ManualBoardColorEditResult {
  readonly changed: boolean;
  readonly createdPreset: CustomColorPreset | null;
  readonly updatedPreset: CustomColorPreset | null;
  readonly siteColorPreset: string;
  readonly boardColorPreset: string | null;
  readonly boardColors: BoardColors;
  readonly customPresets: readonly CustomColorPreset[];
}

export function applyManualBoardColorEdit(
  current: ManualBoardColorEditState,
  editedColors: { readonly unrevealed: string; readonly revealed: string },
  effectiveDefaults: { readonly unrevealed: string; readonly revealed: string },
): ManualBoardColorEditResult {
  const unrevealed = normalizeHexColor(editedColors.unrevealed);
  const revealed = normalizeHexColor(editedColors.revealed);
  if (!unrevealed || !revealed) {
    return {
      changed: false,
      createdPreset: null,
      updatedPreset: null,
      siteColorPreset: current.siteColorPreset,
      boardColorPreset: current.boardColorPreset,
      boardColors: current.boardColors,
      customPresets: current.customPresets,
    };
  }
  const slot: 'unified' | 'board' = current.colorsSynced ? 'unified' : 'board';
  const currentPair = getActiveSlotColorPair(slot, {
    siteColorPreset: current.siteColorPreset,
    boardColors: current.boardColors,
    customPresets: current.customPresets,
    effectiveDefaults,
  });
  if (currentPair.unrevealed === unrevealed && currentPair.revealed === revealed) {
    return {
      changed: false,
      createdPreset: null,
      updatedPreset: null,
      siteColorPreset: current.siteColorPreset,
      boardColorPreset: current.boardColorPreset,
      boardColors: current.boardColors,
      customPresets: current.customPresets,
    };
  }
  const activeId = resolveActiveColorPresetId(slot, current);
  const activeCustom = activeId
    ? current.customPresets.find((p) => p.id === activeId && p.slot === slot) ?? null
    : null;
  if (activeCustom) {
    const updatedPreset = updateCustomColorPreset(activeCustom.id, { unrevealed, revealed });
    return {
      changed: true,
      createdPreset: null,
      updatedPreset,
      siteColorPreset: slot === 'unified' ? activeCustom.id : current.siteColorPreset,
      boardColorPreset: slot === 'board' ? activeCustom.id : current.boardColorPreset,
      boardColors: { unrevealed, revealed },
      customPresets: loadCustomColorPresets(),
    };
  }
  const createdPreset = addCustomColorPreset(slot, { unrevealed, revealed });
  if (!createdPreset) {
    return {
      changed: false,
      createdPreset: null,
      updatedPreset: null,
      siteColorPreset: current.siteColorPreset,
      boardColorPreset: current.boardColorPreset,
      boardColors: current.boardColors,
      customPresets: current.customPresets,
    };
  }
  return {
    changed: true,
    createdPreset,
    updatedPreset: null,
    siteColorPreset: slot === 'unified' ? createdPreset.id : current.siteColorPreset,
    boardColorPreset: slot === 'board' ? createdPreset.id : current.boardColorPreset,
    boardColors: { unrevealed, revealed },
    customPresets: loadCustomColorPresets(),
  };
}

export interface ManualSiteColorEditResult {
  readonly changed: boolean;
  readonly createdPreset: CustomColorPreset | null;
  readonly updatedPreset: CustomColorPreset | null;
  readonly siteColorPreset: string;
  readonly customPresets: readonly CustomColorPreset[];
}

export function applyManualSiteColorEdit(
  current: ManualBoardColorEditState,
  editedColors: { readonly unrevealed: string; readonly revealed: string },
  effectiveDefaults: { readonly unrevealed: string; readonly revealed: string },
): ManualSiteColorEditResult {
  const unrevealed = normalizeHexColor(editedColors.unrevealed);
  const revealed = normalizeHexColor(editedColors.revealed);
  if (!unrevealed || !revealed) {
    return {
      changed: false,
      createdPreset: null,
      updatedPreset: null,
      siteColorPreset: current.siteColorPreset,
      customPresets: current.customPresets,
    };
  }
  const currentPair = getActiveSlotColorPair('site', {
    siteColorPreset: current.siteColorPreset,
    boardColors: current.boardColors,
    customPresets: current.customPresets,
    effectiveDefaults,
  });
  if (currentPair.unrevealed === unrevealed && currentPair.revealed === revealed) {
    return {
      changed: false,
      createdPreset: null,
      updatedPreset: null,
      siteColorPreset: current.siteColorPreset,
      customPresets: current.customPresets,
    };
  }
  const activeCustom =
    current.customPresets.find((p) => p.id === current.siteColorPreset && p.slot === 'site') ??
    null;
  if (activeCustom) {
    const updatedPreset = updateCustomColorPreset(activeCustom.id, { unrevealed, revealed });
    return {
      changed: true,
      createdPreset: null,
      updatedPreset,
      siteColorPreset: activeCustom.id,
      customPresets: loadCustomColorPresets(),
    };
  }
  const createdPreset = addCustomColorPreset('site', { unrevealed, revealed });
  if (!createdPreset) {
    return {
      changed: false,
      createdPreset: null,
      updatedPreset: null,
      siteColorPreset: current.siteColorPreset,
      customPresets: current.customPresets,
    };
  }
  return {
    changed: true,
    createdPreset,
    updatedPreset: null,
    siteColorPreset: createdPreset.id,
    customPresets: loadCustomColorPresets(),
  };
}

export function isBuiltInSiteColorPresetId(value: unknown): value is string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SITE_THEME_PALETTES, value);
}

export function isSiteColorPresetId(
  value: unknown,
  customPresets?: readonly CustomColorPreset[],
): value is string {
  if (isBuiltInSiteColorPresetId(value)) return true;
  if (typeof value !== 'string') return false;
  const custom = findCustomColorPreset(value, customPresets);
  return Boolean(custom && (custom.slot === 'site' || custom.slot === 'unified'));
}

export function getSiteThemePalette(presetId: string): SiteThemePalette {
  return SITE_THEME_PALETTES[presetId] ?? SITE_THEME_PALETTES.default!;
}

export function loadSiteColorPreset(): string {
  try {
    const stored = window.localStorage.getItem(SITE_COLOR_PRESET_STORAGE_KEY);
    if (isSiteColorPresetId(stored)) return stored;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_SITE_COLOR_PRESET;
}

export function saveSiteColorPreset(presetId: string): void {
  const valid = isSiteColorPresetId(presetId) ? presetId : DEFAULT_SITE_COLOR_PRESET;
  try {
    window.localStorage.setItem(SITE_COLOR_PRESET_STORAGE_KEY, valid);
  } catch {
    // ignore storage access errors
  }
}

export function loadColorsSynced(): boolean {
  try {
    const stored = window.localStorage.getItem(COLORS_SYNCED_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_COLORS_SYNCED;
}

export function saveColorsSynced(synced: boolean): void {
  try {
    window.localStorage.setItem(COLORS_SYNCED_STORAGE_KEY, synced ? '1' : '0');
  } catch {
    // ignore storage access errors
  }
}

export function syncNativeThemeChrome(bgHex: string, navHex: string, isLight: boolean): void {
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    let meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (!meta && document.head && typeof document.createElement === 'function') {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    if (meta) {
      meta.content = bgHex;
    }
  }
  if (typeof window !== 'undefined') {
    const bridge = (
      window as unknown as {
        MineDuelAndroid?: { setSystemBarsColor?: (bg: string, nav: string, light: boolean) => void };
      }
    ).MineDuelAndroid;
    bridge?.setSystemBarsColor?.(bgHex, navHex, isLight);
  }
}

export function applySiteColorPreset(
  presetId: string,
  uiTheme: UiTheme = DEFAULT_UI_THEME,
  customPresets?: readonly CustomColorPreset[],
): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const rootEl = document.documentElement;
  if (isBuiltInSiteColorPresetId(presetId)) {
    const palette = getSiteThemePalette(presetId);
    rootEl.setAttribute('data-site-theme', presetId);
    if (presetId === 'default') {
      for (const key of SITE_THEME_CSS_VARS) {
        rootEl.style.removeProperty(key);
      }
    } else {
      for (const key of SITE_THEME_CSS_VARS) {
        rootEl.style.setProperty(key, palette[key]);
      }
    }
    syncNativeThemeChrome(palette['--bg'], palette['--bg'], presetId === 'parchment');
    return;
  }
  const custom = findCustomColorPreset(presetId, customPresets);
  if (custom && (custom.slot === 'site' || custom.slot === 'unified')) {
    const { palette, isLight } = deriveSitePaletteFromBoardColors(
      { unrevealed: custom.unrevealed, revealed: custom.revealed },
      uiTheme,
    );
    rootEl.setAttribute('data-site-theme', custom.id);
    for (const key of SITE_THEME_CSS_VARS) {
      rootEl.style.setProperty(key, palette[key]);
    }
    syncNativeThemeChrome(palette['--bg'], palette['--bg'], isLight);
    return;
  }
  const fallback = getSiteThemePalette(DEFAULT_SITE_COLOR_PRESET);
  rootEl.setAttribute('data-site-theme', DEFAULT_SITE_COLOR_PRESET);
  for (const key of SITE_THEME_CSS_VARS) {
    rootEl.style.removeProperty(key);
  }
  syncNativeThemeChrome(fallback['--bg'], fallback['--bg'], false);
}

export function matchBoardColorPreset(colors: BoardColors): string | null {
  const unrev = normalizeHexColor(colors.unrevealed);
  const rev = normalizeHexColor(colors.revealed);
  for (const preset of BOARD_COLOR_PRESETS) {
    if (preset.unrevealed === unrev && preset.revealed === rev) {
      return preset.id;
    }
  }
  return null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function mixHex(a: string, b: string, t: number): string {
  const k = clamp01(t);
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

function relativeLuminance(rgb: [number, number, number]): number {
  const lin = (c: number) => {
    const s = clamp01(c / 255);
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = clamp01(s);
  const ln = clamp01(l);
  if (sn === 0) {
    const v = Math.round(ln * 255);
    return [v, v, v];
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hn + 1 / 3) * 255),
    Math.round(hue2rgb(hn) * 255),
    Math.round(hue2rgb(hn - 1 / 3) * 255),
  ];
}

function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return rgbToHex(r, g, b);
}

export function deriveSitePaletteFromBoardColors(
  boardColors: BoardColors,
  uiTheme: UiTheme = DEFAULT_UI_THEME,
): { readonly palette: SiteThemePalette; readonly isLight: boolean } {
  const defaults = getDefaultBoardColors(uiTheme);
  const customUnrev = normalizeHexColor(boardColors.unrevealed);
  const customRev = normalizeHexColor(boardColors.revealed);
  const unrevHex = customUnrev ?? defaults.unrevealed;
  const revHex = customRev ?? defaults.revealed;

  const revRgb = hexToRgb(revHex);
  const unrevRgb = hexToRgb(unrevHex);
  const isLight = relativeLuminance(revRgb) > 0.42;

  const [unrevH, unrevS] = rgbToHsl(unrevRgb[0], unrevRgb[1], unrevRgb[2]);
  const [revH, revS] = rgbToHsl(revRgb[0], revRgb[1], revRgb[2]);

  // Prefer customized unrevealed color when chromatic, then revealed, then unrevealed, else default green hue.
  let accentHue = 90;
  let accentSat = isLight ? 0.46 : 0.48;
  if (customUnrev && unrevS >= 0.08) {
    accentHue = unrevH;
    accentSat = Math.max(0.36, Math.min(0.68, unrevS * 1.1 + 0.12));
  } else if (customRev && revS >= 0.08) {
    accentHue = revH;
    accentSat = Math.max(0.36, Math.min(0.68, revS * 1.1 + 0.12));
  } else if (unrevS >= 0.08) {
    accentHue = unrevH;
    accentSat = Math.max(0.36, Math.min(0.68, unrevS * 1.1 + 0.12));
  }

  const accentHex = isLight
    ? hslToHex(accentHue, accentSat, 0.36)
    : hslToHex(accentHue, accentSat, 0.62);
  const accentHoverHex = isLight
    ? hslToHex(accentHue, accentSat, 0.3)
    : hslToHex(accentHue, accentSat, 0.69);
  const accentActiveHex = isLight
    ? hslToHex(accentHue, accentSat, 0.25)
    : hslToHex(accentHue, accentSat, 0.54);
  const accentRgb = hexToRgb(accentHex);
  const accentFgHex = relativeLuminance(accentRgb) > 0.32 ? '#121614' : '#f6f7f5';
  const accentSubtle = `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.18)`;

  const inkHue = revS >= 0.05 ? revH : accentHue;
  const inkSat = Math.min(0.18, Math.max(0.04, revS * 0.6));

  const bg = revHex;
  let surface: string;
  let surfaceHover: string;
  let surfaceInset: string;
  if (isLight) {
    surface = mixHex(revHex, '#ffffff', 0.42);
    surfaceHover = mixHex(revHex, '#000000', 0.08);
    surfaceInset = mixHex(revHex, '#000000', 0.06);
  } else {
    surface = mixHex(revHex, unrevHex, 0.45);
    if (Math.abs(relativeLuminance(hexToRgb(surface)) - relativeLuminance(revRgb)) < 0.015) {
      surface = mixHex(revHex, '#ffffff', 0.06);
    }
    surfaceHover = mixHex(surface, '#ffffff', 0.08);
    surfaceInset = mixHex(revHex, '#000000', 0.18);
  }

  const borderRgb = isLight ? [32, 32, 32] : [235, 240, 245];
  const palette: SiteThemePalette = {
    '--bg': bg,
    '--surface': surface,
    '--surface-hover': surfaceHover,
    '--surface-inset': surfaceInset,
    '--border': `rgba(${borderRgb[0]}, ${borderRgb[1]}, ${borderRgb[2]}, ${isLight ? '0.14' : '0.1'})`,
    '--border-strong': `rgba(${borderRgb[0]}, ${borderRgb[1]}, ${borderRgb[2]}, ${isLight ? '0.26' : '0.18'})`,
    '--text': isLight ? hslToHex(inkHue, inkSat, 0.14) : hslToHex(inkHue, inkSat, 0.94),
    '--text-muted': isLight ? hslToHex(inkHue, inkSat, 0.34) : hslToHex(inkHue, inkSat, 0.72),
    '--text-dim': isLight ? hslToHex(inkHue, inkSat, 0.46) : hslToHex(inkHue, inkSat, 0.56),
    '--accent': accentHex,
    '--accent-hover': accentHoverHex,
    '--accent-active': accentActiveHex,
    '--accent-fg': accentFgHex,
    '--accent-subtle': accentSubtle,
    '--loss-text': isLight ? '#b22926' : '#f49b99',
  };
  return { palette, isLight };
}

export function applyCustomSiteTheme(
  boardColors: BoardColors,
  uiTheme: UiTheme = DEFAULT_UI_THEME,
): void {
  const matched = matchBoardColorPreset(boardColors);
  if (matched) {
    applySiteColorPreset(matched);
    return;
  }
  if (typeof document === 'undefined' || !document.documentElement) return;
  const rootEl = document.documentElement;
  const { palette, isLight } = deriveSitePaletteFromBoardColors(boardColors, uiTheme);
  rootEl.setAttribute('data-site-theme', 'custom');
  for (const key of SITE_THEME_CSS_VARS) {
    rootEl.style.setProperty(key, palette[key]);
  }
  syncNativeThemeChrome(palette['--bg'], palette['--bg'], isLight);
}

export interface ColorThemeState {
  readonly colorsSynced: boolean;
  readonly siteColorPreset: string;
  readonly boardColors: BoardColors;
  readonly uiTheme: UiTheme;
}

export type ColorUpdateAction =
  | { readonly source: 'ui'; readonly presetId: string }
  | { readonly source: 'board'; readonly boardColors: BoardColors }
  | { readonly source: 'unified'; readonly presetId: string }
  | { readonly source: 'sync'; readonly synced: boolean }
  | { readonly source: 'init' };

export function resolveSyncedColorState(
  current: ColorThemeState,
  action: ColorUpdateAction,
): ColorThemeState {
  switch (action.source) {
    case 'ui': {
      const validPreset = isSiteColorPresetId(action.presetId)
        ? action.presetId
        : DEFAULT_SITE_COLOR_PRESET;
      if (!current.colorsSynced) {
        return { ...current, siteColorPreset: validPreset };
      }
      const pair = resolveColorPresetPair(validPreset) ?? {
        unrevealed: BOARD_COLOR_PRESETS[0]!.unrevealed,
        revealed: BOARD_COLOR_PRESETS[0]!.revealed,
      };
      return {
        ...current,
        siteColorPreset: validPreset,
        boardColors: { unrevealed: pair.unrevealed, revealed: pair.revealed },
      };
    }
    case 'board': {
      const normalized: BoardColors = {
        unrevealed: normalizeHexColor(action.boardColors.unrevealed),
        revealed: normalizeHexColor(action.boardColors.revealed),
      };
      if (!current.colorsSynced) {
        return { ...current, boardColors: normalized };
      }
      const matched = matchBoardColorPreset(normalized);
      return {
        ...current,
        siteColorPreset: matched ?? current.siteColorPreset,
        boardColors: normalized,
      };
    }
    case 'unified': {
      const builtIn = BOARD_COLOR_PRESETS.find((p) => p.id === action.presetId);
      if (builtIn) {
        return {
          ...current,
          siteColorPreset: builtIn.id,
          boardColors: { unrevealed: builtIn.unrevealed, revealed: builtIn.revealed },
        };
      }
      const custom = findCustomColorPreset(action.presetId);
      if (custom && custom.slot === 'unified') {
        return {
          ...current,
          siteColorPreset: custom.id,
          boardColors: { unrevealed: custom.unrevealed, revealed: custom.revealed },
        };
      }
      const fallback = BOARD_COLOR_PRESETS[0]!;
      return {
        ...current,
        siteColorPreset: fallback.id,
        boardColors: { unrevealed: fallback.unrevealed, revealed: fallback.revealed },
      };
    }
    case 'sync': {
      if (!action.synced) {
        const matched = matchBoardColorPreset(current.boardColors);
        return {
          ...current,
          colorsSynced: false,
          siteColorPreset: matched ?? current.siteColorPreset,
        };
      }
      const validSiteId = isSiteColorPresetId(current.siteColorPreset)
        ? current.siteColorPreset
        : DEFAULT_SITE_COLOR_PRESET;
      const pair = resolveColorPresetPair(validSiteId) ?? {
        unrevealed: BOARD_COLOR_PRESETS[0]!.unrevealed,
        revealed: BOARD_COLOR_PRESETS[0]!.revealed,
      };
      return {
        ...current,
        colorsSynced: true,
        siteColorPreset: validSiteId,
        boardColors: { unrevealed: pair.unrevealed, revealed: pair.revealed },
      };
    }
    case 'init': {
      const validPreset = isSiteColorPresetId(current.siteColorPreset)
        ? current.siteColorPreset
        : DEFAULT_SITE_COLOR_PRESET;
      const normalized: BoardColors = {
        unrevealed: normalizeHexColor(current.boardColors.unrevealed),
        revealed: normalizeHexColor(current.boardColors.revealed),
      };
      let preserveUnifiedCustom = false;
      if (
        current.colorsSynced &&
        !isBuiltInSiteColorPresetId(validPreset) &&
        normalized.unrevealed &&
        normalized.revealed
      ) {
        const custom = findCustomColorPreset(validPreset);
        if (
          custom &&
          custom.slot === 'unified' &&
          custom.unrevealed === normalized.unrevealed &&
          custom.revealed === normalized.revealed
        ) {
          preserveUnifiedCustom = true;
        }
      }
      const matched =
        current.colorsSynced && !preserveUnifiedCustom ? matchBoardColorPreset(normalized) : null;
      return {
        ...current,
        siteColorPreset: matched ?? validPreset,
        boardColors: normalized,
      };
    }
  }
}

export function applySyncedColorState(
  state: ColorThemeState,
  options?: { readonly persist?: boolean },
): ColorThemeState {
  if (options?.persist !== false) {
    saveColorsSynced(state.colorsSynced);
    saveSiteColorPreset(state.siteColorPreset);
    saveBoardColors(state.boardColors);
  }
  if (state.colorsSynced) {
    applyCustomSiteTheme(state.boardColors, state.uiTheme);
  } else {
    applySiteColorPreset(state.siteColorPreset, state.uiTheme);
  }
  return state;
}

export const CLASSIC_DEFAULT_UNREVEALED_COLOR = '#363430';
export const CLASSIC_DEFAULT_REVEALED_COLOR = '#22211e';
export const CLEAN_DEFAULT_UNREVEALED_COLOR = '#35332f';
export const CLEAN_DEFAULT_REVEALED_COLOR = '#22211e';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function getDefaultBoardColors(theme: UiTheme): {
  readonly unrevealed: string;
  readonly revealed: string;
} {
  return theme === 'clean'
    ? {
        unrevealed: CLEAN_DEFAULT_UNREVEALED_COLOR,
        revealed: CLEAN_DEFAULT_REVEALED_COLOR,
      }
    : {
        unrevealed: CLASSIC_DEFAULT_UNREVEALED_COLOR,
        revealed: CLASSIC_DEFAULT_REVEALED_COLOR,
      };
}

export function loadBoardColors(): BoardColors {
  try {
    return {
      unrevealed: normalizeHexColor(window.localStorage.getItem(BOARD_COLOR_UNREVEALED_STORAGE_KEY)),
      revealed: normalizeHexColor(window.localStorage.getItem(BOARD_COLOR_REVEALED_STORAGE_KEY)),
    };
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_BOARD_COLORS;
}

export function saveBoardColors(colors: BoardColors): void {
  const unrevealed = normalizeHexColor(colors.unrevealed);
  const revealed = normalizeHexColor(colors.revealed);
  try {
    if (unrevealed) {
      window.localStorage.setItem(BOARD_COLOR_UNREVEALED_STORAGE_KEY, unrevealed);
    } else {
      window.localStorage.removeItem(BOARD_COLOR_UNREVEALED_STORAGE_KEY);
    }
    if (revealed) {
      window.localStorage.setItem(BOARD_COLOR_REVEALED_STORAGE_KEY, revealed);
    } else {
      window.localStorage.removeItem(BOARD_COLOR_REVEALED_STORAGE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
}

export function isUiTheme(value: unknown): value is UiTheme {
  return value === 'classic' || value === 'clean';
}

export function loadUiTheme(): UiTheme {
  try {
    const stored = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    if (isUiTheme(stored)) return stored;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_UI_THEME;
}

export function saveUiTheme(theme: UiTheme): void {
  try {
    window.localStorage.setItem(UI_THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage access errors
  }
}

export function loadSoundPreset(): SoundPresetId {
  try {
    const stored = window.localStorage.getItem(SOUND_PRESET_STORAGE_KEY);
    if (isSoundPresetId(stored)) return stored;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_SOUND_PRESET;
}

export function saveSoundPreset(preset: SoundPresetId): void {
  try {
    window.localStorage.setItem(SOUND_PRESET_STORAGE_KEY, preset);
  } catch {
    // ignore storage access errors
  }
}

export function hasStoredSoundVolume(): boolean {
  try {
    const raw = window.localStorage.getItem(SOUND_VOLUME_STORAGE_KEY);
    if (raw === null) return false;
    const parsed = Number(raw);
    return Number.isFinite(parsed);
  } catch {
    return false;
  }
}

export function loadSoundVolume(): number {
  try {
    const raw = window.localStorage.getItem(SOUND_VOLUME_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return Math.max(0, Math.min(1, parsed));
      }
    }
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_SOUND_VOLUME;
}

export function saveSoundVolume(volume: number): void {
  try {
    const clamped = Math.max(0, Math.min(1, volume));
    window.localStorage.setItem(SOUND_VOLUME_STORAGE_KEY, String(clamped));
  } catch {
    // ignore storage access errors
  }
}

export function loadInputMode(): BoardInputMode {
  try {
    const stored = window.localStorage.getItem(INPUT_MODE_STORAGE_KEY);
    if (stored === 'flag' || stored === 'reveal') return stored;
  } catch {
    // ignore storage access errors
  }
  return 'reveal';
}

export function saveInputMode(mode: BoardInputMode): void {
  try {
    window.localStorage.setItem(INPUT_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage access errors
  }
}

export function loadAnimationsEnabled(): boolean {
  try {
    const stored = window.localStorage.getItem(ANIM_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
  }
  return true;
}

export function saveAnimationsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(ANIM_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage access errors
  }
}

export function loadLeftClickChord(): boolean {
  try {
    const stored = window.localStorage.getItem(LEFT_CHORD_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  return true;
}

export function saveLeftClickChord(enabled: boolean): void {
  try {
    window.localStorage.setItem(LEFT_CHORD_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage access errors
  }
}

export function isNumberColorMode(value: unknown): value is NumberColorMode {
  return value === 'colored' || value === 'monochrome';
}

export function loadNumberColorMode(): NumberColorMode {
  try {
    const stored = window.localStorage.getItem(NUMBER_COLOR_MODE_STORAGE_KEY);
    if (isNumberColorMode(stored)) return stored;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_NUMBER_COLOR_MODE;
}

export function saveNumberColorMode(mode: NumberColorMode): void {
  try {
    window.localStorage.setItem(NUMBER_COLOR_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage access errors
  }
}

export function loadTouchHoverHighlight(): boolean {
  try {
    const stored = window.localStorage.getItem(TOUCH_HOVER_HIGHLIGHT_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_TOUCH_HOVER_HIGHLIGHT;
}

export function saveTouchHoverHighlight(enabled: boolean): void {
  try {
    window.localStorage.setItem(TOUCH_HOVER_HIGHLIGHT_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage access errors
  }
}

export function isMatchProgressDisplay(value: unknown): value is MatchProgressDisplay {
  return value === 'both' || value === 'opponent' || value === 'self';
}

export function loadMatchProgressDisplay(): MatchProgressDisplay {
  try {
    const stored = window.localStorage.getItem(MATCH_PROGRESS_DISPLAY_STORAGE_KEY);
    if (isMatchProgressDisplay(stored)) return stored;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_MATCH_PROGRESS_DISPLAY;
}

export function saveMatchProgressDisplay(mode: MatchProgressDisplay): void {
  try {
    window.localStorage.setItem(MATCH_PROGRESS_DISPLAY_STORAGE_KEY, mode);
  } catch {
    // ignore storage access errors
  }
}

export function loadDangerAlertEnabled(): boolean {
  try {
    const stored = window.localStorage.getItem(DANGER_ALERT_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_DANGER_ALERT_ENABLED;
}

export function saveDangerAlertEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(DANGER_ALERT_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage access errors
  }
}

export function normalizeSoloCurve(
  raw: Partial<SoloAnimationCurveConfig> | null | undefined,
  defaults: SoloAnimationCurveConfig,
): SoloAnimationCurveConfig {
  const rawAgg = typeof raw?.aggressiveness === 'number' ? raw.aggressiveness : defaults.aggressiveness;
  const rawPeak = typeof raw?.peakPositionPct === 'number' ? raw.peakPositionPct : defaults.peakPositionPct;
  const rawDur = typeof raw?.durationMs === 'number' ? raw.durationMs : defaults.durationMs;
  const agg = Number.isFinite(rawAgg)
    ? Math.max(
        SOLO_WIN_CURVE_MIN_AGGRESSIVENESS,
        Math.min(SOLO_WIN_CURVE_MAX_AGGRESSIVENESS, Math.round(rawAgg * 10) / 10),
      )
    : defaults.aggressiveness;
  const peak = Number.isFinite(rawPeak)
    ? Math.max(
        SOLO_WIN_CURVE_MIN_PEAK_PCT,
        Math.min(SOLO_WIN_CURVE_MAX_PEAK_PCT, Math.round(rawPeak)),
      )
    : defaults.peakPositionPct;
  const durationMs = Number.isFinite(rawDur)
    ? Math.max(
        SOLO_CURVE_MIN_DURATION_MS,
        Math.min(SOLO_CURVE_MAX_DURATION_MS, Math.round(rawDur / 10) * 10),
      )
    : defaults.durationMs;
  return { aggressiveness: agg, peakPositionPct: peak, durationMs };
}

export function normalizeSoloWinCurve(
  raw: Partial<SoloAnimationCurveConfig> | null | undefined,
): SoloAnimationCurveConfig {
  return normalizeSoloCurve(raw, DEFAULT_SOLO_WIN_CURVE);
}

export function normalizeSoloOpeningCurve(
  raw: Partial<SoloAnimationCurveConfig> | null | undefined,
): SoloAnimationCurveConfig {
  return normalizeSoloCurve(raw, DEFAULT_SOLO_OPENING_CURVE);
}

export function loadDebugMode(): boolean {
  try {
    const stored = window.localStorage.getItem(DEBUG_MODE_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  return DEFAULT_DEBUG_MODE;
}

export function saveDebugMode(enabled: boolean): void {
  try {
    window.localStorage.setItem(DEBUG_MODE_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage access errors
  }
}

export function loadSoloWinCurve(): SoloAnimationCurveConfig {
  try {
    const raw = window.localStorage.getItem(SOLO_WIN_CURVE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SoloAnimationCurveConfig>;
      return normalizeSoloWinCurve(parsed);
    }
  } catch {
    // ignore storage/parse errors
  }
  return DEFAULT_SOLO_WIN_CURVE;
}

export function saveSoloWinCurve(curve: SoloAnimationCurveConfig): void {
  const normalized = normalizeSoloWinCurve(curve);
  try {
    window.localStorage.setItem(SOLO_WIN_CURVE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage access errors
  }
}

export function loadSoloOpeningCurve(): SoloAnimationCurveConfig {
  try {
    const raw = window.localStorage.getItem(SOLO_OPENING_CURVE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SoloAnimationCurveConfig>;
      return normalizeSoloOpeningCurve(parsed);
    }
  } catch {
    // ignore storage/parse errors
  }
  return DEFAULT_SOLO_OPENING_CURVE;
}

export function saveSoloOpeningCurve(curve: SoloAnimationCurveConfig): void {
  const normalized = normalizeSoloOpeningCurve(curve);
  try {
    window.localStorage.setItem(SOLO_OPENING_CURVE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage access errors
  }
}

const VALID_MATCH_PROGRESS_DISPLAYS = new Set<MatchProgressDisplay>([
  'both',
  'opponent',
  'self',
]);
const VALID_GAME_MODES = new Set<GameMode>(['no_guess', 'classic']);
const VALID_SOLO_PRESETS = new Set<SoloPresetId>(['beginner', 'intermediate', 'expert', 'custom']);
const MAX_STORED_CUSTOM_MINES = CUSTOM_BOARD_LIMITS.maxWidth * CUSTOM_BOARD_LIMITS.maxHeight;

export function loadLobbyMode(): GameMode {
  try {
    const stored = window.localStorage.getItem(LOBBY_MODE_STORAGE_KEY);
    if (stored && VALID_GAME_MODES.has(stored as GameMode)) return stored as GameMode;
  } catch {
    // ignore storage access errors
  }
  return 'no_guess';
}

export function saveLobbyMode(mode: GameMode): void {
  try {
    window.localStorage.setItem(LOBBY_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage access errors
  }
}

export function loadLobbyRanked(): boolean | null {
  try {
    const stored = window.localStorage.getItem(LOBBY_RANKED_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // ignore storage access errors
  }
  return null;
}

export function saveLobbyRanked(ranked: boolean | null): void {
  try {
    if (ranked === null) {
      window.localStorage.removeItem(LOBBY_RANKED_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LOBBY_RANKED_STORAGE_KEY, ranked ? '1' : '0');
    }
  } catch {
    // ignore storage access errors
  }
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  const int = Math.round(val);
  return Math.max(min, Math.min(max, int));
}

export function loadSoloSelectionPrefs(): SoloSelectionPrefs {
  try {
    const raw = window.localStorage.getItem(SOLO_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_SOLO_SELECTION_PREFS;
    const parsed = JSON.parse(raw) as Partial<SoloSelectionPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_SOLO_SELECTION_PREFS;
    return {
      mode:
        typeof parsed.mode === 'string' && VALID_GAME_MODES.has(parsed.mode as GameMode)
          ? (parsed.mode as GameMode)
          : DEFAULT_SOLO_SELECTION_PREFS.mode,
      preset:
        typeof parsed.preset === 'string' && VALID_SOLO_PRESETS.has(parsed.preset as SoloPresetId)
          ? (parsed.preset as SoloPresetId)
          : DEFAULT_SOLO_SELECTION_PREFS.preset,
      customWidth: clampInt(
        parsed.customWidth,
        CUSTOM_BOARD_LIMITS.minWidth,
        CUSTOM_BOARD_LIMITS.maxWidth,
        DEFAULT_SOLO_SELECTION_PREFS.customWidth,
      ),
      customHeight: clampInt(
        parsed.customHeight,
        CUSTOM_BOARD_LIMITS.minHeight,
        CUSTOM_BOARD_LIMITS.maxHeight,
        DEFAULT_SOLO_SELECTION_PREFS.customHeight,
      ),
      customMines: clampInt(
        parsed.customMines,
        CUSTOM_BOARD_LIMITS.minMines,
        MAX_STORED_CUSTOM_MINES,
        DEFAULT_SOLO_SELECTION_PREFS.customMines,
      ),
    };
  } catch {
    return DEFAULT_SOLO_SELECTION_PREFS;
  }
}

export function saveSoloSelectionPrefs(prefs: Partial<SoloSelectionPrefs>): void {
  try {
    const cur = loadSoloSelectionPrefs();
    const next: SoloSelectionPrefs = {
      mode:
        typeof prefs.mode === 'string' && VALID_GAME_MODES.has(prefs.mode)
          ? prefs.mode
          : cur.mode,
      preset:
        typeof prefs.preset === 'string' && VALID_SOLO_PRESETS.has(prefs.preset)
          ? prefs.preset
          : cur.preset,
      customWidth: clampInt(
        prefs.customWidth,
        CUSTOM_BOARD_LIMITS.minWidth,
        CUSTOM_BOARD_LIMITS.maxWidth,
        cur.customWidth,
      ),
      customHeight: clampInt(
        prefs.customHeight,
        CUSTOM_BOARD_LIMITS.minHeight,
        CUSTOM_BOARD_LIMITS.maxHeight,
        cur.customHeight,
      ),
      customMines: clampInt(
        prefs.customMines,
        CUSTOM_BOARD_LIMITS.minMines,
        MAX_STORED_CUSTOM_MINES,
        cur.customMines,
      ),
    };
    window.localStorage.setItem(SOLO_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage access errors
  }
}

function normalizePendingSettingsPatch(raw: unknown): Partial<UserSettings> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const src = raw as Record<string, unknown>;
  const out: { -readonly [K in keyof UserSettings]?: UserSettings[K] } = {};
  if (typeof src.soundPreset === 'string' && isSoundPresetId(src.soundPreset)) {
    out.soundPreset = src.soundPreset;
  }
  if (typeof src.enableAnimations === 'boolean') {
    out.enableAnimations = src.enableAnimations;
  }
  if (typeof src.leftClickChord === 'boolean') {
    out.leftClickChord = src.leftClickChord;
  }
  if (
    typeof src.matchProgressDisplay === 'string' &&
    VALID_MATCH_PROGRESS_DISPLAYS.has(src.matchProgressDisplay as MatchProgressDisplay)
  ) {
    out.matchProgressDisplay = src.matchProgressDisplay as MatchProgressDisplay;
  }
  if (typeof src.dangerAlertEnabled === 'boolean') {
    out.dangerAlertEnabled = src.dangerAlertEnabled;
  }
  if (typeof src.dailyDefaultPublic === 'boolean') {
    out.dailyDefaultPublic = src.dailyDefaultPublic;
  }
  if (typeof src.lastLobbyMode === 'string' && VALID_GAME_MODES.has(src.lastLobbyMode as GameMode)) {
    out.lastLobbyMode = src.lastLobbyMode as GameMode;
  }
  if (typeof src.lastLobbyRanked === 'boolean' || src.lastLobbyRanked === null) {
    out.lastLobbyRanked = src.lastLobbyRanked;
  }
  if (typeof src.lastSoloMode === 'string' && VALID_GAME_MODES.has(src.lastSoloMode as GameMode)) {
    out.lastSoloMode = src.lastSoloMode as GameMode;
  }
  if (
    typeof src.lastSoloPreset === 'string' &&
    VALID_SOLO_PRESETS.has(src.lastSoloPreset as SoloPresetId)
  ) {
    out.lastSoloPreset = src.lastSoloPreset as SoloPresetId;
  }
  if (
    typeof src.lastSoloCustomWidth === 'number' &&
    Number.isInteger(src.lastSoloCustomWidth) &&
    src.lastSoloCustomWidth >= CUSTOM_BOARD_LIMITS.minWidth &&
    src.lastSoloCustomWidth <= CUSTOM_BOARD_LIMITS.maxWidth
  ) {
    out.lastSoloCustomWidth = src.lastSoloCustomWidth;
  }
  if (
    typeof src.lastSoloCustomHeight === 'number' &&
    Number.isInteger(src.lastSoloCustomHeight) &&
    src.lastSoloCustomHeight >= CUSTOM_BOARD_LIMITS.minHeight &&
    src.lastSoloCustomHeight <= CUSTOM_BOARD_LIMITS.maxHeight
  ) {
    out.lastSoloCustomHeight = src.lastSoloCustomHeight;
  }
  if (
    typeof src.lastSoloCustomMines === 'number' &&
    Number.isInteger(src.lastSoloCustomMines) &&
    src.lastSoloCustomMines >= CUSTOM_BOARD_LIMITS.minMines &&
    src.lastSoloCustomMines <= MAX_STORED_CUSTOM_MINES
  ) {
    out.lastSoloCustomMines = src.lastSoloCustomMines;
  }
  return out;
}

export function loadPendingSettingsSync(): Partial<UserSettings> {
  try {
    const raw = window.localStorage.getItem(PENDING_SETTINGS_SYNC_KEY);
    if (!raw) return {};
    return normalizePendingSettingsPatch(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function savePendingSettingsSync(patch: Partial<UserSettings>): void {
  const normalized = normalizePendingSettingsPatch(patch);
  try {
    if (Object.keys(normalized).length === 0) {
      window.localStorage.removeItem(PENDING_SETTINGS_SYNC_KEY);
    } else {
      window.localStorage.setItem(PENDING_SETTINGS_SYNC_KEY, JSON.stringify(normalized));
    }
  } catch {
    // ignore storage access errors
  }
}

export function clearPendingSettingsSync(): void {
  try {
    window.localStorage.removeItem(PENDING_SETTINGS_SYNC_KEY);
  } catch {
    // ignore storage access errors
  }
}

export function normalizeMatchWipeSpeed(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_MATCH_WIPE_SPEED;
  const clamped = Math.max(MATCH_WIPE_MIN_SPEED, Math.min(MATCH_WIPE_MAX_SPEED, raw));
  return Math.round(clamped * 100) / 100;
}

export function loadMatchWipeSpeed(): number {
  try {
    const raw = window.localStorage.getItem(MATCH_WIPE_SPEED_STORAGE_KEY);
    if (raw === null) return DEFAULT_MATCH_WIPE_SPEED;
    return normalizeMatchWipeSpeed(Number(raw));
  } catch {
    return DEFAULT_MATCH_WIPE_SPEED;
  }
}

export function saveMatchWipeSpeed(speed: number): void {
  try {
    window.localStorage.setItem(
      MATCH_WIPE_SPEED_STORAGE_KEY,
      String(normalizeMatchWipeSpeed(speed)),
    );
  } catch {
    // ignore storage access errors
  }
}
