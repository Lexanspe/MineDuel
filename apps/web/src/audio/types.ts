export type ActiveSoundPresetId = 'mat_tok' | 'thock' | 'soft_drop' | 'muted_retro';
export type SoundPresetId = 'off' | ActiveSoundPresetId;

export type GameplaySoundEvent =
  | 'reveal'
  | 'cascade'
  | 'flag'
  | 'unflag'
  | 'chord'
  | 'mineHit'
  | 'win'
  | 'warn50'
  | 'warn70'
  | 'suddenDeathEntry'
  | 'suddenDeathBass'
  | 'suddenDeathTick'
  | 'suddenDeathHighTick'
  | 'suddenDeathAccent'
  | 'suddenDeathFinish';

export type SoundRecipeKey =
  | 'reveal'
  | 'cascade'
  | 'flag'
  | 'unflag'
  | 'chord'
  | 'mineHitPenalty'
  | 'mineHitFatal'
  | 'win'
  | 'warn50'
  | 'warn70'
  | 'suddenDeathEntry'
  | 'suddenDeathBass'
  | 'suddenDeathTick'
  | 'suddenDeathHighTick'
  | 'suddenDeathAccent'
  | 'suddenDeathFinish';

export interface SoundToneVoice {
  readonly type: 'tone';
  readonly waveform: 'sine' | 'triangle' | 'square' | 'sawtooth';
  readonly startHz: number;
  readonly endHz?: number;
  readonly pitchDropMs?: number;
  readonly delayMs?: number;
  readonly attackMs: number;
  readonly decayMs: number;
  readonly gain: number;
  readonly lowpassHz?: number;
  readonly q?: number;
}

export interface SoundNoiseVoice {
  readonly type: 'noise';
  readonly filterType: 'bandpass' | 'lowpass' | 'highpass';
  readonly freqHz: number;
  readonly endFreqHz?: number;
  readonly q?: number;
  readonly delayMs?: number;
  readonly attackMs: number;
  readonly decayMs: number;
  readonly gain: number;
}

export type SoundVoice = SoundToneVoice | SoundNoiseVoice;

export interface SoundEventRecipe {
  readonly voices: readonly SoundVoice[];
}

export interface SoundPresetDefinition {
  readonly id: ActiveSoundPresetId;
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

export interface SoundPresetOption {
  readonly id: SoundPresetId;
  readonly label: string;
}
