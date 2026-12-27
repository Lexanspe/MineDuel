import { describe, expect, it } from 'vitest';
import {
  HIGH_TENSION_TICK_INTERVAL_MS,
  playSuddenDeathGrooveStep,
  playSuddenDeathHighTick,
  SUDDEN_DEATH_GROOVE_STEPS,
  SuddenDeathGrooveController,
  type SuddenDeathGrooveParams,
} from '../../apps/web/src/audio/suddenDeathGroove';
import { SOUND_PRESETS } from '../../apps/web/src/audio/presets';
import {
  EVENT_COOLDOWN_MS,
  SFX_OUTPUT_BOOST,
  SoundEngine,
} from '../../apps/web/src/audio/soundEngine';
import type { ActiveSoundPresetId, SoundEventRecipe } from '../../apps/web/src/audio/types';
import { SoloGameSession } from '../../apps/web/src/solo/soloEngine';

function recipeDurationMs(recipe: SoundEventRecipe): number {
  let maxMs = 0;
  for (const v of recipe.voices) {
    maxMs = Math.max(maxMs, (v.delayMs ?? 0) + v.attackMs + v.decayMs);
  }
  return maxMs;
}

function createMockAudioContext() {
  let oscCount = 0;
  let noiseCount = 0;
  let resumeCalls = 0;
  const startedOscFreqs: number[] = [];
  const startedOscGains: number[] = [];
  const filterFreqs: number[] = [];
  const filterTypes: BiquadFilterType[] = [];
  const filters: Array<{ type: BiquadFilterType; frequency: { value: number }; gain: { value: number } }> = [];

  const noopParam = () => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  });

  const gainNodes: Array<{ gain: { value: number; setValueAtTime: (v: number) => void } }> = [];
  const convolvers: Array<{ buffer: AudioBuffer | null }> = [];
  const compressors: Array<{
    threshold: { value: number };
    knee: { value: number };
    ratio: { value: number };
    attack: { value: number };
    release: { value: number };
  }> = [];

  let state: AudioContextState = 'suspended';
  const ctx = {
    sampleRate: 44100,
    currentTime: 0,
    get state() {
      return state;
    },
    destination: {} as AudioDestinationNode,
    resume: async () => {
      resumeCalls++;
      state = 'running';
    },
    createBiquadFilter: () => {
      const freqParam = {
        value: 0,
        setValueAtTime: (val: number) => {
          filterFreqs.push(val);
        },
        linearRampToValueAtTime: () => {},
        exponentialRampToValueAtTime: () => {},
      };
      const node = {
        type: 'lowpass' as BiquadFilterType,
        frequency: freqParam,
        gain: noopParam(),
        Q: noopParam(),
        connect: () => {},
        disconnect: () => {},
      };
      filters.push(node);
      return new Proxy(node, {
        set(target, prop, value) {
          if (prop === 'type') filterTypes.push(value as BiquadFilterType);
          (target as Record<PropertyKey, unknown>)[prop] = value;
          return true;
        },
      });
    },
    createConvolver: () => {
      const node = {
        buffer: null as AudioBuffer | null,
        connect: () => {},
        disconnect: () => {},
      };
      convolvers.push(node);
      return node;
    },
    createDynamicsCompressor: () => {
      const node = {
        threshold: noopParam(),
        knee: noopParam(),
        ratio: noopParam(),
        attack: noopParam(),
        release: noopParam(),
        connect: () => {},
        disconnect: () => {},
      };
      compressors.push(node);
      return node;
    },
    createGain: () => {
      const gainParam = {
        value: 0,
        setValueAtTime: (val: number) => {
          gainParam.value = val;
        },
        linearRampToValueAtTime: (val: number) => {
          startedOscGains.push(val);
        },
        exponentialRampToValueAtTime: () => {},
      };
      const node = {
        gain: gainParam,
        connect: () => {},
        disconnect: () => {},
      };
      gainNodes.push(node);
      return node;
    },
    createOscillator: () => {
      oscCount++;
      const freqParam = {
        value: 0,
        setValueAtTime: (val: number) => {
          startedOscFreqs.push(val);
        },
        linearRampToValueAtTime: () => {},
        exponentialRampToValueAtTime: () => {},
      };
      return {
        type: 'sine' as OscillatorType,
        frequency: freqParam,
        connect: () => {},
        disconnect: () => {},
        start: () => {},
        stop: () => {},
        onended: null as (() => void) | null,
      };
    },
    createBuffer: (_channels: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createBufferSource: () => {
      noiseCount++;
      return {
        buffer: null as AudioBuffer | null,
        connect: () => {},
        disconnect: () => {},
        start: () => {},
        stop: () => {},
        onended: null as (() => void) | null,
      };
    },
  } as unknown as AudioContext;

  return {
    ctx,
    get oscCount() {
      return oscCount;
    },
    get noiseCount() {
      return noiseCount;
    },
    get resumeCalls() {
      return resumeCalls;
    },
    startedOscFreqs,
    startedOscGains,
    filterFreqs,
    filterTypes,
    filters,
    gainNodes,
    convolvers,
    compressors,
  };
}

describe('Sound preset acoustic invariants', () => {
  const presetIds: ActiveSoundPresetId[] = ['mat_tok', 'thock', 'soft_drop', 'muted_retro'];

  for (const id of presetIds) {
    it(`preset ${id} satisfies zero-fatigue low-pass, short decay, and distinct mine/win timing`, () => {
      const p = SOUND_PRESETS[id];
      expect(p.masterLowpassHz).toBeLessThanOrEqual(2600);
      expect(p.masterLowpassHz).toBeGreaterThanOrEqual(1400);
      expect(p.jitter.pitchPct).toBeGreaterThanOrEqual(0.03);
      expect(p.jitter.pitchPct).toBeLessThanOrEqual(0.06);
      expect(p.jitter.gainPct).toBeGreaterThanOrEqual(0.05);
      expect(p.jitter.gainPct).toBeLessThanOrEqual(0.08);

      // Normal click events strictly within 30-70ms.
      for (const ev of ['reveal', 'flag', 'unflag', 'chord'] as const) {
        const dur = recipeDurationMs(p.events[ev]);
        expect(dur).toBeGreaterThanOrEqual(30);
        expect(dur).toBeLessThanOrEqual(70);
      }

      // Mine hits strictly low-end 80-160 Hz, ~120ms penalty vs ~250ms fatal.
      const penaltyDur = recipeDurationMs(p.events.mineHitPenalty);
      const fatalDur = recipeDurationMs(p.events.mineHitFatal);
      expect(penaltyDur).toBeGreaterThanOrEqual(100);
      expect(penaltyDur).toBeLessThanOrEqual(140);
      expect(fatalDur).toBeGreaterThanOrEqual(220);
      expect(fatalDur).toBeLessThanOrEqual(270);
      const penTone = p.events.mineHitPenalty.voices.find((v) => v.type === 'tone');
      expect(penTone && penTone.type === 'tone' && penTone.startHz).toBeGreaterThanOrEqual(80);
      expect(penTone && penTone.type === 'tone' && penTone.startHz).toBeLessThanOrEqual(160);

      // Win chord restrained ~400-600ms with >= 2 tonal notes.
      const winDur = recipeDurationMs(p.events.win);
      expect(winDur).toBeGreaterThanOrEqual(400);
      expect(winDur).toBeLessThanOrEqual(600);
      const winTones = p.events.win.voices.filter((v) => v.type === 'tone');
      expect(winTones.length).toBeGreaterThanOrEqual(2);

      // Rapid gameplay SFX voices keep <= 2600 Hz zero-fatigue cap (bright alerts use separate alert bus).
      for (const key of [
        'reveal',
        'cascade',
        'flag',
        'unflag',
        'chord',
        'mineHitPenalty',
        'mineHitFatal',
        'win',
      ] as const) {
        const recipe = p.events[key];
        for (const v of recipe.voices) {
          if (v.type === 'tone' && v.lowpassHz !== undefined) {
            expect(v.lowpassHz).toBeLessThanOrEqual(2600);
          }
          if (v.type === 'noise') {
            expect(v.freqHz).toBeLessThanOrEqual(2600);
          }
        }
      }
    });
  }
});

describe('SoundEngine runtime behavior', () => {
  it('lazily initializes, respects mute/volume, enforces 35ms cooldown, and jitters repeated taps', () => {
    let factoryCalls = 0;
    let fakeNow = 1000;
    const rngValues = [0.1, 0.9, 0.85, 0.15];
    let rngIdx = 0;
    const mock = createMockAudioContext();

    const engine = new SoundEngine({
      preset: 'mat_tok',
      volume: 0.55,
      contextFactory: () => {
        factoryCalls++;
        return mock.ctx;
      },
      nowMs: () => fakeNow,
      rng: () => rngValues[rngIdx++ % rngValues.length]!,
    });

    // Zero AudioContext allocation before first interaction.
    expect(factoryCalls).toBe(0);

    // Off / mute plays nothing.
    engine.setPreset('off');
    expect(engine.play('reveal')).toBe(false);
    expect(engine.preview()).toBe(false);
    expect(factoryCalls).toBe(0);

    // Turn on & trigger preview -> lazily initializes and resumes.
    engine.setPreset('mat_tok');
    expect(engine.preview()).toBe(true);
    expect(factoryCalls).toBe(1);
    expect(mock.resumeCalls).toBe(1);
    expect(mock.oscCount).toBe(1);

    // Cooldown blocks spam of same event within 35ms, allows distinct event immediately.
    fakeNow += EVENT_COOLDOWN_MS - 10;
    expect(engine.play('reveal')).toBe(false);
    expect(engine.play('mineHit', { fatal: false })).toBe(true);

    // After cooldown expires, second reveal plays with micro-variation jitter.
    fakeNow += 40;
    expect(engine.play('reveal')).toBe(true);
    expect(mock.startedOscFreqs[0]).not.toBe(mock.startedOscFreqs[mock.startedOscFreqs.length - 1]);

    // Zero volume stays silent.
    engine.setVolume(0);
    fakeNow += 100;
    expect(engine.play('chord')).toBe(false);
  });

  it('applies boosted pre-gain into soft-limiter DynamicsCompressorNode and scales volume cleanly 0..1', () => {
    const mock = createMockAudioContext();
    const engine = new SoundEngine({
      preset: 'mat_tok',
      volume: 0.75,
      contextFactory: () => mock.ctx,
    });

    expect(engine.unlock()).toBe(true);
    expect(SFX_OUTPUT_BOOST).toBeGreaterThanOrEqual(2.5);
    expect(mock.compressors).toHaveLength(1);
    expect(mock.compressors[0]!.ratio.value).toBeGreaterThanOrEqual(8);
    expect(mock.compressors[0]!.threshold.value).toBeGreaterThanOrEqual(-10);

    // First gain node is preGain (boosted), second is masterGain (linear 0..1 user volume).
    expect(mock.gainNodes[0]!.gain.value).toBeCloseTo(SOUND_PRESETS.mat_tok.masterGain * SFX_OUTPUT_BOOST, 4);
    expect(mock.gainNodes[1]!.gain.value).toBeCloseTo(0.75, 4);

    engine.setVolume(1);
    expect(mock.gainNodes[1]!.gain.value).toBeCloseTo(1, 4);
    engine.setVolume(0);
    expect(mock.gainNodes[1]!.gain.value).toBeCloseTo(0, 4);
    engine.setPreset('off');
    expect(mock.gainNodes[0]!.gain.value).toBe(0);
    expect(mock.gainNodes[1]!.gain.value).toBe(0);
  });

  it('handles unsupported browsers without throwing', () => {
    const engine = new SoundEngine({
      preset: 'thock',
      contextFactory: () => null,
    });
    expect(engine.unlock()).toBe(false);
    expect(engine.play('reveal')).toBe(false);
    expect(engine.preview()).toBe(false);
  });
});

describe('SoloGameSession sound event classification', () => {
  it('classifies single reveal, cascade, flag, unflag, classic penalty, fatal mineHit, and win', () => {
    const s = new SoloGameSession({
      mode: 'classic',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'sound-test-cl',
    });

    // Find a hidden safe cell to flag and unflag.
    const { width, height, mines } = s.board;
    let safePt: { x: number; y: number } | null = null;
    for (let y = 0; y < height && !safePt; y++) {
      for (let x = 0; x < width && !safePt; x++) {
        const idx = y * width + x;
        if (mines[idx] === 0 && s.getRenderData(false).cells[idx] === 'hidden') {
          safePt = { x, y };
        }
      }
    }
    expect(safePt).not.toBeNull();
    const flagRes = s.toggleFlag(safePt!.x, safePt!.y, 1000);
    expect(flagRes.event).toBe('flag');
    const unflagRes = s.toggleFlag(safePt!.x, safePt!.y, 1100);
    expect(unflagRes.event).toBe('unflag');

    // Classic mine hit is non-fatal.
    const mIdx = s.mines[0]!;
    const hitCl = s.reveal(mIdx % width, Math.floor(mIdx / width), 1200);
    expect(hitCl.event).toBe('mineHit');
    expect(hitCl.fatalMineHit).toBe(false);

    // No-Guess mine hit is fatal.
    const ng = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      seed: 'sound-test-ng',
    });
    const ngMine = ng.mines[0]!;
    const hitNg = ng.reveal(ngMine % 9, Math.floor(ngMine / 9), 1000);
    expect(hitNg.event).toBe('mineHit');
    expect(hitNg.fatalMineHit).toBe(true);
  });

  it('plays layered marimba warn50, warn70, and rising suddenDeathEntry via shared glue + tight room bus', () => {
    const presetIds: ActiveSoundPresetId[] = ['mat_tok', 'thock', 'soft_drop', 'muted_retro'];
    for (const id of presetIds) {
      const preset = SOUND_PRESETS[id];
      expect(preset.events.warn50.voices.length).toBe(4);
      expect(preset.events.warn70.voices.length).toBe(9);
      expect(preset.events.suddenDeathEntry.voices.length).toBe(9);
      for (const key of ['warn50', 'warn70', 'suddenDeathEntry'] as const) {
        const recipe = preset.events[key];
        expect(recipe.voices.some((v) => v.type === 'noise')).toBe(true);
        for (const v of recipe.voices) {
          if (v.type === 'tone') {
            expect(v.lowpassHz ?? 0).toBeLessThanOrEqual(2800);
          } else {
            expect(v.filterType).toBe('bandpass');
            expect(v.freqHz).toBeGreaterThanOrEqual(900);
            expect(v.freqHz).toBeLessThanOrEqual(1800);
            expect(v.decayMs).toBeGreaterThanOrEqual(6);
            expect(v.decayMs).toBeLessThanOrEqual(10);
          }
        }
      }
      // Warm, clear marimba pluck cutoff (1.8 kHz–2.8 kHz range).
      const warn50Body = preset.events.warn50.voices[0]!;
      expect(warn50Body.type === 'tone' && warn50Body.lowpassHz).toBeGreaterThanOrEqual(1800);
      expect(warn50Body.type === 'tone' && warn50Body.lowpassHz).toBeLessThanOrEqual(2800);

      // warn70 is strictly deeper/heavier than warn50.
      const min50Hz = Math.min(
        ...preset.events.warn50.voices.map((v) => (v.type === 'tone' ? v.startHz : Infinity)),
      );
      const min70Hz = Math.min(
        ...preset.events.warn70.voices.map((v) => (v.type === 'tone' ? v.startHz : Infinity)),
      );
      expect(min70Hz).toBeLessThan(min50Hz * 0.5);

      // suddenDeathEntry rising triangle marimba triad (C5 -> E5 -> G5).
      const entryPlucks = preset.events.suddenDeathEntry.voices
        .filter((v) => v.type === 'tone' && v.waveform === 'triangle' && v.startHz >= 400)
        .map((v) => (v.type === 'tone' ? v.startHz : 0));
      expect(entryPlucks.length).toBe(3);
      expect(entryPlucks[0]!).toBeLessThan(entryPlucks[1]!);
      expect(entryPlucks[1]!).toBeLessThan(entryPlucks[2]!);

      const mock = createMockAudioContext();
      const engine = new SoundEngine({
        preset: id,
        volume: 0.6,
        contextFactory: () => mock.ctx,
      });
      expect(engine.unlock()).toBe(true);
      expect(mock.compressors).toHaveLength(1);
      expect(mock.convolvers).toHaveLength(0);

      expect(engine.play('warn50', { force: true })).toBe(true);
      // Shared alert bus initializes lazily with warm 2.8 kHz lowpass (no highshelf), relaxed compressor, and 5% room convolver.
      expect(mock.compressors).toHaveLength(2);
      expect(mock.compressors[1]!.ratio.value).toBeLessThanOrEqual(2.5);
      expect(mock.filterTypes).not.toContain('highshelf');
      const alertLp = mock.filters.find((f) => f.frequency.value === 2800);
      expect(alertLp?.type).toBe('lowpass');
      expect(mock.convolvers).toHaveLength(1);
      expect(mock.convolvers[0]!.buffer).not.toBeNull();
      const wetGain = mock.gainNodes[3]!.gain.value;
      expect(wetGain).toBeGreaterThanOrEqual(0.04);
      expect(wetGain).toBeLessThanOrEqual(0.06);

      expect(engine.play('warn70', { force: true })).toBe(true);
      expect(engine.play('suddenDeathEntry', { force: true })).toBe(true);
      // Bus is reused across alert events (never recreated per hit).
      expect(mock.compressors).toHaveLength(2);
      expect(mock.convolvers).toHaveLength(1);
      expect(mock.oscCount).toBe(17);
      expect(mock.noiseCount).toBe(5);
    }

    const mutedMock = createMockAudioContext();
    const muted = new SoundEngine({
      preset: 'off',
      volume: 0.8,
      contextFactory: () => mutedMock.ctx,
    });
    expect(muted.play('warn50', { force: true })).toBe(false);
    expect(muted.play('warn70', { force: true })).toBe(false);
    expect(muted.play('suddenDeathEntry', { force: true })).toBe(false);
    expect(mutedMock.oscCount).toBe(0);

    const zeroVol = new SoundEngine({
      preset: 'mat_tok',
      volume: 0,
      contextFactory: () => mutedMock.ctx,
    });
    expect(zeroVol.play('warn50', { force: true })).toBe(false);
    expect(zeroVol.play('warn70', { force: true })).toBe(false);
  });

  it('provides layered groove voices, velocity/micro-variation, and phase-continuous 8-step SuddenDeathGrooveController', () => {
    const presetIds: ActiveSoundPresetId[] = ['mat_tok', 'thock', 'soft_drop', 'muted_retro'];
    for (const id of presetIds) {
      const preset = SOUND_PRESETS[id];
      const revealTone = preset.events.reveal.voices.find((v) => v.type === 'tone');
      const revealGain = revealTone && revealTone.type === 'tone' ? revealTone.gain : 0.3;

      for (const key of ['suddenDeathBass', 'suddenDeathTick', 'suddenDeathAccent'] as const) {
        const recipe = preset.events[key];
        expect(recipe.voices.length).toBeGreaterThanOrEqual(3);
        expect(recipe.voices.some((v) => v.type === 'noise')).toBe(true);
        for (const v of recipe.voices) {
          expect(v.gain).toBeLessThan(revealGain * 0.5);
          if (v.type === 'tone') {
            expect(v.lowpassHz ?? 0).toBeLessThanOrEqual(2800);
          } else {
            expect(v.filterType).toBe('bandpass');
            expect(v.freqHz).toBeGreaterThanOrEqual(900);
            expect(v.freqHz).toBeLessThanOrEqual(1800);
            expect(v.decayMs).toBeGreaterThanOrEqual(6);
            expect(v.decayMs).toBeLessThanOrEqual(10);
          }
        }
      }

      // 90%+ independent pulse is a warm woodblock/rimshot/sonar in 750–1300 Hz, strictly < 2 kHz.
      const highTick = preset.events.suddenDeathHighTick;
      expect(highTick.voices).toHaveLength(3);
      for (const v of highTick.voices) {
        expect(v.gain).toBeLessThan(revealGain * 0.5);
        if (v.type === 'tone') {
          expect(v.startHz).toBeGreaterThanOrEqual(750);
          expect(v.startHz).toBeLessThanOrEqual(1300);
          expect(v.lowpassHz ?? 0).toBeLessThan(2000);
        } else {
          expect(v.filterType).toBe('bandpass');
          expect(v.freqHz).toBeGreaterThanOrEqual(750);
          expect(v.freqHz).toBeLessThan(2000);
        }
      }

      // Bass triangle knock cuts through around 800–1500 Hz.
      const bassKnock = preset.events.suddenDeathBass.voices[1]!;
      expect(bassKnock.type === 'tone' && bassKnock.lowpassHz).toBeGreaterThanOrEqual(800);
      expect(bassKnock.type === 'tone' && bassKnock.lowpassHz).toBeLessThanOrEqual(1500);

      // Woodblock/tick pairs warm resonant tone with short mid bandpass noise click.
      const tickTone = preset.events.suddenDeathTick.voices.find((v) => v.type === 'tone');
      const tickNoise = preset.events.suddenDeathTick.voices.find((v) => v.type === 'noise');
      expect(tickTone && tickTone.type === 'tone' && (tickTone.q ?? 0)).toBeGreaterThanOrEqual(2.5);
      expect(tickNoise && tickNoise.type === 'noise' && tickNoise.filterType).toBe('bandpass');

      const finish = preset.events.suddenDeathFinish;
      expect(finish.voices).toHaveLength(3);
      for (const v of finish.voices) {
        expect(v.type).toBe('tone');
        expect(v.gain).toBeLessThan(revealGain * 0.6);
      }

      // pitchScale and filterScale modulate oscillators & voice lowpass on warm alert bus (<= 2800 Hz).
      const baseMock = createMockAudioContext();
      const baseEng = new SoundEngine({ preset: id, volume: 0.6, contextFactory: () => baseMock.ctx });
      baseEng.play('suddenDeathBass', { force: true, pitchScale: 1.0, filterScale: 1.0 });

      const modMock = createMockAudioContext();
      const modEng = new SoundEngine({ preset: id, volume: 0.6, contextFactory: () => modMock.ctx });
      modEng.play('suddenDeathBass', { force: true, pitchScale: 1.498, filterScale: 1.35 });

      expect(modMock.startedOscFreqs[0]!).toBeGreaterThan(baseMock.startedOscFreqs[0]! * 1.4);
      expect(Math.max(...modMock.filterFreqs)).toBeGreaterThan(Math.max(...baseMock.filterFreqs));
      for (const hz of modMock.filterFreqs) {
        expect(hz).toBeLessThanOrEqual(2800);
      }

      const grooveMock = createMockAudioContext();
      const grooveEng = new SoundEngine({ preset: id, volume: 0.6, contextFactory: () => grooveMock.ctx });
      playSuddenDeathGrooveStep(grooveEng, 0, {
        stepMs: 220,
        gainScale: 0.9,
        filterScale: 1.0,
        tickGainScale: 0.8,
        highTensionTick: false,
      });
      expect(grooveMock.oscCount).toBe(6);
      expect(grooveMock.noiseCount).toBe(3);
      expect(grooveMock.filterTypes).not.toContain('highpass');
    }

    // Beat 1 accent is stronger than off-beats, and rng introduces gentle micro-variation.
    expect(SUDDEN_DEATH_GROOVE_STEPS[0]!.bass!.gain).toBeGreaterThan(
      SUDDEN_DEATH_GROOVE_STEPS[2]!.bass!.gain,
    );
    expect(SUDDEN_DEATH_GROOVE_STEPS[0]!.accent!.gain).toBeGreaterThan(
      SUDDEN_DEATH_GROOVE_STEPS[3]!.accent!.gain,
    );
    const stepCallsLow: Array<{ event: string; opts?: { gainScale?: number; pitchScale?: number } }> = [];
    const stepCallsHigh: Array<{ event: string; opts?: { gainScale?: number; pitchScale?: number } }> = [];
    const mockSoundLow = {
      play: (event: string, opts?: { gainScale?: number; pitchScale?: number }) => {
        stepCallsLow.push({ event, opts });
        return true;
      },
    } as unknown as SoundEngine;
    const mockSoundHigh = {
      play: (event: string, opts?: { gainScale?: number; pitchScale?: number }) => {
        stepCallsHigh.push({ event, opts });
        return true;
      },
    } as unknown as SoundEngine;
    const baseParams: SuddenDeathGrooveParams = {
      stepMs: 220,
      gainScale: 0.9,
      filterScale: 1.0,
      tickGainScale: 0.8,
      highTensionTick: false,
    };
    playSuddenDeathGrooveStep(mockSoundLow, 1, baseParams, () => 0.05);
    playSuddenDeathGrooveStep(mockSoundHigh, 1, baseParams, () => 0.95);
    expect(stepCallsHigh[0]!.opts!.gainScale!).toBeGreaterThan(stepCallsLow[0]!.opts!.gainScale!);
    expect(stepCallsHigh[0]!.opts!.pitchScale!).toBeGreaterThan(stepCallsLow[0]!.opts!.pitchScale!);
    // Main groove NEVER emits suddenDeathHighTick directly (decoupled independent timer).
    expect(stepCallsLow.some((c) => c.event === 'suddenDeathHighTick')).toBe(false);

    // Independent playSuddenDeathHighTick scales by highLayerGainScale and skips when <= 0.
    const highCalls85: Array<{ event: string; opts?: { gainScale?: number; pitchScale?: number } }> = [];
    const highCalls120: Array<{ event: string; opts?: { gainScale?: number; pitchScale?: number } }> = [];
    playSuddenDeathHighTick(
      {
        play: (event: string, opts?: { gainScale?: number; pitchScale?: number }) => {
          highCalls85.push({ event, opts });
          return true;
        },
      } as unknown as SoundEngine,
      0,
      { ...baseParams, highTensionTick: true, highLayerGainScale: 0.85 },
      () => 0.5,
    );
    playSuddenDeathHighTick(
      {
        play: (event: string, opts?: { gainScale?: number; pitchScale?: number }) => {
          highCalls120.push({ event, opts });
          return true;
        },
      } as unknown as SoundEngine,
      0,
      { ...baseParams, highTensionTick: true, highLayerGainScale: 1.2 },
      () => 0.5,
    );
    expect(highCalls85).toHaveLength(1);
    expect(highCalls120).toHaveLength(1);
    expect(highCalls120[0]!.opts!.gainScale!).toBeGreaterThan(highCalls85[0]!.opts!.gainScale!);

    // 8-step scheduler updates params mid-cycle without resetting timer, stops silently or with finish chime.
    const scheduled: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    const played: Array<{ step: number; params: SuddenDeathGrooveParams }> = [];
    let finishChimes = 0;
    const groove = new SuddenDeathGrooveController(
      (step, params) => {
        played.push({ step, params });
      },
      {
        setTimer: (fn, ms) => {
          const entry = { fn, ms, cleared: false };
          scheduled.push(entry);
          return entry as unknown as ReturnType<typeof setTimeout>;
        },
        clearTimer: (handle) => {
          (handle as unknown as { cleared: boolean }).cleared = true;
        },
        onFinishChime: () => {
          finishChimes++;
        },
      },
    );

    // Stopping while inactive never emits finish chime.
    groove.stop({ playFinishChime: true });
    expect(finishChimes).toBe(0);

    groove.update(true, {
      stepMs: 238,
      gainScale: 0.78,
      filterScale: 0.92,
      tickGainScale: 0.68,
      highTensionTick: false,
    });
    expect(groove.isActive()).toBe(true);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.ms).toBe(Math.round(238 * 1.15));

    // Smooth tempo/brightness update mid-cycle does NOT cancel or re-schedule the in-flight timer.
    groove.update(true, {
      stepMs: 185,
      gainScale: 1.12,
      filterScale: 1.45,
      tickGainScale: 1.25,
      highTensionTick: true,
    });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.cleared).toBe(false);

    // Step through full 8-step bar and verify wrap-around.
    for (let i = 0; i < SUDDEN_DEATH_GROOVE_STEPS.length + 1; i++) {
      scheduled[i]!.fn();
    }
    expect(played.map((p) => p.step)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0]);
    expect(played[0]!.params.stepMs).toBe(185);
    expect(played[0]!.params.highTensionTick).toBe(true);
    expect(scheduled[1]!.ms).toBe(185);

    // Natural finish emits chime once.
    groove.stop({ playFinishChime: true });
    expect(groove.isActive()).toBe(false);
    expect(groove.getStepIndex()).toBe(0);
    expect(finishChimes).toBe(1);
    expect(scheduled[scheduled.length - 1]!.cleared).toBe(true);

    // Manual stop (pause/scrub/destroy) never emits chime.
    groove.update(true, {
      stepMs: 200,
      gainScale: 0.9,
      filterScale: 1.0,
      tickGainScale: 0.8,
      highTensionTick: false,
    });
    groove.stop();
    expect(finishChimes).toBe(1);

    // Independent 90%+ timer runs at fixed 390ms, survives stepMs changes, and stops cleanly on rewind or stop().
    expect(HIGH_TENSION_TICK_INTERVAL_MS).toBeGreaterThanOrEqual(350);
    expect(HIGH_TENSION_TICK_INTERVAL_MS).toBeLessThanOrEqual(450);
    const indTimers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    const indHighTicks: number[] = [];
    const indGroove = new SuddenDeathGrooveController(() => {}, {
      setTimer: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        indTimers.push(entry);
        return entry as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (handle) => {
        (handle as unknown as { cleared: boolean }).cleared = true;
      },
      onHighTick: (tickIndex) => {
        indHighTicks.push(tickIndex);
      },
    });
    indGroove.update(true, {
      stepMs: 263,
      gainScale: 0.8,
      filterScale: 0.95,
      tickGainScale: 0.7,
      highTensionTick: false,
      highLayerGainScale: 0,
    });
    expect(indGroove.isActive()).toBe(true);
    expect(indGroove.isHighTickActive()).toBe(false);
    expect(indTimers).toHaveLength(1);

    indGroove.update(true, {
      stepMs: 162,
      gainScale: 1.1,
      filterScale: 1.4,
      tickGainScale: 1.2,
      highTensionTick: true,
      highLayerGainScale: 1.2,
    });
    expect(indGroove.isHighTickActive()).toBe(true);
    expect(indGroove.getHighTickIntervalMs()).toBe(HIGH_TENSION_TICK_INTERVAL_MS);
    expect(indTimers).toHaveLength(2);
    expect(indTimers[1]!.ms).toBe(HIGH_TENSION_TICK_INTERVAL_MS);

    // Firing independent high-tick keeps scheduling at fixed 390ms regardless of stepMs=162.
    indTimers[1]!.fn();
    expect(indHighTicks).toEqual([0]);
    expect(indTimers[2]!.ms).toBe(HIGH_TENSION_TICK_INTERVAL_MS);

    // Dropping below 90% stops ONLY the independent high-tick timer while main groove stays active.
    indGroove.update(true, {
      stepMs: 210,
      gainScale: 0.9,
      filterScale: 1.0,
      tickGainScale: 0.8,
      highTensionTick: false,
      highLayerGainScale: 0,
    });
    expect(indGroove.isHighTickActive()).toBe(false);
    expect(indGroove.isActive()).toBe(true);
    expect(indTimers[2]!.cleared).toBe(true);

    // Re-enable and verify stop() clears both timers immediately.
    indGroove.update(true, {
      stepMs: 170,
      gainScale: 1.0,
      filterScale: 1.3,
      tickGainScale: 1.1,
      highTensionTick: true,
      highLayerGainScale: 0.9,
    });
    expect(indGroove.isHighTickActive()).toBe(true);
    indGroove.stop();
    expect(indGroove.isActive()).toBe(false);
    expect(indGroove.isHighTickActive()).toBe(false);
    expect(indTimers[indTimers.length - 1]!.cleared).toBe(true);
  });
});
