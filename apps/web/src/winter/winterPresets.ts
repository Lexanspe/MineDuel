import type { WinterCategory, WinterPreset } from './winterTypes';

export const WINTER_PRESETS: readonly WinterPreset[] = Object.freeze([
  // ── 1. Arctic & Glacial (4) ──────────────────────────────────────────────
  Object.freeze({
    id: 'deep_polar_night',
    name: 'Deep Polar Night',
    category: 'arctic',
    vibe: 'Crisp navy polar sky with slow layered snow and icy cyan pops.',
    paletteId: 'deep_polar_night',
    surfaceStyle: 'matte',
    boardPattern: 'diagonal_ice_sheen',
    snowEffect: 'gentle_flurries',
    revealAnim: 'ice_shatter',
    flagAnim: 'frost_stake',
    winAnim: 'aurora_sweep',
    failAnim: 'ice_crack_spread',
    hoverGlow: true,
    sfxPack: 'glass_icicles',
    accentOverlay: 'icy_vignette',
  }),
  Object.freeze({
    id: 'black_ice_mirror',
    name: 'Black Ice Mirror',
    category: 'arctic',
    vibe: 'Glossy obsidian pond ice veined with hairline stress fractures.',
    paletteId: 'black_ice_mirror',
    surfaceStyle: 'obsidian_ice',
    boardPattern: 'frozen_cracks',
    snowEffect: 'diamond_dust',
    revealAnim: 'ice_shatter',
    flagAnim: 'icicle_drop',
    winAnim: 'crystalline_ripple',
    failAnim: 'ice_crack_spread',
    hoverGlow: true,
    sfxPack: 'clean_ice_click',
    accentOverlay: 'icicle_borders',
  }),
  Object.freeze({
    id: 'frozen_fjord',
    name: 'Frozen Fjord',
    category: 'arctic',
    vibe: 'Calm northern sea-ice checkerboard with drifting coastal snow.',
    paletteId: 'frozen_fjord',
    surfaceStyle: 'glacial_sheen',
    boardPattern: 'icy_checkerboard',
    snowEffect: 'edge_frost_only',
    revealAnim: 'snow_puff',
    flagAnim: 'chime_pop',
    winAnim: 'icy_thaw_wave',
    failAnim: 'frost_vignette_flash',
    hoverGlow: true,
    sfxPack: 'wind_chimes',
    accentOverlay: 'icy_vignette',
  }),
  Object.freeze({
    id: 'alpine_whiteout',
    name: 'Alpine Whiteout',
    category: 'arctic',
    vibe: 'Bright sunlit snowpack with crisp dark-ink numbers and powder crunch.',
    paletteId: 'alpine_whiteout',
    surfaceStyle: 'parchment_snow',
    boardPattern: 'snow_dusted_bevel',
    snowEffect: 'gentle_flurries',
    revealAnim: 'snow_puff',
    flagAnim: 'frost_stake',
    winAnim: 'sparkling_snowburst',
    failAnim: 'frost_vignette_flash',
    hoverGlow: false,
    sfxPack: 'snow_crunch',
    accentOverlay: 'card_snow_caps',
  }),

  // ── 2. Aurora & Cosmic Winter (2) ────────────────────────────────────────
  Object.freeze({
    id: 'midnight_comet',
    name: 'Midnight Comet',
    category: 'aurora',
    vibe: 'Streaking ice-comet dust across dark cosmic ocean blues.',
    paletteId: 'midnight_comet',
    surfaceStyle: 'obsidian_ice',
    boardPattern: 'diagonal_ice_sheen',
    snowEffect: 'diagonal_blizzard',
    revealAnim: 'ice_shatter',
    flagAnim: 'frost_stake',
    winAnim: 'sparkling_snowburst',
    failAnim: 'ice_crack_spread',
    hoverGlow: true,
    sfxPack: 'glass_icicles',
    accentOverlay: 'shimmer_header_line',
    defaultIntensity: { snowSpeed: 1.25 },
  }),
  Object.freeze({
    id: 'starlit_snowfield',
    name: 'Starlit Snowfield',
    category: 'aurora',
    vibe: 'Deep midnight blue dusted with golden starlight glints.',
    paletteId: 'starlit_snowfield',
    surfaceStyle: 'matte',
    boardPattern: 'micro_sparkle_hover',
    snowEffect: 'diamond_dust',
    revealAnim: 'crystalline_pop',
    flagAnim: 'chime_pop',
    winAnim: 'sparkling_snowburst',
    failAnim: 'frost_vignette_flash',
    hoverGlow: true,
    sfxPack: 'music_box_frost',
    accentOverlay: 'floating_light_dust',
  }),

  // ── 3. Cozy & Hearth (2) ─────────────────────────────────────────────────
  Object.freeze({
    id: 'cedar_and_snow',
    name: 'Cedar & Snow',
    category: 'cozy',
    vibe: 'Muted evergreen cedar wood dusted with fresh matte powder.',
    paletteId: 'cedar_and_snow',
    surfaceStyle: 'matte',
    boardPattern: 'etched_slate',
    snowEffect: 'card_snow_caps',
    revealAnim: 'snow_puff',
    flagAnim: 'frost_stake',
    winAnim: 'icy_thaw_wave',
    failAnim: 'muted_freeze',
    hoverGlow: false,
    sfxPack: 'snow_crunch',
    accentOverlay: 'card_snow_caps',
  }),
  Object.freeze({
    id: 'lantern_alley',
    name: 'Lantern Alley',
    category: 'cozy',
    vibe: 'Evening cobblestone blues illuminated by golden street lanterns.',
    paletteId: 'lantern_alley',
    surfaceStyle: 'frosted_glass',
    boardPattern: 'snow_dusted_bevel',
    snowEffect: 'cursor_wind_push',
    revealAnim: 'crystalline_pop',
    flagAnim: 'chime_pop',
    winAnim: 'aurora_sweep',
    failAnim: 'frost_vignette_flash',
    hoverGlow: true,
    sfxPack: 'music_box_frost',
    accentOverlay: 'floating_light_dust',
  }),

  // ── 4. Wild / Playful / Experimental (2) ─────────────────────────────────
  Object.freeze({
    id: 'blizzard_rush',
    name: 'Blizzard Rush',
    category: 'experimental',
    vibe: 'Intense sideways whiteout gusts slamming across frost-whipped cards.',
    paletteId: 'blizzard_rush',
    surfaceStyle: 'glacial_sheen',
    boardPattern: 'diagonal_ice_sheen',
    snowEffect: 'diagonal_blizzard',
    revealAnim: 'snow_puff',
    flagAnim: 'frost_stake',
    winAnim: 'sparkling_snowburst',
    failAnim: 'avalanche_shake',
    hoverGlow: true,
    sfxPack: 'snow_crunch',
    accentOverlay: 'icy_vignette',
    defaultIntensity: { snowDensity: 1.45, snowSpeed: 1.75 },
  }),
  Object.freeze({
    id: 'evergreen_forest',
    name: 'Evergreen Forest',
    category: 'experimental',
    vibe: 'Snow-dusted pine needles accented with subtle brass ornaments.',
    paletteId: 'evergreen_forest',
    surfaceStyle: 'cozy_wood',
    boardPattern: 'honeycomb_frost',
    snowEffect: 'bokeh_flakes',
    revealAnim: 'snow_puff',
    flagAnim: 'frost_stake',
    winAnim: 'aurora_sweep',
    failAnim: 'muted_freeze',
    hoverGlow: true,
    sfxPack: 'hearth_wood',
    accentOverlay: 'card_snow_caps',
  }),
]);

export const WINTER_PRESET_MAP: ReadonlyMap<string, WinterPreset> = new Map(
  WINTER_PRESETS.map((p) => [p.id, p]),
);

export function getWinterPreset(id: string): WinterPreset {
  return WINTER_PRESET_MAP.get(id) ?? WINTER_PRESETS[0]!;
}

export function filterWinterPresets(
  presets: readonly WinterPreset[],
  opts: {
    readonly category: 'all' | 'favorites' | WinterCategory;
    readonly query?: string;
    readonly favorites?: readonly string[];
  },
): WinterPreset[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const favSet = opts.favorites ? new Set(opts.favorites) : null;
  return presets.filter((preset) => {
    if (opts.category === 'favorites') {
      if (!favSet?.has(preset.id)) return false;
    } else if (opts.category !== 'all' && preset.category !== opts.category) {
      return false;
    }
    if (!q) return true;
    const haystack = `${preset.name} ${preset.category} ${preset.vibe} ${preset.boardPattern} ${preset.snowEffect} ${preset.sfxPack} ${preset.surfaceStyle}`.toLowerCase();
    return haystack.includes(q);
  });
}
