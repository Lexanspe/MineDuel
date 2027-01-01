import {
  DARK_BG_DIGIT_COLORS,
  getContrastRatio,
  isLightColor,
  LIGHT_BG_DIGIT_COLORS,
  mixHex,
  parseHexColor,
} from '../canvas/boardColors';
import type { WinterPaletteDef } from './winterTypes';

interface PaletteSeed {
  readonly id: string;
  readonly name: string;
  readonly bg: string;
  readonly surface: string;
  readonly text: string;
  readonly accent: string;
  readonly boardUnrevealed: string;
  readonly boardRevealed: string;
  readonly glowColor?: string;
  readonly secondaryGlow?: string;
  readonly frostTint?: string;
  readonly flagColor?: string;
  readonly mineColor?: string;
  readonly particlePrimary?: string;
  readonly particleSecondary?: string;
  readonly danger?: string;
  readonly info?: string;
  readonly warn?: string;
  readonly digitOverrides?: Partial<Record<number, string>>;
}

function rgba(hex: string, alpha: number): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return `rgba(255, 255, 255, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function ensureTextContrast(candidate: string, bg: string, surface: string, minRatio: number, isLight: boolean): string {
  const ink = isLight ? '#0d1520' : '#f4f8fc';
  if (getContrastRatio(candidate, bg) >= minRatio && getContrastRatio(candidate, surface) >= minRatio) {
    return candidate;
  }
  let cur = candidate;
  for (let i = 1; i <= 8; i++) {
    cur = mixHex(candidate, ink, i * 0.125);
    if (getContrastRatio(cur, bg) >= minRatio && getContrastRatio(cur, surface) >= minRatio) {
      return cur;
    }
  }
  return ink;
}

function ensureDigitContrast(candidate: string, revealedBg: string, isLightRev: boolean): string {
  const minRatio = 3.6;
  if (getContrastRatio(candidate, revealedBg) >= minRatio) {
    return candidate;
  }
  const target = isLightRev ? '#0f172a' : '#f1f5f9';
  for (let step = 1; step <= 8; step++) {
    const adjusted = mixHex(candidate, target, step * 0.12);
    if (getContrastRatio(adjusted, revealedBg) >= minRatio) {
      return adjusted;
    }
  }
  return target;
}

function createWinterPalette(seed: PaletteSeed): WinterPaletteDef {
  const isLight = isLightColor(seed.bg);
  const isLightRev = isLightColor(seed.boardRevealed);
  const text = ensureTextContrast(seed.text, seed.bg, seed.surface, 5.2, isLight);
  const textMuted = ensureTextContrast(
    mixHex(text, seed.surface, isLight ? 0.34 : 0.30),
    seed.bg,
    seed.surface,
    4.0,
    isLight,
  );
  const textDim = ensureTextContrast(
    mixHex(text, seed.surface, isLight ? 0.46 : 0.44),
    seed.bg,
    seed.surface,
    2.9,
    isLight,
  );

  const surfaceHover = mixHex(seed.surface, isLight ? '#000000' : '#ffffff', isLight ? 0.06 : 0.08);
  const surfaceInset = mixHex(seed.bg, isLight ? '#000000' : '#000000', isLight ? 0.05 : 0.22);
  const borderBase = isLight ? '#182433' : '#e6f2ff';
  const border = rgba(borderBase, isLight ? 0.14 : 0.11);
  const borderStrong = rgba(borderBase, isLight ? 0.28 : 0.22);

  const accentHover = mixHex(seed.accent, isLight ? '#000000' : '#ffffff', isLight ? 0.12 : 0.16);
  const accentActive = mixHex(seed.accent, '#000000', isLight ? 0.22 : 0.16);
  const darkFgContrast = getContrastRatio('#0c1218', seed.accent);
  const lightFgContrast = getContrastRatio('#f6f9fc', seed.accent);
  const accentFg = darkFgContrast >= lightFgContrast ? '#0c1218' : '#f6f9fc';
  const accentSubtle = rgba(seed.accent, isLight ? 0.16 : 0.18);

  const danger = seed.danger ?? (isLight ? '#b8292f' : '#e05252');
  const info = seed.info ?? (isLight ? '#1e5fb3' : '#6cb4f5');
  const warn = seed.warn ?? (isLight ? '#a16207' : '#e0b15a');
  const lossText = isLight ? '#9f1239' : '#fca5a5';

  const glowColor = seed.glowColor ?? seed.accent;
  const secondaryGlow = seed.secondaryGlow ?? info;
  const frostTint = seed.frostTint ?? (isLight ? '#dbeafe' : '#cce8ff');
  const flagColor = seed.flagColor ?? danger;
  const mineColor = seed.mineColor ?? (isLightRev ? '#111827' : '#dbe7f3');
  const particlePrimary = seed.particlePrimary ?? (isLight ? '#64748b' : '#f0f7ff');
  const particleSecondary = seed.particleSecondary ?? seed.accent;

  const baseDigits = isLightRev ? LIGHT_BG_DIGIT_COLORS : DARK_BG_DIGIT_COLORS;
  const digitColors: Record<number, string> = {};
  for (let i = 1; i <= 8; i++) {
    const raw = seed.digitOverrides?.[i] ?? baseDigits[i]!;
    digitColors[i] = ensureDigitContrast(raw, seed.boardRevealed, isLightRev);
  }

  return Object.freeze({
    id: seed.id,
    name: seed.name,
    isLight,
    bg: seed.bg,
    surface: seed.surface,
    surfaceHover,
    surfaceInset,
    border,
    borderStrong,
    text,
    textMuted,
    textDim,
    accent: seed.accent,
    accentHover,
    accentActive,
    accentFg,
    accentSubtle,
    danger,
    info,
    warn,
    lossText,
    glowColor,
    secondaryGlow,
    frostTint,
    boardUnrevealed: seed.boardUnrevealed,
    boardRevealed: seed.boardRevealed,
    boardBg: seed.bg,
    flagColor,
    mineColor,
    particlePrimary,
    particleSecondary,
    digitColors: Object.freeze(digitColors),
  });
}

export const WINTER_PALETTES: readonly WinterPaletteDef[] = Object.freeze([
  // 1. Arctic & Glacial (4)
  createWinterPalette({
    id: 'deep_polar_night',
    name: 'Deep Polar Night',
    bg: '#0c1522',
    surface: '#132135',
    text: '#eef5ff',
    accent: '#67c7ff',
    boardUnrevealed: '#233b59',
    boardRevealed: '#101d2e',
    glowColor: '#67c7ff',
    secondaryGlow: '#2e6fa8',
    flagColor: '#ff6b6b',
    particlePrimary: '#e6f4ff',
    particleSecondary: '#67c7ff',
  }),
  createWinterPalette({
    id: 'black_ice_mirror',
    name: 'Black Ice Mirror',
    bg: '#090d12',
    surface: '#111821',
    text: '#e8f1fa',
    accent: '#7cd4ff',
    boardUnrevealed: '#233142',
    boardRevealed: '#0c1219',
    glowColor: '#7cd4ff',
    secondaryGlow: '#b8e7ff',
    flagColor: '#f45b69',
    particlePrimary: '#d8eeff',
    particleSecondary: '#7cd4ff',
  }),
  createWinterPalette({
    id: 'frozen_fjord',
    name: 'Frozen Fjord',
    bg: '#0e1b26',
    surface: '#182a38',
    text: '#eef6fa',
    accent: '#59c3c3',
    boardUnrevealed: '#2b475c',
    boardRevealed: '#12202c',
    glowColor: '#59c3c3',
    secondaryGlow: '#82b6e6',
    flagColor: '#f26d6d',
    particlePrimary: '#e4f4f7',
    particleSecondary: '#59c3c3',
  }),
  createWinterPalette({
    id: 'alpine_whiteout',
    name: 'Alpine Whiteout',
    bg: '#e8eef5',
    surface: '#f6f9fc',
    text: '#132030',
    accent: '#0b5ed7',
    boardUnrevealed: '#b9cadc',
    boardRevealed: '#eef3f8',
    glowColor: '#60a5fa',
    secondaryGlow: '#93c5fd',
    frostTint: '#ffffff',
    flagColor: '#c92a2a',
    mineColor: '#1e293b',
    particlePrimary: '#ffffff',
    particleSecondary: '#93c5fd',
  }),

  // 2. Aurora & Cosmic Winter (2)
  createWinterPalette({
    id: 'midnight_comet',
    name: 'Midnight Comet',
    bg: '#08111c',
    surface: '#112031',
    text: '#eaf4ff',
    accent: '#63d2ff',
    boardUnrevealed: '#203852',
    boardRevealed: '#0d1724',
    glowColor: '#63d2ff',
    secondaryGlow: '#fff3b0',
    flagColor: '#ff6d6d',
    particlePrimary: '#e8f6ff',
    particleSecondary: '#fff3b0',
  }),
  createWinterPalette({
    id: 'starlit_snowfield',
    name: 'Starlit Snowfield',
    bg: '#0d1424',
    surface: '#162038',
    text: '#f2f6ff',
    accent: '#ffd86b',
    boardUnrevealed: '#28385c',
    boardRevealed: '#111a2e',
    glowColor: '#8cb8ff',
    secondaryGlow: '#ffd86b',
    flagColor: '#ff6b6b',
    particlePrimary: '#f7faff',
    particleSecondary: '#ffd86b',
  }),

  // 3. Cozy & Hearth (2)
  createWinterPalette({
    id: 'cedar_and_snow',
    name: 'Cedar & Snow',
    bg: '#1b201e',
    surface: '#262d2a',
    text: '#f0f4f1',
    accent: '#c98a5b',
    boardUnrevealed: '#3f4b46',
    boardRevealed: '#1f2523',
    glowColor: '#c98a5b',
    secondaryGlow: '#cce2df',
    frostTint: '#e6f0ed',
    flagColor: '#df5f55',
    particlePrimary: '#f0f5f3',
    particleSecondary: '#c98a5b',
  }),
  createWinterPalette({
    id: 'lantern_alley',
    name: 'Lantern Alley',
    bg: '#141921',
    surface: '#1f2733',
    text: '#f4f1ea',
    accent: '#f4c062',
    boardUnrevealed: '#344154',
    boardRevealed: '#181f29',
    glowColor: '#f4c062',
    secondaryGlow: '#78b0e0',
    frostTint: '#e8eff7',
    flagColor: '#f06543',
    particlePrimary: '#fff4dc',
    particleSecondary: '#78b0e0',
  }),

  // 4. Wild / Playful / Experimental (2)
  createWinterPalette({
    id: 'blizzard_rush',
    name: 'Blizzard Rush',
    bg: '#182430',
    surface: '#233445',
    text: '#f4f9ff',
    accent: '#7dd3fc',
    boardUnrevealed: '#395570',
    boardRevealed: '#1d2b3a',
    glowColor: '#bae6fd',
    secondaryGlow: '#38bdf8',
    flagColor: '#fb7185',
    particlePrimary: '#ffffff',
    particleSecondary: '#bae6fd',
  }),
  createWinterPalette({
    id: 'evergreen_forest',
    name: 'Evergreen Forest',
    bg: '#131e18',
    surface: '#1c2b22',
    text: '#eff7f2',
    accent: '#6ec98a',
    boardUnrevealed: '#2e4738',
    boardRevealed: '#17231c',
    glowColor: '#6ec98a',
    secondaryGlow: '#d9b56c',
    flagColor: '#e8685d',
    particlePrimary: '#f0f7f2',
    particleSecondary: '#6ec98a',
  }),
]);

export const WINTER_PALETTE_MAP: ReadonlyMap<string, WinterPaletteDef> = new Map(
  WINTER_PALETTES.map((p) => [p.id, p]),
);

export function getWinterPalette(id: string): WinterPaletteDef {
  return WINTER_PALETTE_MAP.get(id) ?? WINTER_PALETTES[0]!;
}
