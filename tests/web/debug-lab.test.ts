import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import {
  DEBUG_SCENARIOS,
  getDebugScenario,
  sampleDebugScenarioFrame,
  shouldPlayDebugAudio,
  type DebugScenarioDefinition,
} from '../../apps/web/src/debug/debugScenarios';
import { parseUrlToRoute, routeToUrl } from '../../apps/web/src/navigation/historyRouter';
import { AuthBarController } from '../../apps/web/src/views/authBar';
import { DebugLabViewController } from '../../apps/web/src/views/debugLabView';
import {
  resolveRoundAlertStep,
  type DangerAlertAudioState,
} from '../../apps/web/src/views/matchView';

function simulateScenarioAlerts(scenario: DebugScenarioDefinition, roundKey: string) {
  const stateA: DangerAlertAudioState = {
    roundKey: null,
    played50Alert: false,
    played70Alert: false,
    playedSuddenDeathEntry: false,
    played90LeadGapAlert: false,
    suddenDeathLatched: false,
  };
  const stateB: DangerAlertAudioState = {
    roundKey: null,
    played50Alert: false,
    played70Alert: false,
    playedSuddenDeathEntry: false,
    played90LeadGapAlert: false,
    suddenDeathLatched: false,
  };
  const playedA: string[] = [];
  const playedB: string[] = [];
  const bannersA: Array<string | null> = [];
  const bannersB: Array<string | null> = [];

  for (const step of scenario.steps) {
    const frame = sampleDebugScenarioFrame(scenario, step.atMs);
    const stepA = resolveRoundAlertStep(stateA, roundKey, {
      myProgress: frame.playerA.progressPct,
      opponentProgress: frame.playerB.progressPct,
      isLive: frame.isLive,
      dangerAlertEnabled: true,
      opponentEliminated: frame.playerB.status === 'LOST_MINE',
    });
    const stepB = resolveRoundAlertStep(stateB, roundKey, {
      myProgress: frame.playerB.progressPct,
      opponentProgress: frame.playerA.progressPct,
      isLive: frame.isLive,
      dangerAlertEnabled: true,
      opponentEliminated: frame.playerA.status === 'LOST_MINE',
    });
    if (stepA.audioCue) playedA.push(stepA.audioCue);
    if (stepB.audioCue) playedB.push(stepB.audioCue);
    bannersA.push(stepA.bannerText);
    bannersB.push(stepB.bannerText);
  }
  return { playedA, playedB, bannersA, bannersB };
}

function makeFakeElement(tagName = 'DIV') {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  return {
    tagName,
    value: '',
    max: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    style: { width: '' },
    dataset: {} as Record<string, string>,
    classList: {
      add: (...t: string[]) => t.forEach((c) => classes.add(c)),
      remove: (...t: string[]) => t.forEach((c) => classes.delete(c)),
      toggle: (t: string, force?: boolean) => {
        const next = force ?? !classes.has(t);
        if (next) classes.add(t);
        else classes.delete(t);
        return next;
      },
      contains: (t: string) => classes.has(t),
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    addEventListener: (k: string, fn: (ev: unknown) => void) => {
      const list = listeners.get(k) ?? [];
      list.push(fn);
      listeners.set(k, list);
    },
    dispatch: (k: string, ev: unknown) => {
      for (const fn of listeners.get(k) ?? []) fn(ev);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
  };
}

function makeSnap(): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: null,
    user: null,
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: 3,
  };
}

describe('Debug Scenario Sandbox', () => {
  it('defines all 6 deterministic synthetic scenarios with 100 safe cells each', () => {
    expect(DEBUG_SCENARIOS.map((s) => s.id)).toEqual([
      'warn_50_70',
      'direct_jump_45_74',
      'sudden_death_trigger',
      'sudden_death_latch',
      'comeback_late_mine',
      'close_finish_cut',
    ]);
    for (const s of DEBUG_SCENARIOS) {
      expect(s.board.totalSafeCells).toBe(100);
      expect(s.safeOrder).toHaveLength(100);
      expect(s.steps.length).toBeGreaterThanOrEqual(4);
      expect(s.finishAtMs).toBeGreaterThan(0);
    }
  });

  it('produces exact expected 50%/70% alert, latched Sudden Death, and 90% (>5% gap) behavior across all 6 scenarios', () => {
    // 1. 50% / 70% Warning Cues: both one-shot cues fire on B, never on A, with no Sudden Death.
    const s1 = simulateScenarioAlerts(getDebugScenario('warn_50_70'), 's1:1');
    expect({ playedA: s1.playedA, playedB: s1.playedB }).toEqual({
      playedA: [],
      playedB: ['warn50', 'warn70'],
    });
    expect(sampleDebugScenarioFrame(getDebugScenario('warn_50_70'), 5800).suddenDeathLatched).toBe(false);

    // 2. Direct Jump (45% -> 74%): ONLY warn70 plays on B (warn50 skipped).
    const s2 = simulateScenarioAlerts(getDebugScenario('direct_jump_45_74'), 's2:1');
    expect({ playedA: s2.playedA, playedB: s2.playedB }).toEqual({
      playedA: [],
      playedB: ['warn70'],
    });

    // 3. Sudden Death Trigger (70%+, <=10% gap): B hears warn50 at 66/60, then single suddenDeathEntry on both POVs across lead swaps.
    const s3 = simulateScenarioAlerts(getDebugScenario('sudden_death_trigger'), 's3:1');
    expect({ playedA: s3.playedA, playedB: s3.playedB }).toEqual({
      playedA: ['suddenDeathEntry'],
      playedB: ['warn50', 'suddenDeathEntry'],
    });
    expect(s3.bannersA[1]).toBe("YOU'RE HEAD TO HEAD!");
    expect(s3.bannersB[1]).toBe("YOU'RE HEAD TO HEAD!");
    expect(s3.bannersA).not.toContain('OPPONENT IS ALMOST DONE!');
    expect(s3.bannersB).not.toContain('OPPONENT IS ALMOST DONE!');

    // 4. Sudden Death Latch: B hears warn50, SD latches at 73/68, and at 90/68 (>5% gap) ONLY B triggers warn90LeadGap + ALMOST DONE.
    const latch = getDebugScenario('sudden_death_latch');
    expect(sampleDebugScenarioFrame(latch, 0).suddenDeathLatched).toBe(false);
    expect(sampleDebugScenarioFrame(latch, 1200).suddenDeathLatched).toBe(true);
    expect(sampleDebugScenarioFrame(latch, 6000).suddenDeathLatched).toBe(true);
    expect(sampleDebugScenarioFrame(latch, latch.finishAtMs).suddenDeathLatched).toBe(false);
    const s4 = simulateScenarioAlerts(latch, 's4:1');
    expect({ playedA: s4.playedA, playedB: s4.playedB }).toEqual({
      playedA: ['suddenDeathEntry'],
      playedB: ['warn50', 'suddenDeathEntry', 'warn90LeadGap'],
    });
    expect(s4.bannersA[3]).toBe("YOU'RE HEAD TO HEAD!");
    expect(s4.bannersB[3]).toBe('OPPONENT IS ALMOST DONE!');
    expect(s4.bannersB[4]).toBe('OPPONENT IS ALMOST DONE!');

    // 5. Comeback / Late Mine: Classic mode, latches at 78/69, A hits penalty mine, B overtakes to 91% (>5% lead) -> warn90LeadGap on A.
    const comeback = getDebugScenario('comeback_late_mine');
    expect(comeback.mode).toBe('classic');
    const mineStep = sampleDebugScenarioFrame(comeback, 2800);
    expect(mineStep.suddenDeathLatched).toBe(true);
    expect(mineStep.playerA.mineHitNow).toBe(true);
    expect(mineStep.playerA.cells.includes('mine_hit')).toBe(true);
    const s5 = simulateScenarioAlerts(comeback, 's5:1');
    expect(s5.playedA).toEqual(['suddenDeathEntry', 'warn90LeadGap']);
    expect(s5.bannersA[4]).toBe('OPPONENT IS ALMOST DONE!');
    const finalComeback = sampleDebugScenarioFrame(comeback, comeback.finishAtMs);
    expect(finalComeback.isLive).toBe(false);
    expect(finalComeback.suddenDeathLatched).toBe(false);
    expect(finalComeback.winner).toBe('B');

    // 6. Close Finish: ends cleanly with isLive=false so Sudden Death clears into endgame.
    const close = getDebugScenario('close_finish_cut');
    const closePeak = sampleDebugScenarioFrame(close, 2800);
    expect(closePeak.isLive).toBe(true);
    expect(closePeak.suddenDeathLatched).toBe(true);
    expect(closePeak.playerA.progressPct).toBeGreaterThanOrEqual(90);
    expect(closePeak.playerB.progressPct).toBeGreaterThanOrEqual(90);
    const closeEnd = sampleDebugScenarioFrame(close, close.finishAtMs);
    expect(closeEnd.isLive).toBe(false);
    expect(closeEnd.suddenDeathLatched).toBe(false);
    expect(closeEnd.winner).toBe('A');
  });

  it('routes audio strictly by Audio Focus, dims unfocused POV panel, and resets alerts on rewind/restart/switch', () => {
    expect(shouldPlayDebugAudio('both', 'A')).toBe(true);
    expect(shouldPlayDebugAudio('both', 'B')).toBe(true);
    expect(shouldPlayDebugAudio('A', 'A')).toBe(true);
    expect(shouldPlayDebugAudio('A', 'B')).toBe(false);
    expect(shouldPlayDebugAudio('B', 'A')).toBe(false);
    expect(shouldPlayDebugAudio('B', 'B')).toBe(true);

    const soundPlay = vi.fn();
    const sound = { play: soundPlay } as unknown as SoundEngine;
    const ctrl = new DebugLabViewController(
      () => {},
      () => true,
      sound,
      () => 'classic',
      undefined,
      undefined,
      () => true,
    );

    const html = ctrl.render();
    expect(html).toContain('id="debug-pov-panel-A"');
    expect(html).toContain('id="debug-pov-panel-B"');
    expect(html).toContain('id="debug-pov-vignette-A"');
    expect(html).toContain('id="debug-pov-vignette-B"');
    expect(html).toContain('id="debug-pov-header-A"');
    expect(html).toContain('id="debug-pov-header-B"');
    expect(html).toContain('id="debug-pov-sd-fx-A"');
    expect(html).toContain('id="debug-pov-sd-fx-B"');
    expect(html).toContain('id="debug-pov-sd-banner-A"');
    expect(html).toContain('id="debug-pov-sd-banner-B"');
    expect(html).toContain('class="sd-dots"');
    expect(html).toContain('class="sd-dot edge-top t1"');
    expect(html).toContain('class="sd-dot edge-top t6"');
    expect(html).toContain('class="sd-dot edge-top is-extra t7"');
    expect(html).toContain('class="sd-dot edge-top is-extra t9"');
    expect(html).toContain('class="sd-dot edge-bottom b1"');
    expect(html).toContain('class="sd-dot edge-bottom b6"');
    expect(html).toContain('class="sd-dot edge-bottom is-extra b9"');
    expect(html).toContain('class="sd-dot edge-left l1"');
    expect(html).toContain('class="sd-dot edge-left l6"');
    expect(html).toContain('class="sd-dot edge-left is-extra l9"');
    expect(html).toContain('class="sd-dot edge-right r1"');
    expect(html).toContain('class="sd-dot edge-right r6"');
    expect(html).toContain('class="sd-dot edge-right is-extra r9"');
    expect(html).not.toContain('sd-ring');
    expect(html).toContain('id="debug-speed-slider"');
    expect(html).toContain('data-debug-audio="A"');
    expect(html).toContain('data-debug-audio="both"');
    expect(html).toContain('data-debug-audio="B"');

    const panelA = makeFakeElement('SECTION');
    const panelB = makeFakeElement('SECTION');
    const scrubber = makeFakeElement('INPUT');
    const restartBtn = makeFakeElement('BUTTON');
    const audioBtnA = makeFakeElement('BUTTON');
    audioBtnA.dataset.debugAudio = 'A';
    const scenarioBtn2 = makeFakeElement('BUTTON');
    scenarioBtn2.dataset.debugScenario = 'direct_jump_45_74';
    const bySel: Record<string, unknown> = {
      '#debug-pov-panel-A': panelA,
      '#debug-pov-panel-B': panelB,
      '#debug-scrubber': scrubber,
      '#btn-debug-restart': restartBtn,
    };
    const fakeRoot = {
      querySelector: (sel: string) => bySel[sel] ?? null,
      querySelectorAll: (sel: string) =>
        sel === '[data-debug-audio]'
          ? [audioBtnA]
          : sel === '[data-debug-scenario]'
            ? [scenarioBtn2]
            : [],
    } as unknown as HTMLElement;

    const prevRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const prevCaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
    (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = () => {};
    try {
      ctrl.bind(fakeRoot);

      // Selecting Audio Focus = Player A dims ONLY Player B.
      audioBtnA.dispatch('click', {});
      expect(panelA.classList.contains('is-audio-dimmed')).toBe(false);
      expect(panelB.classList.contains('is-audio-dimmed')).toBe(true);

      // Simulate alert flags set, then scrub backward -> all 5 alert/latch flags reset cleanly.
      const internal = ctrl as unknown as {
        dangerAudio: { A: DangerAlertAudioState; B: DangerAlertAudioState };
        roundToken: number;
        offsetMs: number;
        paintFrame: (root: HTMLElement, allowAudio: boolean) => void;
        triggerEndgame: (root: HTMLElement, nowMs: number) => void;
        endgameTriggered: boolean;
      };
      internal.dangerAudio.B.played50Alert = true;
      internal.dangerAudio.B.played70Alert = true;
      internal.dangerAudio.B.playedSuddenDeathEntry = true;
      internal.dangerAudio.B.played90LeadGapAlert = true;
      internal.dangerAudio.B.suddenDeathLatched = true;
      const prevToken = internal.roundToken;
      scrubber.value = '0';
      scrubber.dispatch('input', { target: scrubber });
      expect(internal.roundToken).toBeGreaterThan(prevToken);
      expect(internal.dangerAudio.B.played50Alert).toBe(false);
      expect(internal.dangerAudio.B.played70Alert).toBe(false);
      expect(internal.dangerAudio.B.playedSuddenDeathEntry).toBe(false);
      expect(internal.dangerAudio.B.played90LeadGapAlert).toBe(false);
      expect(internal.dangerAudio.B.suddenDeathLatched).toBe(false);

      // Restart resets flags cleanly too.
      internal.dangerAudio.B.played50Alert = true;
      internal.dangerAudio.B.played90LeadGapAlert = true;
      internal.dangerAudio.B.suddenDeathLatched = true;
      restartBtn.dispatch('click', {});
      expect(internal.dangerAudio.B.played50Alert).toBe(false);
      expect(internal.dangerAudio.B.played90LeadGapAlert).toBe(false);
      expect(internal.dangerAudio.B.suddenDeathLatched).toBe(false);
      expect(internal.offsetMs).toBe(0);

      // Switching scenarios resets flags and selects direct_jump_45_74.
      internal.dangerAudio.B.played70Alert = true;
      internal.dangerAudio.B.played90LeadGapAlert = true;
      internal.dangerAudio.B.suddenDeathLatched = true;
      scenarioBtn2.dispatch('click', {});
      expect(internal.dangerAudio.B.played70Alert).toBe(false);
      expect(internal.dangerAudio.B.played90LeadGapAlert).toBe(false);
      expect(internal.dangerAudio.B.suddenDeathLatched).toBe(false);

      // Confirm audioFocus=A suppresses warn70 audio from POV B while allowing POV A.
      soundPlay.mockClear();
      internal.offsetMs = 1500;
      internal.paintFrame(fakeRoot, true);
      expect(soundPlay).not.toHaveBeenCalledWith('warn70', expect.anything());
    } finally {
      ctrl.destroy();
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = prevRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = prevCaf;
    }
  });

  it('gates Debug Lab top button strictly behind Debug Mode, wires /debug-lab route, and scopes vignette CSS', () => {
    let debugOn = false;
    const opened = vi.fn();
    const auth = new AuthBarController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => 'play',
      () => {},
      undefined,
      undefined,
      () => debugOn,
      () => false,
      opened,
    );

    expect(auth.render(makeSnap())).not.toContain('id="btn-open-debug-lab"');
    const keyOff = auth.getRenderKey(makeSnap());
    debugOn = true;
    const htmlOn = auth.render(makeSnap());
    expect(htmlOn).toContain('id="btn-open-debug-lab"');
    expect(htmlOn.indexOf('id="btn-open-debug-lab"')).toBeGreaterThan(htmlOn.indexOf('class="sidebar-utils"'));
    expect(auth.getRenderKey(makeSnap())).not.toBe(keyOff);

    expect(parseUrlToRoute('/debug-lab', '')).toEqual({ view: 'debug_lab' });
    expect(routeToUrl({ view: 'debug_lab' })).toBe('/debug-lab');

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.debug-controls-card\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*10;/);
    expect(css).toMatch(/\.debug-pov-grid\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*1;/);
    expect(css).toMatch(/\.debug-pov-panel\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;/);
    expect(css).toMatch(/\.debug-pov-vignette\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*pointer-events:\s*none;/);
    expect(css).toMatch(/\.debug-pov-vignette\.is-sudden-death::after\s*\{[^}]*linear\s+infinite/);
    expect(css).toMatch(/\.debug-pov-header::after\s*\{/);
    expect(css).toMatch(/\.debug-pov-header\.is-sudden-death::after\s*\{[^}]*linear\s+infinite/);
    expect(css).toMatch(/\.debug-pov-header\.is-almost-done::after\s*\{/);
    expect(css).toMatch(/\.debug-pov-vignette\.is-almost-done\s*\{/);
  });

  it('does not rewrite #btn-debug-play innerHTML on repeated playback frames (prevents dropped mouse clicks)', () => {
    const ctrl = new DebugLabViewController(
      () => {},
      () => true,
      undefined,
      () => 'classic',
      undefined,
      undefined,
      () => true,
    );
    let innerHtmlWrites = 0;
    const playBtn = {
      ...makeFakeElement('BUTTON'),
      _inner: '',
      get innerHTML() {
        return this._inner;
      },
      set innerHTML(v: string) {
        innerHtmlWrites++;
        this._inner = v;
      },
    };
    const fakeRoot = {
      querySelector: (sel: string) => (sel === '#btn-debug-play' ? playBtn : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const internal = ctrl as unknown as {
      playing: boolean;
      offsetMs: number;
      syncControls: (root: HTMLElement) => void;
    };
    internal.playing = true;
    internal.offsetMs = 100;
    internal.syncControls(fakeRoot);
    expect(innerHtmlWrites).toBe(1);

    internal.offsetMs = 150;
    internal.syncControls(fakeRoot);
    internal.offsetMs = 200;
    internal.syncControls(fakeRoot);
    expect(innerHtmlWrites).toBe(1);

    internal.playing = false;
    internal.syncControls(fakeRoot);
    expect(innerHtmlWrites).toBe(2);
    ctrl.destroy();
  });

  it('renders the temporary Generate New Puzzle button and invokes callback with loading guard', async () => {
    let resolveGen!: () => void;
    const onGenerateNewDailyPuzzle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveGen = resolve;
        }),
    );
    const ctrl = new DebugLabViewController(
      () => {},
      () => true,
      undefined,
      () => 'classic',
      undefined,
      undefined,
      () => true,
      undefined,
      onGenerateNewDailyPuzzle,
    );

    const html = ctrl.render();
    expect(html).toContain('id="btn-debug-generate-daily-puzzle"');
    expect(html).toContain('Generate New Puzzle');

    const genBtn = { ...makeFakeElement('BUTTON'), disabled: false };
    const errEl = makeFakeElement('DIV');
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#btn-debug-generate-daily-puzzle'
          ? genBtn
          : sel === '#debug-daily-error'
            ? errEl
            : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    ctrl.bind(fakeRoot);
    genBtn.dispatch('click', {});
    expect(onGenerateNewDailyPuzzle).toHaveBeenCalledTimes(1);
    expect(genBtn.disabled).toBe(true);
    expect(genBtn.textContent).toBe('Generating...');

    // Second click while generating is ignored.
    genBtn.dispatch('click', {});
    expect(onGenerateNewDailyPuzzle).toHaveBeenCalledTimes(1);

    resolveGen();
    await Promise.resolve();
    await Promise.resolve();
    expect(genBtn.disabled).toBe(false);
    expect(genBtn.textContent).toBe('Generate New Puzzle');
    ctrl.destroy();
  });
});
