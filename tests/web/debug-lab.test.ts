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
  evaluateMatchProgressState,
  resolveDangerAlertSound,
  type DangerAlertAudioState,
} from '../../apps/web/src/views/matchView';

function simulateScenarioAlerts(scenario: DebugScenarioDefinition, roundKey: string) {
  const stateA: DangerAlertAudioState = {
    roundKey: null,
    played90Alert: false,
    played95Alert: false,
    playedBoth90Alert: false,
  };
  const stateB: DangerAlertAudioState = {
    roundKey: null,
    played90Alert: false,
    played95Alert: false,
    playedBoth90Alert: false,
  };
  const playedA: string[] = [];
  const playedB: string[] = [];

  for (const step of scenario.steps) {
    const frame = sampleDebugScenarioFrame(scenario, step.atMs);
    const evalA = evaluateMatchProgressState({
      myProgress: frame.playerA.progressPct,
      opponentProgress: frame.playerB.progressPct,
      isLive: frame.isLive,
      dangerAlertEnabled: true,
      opponentEliminated: frame.playerB.status === 'LOST_MINE',
    });
    const evalB = evaluateMatchProgressState({
      myProgress: frame.playerB.progressPct,
      opponentProgress: frame.playerA.progressPct,
      isLive: frame.isLive,
      dangerAlertEnabled: true,
      opponentEliminated: frame.playerA.status === 'LOST_MINE',
    });
    const cueA = resolveDangerAlertSound(stateA, roundKey, evalA.dangerLevel);
    const cueB = resolveDangerAlertSound(stateB, roundKey, evalB.dangerLevel);
    if (cueA) playedA.push(cueA);
    if (cueB) playedB.push(cueB);
  }
  return { playedA, playedB };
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
      'danger_90_95',
      'direct_jump_85_97',
      'lead_swap_ping_pong',
      'tie_standoff',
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

  it('produces exact expected alert/leader behavior across all 6 scenarios', () => {
    // 1. 90% / 95% Danger Alert: both cues once on B, never on A.
    expect(simulateScenarioAlerts(getDebugScenario('danger_90_95'), 's1:1')).toEqual({
      playedA: [],
      playedB: ['danger90', 'danger95'],
    });

    // 2. Direct Jump (85% -> 97%): ONLY danger95 plays on B (never danger90).
    expect(simulateScenarioAlerts(getDebugScenario('direct_jump_85_97'), 's2:1')).toEqual({
      playedA: [],
      playedB: ['danger95'],
    });

    // 3. Relentless Lead Swap (90%+ Ping-Pong): enters Both 90+ once with both90Drop and zero 95% spike across swaps.
    expect(simulateScenarioAlerts(getDebugScenario('lead_swap_ping_pong'), 's3:1')).toEqual({
      playedA: ['both90Drop'],
      playedB: ['danger90', 'both90Drop'],
    });

    // 4. Tie Standoff: no leader wrap while tied at 90% and 95%, and continuous Both 90+ scaling climbs smoothly.
    const tie = getDebugScenario('tie_standoff');
    const tie90 = sampleDebugScenarioFrame(tie, 1200);
    const tie95 = sampleDebugScenarioFrame(tie, 3400);
    const evalTie90 = evaluateMatchProgressState({
      myProgress: tie90.playerA.progressPct,
      opponentProgress: tie90.playerB.progressPct,
      isLive: tie90.isLive,
      dangerAlertEnabled: true,
    });
    const evalTie95 = evaluateMatchProgressState({
      myProgress: tie95.playerA.progressPct,
      opponentProgress: tie95.playerB.progressPct,
      isLive: tie95.isLive,
      dangerAlertEnabled: true,
    });
    expect(evalTie90.leader).toBe('none');
    expect(evalTie90.selfLeaderHighlight).toBe(false);
    expect(evalTie90.oppLeaderHighlight).toBe(false);
    expect(evalTie90.dangerLevel).toBe('both90');
    expect(evalTie95.leader).toBe('none');
    expect(evalTie95.dangerLevel).toBe('both90');
    expect(evalTie95.suddenDeath!.bpm).toBeGreaterThan(evalTie90.suddenDeath!.bpm);

    // 5. Comeback / Late Mine: A hits mine at 97% in Classic mode, then B ties (clearing B danger) and wins.
    const comeback = getDebugScenario('comeback_late_mine');
    expect(comeback.mode).toBe('classic');
    const mineStep = sampleDebugScenarioFrame(comeback, 4000);
    expect(mineStep.playerA.mineHitNow).toBe(true);
    expect(mineStep.playerA.cells.includes('mine_hit')).toBe(true);
    const tiedComeback = sampleDebugScenarioFrame(comeback, 6500);
    const tiedComebackEval = evaluateMatchProgressState({
      myProgress: tiedComeback.playerB.progressPct,
      opponentProgress: tiedComeback.playerA.progressPct,
      isLive: tiedComeback.isLive,
      dangerAlertEnabled: true,
    });
    expect(tiedComebackEval.leader).toBe('none');
    expect(tiedComebackEval.dangerLevel).toBe('both90');
    const finalComeback = sampleDebugScenarioFrame(comeback, comeback.finishAtMs);
    expect(finalComeback.isLive).toBe(false);
    expect(finalComeback.winner).toBe('B');

    // 6. Close Finish: ends cleanly with isLive=false so danger alerts clear into endgame.
    const close = getDebugScenario('close_finish_cut');
    const closePeak = sampleDebugScenarioFrame(close, 2800);
    expect(closePeak.isLive).toBe(true);
    expect(closePeak.playerA.progressPct).toBeGreaterThanOrEqual(95);
    expect(closePeak.playerB.progressPct).toBeGreaterThanOrEqual(95);
    const closeEnd = sampleDebugScenarioFrame(close, close.finishAtMs);
    expect(closeEnd.isLive).toBe(false);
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
    scenarioBtn2.dataset.debugScenario = 'direct_jump_85_97';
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

      // Simulate alert flags set, then scrub backward -> all 3 alert flags reset cleanly and heartbeat stops.
      const internal = ctrl as unknown as {
        dangerAudio: { A: DangerAlertAudioState; B: DangerAlertAudioState };
        heartbeat: { isActive: () => boolean; update: (a: boolean, p: number, g: number) => void };
        roundToken: number;
        offsetMs: number;
        paintFrame: (root: HTMLElement, allowAudio: boolean) => void;
      };
      internal.dangerAudio.B.played90Alert = true;
      internal.dangerAudio.B.played95Alert = true;
      internal.dangerAudio.B.playedBoth90Alert = true;
      internal.heartbeat.update(true, 700, 0.9);
      expect(internal.heartbeat.isActive()).toBe(true);
      const prevToken = internal.roundToken;
      scrubber.value = '0';
      scrubber.dispatch('input', { target: scrubber });
      expect(internal.roundToken).toBeGreaterThan(prevToken);
      expect(internal.dangerAudio.B.played90Alert).toBe(false);
      expect(internal.dangerAudio.B.played95Alert).toBe(false);
      expect(internal.dangerAudio.B.playedBoth90Alert).toBe(false);
      expect(internal.heartbeat.isActive()).toBe(false);

      // Restart resets flags and stops heartbeat too.
      internal.dangerAudio.B.played90Alert = true;
      internal.dangerAudio.B.playedBoth90Alert = true;
      internal.heartbeat.update(true, 700, 0.9);
      restartBtn.dispatch('click', {});
      expect(internal.dangerAudio.B.played90Alert).toBe(false);
      expect(internal.dangerAudio.B.playedBoth90Alert).toBe(false);
      expect(internal.heartbeat.isActive()).toBe(false);
      expect(internal.offsetMs).toBe(0);

      // Switching scenarios resets flags and selects direct_jump_85_97.
      internal.dangerAudio.B.played95Alert = true;
      internal.dangerAudio.B.playedBoth90Alert = true;
      scenarioBtn2.dispatch('click', {});
      expect(internal.dangerAudio.B.played95Alert).toBe(false);
      expect(internal.dangerAudio.B.playedBoth90Alert).toBe(false);

      // Confirm audioFocus=A suppresses danger95 audio from POV B while allowing POV A.
      soundPlay.mockClear();
      internal.offsetMs = 1500;
      internal.paintFrame(fakeRoot, true);
      expect(soundPlay).not.toHaveBeenCalledWith('danger95', expect.anything());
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
    expect(htmlOn.indexOf('id="btn-open-debug-lab"')).toBeLessThan(htmlOn.indexOf('class="topbar-nav"'));
    expect(auth.getRenderKey(makeSnap())).not.toBe(keyOff);

    expect(parseUrlToRoute('/debug-lab', '')).toEqual({ view: 'debug_lab' });
    expect(routeToUrl({ view: 'debug_lab' })).toBe('/debug-lab');

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.debug-pov-panel\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;/);
    expect(css).toMatch(/\.debug-pov-vignette\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*pointer-events:\s*none;/);
    expect(css).toMatch(/\.debug-pov-header::after\s*\{/);
  });
});
