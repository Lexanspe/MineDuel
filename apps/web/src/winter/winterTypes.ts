export const WINTER_THEME_STORAGE_KEY = 'ms_comp_winter_lab_v1';

export interface WinterCatalogOption<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export type WinterCategory =
  | 'arctic'
  | 'aurora'
  | 'cozy'
  | 'crystalline'
  | 'minimal'
  | 'experimental';

export type WinterSurfaceStyle =
  | 'matte'
  | 'frosted_glass'
  | 'obsidian_ice'
  | 'cozy_wood'
  | 'crisp_esports'
  | 'blueprint'
  | 'glacial_sheen'
  | 'parchment_snow'
  | 'terminal';

export type WinterBoardPatternId =
  | 'frosted_matte'
  | 'diagonal_ice_sheen'
  | 'crystalline_noise'
  | 'etched_slate'
  | 'icy_checkerboard'
  | 'snow_dusted_bevel'
  | 'aurora_border_pulse'
  | 'frozen_cracks'
  | 'micro_sparkle_hover'
  | 'glassmorphic_grid'
  | 'honeycomb_frost'
  | 'blueprint_grid'
  | 'crisp_flat_ice';

export type WinterSnowEffectId =
  | 'none'
  | 'gentle_flurries'
  | 'diagonal_blizzard'
  | 'wind_gusts'
  | 'bokeh_flakes'
  | 'rising_frost_motes'
  | 'crystalline_stars'
  | 'edge_frost_only'
  | 'drifting_mist'
  | 'cursor_wind_push'
  | 'card_snow_caps'
  | 'diamond_dust';

export type WinterRevealAnimId =
  | 'ice_shatter'
  | 'snow_puff'
  | 'frost_melt'
  | 'crystalline_pop'
  | 'aurora_flash'
  | 'clean_snap';

export type WinterFlagAnimId =
  | 'frost_stake'
  | 'icicle_drop'
  | 'chime_pop'
  | 'snow_stamp'
  | 'minimal_snap';

export type WinterWinAnimId =
  | 'aurora_sweep'
  | 'sparkling_snowburst'
  | 'icy_thaw_wave'
  | 'crystalline_ripple'
  | 'crisp_frost_frame';

export type WinterFailAnimId =
  | 'ice_crack_spread'
  | 'frost_vignette_flash'
  | 'avalanche_shake'
  | 'shatter_freeze'
  | 'muted_freeze';

export type WinterSfxPackId =
  | 'off'
  | 'snow_crunch'
  | 'glass_icicles'
  | 'glacier_thud'
  | 'music_box_frost'
  | 'wind_chimes'
  | 'hearth_wood'
  | 'clean_ice_click'
  | 'frozen_arcade';

export type WinterAccentOverlayId =
  | 'none'
  | 'icy_vignette'
  | 'corner_frost_crystals'
  | 'aurora_backdrop'
  | 'warm_hearth_glow'
  | 'shimmer_header_line'
  | 'card_snow_caps'
  | 'floating_light_dust'
  | 'icicle_borders';

export const WINTER_CATEGORIES: readonly WinterCatalogOption<WinterCategory>[] = Object.freeze([
  Object.freeze({ id: 'arctic', label: 'Arctic & Glacial', shortLabel: 'Arctic', description: 'Cold, sharp, high-contrast polar surfaces.' }),
  Object.freeze({ id: 'aurora', label: 'Aurora & Cosmic', shortLabel: 'Aurora', description: 'Atmospheric sky glows and starlit night snowfields.' }),
  Object.freeze({ id: 'cozy', label: 'Cozy & Hearth', shortLabel: 'Cozy', description: 'Warm firelight, wood, and brass against winter frost.' }),
  Object.freeze({ id: 'crystalline', label: 'Crystalline & Fantasy', shortLabel: 'Crystalline', description: 'Jewel tones, glass prisms, and diamond dust.' }),
  Object.freeze({ id: 'minimal', label: 'Minimal Esports', shortLabel: 'Minimal', description: 'Clean, fast, distraction-free competitive layouts.' }),
  Object.freeze({ id: 'experimental', label: 'Wild & Experimental', shortLabel: 'Experimental', description: 'Bold physics, blueprints, retro print, and playful moods.' }),
]);

export const WINTER_SURFACE_STYLES: readonly WinterCatalogOption<WinterSurfaceStyle>[] = Object.freeze([
  Object.freeze({ id: 'matte', label: 'Matte Frost', shortLabel: 'Matte', description: 'Flat velvety winter cards with crisp hairline edges.' }),
  Object.freeze({ id: 'frosted_glass', label: 'Frosted Glass', shortLabel: 'Glass', description: 'Translucent blurred glass panes with cool rim sheen.' }),
  Object.freeze({ id: 'obsidian_ice', label: 'Obsidian Ice', shortLabel: 'Obsidian', description: 'Dark mirror-smooth slabs with sharp specular edges.' }),
  Object.freeze({ id: 'cozy_wood', label: 'Cozy Hearth Wood', shortLabel: 'Wood', description: 'Warm recessed panels with subtle amber bevel tone.' }),
  Object.freeze({ id: 'crisp_esports', label: 'Crisp Esports', shortLabel: 'Esports', description: 'High-contrast flat tournament panels, zero clutter.' }),
  Object.freeze({ id: 'blueprint', label: 'Blueprint Grid', shortLabel: 'Blueprint', description: 'Drafting-paper grid overlays with sharp CAD borders.' }),
  Object.freeze({ id: 'glacial_sheen', label: 'Glacial Sheen', shortLabel: 'Sheen', description: 'Cool brushed ice surface with soft diagonal highlight.' }),
  Object.freeze({ id: 'parchment_snow', label: 'Parchment Snow', shortLabel: 'Parchment', description: 'Bright snowy matte cards with ink-crisp framing.' }),
  Object.freeze({ id: 'terminal', label: 'Frosty Terminal', shortLabel: 'Terminal', description: 'Crisp scanline-tinted frosted phosphor console.' }),
]);

export const WINTER_BOARD_PATTERNS: readonly WinterCatalogOption<WinterBoardPatternId>[] = Object.freeze([
  Object.freeze({ id: 'frosted_matte', label: 'Frosted Matte', shortLabel: 'Matte', description: 'Calm frost-washed tiles with clean borders.' }),
  Object.freeze({ id: 'diagonal_ice_sheen', label: 'Diagonal Ice Sheen', shortLabel: 'Ice Sheen', description: 'Crisp 45° glossy glacier highlight streaks.' }),
  Object.freeze({ id: 'crystalline_noise', label: 'Crystalline Noise', shortLabel: 'Grain', description: 'Delicate deterministic ice-grain micro speckle.' }),
  Object.freeze({ id: 'etched_slate', label: 'Etched Slate', shortLabel: 'Slate', description: 'Carved horizontal stone-and-frost hatch lines.' }),
  Object.freeze({ id: 'icy_checkerboard', label: 'Icy Checkerboard', shortLabel: 'Checker', description: 'Subtle alternating frost tint across grid squares.' }),
  Object.freeze({ id: 'snow_dusted_bevel', label: 'Snow-Dusted Bevel', shortLabel: 'Snow Cap', description: 'Soft snow lip resting along unrevealed top edges.' }),
  Object.freeze({ id: 'aurora_border_pulse', label: 'Aurora Border Pulse', shortLabel: 'Aurora Rim', description: 'Gentle breathing prism tint along board borders.' }),
  Object.freeze({ id: 'frozen_cracks', label: 'Frozen Cracks', shortLabel: 'Cracks', description: 'Hairline stress fractures etched into ice tiles.' }),
  Object.freeze({ id: 'micro_sparkle_hover', label: 'Micro-Sparkle Hover', shortLabel: 'Sparkle', description: 'Twinkling diamond glint on hovered tiles and peaks.' }),
  Object.freeze({ id: 'glassmorphic_grid', label: 'Glassmorphic Grid', shortLabel: 'Glass', description: 'Recessed frosted bevel tiles with bright inner lips.' }),
  Object.freeze({ id: 'honeycomb_frost', label: 'Honeycomb Frost', shortLabel: 'Hex Frost', description: 'Subtle hexagonal ice crystal lattice pattern.' }),
  Object.freeze({ id: 'blueprint_grid', label: 'Blueprint Grid', shortLabel: 'Blueprint', description: 'Technical crosshair ticks and drafting corner marks.' }),
  Object.freeze({ id: 'crisp_flat_ice', label: 'Crisp Flat Ice', shortLabel: 'Flat Ice', description: 'Pure minimal flat contrast with ultra-clean grid.' }),
]);

export const WINTER_SNOW_EFFECTS: readonly WinterCatalogOption<WinterSnowEffectId>[] = Object.freeze([
  Object.freeze({ id: 'none', label: 'None', shortLabel: 'Off', description: 'No ambient canvas particles.' }),
  Object.freeze({ id: 'gentle_flurries', label: 'Gentle Flurries', shortLabel: 'Flurries', description: 'Soft swaying flakes falling across layered depth.' }),
  Object.freeze({ id: 'diagonal_blizzard', label: 'Diagonal Blizzard', shortLabel: 'Blizzard', description: 'Fast wind-driven streaks across the viewport.' }),
  Object.freeze({ id: 'wind_gusts', label: 'Heavy Wind Gusts', shortLabel: 'Gusts', description: 'Surging gusts that periodically accelerate drift.' }),
  Object.freeze({ id: 'bokeh_flakes', label: 'Bokeh Flakes', shortLabel: 'Bokeh', description: 'Soft large out-of-focus foreground snow orbs.' }),
  Object.freeze({ id: 'rising_frost_motes', label: 'Rising Frost Motes', shortLabel: 'Motes', description: 'Weightless luminous specks drifting upward.' }),
  Object.freeze({ id: 'crystalline_stars', label: 'Crystalline Star Flakes', shortLabel: 'Stars', description: 'Rotating six-point geometric snowflake crystals.' }),
  Object.freeze({ id: 'edge_frost_only', label: 'Edge Frost Only', shortLabel: 'Edge Frost', description: 'Flakes restricted to outer screen margins.' }),
  Object.freeze({ id: 'drifting_mist', label: 'Drifting Mist', shortLabel: 'Mist', description: 'Slow translucent arctic fog wisps near the base.' }),
  Object.freeze({ id: 'cursor_wind_push', label: 'Cursor Wind Push', shortLabel: 'Wind Push', description: 'Snow parts and swirls dynamically away from your pointer.' }),
  Object.freeze({ id: 'card_snow_caps', label: 'Top-Edge Snow Drift', shortLabel: 'Snow Drift', description: 'Calm flurries paired with visible settling drift caps.' }),
  Object.freeze({ id: 'diamond_dust', label: 'Diamond Dust', shortLabel: 'Diamond', description: 'Tiny shimmering subzero crystals twinkling in mid-air.' }),
]);

export const WINTER_REVEAL_ANIMS: readonly WinterCatalogOption<WinterRevealAnimId>[] = Object.freeze([
  Object.freeze({ id: 'ice_shatter', label: 'Ice Shatter Burst', shortLabel: 'Shatter', description: 'Sharp triangular ice shards bursting from revealed tiles.' }),
  Object.freeze({ id: 'snow_puff', label: 'Snow Brush / Puff', shortLabel: 'Snow Puff', description: 'Soft powdery snow puffs dispersing outward.' }),
  Object.freeze({ id: 'frost_melt', label: 'Quick Frost Melt', shortLabel: 'Melt', description: 'Translucent icy wash fading smoothly away.' }),
  Object.freeze({ id: 'crystalline_pop', label: 'Crystalline Pop', shortLabel: 'Crystal Pop', description: 'Expanding diamond glint ring on every reveal.' }),
  Object.freeze({ id: 'aurora_flash', label: 'Aurora Flash', shortLabel: 'Aurora', description: 'Subtle iridescent color pulse sweeping revealed tiles.' }),
  Object.freeze({ id: 'clean_snap', label: 'Clean Crisp Snap', shortLabel: 'Snap', description: 'Ultra-minimal geometric frame flash.' }),
]);

export const WINTER_FLAG_ANIMS: readonly WinterCatalogOption<WinterFlagAnimId>[] = Object.freeze([
  Object.freeze({ id: 'frost_stake', label: 'Frost Stake Plant', shortLabel: 'Stake', description: 'Small powder spray from a crisp vertical stake plant.' }),
  Object.freeze({ id: 'icicle_drop', label: 'Icicle Drop', shortLabel: 'Icicle', description: 'Vertical frost streak locking down onto the flagged tile.' }),
  Object.freeze({ id: 'chime_pop', label: 'Crystalline Chime Pop', shortLabel: 'Chime', description: 'Delicate glowing halo and twin sparkle flecks.' }),
  Object.freeze({ id: 'snow_stamp', label: 'Snow Stamp', shortLabel: 'Stamp', description: 'Quick square frost imprint expanding outward.' }),
  Object.freeze({ id: 'minimal_snap', label: 'Minimal Snap', shortLabel: 'Minimal', description: 'Tiny restrained border pulse on flag.' }),
]);

export const WINTER_WIN_ANIMS: readonly WinterCatalogOption<WinterWinAnimId>[] = Object.freeze([
  Object.freeze({ id: 'aurora_sweep', label: 'Aurora Sweep', shortLabel: 'Aurora', description: 'Sweeping northern-lights ribbon gliding across the board.' }),
  Object.freeze({ id: 'sparkling_snowburst', label: 'Sparkling Snowburst', shortLabel: 'Snowburst', description: 'Celebratory burst of twinkling frost stars.' }),
  Object.freeze({ id: 'icy_thaw_wave', label: 'Icy Thaw Wave', shortLabel: 'Thaw Wave', description: 'Luminous diagonal melt wave washing over the grid.' }),
  Object.freeze({ id: 'crystalline_ripple', label: 'Crystalline Ripple', shortLabel: 'Ripple', description: 'Concentric diamond ripples radiating from center.' }),
  Object.freeze({ id: 'crisp_frost_frame', label: 'Crisp Frost Frame', shortLabel: 'Frost Frame', description: 'Clean double-lined tournament winter win glow.' }),
]);

export const WINTER_FAIL_ANIMS: readonly WinterCatalogOption<WinterFailAnimId>[] = Object.freeze([
  Object.freeze({ id: 'ice_crack_spread', label: 'Ice Crack Spread', shortLabel: 'Ice Crack', description: 'Jagged branching cracks radiating from the hit mine.' }),
  Object.freeze({ id: 'frost_vignette_flash', label: 'Frost Vignette Flash', shortLabel: 'Frost Flash', description: 'Brief icy edge freeze framing the board.' }),
  Object.freeze({ id: 'avalanche_shake', label: 'Avalanche Shake', shortLabel: 'Avalanche', description: 'Punchy damped rumble paired with powder burst.' }),
  Object.freeze({ id: 'shatter_freeze', label: 'Shatter Freeze', shortLabel: 'Shatter', description: 'Flying crystalline shards + cold shock ring.' }),
  Object.freeze({ id: 'muted_freeze', label: 'Muted Freeze', shortLabel: 'Muted', description: 'Subtle restrained frost tint for low-distraction play.' }),
]);

export const WINTER_SFX_PACKS: readonly WinterCatalogOption<WinterSfxPackId>[] = Object.freeze([
  Object.freeze({ id: 'off', label: 'Off (Use Default SFX)', shortLabel: 'Default SFX', description: 'Keep your existing MineDuel sound preset.' }),
  Object.freeze({ id: 'snow_crunch', label: 'Crisp Snow Crunch', shortLabel: 'Snow Crunch', description: 'Powdery high-mid snow footsteps and crisp pops.' }),
  Object.freeze({ id: 'glass_icicles', label: 'Glass & Icicles', shortLabel: 'Icicles', description: 'Delicate crystalline chimes and snappy ice pings.' }),
  Object.freeze({ id: 'glacier_thud', label: 'Deep Glacier Thud', shortLabel: 'Glacier', description: 'Resonant sub-ice thumps with hollow cavern tail.' }),
  Object.freeze({ id: 'music_box_frost', label: 'Music-Box Frost', shortLabel: 'Music Box', description: 'Plucked bell tines tuned to a bright winter chord.' }),
  Object.freeze({ id: 'wind_chimes', label: 'Soft Wind + Chimes', shortLabel: 'Wind Chimes', description: 'Airy filtered breeze bursts with shimmering bells.' }),
  Object.freeze({ id: 'hearth_wood', label: 'Hearth / Wood-Tap Cozy', shortLabel: 'Hearth Wood', description: 'Warm cedar taps and soft ember crackle hints.' }),
  Object.freeze({ id: 'clean_ice_click', label: 'Clean Ice Click', shortLabel: 'Ice Click', description: 'Ultra-crisp competitive esports click with icy snap.' }),
  Object.freeze({ id: 'frozen_arcade', label: 'Frozen Arcade', shortLabel: 'Arcade', description: 'Retro crystalline chip tones with frosty arpeggios.' }),
]);

export const WINTER_ACCENT_OVERLAYS: readonly WinterCatalogOption<WinterAccentOverlayId>[] = Object.freeze([
  Object.freeze({ id: 'none', label: 'None', shortLabel: 'None', description: 'Clean undecorated shell.' }),
  Object.freeze({ id: 'icy_vignette', label: 'Subtle Icy Vignette', shortLabel: 'Vignette', description: 'Cool translucent frost framing screen edges.' }),
  Object.freeze({ id: 'corner_frost_crystals', label: 'Corner Frost Crystals', shortLabel: 'Corners', description: 'Delicate geometric frost filigree in viewport corners.' }),
  Object.freeze({ id: 'aurora_backdrop', label: 'Aurora Sky Backdrop', shortLabel: 'Aurora Sky', description: 'Slow drifting northern-lights atmospheric wash.' }),
  Object.freeze({ id: 'warm_hearth_glow', label: 'Warm Hearth Glow', shortLabel: 'Hearth Glow', description: 'Cozy amber corner warmth against winter backdrop.' }),
  Object.freeze({ id: 'shimmer_header_line', label: 'Shimmering Header Line', shortLabel: 'Shimmer Bar', description: 'Thin animated icy highlight strip across top edge.' }),
  Object.freeze({ id: 'card_snow_caps', label: 'Card Snow Caps', shortLabel: 'Snow Caps', description: 'Scalloped SVG snow strips resting atop UI cards.' }),
  Object.freeze({ id: 'floating_light_dust', label: 'Floating Light Dust', shortLabel: 'Light Dust', description: 'Soft ambient glimmer pools drifting gently behind UI.' }),
  Object.freeze({ id: 'icicle_borders', label: 'Icicle Borders', shortLabel: 'Icicles', description: 'Crisp translucent icicle fringe along the viewport top.' }),
]);

export interface WinterIntensityConfig {
  readonly snowDensity: number; // 0..1.5
  readonly snowSpeed: number; // 0.25..2.0
  readonly glowStrength: number; // 0..1.5
  readonly sfxVolumeScale: number; // 0.2..1.5
  readonly animSnappiness: number; // 0.5..2.0
  readonly reducedMotion: boolean;
}

export const DEFAULT_WINTER_INTENSITY: WinterIntensityConfig = Object.freeze({
  snowDensity: 1.0,
  snowSpeed: 1.0,
  glowStrength: 1.0,
  sfxVolumeScale: 1.0,
  animSnappiness: 1.0,
  reducedMotion: false,
});

export function clampWinterIntensity(
  raw?: Partial<WinterIntensityConfig> | null,
): WinterIntensityConfig {
  const clampNum = (v: unknown, min: number, max: number, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  return {
    snowDensity: Math.round(clampNum(raw?.snowDensity, 0, 1.5, DEFAULT_WINTER_INTENSITY.snowDensity) * 100) / 100,
    snowSpeed: Math.round(clampNum(raw?.snowSpeed, 0.25, 2.0, DEFAULT_WINTER_INTENSITY.snowSpeed) * 100) / 100,
    glowStrength: Math.round(clampNum(raw?.glowStrength, 0, 1.5, DEFAULT_WINTER_INTENSITY.glowStrength) * 100) / 100,
    sfxVolumeScale: Math.round(clampNum(raw?.sfxVolumeScale, 0.2, 1.5, DEFAULT_WINTER_INTENSITY.sfxVolumeScale) * 100) / 100,
    animSnappiness: Math.round(clampNum(raw?.animSnappiness, 0.5, 2.0, DEFAULT_WINTER_INTENSITY.animSnappiness) * 100) / 100,
    reducedMotion: Boolean(raw?.reducedMotion ?? DEFAULT_WINTER_INTENSITY.reducedMotion),
  };
}

export interface WinterLayerOverrides {
  paletteId?: string;
  surfaceStyle?: WinterSurfaceStyle;
  boardPattern?: WinterBoardPatternId;
  snowEffect?: WinterSnowEffectId;
  revealAnim?: WinterRevealAnimId;
  flagAnim?: WinterFlagAnimId;
  winAnim?: WinterWinAnimId;
  failAnim?: WinterFailAnimId;
  hoverGlow?: boolean;
  sfxPack?: WinterSfxPackId;
  accentOverlay?: WinterAccentOverlayId;
}

export interface WinterPaletteDef {
  readonly id: string;
  readonly name: string;
  readonly isLight: boolean;
  readonly bg: string;
  readonly surface: string;
  readonly surfaceHover: string;
  readonly surfaceInset: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly text: string;
  readonly textMuted: string;
  readonly textDim: string;
  readonly accent: string;
  readonly accentHover: string;
  readonly accentActive: string;
  readonly accentFg: string;
  readonly accentSubtle: string;
  readonly danger: string;
  readonly info: string;
  readonly warn: string;
  readonly lossText: string;
  readonly glowColor: string;
  readonly secondaryGlow: string;
  readonly frostTint: string;
  readonly boardUnrevealed: string;
  readonly boardRevealed: string;
  readonly boardBg: string;
  readonly flagColor: string;
  readonly mineColor: string;
  readonly particlePrimary: string;
  readonly particleSecondary: string;
  readonly digitColors: Readonly<Record<number, string>>;
}

export interface WinterPreset {
  readonly id: string;
  readonly name: string;
  readonly category: WinterCategory;
  readonly vibe: string;
  readonly paletteId: string;
  readonly surfaceStyle: WinterSurfaceStyle;
  readonly boardPattern: WinterBoardPatternId;
  readonly snowEffect: WinterSnowEffectId;
  readonly revealAnim: WinterRevealAnimId;
  readonly flagAnim: WinterFlagAnimId;
  readonly winAnim: WinterWinAnimId;
  readonly failAnim: WinterFailAnimId;
  readonly hoverGlow: boolean;
  readonly sfxPack: WinterSfxPackId;
  readonly accentOverlay: WinterAccentOverlayId;
  readonly defaultIntensity?: Partial<WinterIntensityConfig>;
}

export interface WinterThemeState {
  readonly enabled: boolean;
  readonly presetId: string;
  readonly overrides: WinterLayerOverrides;
  readonly intensity: WinterIntensityConfig;
  readonly favorites: readonly string[];
}

export interface ResolvedWinterTheme {
  readonly enabled: boolean;
  readonly preset: WinterPreset;
  readonly palette: WinterPaletteDef;
  readonly surfaceStyle: WinterSurfaceStyle;
  readonly boardPattern: WinterBoardPatternId;
  readonly snowEffect: WinterSnowEffectId;
  readonly revealAnim: WinterRevealAnimId;
  readonly flagAnim: WinterFlagAnimId;
  readonly winAnim: WinterWinAnimId;
  readonly failAnim: WinterFailAnimId;
  readonly hoverGlow: boolean;
  readonly sfxPack: WinterSfxPackId;
  readonly accentOverlay: WinterAccentOverlayId;
  readonly hasOverrides: boolean;
  readonly intensity: WinterIntensityConfig;
}
