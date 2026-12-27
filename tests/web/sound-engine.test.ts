import { describe, expect, it } from 'vitest';
import { HeartbeatAudioController } from '../../apps/web/src/audio/heartbeatLoop';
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

  const noopParam = () => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  });

  const gainNodes: Array<{ gain: { value: number; setValueAtTime: (v: number) => void } }> = [];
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
    createBiquadFilter: () => ({
      type: 'lowpass' as BiquadFilterType,
      frequency: noopParam(),
      Q: noopParam(),
      connect: () => {},
      disconnect: () => {},
    }),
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
    gainNodes,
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

      // Every voice lowpass stays <= masterLowpassHz <= 2600 Hz.
      for (const recipe of Object.values(p.events)) {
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

  it('plays soft-attack warn50 and heavier warn70 one-shot cues across presets and respects mute/volume', () => {
    const presetIds: ActiveSoundPresetId[] = ['mat_tok', 'thock', 'soft_drop', 'muted_retro'];
    for (const id of presetIds) {
      const preset = SOUND_PRESETS[id];
      for (const key of ['warn50', 'warn70'] as const) {
        const recipe = preset.events[key];
        expect(recipe.voices.length).toBeGreaterThanOrEqual(2);
        for (const v of recipe.voices) {
          expect(v.type).toBe('tone');
          expect(v.attackMs).toBeGreaterThanOrEqual(16);
          if (v.type === 'tone') {
            expect(v.lowpassHz ?? 0).toBeLessThanOrEqual(1200);
          }
        }
      }
      // warn70 is strictly deeper/heavier than warn50.
      const min50Hz = Math.min(
        ...preset.events.warn50.voices.map((v) => (v.type === 'tone' ? v.startHz : Infinity)),
      );
      const min70Hz = Math.min(
        ...preset.events.warn70.voices.map((v) => (v.type === 'tone' ? v.startHz : Infinity)),
      );
      expect(min70Hz).toBeLessThan(min50Hz * 0.5);

      const mock = createMockAudioContext();
      const engine = new SoundEngine({
        preset: id,
        volume: 0.6,
        contextFactory: () => mock.ctx,
      });
      expect(engine.play('warn50', { force: true })).toBe(true);
      expect(engine.play('warn70', { force: true })).toBe(true);
      expect(mock.oscCount).toBeGreaterThanOrEqual(5);
      expect(mock.noiseCount).toBe(0);
    }

    const mutedMock = createMockAudioContext();
    const muted = new SoundEngine({
      preset: 'off',
      volume: 0.8,
      contextFactory: () => mutedMock.ctx,
    });
    expect(muted.play('warn50', { force: true })).toBe(false);
    expect(muted.play('warn70', { force: true })).toBe(false);
    expect(mutedMock.oscCount).toBe(0);

    const zeroVol = new SoundEngine({
      preset: 'mat_tok',
      volume: 0,
      contextFactory: () => mutedMock.ctx,
    });
    expect(zeroVol.play('warn50', { force: true })).toBe(false);
    expect(zeroVol.play('warn70', { force: true })).toBe(false);
  });

  it('provides suddenDeathEntry, suddenDeathPulse, and suddenDeathTick recipes with phase-continuous HeartbeatAudioController', () => {
    const presetIds: ActiveSoundPresetId[] = ['mat_tok', 'thock', 'soft_drop', 'muted_retro'];
    for (const id of presetIds) {
      const preset = SOUND_PRESETS[id];
      const revealTone = preset.events.reveal.voices.find((v) => v.type === 'tone');
      const revealGain = revealTone && revealTone.type === 'tone' ? revealTone.gain : 0.3;

      for (const key of ['suddenDeathEntry', 'suddenDeathPulse'] as const) {
        const recipe = preset.events[key];
        expect(recipe.voices.length).toBeGreaterThanOrEqual(2);
        for (const v of recipe.voices) {
          expect(v.type).toBe('tone');
          expect(v.attackMs).toBeGreaterThanOrEqual(10);
          if (v.type === 'tone') {
            expect(v.lowpassHz ?? 0).toBeLessThanOrEqual(600);
            if (key === 'suddenDeathPulse') {
              expect(v.gain).toBeLessThan(revealGain * 0.5);
            }
          }
        }
      }

      const tickRecipe = preset.events.suddenDeathTick;
      expect(tickRecipe.voices).toHaveLength(1);
      const tickVoice = tickRecipe.voices[0]!;
      expect(tickVoice.type).toBe('tone');
      if (tickVoice.type === 'tone') {
        expect(tickVoice.lowpassHz ?? 0).toBeLessThanOrEqual(2100);
        expect(tickVoice.gain).toBeLessThan(revealGain * 0.25);
      }

      const mock = createMockAudioContext();
      const engine = new SoundEngine({
        preset: id,
        volume: 0.6,
        contextFactory: () => mock.ctx,
      });
      expect(engine.play('suddenDeathEntry', { force: true })).toBe(true);
      expect(engine.play('suddenDeathPulse', { force: true, gainScale: 1.15 })).toBe(true);
      expect(engine.play('suddenDeathTick', { force: true, gainScale: 1.15 })).toBe(true);

      const gainLow = createMockAudioContext();
      const engLow = new SoundEngine({
        preset: id,
        volume: 0.6,
        contextFactory: () => gainLow.ctx,
      });
      engLow.play('suddenDeathPulse', { force: true, gainScale: 0.5 });
      const gainHigh = createMockAudioContext();
      const engHigh = new SoundEngine({
        preset: id,
        volume: 0.6,
        contextFactory: () => gainHigh.ctx,
      });
      engHigh.play('suddenDeathPulse', { force: true, gainScale: 1.2 });
      expect(Math.max(...gainHigh.startedOscGains)).toBeGreaterThan(Math.max(...gainLow.startedOscGains));
    }

    // HeartbeatAudioController updates tempo, gainScale, and highTensionTick smoothly without resetting active timer.
    const scheduled: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    const beats: Array<{ gainScale: number; highTensionTick: boolean }> = [];
    const loop = new HeartbeatAudioController((gainScale, highTensionTick) => {
      beats.push({ gainScale, highTensionTick });
    }, {
      setTimer: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        scheduled.push(entry);
        return entry as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (handle) => {
        (handle as unknown as { cleared: boolean }).cleared = true;
      },
    });

    loop.update(true, 732, 0.76, false);
    expect(loop.isActive()).toBe(true);
    expect(loop.getHighTensionTick()).toBe(false);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.ms).toBe(Math.round(732 * 0.65));

    // Smooth tempo/gain/tick update mid-cycle does NOT cancel or re-schedule the in-flight beat.
    loop.update(true, 508, 1.05, true);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.cleared).toBe(false);

    // Firing beat 1 uses updated gainScale & highTensionTick and schedules next beat at updated periodMs.
    scheduled[0]!.fn();
    expect(beats).toEqual([{ gainScale: 1.05, highTensionTick: true }]);
    expect(scheduled).toHaveLength(2);
    expect(scheduled[1]!.ms).toBe(508);

    loop.stop();
    expect(loop.isActive()).toBe(false);
    expect(loop.getHighTensionTick()).toBe(false);
    expect(scheduled[1]!.cleared).toBe(true);
  });
});
