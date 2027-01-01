import { SOUND_PRESETS } from './presets';
import type {
  GameplaySoundEvent,
  SoundNoiseVoice,
  SoundPresetId,
  SoundRecipeKey,
  SoundToneVoice,
} from './types';
import { getWinterSfxDefinition, type ActiveWinterSfxPackId } from '../winter/winterAudio';
import type { WinterSfxPackId } from '../winter/winterTypes';

export const DEFAULT_SOUND_PRESET: SoundPresetId = 'mat_tok';
export const DEFAULT_SOUND_VOLUME = 0.5;
export const EVENT_COOLDOWN_MS = 35;
export const SFX_OUTPUT_BOOST = 3.0;

export interface SoundEngineOptions {
  preset?: SoundPresetId;
  volume?: number;
  cooldownMs?: number;
  contextFactory?: () => AudioContext | null;
  nowMs?: () => number;
  rng?: () => number;
}

function defaultContextFactory(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function createWarmNoiseBuffer(ctx: AudioContext, rng: () => number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.16));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  // Light 1-pole low-pass tint reduces shrill white-noise hiss before filtering.
  let prev = 0;
  for (let i = 0; i < length; i++) {
    const white = rng() * 2 - 1;
    prev = prev * 0.45 + white * 0.55;
    channel[i] = prev;
  }
  return buffer;
}

function isAlertSoundEvent(event: GameplaySoundEvent): boolean {
  return (
    event === 'warn50' ||
    event === 'warn70' ||
    event === 'suddenDeathEntry' ||
    event === 'warn90LeadGap'
  );
}

function createTightRoomImpulse(ctx: AudioContext, rng: () => number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.09));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  // Short, tight wooden room impulse (~90ms) so hits feel grounded without blurring.
  let prev = 0;
  for (let i = 0; i < length; i++) {
    const t = i / length;
    const env = Math.pow(1 - t, 3.2);
    const white = rng() * 2 - 1;
    prev = prev * 0.48 + white * 0.52;
    channel[i] = prev * env;
  }
  return buffer;
}

/**
 * Lightweight, zero-latency Web Audio API synthesizer strictly scoped to
 * in-game Minesweeper events with global low-pass roll-off, soft limiting,
 * per-event cooldown, and subtle pitch/gain micro-variation.
 */
export class SoundEngine {
  private preset: SoundPresetId;
  private volume: number;
  private winterSfx: { packId: ActiveWinterSfxPackId; volumeScale: number } | null = null;
  private readonly cooldownMs: number;
  private readonly contextFactory: () => AudioContext | null;
  private readonly nowMs: () => number;
  private readonly rng: () => number;

  private ctx: AudioContext | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private preGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private alertBusInput: GainNode | null = null;
  private alertLowpass: BiquadFilterNode | null = null;
  private alertCompressor: DynamicsCompressorNode | null = null;
  private alertConvolver: ConvolverNode | null = null;
  private alertReverbGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private readonly lastPlayedAtMs = new Map<GameplaySoundEvent, number>();

  constructor(options: SoundEngineOptions = {}) {
    this.preset = options.preset ?? DEFAULT_SOUND_PRESET;
    this.volume = Math.max(0, Math.min(1, options.volume ?? DEFAULT_SOUND_VOLUME));
    this.cooldownMs = options.cooldownMs ?? EVENT_COOLDOWN_MS;
    this.contextFactory = options.contextFactory ?? defaultContextFactory;
    this.nowMs = options.nowMs ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.rng = options.rng ?? Math.random;
  }

  getPreset(): SoundPresetId {
    return this.preset;
  }

  getVolume(): number {
    return this.volume;
  }

  getWinterSfx(): { readonly packId: ActiveWinterSfxPackId; readonly volumeScale: number } | null {
    return this.winterSfx ? { ...this.winterSfx } : null;
  }

  private getActiveSoundDef() {
    if (this.winterSfx !== null) {
      return getWinterSfxDefinition(this.winterSfx.packId);
    }
    if (this.preset === 'off') return null;
    return SOUND_PRESETS[this.preset];
  }

  private syncMasterNodes(): void {
    if (!this.ctx || !this.masterFilter || !this.preGain || !this.masterGain) return;
    if (this.preset === 'off') {
      this.preGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
      return;
    }
    const def = this.getActiveSoundDef();
    if (!def) {
      this.preGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
      return;
    }
    this.masterFilter.frequency.setValueAtTime(def.masterLowpassHz, this.ctx.currentTime);
    this.preGain.gain.setValueAtTime(def.masterGain * SFX_OUTPUT_BOOST, this.ctx.currentTime);
    this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
  }

  setWinterSfx(packId: WinterSfxPackId | null, volumeScale = 1): void {
    if (!packId || packId === 'off') {
      this.winterSfx = null;
    } else {
      const scale = Number.isFinite(volumeScale) ? Math.max(0.2, Math.min(1.5, volumeScale)) : 1;
      this.winterSfx = { packId, volumeScale: scale };
    }
    this.syncMasterNodes();
  }

  setPreset(preset: SoundPresetId): void {
    this.preset = preset;
    this.syncMasterNodes();
  }

  setVolume(volume: number): void {
    this.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : DEFAULT_SOUND_VOLUME;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setValueAtTime(
        this.preset === 'off' ? 0 : this.volume,
        this.ctx.currentTime,
      );
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const ctx = this.contextFactory();
    if (!ctx) return null;

    const initialDef = this.preset === 'off' ? null : this.getActiveSoundDef();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = initialDef ? initialDef.masterLowpassHz : 1850;
    filter.Q.value = 0.7;

    const preGain = ctx.createGain();
    preGain.gain.value = initialDef ? initialDef.masterGain * SFX_OUTPUT_BOOST : 0;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -6;
    compressor.knee.value = 8;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.06;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.preset === 'off' ? 0 : this.volume;

    filter.connect(preGain);
    preGain.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.ctx = ctx;
    this.masterFilter = filter;
    this.preGain = preGain;
    this.compressor = compressor;
    this.masterGain = masterGain;
    this.noiseBuffer = createWarmNoiseBuffer(ctx, this.rng);
    return ctx;
  }

  private ensureAlertBus(ctx: AudioContext): AudioNode {
    if (this.alertBusInput) return this.alertBusInput;
    if (!this.preGain) {
      throw new Error('preGain must be initialized before alert bus');
    }

    const input = ctx.createGain();
    input.gain.value = 1.0;

    // Warm, clear 2.8 kHz ceiling removes shrill highs while staying more open than the click masterFilter.
    const alertLowpass = ctx.createBiquadFilter();
    alertLowpass.type = 'lowpass';
    alertLowpass.frequency.value = 2800;
    alertLowpass.Q.value = 0.65;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 10;
    compressor.ratio.value = 2.2;
    compressor.attack.value = 0.012;
    compressor.release.value = 0.14;

    input.connect(alertLowpass);
    alertLowpass.connect(compressor);
    compressor.connect(this.preGain);

    if (typeof ctx.createConvolver === 'function') {
      try {
        const convolver = ctx.createConvolver();
        convolver.buffer = createTightRoomImpulse(ctx, this.rng);
        const reverbGain = ctx.createGain();
        reverbGain.gain.value = 0.05;
        input.connect(convolver);
        convolver.connect(reverbGain);
        reverbGain.connect(alertLowpass);
        this.alertConvolver = convolver;
        this.alertReverbGain = reverbGain;
      } catch {
        // Fallback cleanly to dry bus if convolver is unavailable.
      }
    }

    this.alertBusInput = input;
    this.alertLowpass = alertLowpass;
    this.alertCompressor = compressor;
    return input;
  }

  unlock(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        // ignore gesture unlock failure
      }
    }
    return true;
  }

  play(
    event: GameplaySoundEvent,
    opts?: {
      fatal?: boolean;
      force?: boolean;
      gainScale?: number;
      pitchScale?: number;
      filterScale?: number;
    },
  ): boolean {
    if (this.preset === 'off' || this.volume <= 0.001) return false;

    const now = this.nowMs();
    if (!opts?.force) {
      const prev = this.lastPlayedAtMs.get(event);
      if (prev !== undefined && now - prev < this.cooldownMs) {
        return false;
      }
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterFilter) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        // ignore
      }
    }

    this.lastPlayedAtMs.set(event, now);

    const def = this.getActiveSoundDef();
    if (!def) return false;
    const recipeKey: SoundRecipeKey =
      event === 'mineHit' ? (opts?.fatal ? 'mineHitFatal' : 'mineHitPenalty') : event;
    const recipe = def.events[recipeKey];

    const applyJitter =
      event === 'reveal' || event === 'flag' || event === 'unflag' || event === 'chord';
    const extraPitch =
      typeof opts?.pitchScale === 'number' && Number.isFinite(opts.pitchScale)
        ? Math.max(0.5, Math.min(2.0, opts.pitchScale))
        : 1;
    const filterScale =
      typeof opts?.filterScale === 'number' && Number.isFinite(opts.filterScale)
        ? Math.max(0.5, Math.min(2.0, opts.filterScale))
        : 1;
    const pitchMul = (applyJitter ? 1 + (this.rng() * 2 - 1) * def.jitter.pitchPct : 1) * extraPitch;
    const baseGainMul = applyJitter ? 1 + (this.rng() * 2 - 1) * def.jitter.gainPct : 1;
    const extraScale =
      typeof opts?.gainScale === 'number' && Number.isFinite(opts.gainScale)
        ? Math.max(0.05, Math.min(2.0, opts.gainScale))
        : 1;
    const winterScale = this.winterSfx ? this.winterSfx.volumeScale : 1;
    const gainMul = baseGainMul * extraScale * winterScale;

    const baseTime = ctx.currentTime;
    const isAlert = isAlertSoundEvent(event);
    const dest = isAlert ? this.ensureAlertBus(ctx) : this.masterFilter;
    const voiceCapHz = isAlert ? 2800 : def.masterLowpassHz;
    for (const voice of recipe.voices) {
      if (voice.type === 'tone') {
        this.scheduleTone(
          ctx,
          dest,
          voice,
          voiceCapHz,
          baseTime,
          pitchMul,
          gainMul,
          filterScale,
        );
      } else {
        this.scheduleNoise(
          ctx,
          dest,
          voice,
          voiceCapHz,
          baseTime,
          pitchMul,
          gainMul,
          filterScale,
        );
      }
    }
    return true;
  }

  preview(): boolean {
    if (this.preset === 'off') return false;
    this.unlock();
    return this.play('reveal', { force: true });
  }

  private scheduleTone(
    ctx: AudioContext,
    dest: AudioNode,
    voice: SoundToneVoice,
    masterCapHz: number,
    baseTime: number,
    pitchMul: number,
    gainMul: number,
    filterScale: number,
  ): void {
    const startAt = baseTime + (voice.delayMs ?? 0) / 1000;
    const attackSec = Math.max(0.001, voice.attackMs / 1000);
    const decaySec = Math.max(0.005, voice.decayMs / 1000);
    const stopAt = startAt + attackSec + decaySec + 0.015;

    const osc = ctx.createOscillator();
    osc.type = voice.waveform;
    const f0 = Math.max(20, voice.startHz * pitchMul);
    osc.frequency.setValueAtTime(f0, startAt);
    if (voice.endHz !== undefined && Math.abs(voice.endHz - voice.startHz) > 0.5) {
      const f1 = Math.max(20, voice.endHz * pitchMul);
      const dropSec = Math.max(0.005, (voice.pitchDropMs ?? voice.decayMs) / 1000);
      osc.frequency.exponentialRampToValueAtTime(f1, startAt + dropSec);
    }

    const gainNode = ctx.createGain();
    const peakGain = Math.max(0.001, voice.gain * gainMul);
    gainNode.gain.setValueAtTime(0.0001, startAt);
    gainNode.gain.linearRampToValueAtTime(peakGain, startAt + attackSec);
    gainNode.gain.exponentialRampToValueAtTime(0.0005, startAt + attackSec + decaySec);

    let tail: AudioNode = osc;
    if (voice.lowpassHz !== undefined) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(masterCapHz, voice.lowpassHz * filterScale), startAt);
      if (voice.q !== undefined) lp.Q.setValueAtTime(voice.q, startAt);
      osc.connect(lp);
      tail = lp;
    }

    tail.connect(gainNode);
    gainNode.connect(dest);

    osc.start(startAt);
    osc.stop(stopAt);
    osc.onended = () => {
      try {
        osc.disconnect();
        if (tail !== osc) tail.disconnect();
        gainNode.disconnect();
      } catch {
        // ignore disconnect race
      }
    };
  }

  private scheduleNoise(
    ctx: AudioContext,
    dest: AudioNode,
    voice: SoundNoiseVoice,
    masterCapHz: number,
    baseTime: number,
    pitchMul: number,
    gainMul: number,
    filterScale: number,
  ): void {
    if (!this.noiseBuffer) return;
    const startAt = baseTime + (voice.delayMs ?? 0) / 1000;
    const attackSec = Math.max(0.001, voice.attackMs / 1000);
    const decaySec = Math.max(0.005, voice.decayMs / 1000);
    const stopAt = startAt + attackSec + decaySec + 0.015;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = voice.filterType;
    const f0 = Math.max(40, Math.min(masterCapHz, voice.freqHz * pitchMul * filterScale));
    filter.frequency.setValueAtTime(f0, startAt);
    if (voice.q !== undefined) filter.Q.setValueAtTime(voice.q, startAt);
    if (voice.endFreqHz !== undefined && Math.abs(voice.endFreqHz - voice.freqHz) > 0.5) {
      const f1 = Math.max(40, Math.min(masterCapHz, voice.endFreqHz * pitchMul * filterScale));
      filter.frequency.exponentialRampToValueAtTime(f1, startAt + attackSec + decaySec);
    }

    const gainNode = ctx.createGain();
    const peakGain = Math.max(0.001, voice.gain * gainMul);
    gainNode.gain.setValueAtTime(0.0001, startAt);
    gainNode.gain.linearRampToValueAtTime(peakGain, startAt + attackSec);
    gainNode.gain.exponentialRampToValueAtTime(0.0005, startAt + attackSec + decaySec);

    src.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(dest);

    src.start(startAt);
    src.stop(stopAt);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gainNode.disconnect();
      } catch {
        // ignore disconnect race
      }
    };
  }
}
