import {
  getDefaultBoardColors,
  normalizeHexColor,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export const DARK_BG_DIGIT_COLORS: Record<number, string> = {
  1: '#6aa6ff',
  2: '#81b64c',
  3: '#e85d5d',
  4: '#9b87f5',
  5: '#d97736',
  6: '#36b5b0',
  7: '#e4e7ec',
  8: '#8c8a85',
};

export const LIGHT_BG_DIGIT_COLORS: Record<number, string> = {
  1: '#1d4ed8',
  2: '#15803d',
  3: '#b91c1c',
  4: '#5b21b6',
  5: '#9a3412',
  6: '#0f766e',
  7: '#18181b',
  8: '#475569',
};

export interface ResolvedBoardPalette {
  readonly unrevealed: string;
  readonly revealed: string;
  readonly isLightUnrevealed: boolean;
  readonly isLightRevealed: boolean;
  readonly contrastText: string;
  readonly digitColors: Record<number, string>;
  readonly classicHiddenBg: string;
  readonly classicHiddenHover: string;
  readonly classicBevelLight: string;
  readonly classicBevelDark: string;
  readonly classicChordBg: string;
  readonly classicChordStroke: string;
  readonly classicRevealedBg: string;
  readonly classicRevealedStroke: string;
  readonly classicFlagPole: string;
  readonly classicFlagCloth: string;
  readonly classicLockedFlagBg: string;
  readonly classicLockedFlagPole: string;
  readonly classicLockedFlagCloth: string;
  readonly classicLockedPadlockColor: string;
  readonly unrevealedMineColor: string;
  readonly cleanBoardBg: string;
  readonly cleanHiddenBg: string;
  readonly cleanHiddenHover: string;
  readonly cleanChordBg: string;
  readonly cleanRevealedBg: string;
  readonly cleanFlaggedBg: string;
  readonly cleanFlagPole: string;
  readonly cleanFlagIcon: string;
  readonly cleanLockedFlagBg: string;
  readonly cleanLockedFlagIcon: string;
  readonly cleanLockedPadlockColor: string;
  readonly cleanIslandFrame: string;
  readonly cleanEdgeTick: string;
  readonly cleanRevealedDivider: string;
}

export function parseHexColor(hex: string): RgbColor | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  return { r, g, b };
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function getRelativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex);
  if (!rgb) return 0;
  return 0.2126 * srgbToLinear(rgb.r) + 0.7152 * srgbToLinear(rgb.g) + 0.0722 * srgbToLinear(rgb.b);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = getRelativeLuminance(hexA);
  const lumB = getRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function isLightColor(hex: string): boolean {
  return getRelativeLuminance(hex) >= 0.22;
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

export function mixHex(hexA: string, hexB: string, t: number): string {
  const a = parseHexColor(hexA);
  const b = parseHexColor(hexB);
  if (!a || !b) return normalizeHexColor(hexA) ?? normalizeHexColor(hexB) ?? '#000000';
  const clamped = Math.max(0, Math.min(1, t));
  const r = a.r + (b.r - a.r) * clamped;
  const g = a.g + (b.g - a.g) * clamped;
  const bl = a.b + (b.b - a.b) * clamped;
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(bl)}`;
}

export function resolveBoardPalette(
  theme: UiTheme,
  colors: BoardColors,
  numberColorMode: NumberColorMode = 'colored',
): ResolvedBoardPalette {
  const defaults = getDefaultBoardColors(theme);
  const unrev = normalizeHexColor(colors.unrevealed);
  const rev = normalizeHexColor(colors.revealed);
  const unrevealed = unrev ?? defaults.unrevealed;
  const revealed = rev ?? defaults.revealed;

  const isLightUnrevealed = isLightColor(unrevealed);
  const isLightRevealed = isLightColor(revealed);
  const contrastText = isLightRevealed ? '#141413' : '#f0f0ed';

  const digitColors: Record<number, string> = {};
  if (numberColorMode === 'monochrome') {
    for (let i = 1; i <= 8; i++) {
      digitColors[i] = contrastText;
    }
  } else if (rev === null) {
    for (let i = 1; i <= 8; i++) {
      digitColors[i] = DARK_BG_DIGIT_COLORS[i]!;
    }
  } else {
    const baseDigits = isLightRevealed ? LIGHT_BG_DIGIT_COLORS : DARK_BG_DIGIT_COLORS;
    const fallbackInk = isLightRevealed ? '#141413' : '#f5f5f2';
    for (let i = 1; i <= 8; i++) {
      const candidate = baseDigits[i]!;
      digitColors[i] = getContrastRatio(candidate, revealed) >= 3.0 ? candidate : fallbackInk;
    }
  }

  const classicHiddenBg = unrev ?? '#363430';
  const classicHiddenHover = unrev
    ? mixHex(unrev, isLightUnrevealed ? '#000000' : '#ffffff', 0.08)
    : '#413e3a';
  const classicBevelLight = unrev
    ? mixHex(unrev, '#ffffff', isLightUnrevealed ? 0.35 : 0.14)
    : '#494641';
  const classicBevelDark = unrev
    ? mixHex(unrev, '#000000', isLightUnrevealed ? 0.22 : 0.30)
    : '#252420';
  const classicChordBg = unrev ? mixHex(unrev, '#000000', 0.20) : '#292724';
  const classicChordStroke = unrev
    ? mixHex(unrev, isLightUnrevealed ? '#000000' : '#ffffff', 0.12)
    : '#3a3834';
  const classicRevealedBg = rev ?? '#22211e';
  const classicRevealedStroke = rev
    ? mixHex(rev, isLightRevealed ? '#000000' : '#ffffff', isLightRevealed ? 0.14 : 0.09)
    : '#2f2d2a';
  const classicFlagPole = isLightUnrevealed ? '#1c1b19' : '#f0f0ed';
  const classicLockedFlagBg = mixHex(classicHiddenBg, '#000000', isLightUnrevealed ? 0.14 : 0.24);
  const classicLockedFlagPole = mixHex(classicFlagPole, classicLockedFlagBg, 0.18);
  const classicLockedFlagCloth = '#a33735';
  const classicLockedPadlockColor = classicFlagPole;
  const unrevealedMineColor = isLightUnrevealed ? '#1e293b' : '#cbd5e1';

  const cleanBoardBg = '#262522';
  const cleanHiddenBg = unrev ?? '#35332f';
  const cleanHiddenHover = unrev
    ? mixHex(unrev, isLightUnrevealed ? '#000000' : '#ffffff', 0.08)
    : '#3e3c37';
  const cleanChordBg = unrev ? mixHex(unrev, '#000000', 0.16) : '#2c2a26';
  const cleanRevealedBg = rev ?? '#22211e';
  const cleanFlaggedBg = unrev
    ? mixHex(unrev, isLightUnrevealed ? '#000000' : '#ffffff', 0.14)
    : '#494640';
  const cleanFlagPole = isLightColor(cleanFlaggedBg) ? '#1c1b19' : '#f0f0ed';
  const cleanFlagIcon = cleanFlagPole;
  const cleanLockedFlagBg = mixHex(
    cleanFlaggedBg,
    '#000000',
    isLightColor(cleanFlaggedBg) ? 0.16 : 0.28,
  );
  const cleanLockedFlagIcon = mixHex(cleanFlagIcon, cleanLockedFlagBg, 0.2);
  const cleanLockedPadlockColor = cleanFlagIcon;
  const cleanIslandFrame =
    unrev || rev
      ? getRelativeLuminance(unrevealed) < 0.015 && getRelativeLuminance(revealed) < 0.015
        ? '#2e2c29'
        : '#1a1917'
      : '#1a1917';
  const cleanEdgeTick = unrev || rev ? mixHex(cleanIslandFrame, '#ffffff', 0.24) : '#4a4741';
  const cleanRevealedDivider = rev
    ? mixHex(cleanRevealedBg, isLightRevealed ? '#000000' : '#ffffff', isLightRevealed ? 0.11 : 0.09)
    : '#363532';

  return {
    unrevealed,
    revealed,
    isLightUnrevealed,
    isLightRevealed,
    contrastText,
    digitColors,
    classicHiddenBg,
    classicHiddenHover,
    classicBevelLight,
    classicBevelDark,
    classicChordBg,
    classicChordStroke,
    classicRevealedBg,
    classicRevealedStroke,
    classicFlagPole,
    classicFlagCloth: '#ca3431',
    classicLockedFlagBg,
    classicLockedFlagPole,
    classicLockedFlagCloth,
    classicLockedPadlockColor,
    unrevealedMineColor,
    cleanBoardBg,
    cleanHiddenBg,
    cleanHiddenHover,
    cleanChordBg,
    cleanRevealedBg,
    cleanFlaggedBg,
    cleanFlagPole,
    cleanFlagIcon,
    cleanLockedFlagBg,
    cleanLockedFlagIcon,
    cleanLockedPadlockColor,
    cleanIslandFrame,
    cleanEdgeTick,
    cleanRevealedDivider,
  };
}
