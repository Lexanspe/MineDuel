import type {
  SoundEventRecipe,
  SoundRecipeKey,
  SoundVoice,
} from '../audio/types';
import type { WinterSfxPackId } from './winterTypes';

export type ActiveWinterSfxPackId = Exclude<WinterSfxPackId, 'off'>;

export interface WinterSoundPackDefinition {
  readonly id: ActiveWinterSfxPackId;
  readonly label: string;
  readonly description: string;
  readonly masterLowpassHz: number;
  readonly masterGain: number;
  readonly jitter: {
    readonly pitchPct: number;
    readonly gainPct: number;
  };
  readonly events: Record<SoundRecipeKey, SoundEventRecipe>;
}

const t = (
  waveform: 'sine' | 'triangle' | 'square' | 'sawtooth',
  startHz: number,
  attackMs: number,
  decayMs: number,
  gain: number,
  extra?: Partial<{ endHz: number; pitchDropMs: number; delayMs: number; lowpassHz: number; q: number }>,
): SoundVoice => ({
  type: 'tone',
  waveform,
  startHz,
  attackMs,
  decayMs,
  gain,
  ...extra,
});

const n = (
  filterType: 'bandpass' | 'lowpass' | 'highpass',
  freqHz: number,
  attackMs: number,
  decayMs: number,
  gain: number,
  extra?: Partial<{ endFreqHz: number; q: number; delayMs: number }>,
): SoundVoice => ({
  type: 'noise',
  filterType,
  freqHz,
  attackMs,
  decayMs,
  gain,
  ...extra,
});

function buildStandardAlerts(rootHz: number, wave: 'sine' | 'triangle' = 'triangle'): Pick<
  Record<SoundRecipeKey, SoundEventRecipe>,
  'warn50' | 'warn70' | 'suddenDeathEntry' | 'warn90LeadGap'
> {
  return {
    warn50: {
      voices: [
        t(wave, rootHz, 6, 150, 0.22, { lowpassHz: 2400 }),
        t('sine', rootHz * 1.5, 8, 180, 0.14, { delayMs: 65, lowpassHz: 2600 }),
      ],
    },
    warn70: {
      voices: [
        t(wave, rootHz * 1.12, 5, 130, 0.24, { lowpassHz: 2500 }),
        t(wave, rootHz * 1.5, 5, 140, 0.22, { delayMs: 55, lowpassHz: 2600 }),
        t('sine', rootHz * 2, 6, 210, 0.16, { delayMs: 115, lowpassHz: 2700 }),
      ],
    },
    suddenDeathEntry: {
      voices: [
        t('triangle', rootHz * 0.75, 4, 240, 0.28, { endHz: rootHz * 0.5, lowpassHz: 1800 }),
        t(wave, rootHz * 1.5, 5, 220, 0.22, { delayMs: 40, lowpassHz: 2600 }),
        n('bandpass', 1800, 3, 120, 0.08, { q: 1.8 }),
      ],
    },
    warn90LeadGap: {
      voices: [
        t(wave, rootHz * 1.5, 4, 110, 0.22, { lowpassHz: 2600 }),
        t(wave, rootHz * 2, 4, 140, 0.24, { delayMs: 70, lowpassHz: 2700 }),
      ],
    },
  };
}

export const WINTER_SFX_DEFINITIONS: Readonly<Record<ActiveWinterSfxPackId, WinterSoundPackDefinition>> = Object.freeze({
  snow_crunch: {
    id: 'snow_crunch',
    label: 'Crisp Snow Crunch',
    description: 'Powdery high-mid snow footsteps and crisp pops.',
    masterLowpassHz: 3200,
    masterGain: 0.42,
    jitter: { pitchPct: 0.06, gainPct: 0.08 },
    events: {
      reveal: {
        voices: [
          n('bandpass', 1900, 3, 55, 0.28, { endFreqHz: 1150, q: 1.6 }),
          t('triangle', 320, 2, 42, 0.16, { endHz: 180 }),
        ],
      },
      cascade: {
        voices: [
          n('bandpass', 2200, 5, 110, 0.25, { endFreqHz: 950, q: 1.2 }),
          n('highpass', 1600, 12, 85, 0.14, { delayMs: 30 }),
          t('sine', 420, 4, 70, 0.11, { endHz: 260 }),
        ],
      },
      flag: {
        voices: [
          n('bandpass', 1400, 2, 48, 0.22, { endFreqHz: 700, q: 2.2 }),
          t('triangle', 520, 2, 65, 0.22, { endHz: 680, pitchDropMs: 50 }),
        ],
      },
      unflag: {
        voices: [
          n('bandpass', 1100, 2, 40, 0.18, { endFreqHz: 600, q: 2.0 }),
          t('sine', 460, 2, 50, 0.15, { endHz: 310 }),
        ],
      },
      chord: {
        voices: [
          n('bandpass', 2400, 3, 75, 0.26, { endFreqHz: 1300, q: 1.5 }),
          t('triangle', 380, 2, 55, 0.18, { endHz: 210 }),
          t('sine', 640, 2, 65, 0.10, { delayMs: 12 }),
        ],
      },
      mineHitPenalty: {
        voices: [
          n('lowpass', 950, 2, 190, 0.34, { endFreqHz: 220 }),
          t('triangle', 150, 2, 180, 0.32, { endHz: 62 }),
        ],
      },
      mineHitFatal: {
        voices: [
          n('lowpass', 1400, 2, 310, 0.42, { endFreqHz: 180 }),
          t('sawtooth', 120, 2, 290, 0.28, { endHz: 44, lowpassHz: 420 }),
          n('bandpass', 2300, 4, 160, 0.16, { q: 1.4 }),
        ],
      },
      win: {
        voices: [
          t('sine', 523.25, 6, 220, 0.22),
          t('sine', 659.25, 6, 250, 0.22, { delayMs: 70 }),
          t('sine', 783.99, 6, 280, 0.24, { delayMs: 140 }),
          t('sine', 1046.5, 8, 360, 0.22, { delayMs: 210 }),
          n('highpass', 2000, 12, 220, 0.10, { delayMs: 120 }),
        ],
      },
      ...buildStandardAlerts(440),
    },
  },

  glass_icicles: {
    id: 'glass_icicles',
    label: 'Glass & Icicles',
    description: 'Delicate crystalline chimes and snappy ice pings.',
    masterLowpassHz: 4200,
    masterGain: 0.36,
    jitter: { pitchPct: 0.045, gainPct: 0.07 },
    events: {
      reveal: {
        voices: [
          t('sine', 1320, 1, 78, 0.20, { endHz: 1180 }),
          t('triangle', 2640, 1, 45, 0.07),
        ],
      },
      cascade: {
        voices: [
          t('sine', 1175, 2, 95, 0.18),
          t('sine', 1568, 2, 110, 0.16, { delayMs: 28 }),
          t('sine', 1976, 2, 130, 0.13, { delayMs: 56 }),
          n('highpass', 2600, 2, 65, 0.09, { delayMs: 18 }),
        ],
      },
      flag: {
        voices: [
          t('sine', 1760, 1, 95, 0.20),
          t('sine', 2349, 1, 70, 0.11, { delayMs: 15 }),
        ],
      },
      unflag: {
        voices: [
          t('sine', 1397, 1, 75, 0.16, { endHz: 1046 }),
        ],
      },
      chord: {
        voices: [
          t('sine', 1480, 1, 105, 0.22),
          t('sine', 2217, 1, 90, 0.13, { delayMs: 10 }),
          n('bandpass', 3200, 2, 50, 0.09, { q: 2.5 }),
        ],
      },
      mineHitPenalty: {
        voices: [
          n('bandpass', 2800, 1, 120, 0.24, { q: 3.0 }),
          t('triangle', 260, 1, 160, 0.28, { endHz: 92 }),
        ],
      },
      mineHitFatal: {
        voices: [
          n('highpass', 1800, 1, 210, 0.28),
          t('triangle', 1244, 1, 180, 0.16, { endHz: 520 }),
          t('sine', 110, 2, 290, 0.34, { endHz: 42 }),
        ],
      },
      win: {
        voices: [
          t('sine', 1046.5, 2, 280, 0.18),
          t('sine', 1318.5, 2, 300, 0.18, { delayMs: 55 }),
          t('sine', 1568.0, 2, 320, 0.19, { delayMs: 110 }),
          t('sine', 2093.0, 2, 420, 0.17, { delayMs: 165 }),
          t('sine', 2637.0, 3, 460, 0.11, { delayMs: 220 }),
        ],
      },
      ...buildStandardAlerts(587.33, 'sine'),
    },
  },

  glacier_thud: {
    id: 'glacier_thud',
    label: 'Deep Glacier Thud',
    description: 'Resonant sub-ice thumps with hollow cavern tail.',
    masterLowpassHz: 1850,
    masterGain: 0.46,
    jitter: { pitchPct: 0.04, gainPct: 0.07 },
    events: {
      reveal: {
        voices: [
          t('sine', 190, 2, 72, 0.34, { endHz: 88, pitchDropMs: 52 }),
          n('lowpass', 720, 2, 42, 0.16, { endFreqHz: 320 }),
        ],
      },
      cascade: {
        voices: [
          t('sine', 170, 3, 145, 0.32, { endHz: 70 }),
          t('triangle', 260, 4, 120, 0.16, { delayMs: 24, endHz: 120 }),
          n('bandpass', 620, 4, 95, 0.18, { q: 1.4 }),
        ],
      },
      flag: {
        voices: [
          t('triangle', 240, 2, 85, 0.28, { endHz: 310 }),
          t('sine', 120, 2, 60, 0.16),
        ],
      },
      unflag: {
        voices: [
          t('triangle', 260, 2, 65, 0.22, { endHz: 160 }),
        ],
      },
      chord: {
        voices: [
          t('sine', 160, 2, 98, 0.36, { endHz: 68 }),
          t('triangle', 320, 3, 76, 0.16, { endHz: 190 }),
          n('lowpass', 880, 2, 65, 0.18),
        ],
      },
      mineHitPenalty: {
        voices: [
          t('sawtooth', 98, 2, 220, 0.26, { endHz: 46, lowpassHz: 360 }),
          n('lowpass', 640, 2, 180, 0.30, { endFreqHz: 160 }),
        ],
      },
      mineHitFatal: {
        voices: [
          t('sawtooth', 88, 3, 380, 0.34, { endHz: 34, lowpassHz: 320 }),
          t('sine', 58, 2, 390, 0.36, { endHz: 28 }),
          n('lowpass', 780, 2, 290, 0.34, { endFreqHz: 120 }),
        ],
      },
      win: {
        voices: [
          t('triangle', 261.63, 8, 310, 0.26),
          t('triangle', 329.63, 8, 330, 0.24, { delayMs: 80 }),
          t('triangle', 392.0, 8, 360, 0.24, { delayMs: 160 }),
          t('sine', 523.25, 10, 440, 0.24, { delayMs: 240 }),
        ],
      },
      ...buildStandardAlerts(293.66),
    },
  },

  music_box_frost: {
    id: 'music_box_frost',
    label: 'Music-Box Frost',
    description: 'Plucked bell tines tuned to a bright winter chord.',
    masterLowpassHz: 3800,
    masterGain: 0.34,
    jitter: { pitchPct: 0.025, gainPct: 0.05 },
    events: {
      reveal: {
        voices: [
          t('sine', 987.77, 1, 120, 0.22),
          t('triangle', 1975.53, 1, 65, 0.06),
        ],
      },
      cascade: {
        voices: [
          t('sine', 880.0, 1, 150, 0.18),
          t('sine', 1108.73, 1, 165, 0.16, { delayMs: 42 }),
          t('sine', 1318.51, 1, 185, 0.16, { delayMs: 84 }),
        ],
      },
      flag: {
        voices: [
          t('sine', 1318.51, 1, 130, 0.21),
          t('sine', 1760.0, 1, 95, 0.11, { delayMs: 18 }),
        ],
      },
      unflag: {
        voices: [
          t('sine', 1174.66, 1, 110, 0.17, { endHz: 987.77 }),
        ],
      },
      chord: {
        voices: [
          t('sine', 880.0, 1, 150, 0.18),
          t('sine', 1318.51, 1, 165, 0.16, { delayMs: 16 }),
          t('sine', 1760.0, 1, 180, 0.12, { delayMs: 32 }),
        ],
      },
      mineHitPenalty: {
        voices: [
          t('triangle', 311.13, 2, 190, 0.24, { endHz: 277.18 }),
          t('sine', 293.66, 2, 210, 0.22, { delayMs: 12 }),
        ],
      },
      mineHitFatal: {
        voices: [
          t('triangle', 440, 2, 260, 0.24, { endHz: 207.65 }),
          t('sine', 220, 2, 340, 0.28, { endHz: 110 }),
          t('sine', 1108.73, 2, 170, 0.12, { endHz: 622.25 }),
        ],
      },
      win: {
        voices: [
          t('sine', 783.99, 2, 280, 0.18),
          t('sine', 987.77, 2, 300, 0.18, { delayMs: 70 }),
          t('sine', 1174.66, 2, 320, 0.19, { delayMs: 140 }),
          t('sine', 1567.98, 2, 420, 0.20, { delayMs: 210 }),
          t('triangle', 1975.53, 2, 460, 0.10, { delayMs: 280 }),
        ],
      },
      ...buildStandardAlerts(523.25, 'sine'),
    },
  },

  wind_chimes: {
    id: 'wind_chimes',
    label: 'Soft Wind + Chimes',
    description: 'Airy filtered breeze bursts with shimmering bells.',
    masterLowpassHz: 3500,
    masterGain: 0.36,
    jitter: { pitchPct: 0.04, gainPct: 0.06 },
    events: {
      reveal: {
        voices: [
          n('bandpass', 1500, 6, 85, 0.14, { endFreqHz: 950, q: 1.8 }),
          t('sine', 1046.5, 4, 140, 0.14),
        ],
      },
      cascade: {
        voices: [
          n('bandpass', 1700, 12, 165, 0.18, { endFreqHz: 850, q: 1.2 }),
          t('sine', 987.77, 4, 180, 0.13, { delayMs: 20 }),
          t('sine', 1480.0, 4, 210, 0.11, { delayMs: 55 }),
        ],
      },
      flag: {
        voices: [
          t('sine', 1244.51, 3, 150, 0.16),
          n('highpass', 1800, 4, 60, 0.08),
        ],
      },
      unflag: {
        voices: [
          t('sine', 932.33, 3, 120, 0.14, { endHz: 783.99 }),
        ],
      },
      chord: {
        voices: [
          n('bandpass', 1900, 8, 120, 0.16, { endFreqHz: 1100, q: 1.5 }),
          t('sine', 1174.66, 3, 160, 0.15),
          t('sine', 1760.0, 3, 190, 0.10, { delayMs: 26 }),
        ],
      },
      mineHitPenalty: {
        voices: [
          n('lowpass', 1100, 4, 210, 0.24, { endFreqHz: 300 }),
          t('triangle', 196, 3, 210, 0.24, { endHz: 98 }),
        ],
      },
      mineHitFatal: {
        voices: [
          n('lowpass', 1350, 4, 340, 0.30, { endFreqHz: 180 }),
          t('sine', 146.83, 4, 330, 0.28, { endHz: 55 }),
          t('sine', 659.25, 4, 210, 0.10, { endHz: 493.88 }),
        ],
      },
      win: {
        voices: [
          n('bandpass', 1400, 20, 320, 0.12, { endFreqHz: 2200, q: 1.2 }),
          t('sine', 880, 6, 300, 0.16, { delayMs: 20 }),
          t('sine', 1108.73, 6, 340, 0.16, { delayMs: 90 }),
          t('sine', 1318.51, 6, 360, 0.16, { delayMs: 160 }),
          t('sine', 1760, 6, 440, 0.18, { delayMs: 230 }),
        ],
      },
      ...buildStandardAlerts(493.88, 'sine'),
    },
  },

  hearth_wood: {
    id: 'hearth_wood',
    label: 'Hearth / Wood-Tap Cozy',
    description: 'Warm cedar taps and soft ember crackle hints.',
    masterLowpassHz: 2100,
    masterGain: 0.44,
    jitter: { pitchPct: 0.045, gainPct: 0.07 },
    events: {
      reveal: {
        voices: [
          t('triangle', 340, 2, 48, 0.28, { endHz: 195, pitchDropMs: 36 }),
          n('bandpass', 1100, 1, 24, 0.12, { q: 2.2 }),
        ],
      },
      cascade: {
        voices: [
          t('triangle', 310, 2, 62, 0.22, { endHz: 175 }),
          t('triangle', 415, 2, 72, 0.18, { delayMs: 32, endHz: 240 }),
          n('bandpass', 1350, 2, 55, 0.12, { delayMs: 18, q: 1.8 }),
        ],
      },
      flag: {
        voices: [
          t('triangle', 440, 2, 62, 0.26, { endHz: 520 }),
          n('bandpass', 1650, 1, 20, 0.10, { q: 3.0 }),
        ],
      },
      unflag: {
        voices: [
          t('triangle', 410, 2, 48, 0.20, { endHz: 260 }),
        ],
      },
      chord: {
        voices: [
          t('triangle', 290, 2, 64, 0.30, { endHz: 165 }),
          t('sine', 520, 2, 56, 0.16, { delayMs: 12 }),
          n('bandpass', 1200, 1, 34, 0.14, { q: 2.0 }),
        ],
      },
      mineHitPenalty: {
        voices: [
          t('triangle', 160, 2, 190, 0.32, { endHz: 78 }),
          n('lowpass', 850, 2, 150, 0.24, { endFreqHz: 240 }),
        ],
      },
      mineHitFatal: {
        voices: [
          t('sawtooth', 120, 2, 260, 0.24, { endHz: 48, lowpassHz: 480 }),
          n('lowpass', 920, 2, 260, 0.30, { endFreqHz: 180 }),
          n('highpass', 1500, 2, 65, 0.10, { delayMs: 40 }),
        ],
      },
      win: {
        voices: [
          t('triangle', 329.63, 4, 240, 0.24),
          t('triangle', 415.30, 4, 260, 0.24, { delayMs: 75 }),
          t('triangle', 493.88, 4, 290, 0.24, { delayMs: 150 }),
          t('sine', 659.25, 6, 380, 0.22, { delayMs: 225 }),
        ],
      },
      ...buildStandardAlerts(329.63),
    },
  },

  clean_ice_click: {
    id: 'clean_ice_click',
    label: 'Clean Ice Click',
    description: 'Ultra-crisp competitive esports click with icy snap.',
    masterLowpassHz: 3600,
    masterGain: 0.38,
    jitter: { pitchPct: 0.025, gainPct: 0.04 },
    events: {
      reveal: {
        voices: [
          t('triangle', 760, 1, 26, 0.22, { endHz: 420 }),
          n('bandpass', 2400, 1, 18, 0.16, { q: 2.5 }),
        ],
      },
      cascade: {
        voices: [
          t('triangle', 840, 1, 38, 0.20, { endHz: 480 }),
          t('sine', 1120, 1, 48, 0.14, { delayMs: 18 }),
          n('bandpass', 2600, 1, 32, 0.12, { q: 2.0 }),
        ],
      },
      flag: {
        voices: [
          t('sine', 1020, 1, 36, 0.20, { endHz: 1240 }),
        ],
      },
      unflag: {
        voices: [
          t('sine', 920, 1, 30, 0.16, { endHz: 680 }),
        ],
      },
      chord: {
        voices: [
          t('triangle', 680, 1, 38, 0.24, { endHz: 390 }),
          t('sine', 1360, 1, 30, 0.12),
          n('highpass', 2200, 1, 22, 0.11),
        ],
      },
      mineHitPenalty: {
        voices: [
          t('square', 220, 1, 100, 0.18, { endHz: 110, lowpassHz: 800 }),
          n('lowpass', 1100, 1, 110, 0.18),
        ],
      },
      mineHitFatal: {
        voices: [
          t('sawtooth', 165, 1, 220, 0.24, { endHz: 55, lowpassHz: 620 }),
          n('lowpass', 1400, 1, 210, 0.24, { endFreqHz: 220 }),
        ],
      },
      win: {
        voices: [
          t('triangle', 587.33, 2, 140, 0.20),
          t('triangle', 880.0, 2, 160, 0.20, { delayMs: 60 }),
          t('sine', 1174.66, 2, 260, 0.20, { delayMs: 120 }),
        ],
      },
      ...buildStandardAlerts(440),
    },
  },

  frozen_arcade: {
    id: 'frozen_arcade',
    label: 'Frozen Arcade',
    description: 'Retro crystalline chip tones with frosty arpeggios.',
    masterLowpassHz: 3100,
    masterGain: 0.30,
    jitter: { pitchPct: 0.02, gainPct: 0.04 },
    events: {
      reveal: {
        voices: [
          t('square', 520, 1, 40, 0.15, { endHz: 780, lowpassHz: 2200 }),
        ],
      },
      cascade: {
        voices: [
          t('square', 523.25, 1, 45, 0.13, { lowpassHz: 2200 }),
          t('square', 659.25, 1, 45, 0.13, { delayMs: 32, lowpassHz: 2200 }),
          t('square', 783.99, 1, 60, 0.13, { delayMs: 64, lowpassHz: 2400 }),
        ],
      },
      flag: {
        voices: [
          t('triangle', 660, 1, 40, 0.20),
          t('square', 990, 1, 45, 0.10, { delayMs: 22, lowpassHz: 2400 }),
        ],
      },
      unflag: {
        voices: [
          t('square', 620, 1, 40, 0.13, { endHz: 390, lowpassHz: 1800 }),
        ],
      },
      chord: {
        voices: [
          t('square', 440, 1, 50, 0.14, { endHz: 880, lowpassHz: 2400 }),
          t('triangle', 660, 1, 60, 0.14, { delayMs: 18 }),
        ],
      },
      mineHitPenalty: {
        voices: [
          t('sawtooth', 260, 1, 120, 0.18, { endHz: 95, lowpassHz: 900 }),
          n('bandpass', 900, 1, 100, 0.16, { q: 1.5 }),
        ],
      },
      mineHitFatal: {
        voices: [
          t('square', 220, 1, 80, 0.18, { endHz: 110, lowpassHz: 1200 }),
          t('square', 147, 1, 110, 0.18, { delayMs: 65, endHz: 73, lowpassHz: 1000 }),
          t('sawtooth', 98, 1, 200, 0.20, { delayMs: 130, endHz: 42, lowpassHz: 600 }),
        ],
      },
      win: {
        voices: [
          t('square', 523.25, 1, 85, 0.14, { lowpassHz: 2400 }),
          t('square', 659.25, 1, 85, 0.14, { delayMs: 65, lowpassHz: 2400 }),
          t('square', 783.99, 1, 95, 0.14, { delayMs: 130, lowpassHz: 2600 }),
          t('square', 1046.5, 1, 210, 0.16, { delayMs: 195, lowpassHz: 2800 }),
        ],
      },
      ...buildStandardAlerts(440, 'triangle'),
    },
  },
});

export function getWinterSfxDefinition(id: ActiveWinterSfxPackId): WinterSoundPackDefinition {
  return WINTER_SFX_DEFINITIONS[id];
}
