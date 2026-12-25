import { isSoundPresetId } from '../audio/presets';
import { DEFAULT_SOUND_PRESET, DEFAULT_SOUND_VOLUME } from '../audio/soundEngine';
import type { SoundPresetId } from '../audio/types';

const ANIM_STORAGE_KEY = 'ms_comp_anim';
const INPUT_MODE_STORAGE_KEY = 'ms_comp_input_mode';
const SOUND_PRESET_STORAGE_KEY = 'ms_comp_sound_preset';
const SOUND_VOLUME_STORAGE_KEY = 'ms_comp_sound_volume';
const LEFT_CHORD_STORAGE_KEY = 'ms_comp_left_chord';
const UI_THEME_STORAGE_KEY = 'ms_comp_ui_theme';
const BOARD_COLOR_UNREVEALED_STORAGE_KEY = 'ms_comp_board_color_unrevealed';
const BOARD_COLOR_REVEALED_STORAGE_KEY = 'ms_comp_board_color_revealed';
const NUMBER_COLOR_MODE_STORAGE_KEY = 'ms_comp_number_color_mode';
const TOUCH_HOVER_HIGHLIGHT_STORAGE_KEY = 'ms_comp_touch_hover_highlight';

export type BoardInputMode = 'reveal' | 'flag';
export type UiTheme = 'classic' | 'clean';
export type NumberColorMode = 'colored' | 'monochrome';

export interface BoardColors {
  readonly unrevealed: string | null;
  readonly revealed: string | null;
}

export const DEFAULT_UI_THEME: UiTheme = 'classic';
export const DEFAULT_NUMBER_COLOR_MODE: NumberColorMode = 'colored';
export const DEFAULT_TOUCH_HOVER_HIGHLIGHT = true;
export const DEFAULT_BOARD_COLORS: BoardColors = {
  unrevealed: null,
  revealed: null,
};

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
