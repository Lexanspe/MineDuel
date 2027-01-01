import {
  addCustomColorPreset,
  DEFAULT_BOARD_COLORS,
  DEFAULT_SITE_COLOR_PRESET,
  getDefaultBoardColors,
  isBuiltInSiteColorPresetId,
  loadBoardColors,
  loadColorsSynced,
  loadCustomColorPresets,
  loadSiteColorPreset,
  loadUiTheme,
  matchBoardColorPreset,
  normalizeHexColor,
  resolveColorPresetPair,
  saveBoardColorPreset,
  saveBoardColors,
  saveSiteColorPreset,
  WINTER_THEME_ROLLOUT_V1_STORAGE_KEY,
  type CustomColorPreset,
  type CustomColorPresetSlot,
  type UiTheme,
} from '../settings/preferences';
import { getWinterPalette } from './winterPalettes';
import { getWinterPreset, WINTER_PRESET_MAP, WINTER_PRESETS } from './winterPresets';
import {
  clampWinterIntensity,
  DEFAULT_WINTER_INTENSITY,
  WINTER_THEME_STORAGE_KEY,
  type WinterIntensityConfig,
} from './winterTypes';

export interface WinterMigrationResult {
  readonly migrated: boolean;
  readonly savedCustomPresets: readonly CustomColorPreset[];
}

function hasMatchingPairInSlot(
  presets: readonly CustomColorPreset[],
  slot: CustomColorPresetSlot,
  unrevealed: string,
  revealed: string,
): boolean {
  return presets.some(
    (p) => p.slot === slot && p.unrevealed === unrevealed && p.revealed === revealed,
  );
}

function isBuiltInOrStandardDefault(pair: {
  readonly unrevealed: string;
  readonly revealed: string;
}): boolean {
  if (matchBoardColorPreset(pair) !== null) return true;
  const classic = getDefaultBoardColors('classic');
  if (pair.unrevealed === classic.unrevealed && pair.revealed === classic.revealed) return true;
  const clean = getDefaultBoardColors('clean');
  return pair.unrevealed === clean.unrevealed && pair.revealed === clean.revealed;
}

/**
 * One-time rollout (`winterThemeRolloutV1`) that enables the default Winter Theme
 * and resets active color selections to Default (which follows the active Winter Theme),
 * while safely preserving any existing customized colors as custom presets.
 */
export function runWinterDefaultMigration(uiTheme: UiTheme = loadUiTheme()): WinterMigrationResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { migrated: false, savedCustomPresets: [] };
  }
  try {
    if (window.localStorage.getItem(WINTER_THEME_ROLLOUT_V1_STORAGE_KEY) === '1') {
      return { migrated: false, savedCustomPresets: [] };
    }
  } catch {
    return { migrated: false, savedCustomPresets: [] };
  }

  let wasWinterEnabled = false;
  let existingWinterPresetId: string | null = null;
  let favorites: string[] = [];
  let intensity: WinterIntensityConfig = { ...DEFAULT_WINTER_INTENSITY };

  try {
    const rawWinter = window.localStorage.getItem(WINTER_THEME_STORAGE_KEY);
    if (rawWinter) {
      const parsed = JSON.parse(rawWinter) as Record<string, unknown>;
      wasWinterEnabled = Boolean(parsed.enabled);
      if (typeof parsed.presetId === 'string' && WINTER_PRESET_MAP.has(parsed.presetId)) {
        existingWinterPresetId = parsed.presetId;
      }
      if (Array.isArray(parsed.favorites)) {
        favorites = Array.from(
          new Set(
            parsed.favorites.filter(
              (id): id is string => typeof id === 'string' && WINTER_PRESET_MAP.has(id),
            ),
          ),
        );
      }
      intensity = clampWinterIntensity(parsed.intensity as Partial<WinterIntensityConfig> | undefined);
    }
  } catch {
    // ignore storage access or malformed JSON errors
  }

  const fallbackDefaults =
    wasWinterEnabled && existingWinterPresetId
      ? (() => {
          const palette = getWinterPalette(getWinterPreset(existingWinterPresetId).paletteId);
          return {
            unrevealed: palette.boardUnrevealed,
            revealed: palette.boardRevealed,
          };
        })()
      : getDefaultBoardColors(uiTheme);

  const savedCustomPresets: CustomColorPreset[] = [];
  const colorsSynced = loadColorsSynced();
  const siteColorPreset = loadSiteColorPreset();
  const boardColors = loadBoardColors();
  const existingCustom = loadCustomColorPresets();

  const boardBuiltInId = matchBoardColorPreset(boardColors);
  const boardEff = {
    unrevealed: normalizeHexColor(boardColors.unrevealed) ?? fallbackDefaults.unrevealed,
    revealed: normalizeHexColor(boardColors.revealed) ?? fallbackDefaults.revealed,
  };
  const sitePair = resolveColorPresetPair(siteColorPreset, existingCustom);
  const siteEff = {
    unrevealed: sitePair?.unrevealed ?? fallbackDefaults.unrevealed,
    revealed: sitePair?.revealed ?? fallbackDefaults.revealed,
  };
  const siteIsBuiltIn = isBuiltInSiteColorPresetId(siteColorPreset);

  const maybeSavePreset = (
    slot: CustomColorPresetSlot,
    colors: { readonly unrevealed: string; readonly revealed: string },
  ): void => {
    if (
      hasMatchingPairInSlot(existingCustom, slot, colors.unrevealed, colors.revealed) ||
      hasMatchingPairInSlot(savedCustomPresets, slot, colors.unrevealed, colors.revealed)
    ) {
      return;
    }
    const created = addCustomColorPreset(slot, colors);
    if (created) {
      savedCustomPresets.push(created);
    }
  };

  if (colorsSynced) {
    if (boardBuiltInId === null && !isBuiltInOrStandardDefault(boardEff)) {
      maybeSavePreset('unified', boardEff);
    }
  } else {
    if (!siteIsBuiltIn && !isBuiltInOrStandardDefault(siteEff)) {
      maybeSavePreset('site', siteEff);
    }
    if (boardBuiltInId === null && !isBuiltInOrStandardDefault(boardEff)) {
      maybeSavePreset('board', boardEff);
    }
  }

  // Reset active color selection to Default while preserving synced vs. independent mode.
  saveSiteColorPreset(DEFAULT_SITE_COLOR_PRESET);
  saveBoardColorPreset('default');
  saveBoardColors(DEFAULT_BOARD_COLORS);

  // Enable the default Winter Theme preset if a kept Winter Theme is not already enabled.
  const nextPresetId =
    wasWinterEnabled && existingWinterPresetId ? existingWinterPresetId : WINTER_PRESETS[0]!.id;
  try {
    window.localStorage.setItem(
      WINTER_THEME_STORAGE_KEY,
      JSON.stringify({
        enabled: true,
        presetId: nextPresetId,
        overrides: {},
        intensity,
        favorites,
      }),
    );
  } catch {
    // ignore storage access errors
  }

  try {
    window.localStorage.setItem(WINTER_THEME_ROLLOUT_V1_STORAGE_KEY, '1');
  } catch {
    // ignore storage access errors
  }

  return { migrated: true, savedCustomPresets };
}
