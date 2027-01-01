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
  saveBoardColors,
  saveBoardColorPreset,
  saveColorsSynced,
  saveSiteColorPreset,
  WINTER_DEFAULT_MIGRATION_STORAGE_KEY,
  type CustomColorPreset,
  type CustomColorPresetSlot,
  type UiTheme,
} from '../settings/preferences';
import { WINTER_PRESET_MAP, WINTER_PRESETS } from './winterPresets';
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

/**
 * One-time migration that activates Winter Theme (including its palette) as the default
 * for all users while safely preserving any customized colors as saved custom presets.
 */
export function runWinterDefaultMigration(uiTheme: UiTheme = loadUiTheme()): WinterMigrationResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { migrated: false, savedCustomPresets: [] };
  }
  try {
    if (window.localStorage.getItem(WINTER_DEFAULT_MIGRATION_STORAGE_KEY) === '1') {
      return { migrated: false, savedCustomPresets: [] };
    }
  } catch {
    return { migrated: false, savedCustomPresets: [] };
  }

  const savedCustomPresets: CustomColorPreset[] = [];
  const colorsSynced = loadColorsSynced();
  const siteColorPreset = loadSiteColorPreset();
  const boardColors = loadBoardColors();
  const existingCustom = loadCustomColorPresets();
  const defaults = getDefaultBoardColors(uiTheme);

  const boardBuiltInId = matchBoardColorPreset(boardColors);
  const boardEff = {
    unrevealed: normalizeHexColor(boardColors.unrevealed) ?? defaults.unrevealed,
    revealed: normalizeHexColor(boardColors.revealed) ?? defaults.revealed,
  };
  const sitePair = resolveColorPresetPair(siteColorPreset, existingCustom);
  const siteEff = {
    unrevealed: sitePair?.unrevealed ?? defaults.unrevealed,
    revealed: sitePair?.revealed ?? defaults.revealed,
  };
  const siteIsBuiltIn = isBuiltInSiteColorPresetId(siteColorPreset);
  const areIdentical =
    colorsSynced ||
    (siteEff.unrevealed === boardEff.unrevealed && siteEff.revealed === boardEff.revealed);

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

  if (areIdentical) {
    if (boardBuiltInId === null || !siteIsBuiltIn) {
      maybeSavePreset('unified', boardEff);
    }
  } else {
    if (siteColorPreset !== 'default' && boardBuiltInId !== 'default') {
      maybeSavePreset('site', siteEff);
      maybeSavePreset('board', boardEff);
    } else if (siteColorPreset === 'default' && boardBuiltInId === null) {
      maybeSavePreset('board', boardEff);
    } else if (!siteIsBuiltIn && boardBuiltInId === 'default') {
      maybeSavePreset('site', siteEff);
    }
  }

  // Reset active color settings to Default so Winter Theme's colors take full effect.
  saveColorsSynced(true);
  saveSiteColorPreset(DEFAULT_SITE_COLOR_PRESET);
  saveBoardColorPreset('default');
  saveBoardColors(DEFAULT_BOARD_COLORS);

  // Enable Winter Theme by default while preserving any already-selected kept preset.
  try {
    const rawWinter = window.localStorage.getItem(WINTER_THEME_STORAGE_KEY);
    let presetId = WINTER_PRESETS[0]!.id;
    let favorites: string[] = [];
    let intensity: WinterIntensityConfig = { ...DEFAULT_WINTER_INTENSITY };

    if (rawWinter) {
      const parsed = JSON.parse(rawWinter) as Record<string, unknown>;
      if (typeof parsed.presetId === 'string' && WINTER_PRESET_MAP.has(parsed.presetId)) {
        presetId = parsed.presetId;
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

    window.localStorage.setItem(
      WINTER_THEME_STORAGE_KEY,
      JSON.stringify({
        enabled: true,
        presetId,
        overrides: {},
        intensity,
        favorites,
      }),
    );
  } catch {
    // ignore storage access errors
  }

  try {
    window.localStorage.setItem(WINTER_DEFAULT_MIGRATION_STORAGE_KEY, '1');
  } catch {
    // ignore storage access errors
  }

  return { migrated: true, savedCustomPresets };
}
