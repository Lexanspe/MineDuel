import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@minesweeper/client-sdk';
import type { StoredReplay } from '@minesweeper/protocol';
import { SITE_THEME_CSS_VARS } from '../../apps/web/src/settings/preferences';
import { isTextEntryEventTarget } from '../../apps/web/src/views/inputGuard';
import {
  formatReplaySpeed,
  REPLAY_SPEED_MAX,
  REPLAY_SPEED_MIN,
  REPLAY_SPEED_STOPS,
  replaySpeedToSliderIndex,
  ReplayViewController,
  resolveReplayPerspectiveUserId,
  resolveReplayPlayerOutcome,
  resolveSeriesTabDot,
  sliderIndexToReplaySpeed,
  snapReplaySpeed,
} from '../../apps/web/src/views/replayView';

function makeReplay(): StoredReplay {
  return {
    replayId: 'r_test',
    matchId: 'm_test',
    roundNumber: 1,
    mode: 'no_guess',
    isRanked: false,
    boardConfig: { width: 5, height: 5, mines: 3 },
    seed: 'seed-123',
    mines: [0, 6, 12],
    startCell: { x: 4, y: 4 },
    threeBv: 4,
    noGuessFallback: false,
    createdAtMs: 1000,
    players: [{ userId: 'u1', username: 'Alice', isGuest: false, connected: true }],
    winnerUserId: 'u1',
    reason: 'SOLVED_FIRST',
    stats: [
      {
        userId: 'u1',
        username: 'Alice',
        status: 'FINISHED',
        elapsedMs: 5000,
        completionTimeMs: 5000,
        penaltyMs: 0,
        finalTimeMs: 5000,
        threeBv: 4,
        threeBvPerSec: 0.8,
        efficiency: 100,
        clicks: { left: 4, right: 0, chord: 0, wasted: 0 },
        flagCount: 0,
        mistakeCount: 0,
        revealedSafeCount: 22,
        totalSafeCells: 22,
      },
    ],
    moves: [
      { userId: 'u1', type: 'reveal', x: 4, y: 4, offsetMs: 0 },
      { userId: 'u1', type: 'reveal', x: 4, y: 3, offsetMs: 5000 },
    ],
  };
}

function makeFakeElement(tagName = 'DIV') {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  return {
    tagName,
    value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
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
    offsetWidth: 0,
  };
}

describe('Replay speed slider, icons, and Space shortcut', () => {
  it('snaps and formats discrete replay speeds up to 10x without floating-point artifacts', () => {
    expect(REPLAY_SPEED_MIN).toBe(0.25);
    expect(REPLAY_SPEED_MAX).toBe(10);
    expect(REPLAY_SPEED_STOPS).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10]);

    expect(snapReplaySpeed(NaN)).toBe(1);
    expect(snapReplaySpeed(0)).toBe(0.25);
    expect(snapReplaySpeed(25)).toBe(10);
    expect(snapReplaySpeed(1.3000000001)).toBe(1.25);
    expect(snapReplaySpeed(1.9231)).toBe(2);
    expect(snapReplaySpeed(6.8)).toBe(6);
    expect(snapReplaySpeed(7.2)).toBe(8);
    expect(snapReplaySpeed(9.1)).toBe(10);

    expect(replaySpeedToSliderIndex(1)).toBe(3);
    expect(replaySpeedToSliderIndex(0.25)).toBe(0);
    expect(replaySpeedToSliderIndex(10)).toBe(REPLAY_SPEED_STOPS.length - 1);
    expect(sliderIndexToReplaySpeed(NaN)).toBe(1);
    expect(sliderIndexToReplaySpeed(-5)).toBe(0.25);
    expect(sliderIndexToReplaySpeed(99)).toBe(10);
    expect(sliderIndexToReplaySpeed(8)).toBe(4);
    expect(sliderIndexToReplaySpeed(12)).toBe(10);

    expect(formatReplaySpeed(0.25)).toBe('0.25x');
    expect(formatReplaySpeed(0.5)).toBe('0.5x');
    expect(formatReplaySpeed(1)).toBe('1x');
    expect(formatReplaySpeed(1.5)).toBe('1.5x');
    expect(formatReplaySpeed(1.3000000001)).toBe('1.25x');
    expect(formatReplaySpeed(1.9231)).toBe('2x');
    expect(formatReplaySpeed(4)).toBe('4x');
    expect(formatReplaySpeed(10)).toBe('10x');
  });

  it('distinguishes text-entry targets from range sliders for Space shortcut', () => {
    expect(isTextEntryEventTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isTextEntryEventTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(
      isTextEntryEventTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isTextEntryEventTarget({ tagName: 'INPUT', type: 'number' } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isTextEntryEventTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget),
    ).toBe(false);
    expect(
      isTextEntryEventTarget({ tagName: 'BUTTON' } as unknown as EventTarget),
    ).toBe(false);
  });

  it('renders speed slider and play/pause SVG icons (no square stop dot) and updates speed without resetting timestamp', () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const prevCaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();

    (globalThis as { window?: unknown }).window = {
      addEventListener: (k: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(k) ?? [];
        list.push(fn);
        winListeners.set(k, list);
      },
      removeEventListener: (k: string, fn: (ev: unknown) => void) => {
        winListeners.set(k, (winListeners.get(k) ?? []).filter((f) => f !== fn));
      },
    };
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
    (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = () => {};

    try {
      let externalModalOpen = false;
      const ctrl = new ReplayViewController(
        {} as GameClient,
        () => {},
        () => {},
        () => false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        () => externalModalOpen,
      );
      ctrl.loadLocalReplay(makeReplay());
      const html = ctrl.render();

      expect(html).toContain('id="replay-speed-slider"');
      expect(html).toContain(`max="${REPLAY_SPEED_STOPS.length - 1}"`);
      expect(html).toContain('id="replay-speed-value">1x</span>');
      expect(html).toContain('id="replay-inspect-speed-slider"');
      expect(html).toContain('id="replay-inspect-speed-value">1x</span>');
      expect(html).not.toContain('data-replay-speed=');
      expect(html).not.toContain('replay-live-dot');
      expect(html).toContain('replay-play-icon');

      const playBtn = makeFakeElement('BUTTON');
      const inspectPlayBtn = makeFakeElement('BUTTON');
      const controls = makeFakeElement('DIV');
      const speedSlider = makeFakeElement('INPUT');
      const speedValue = makeFakeElement('SPAN');
      const inspectSpeedSlider = makeFakeElement('INPUT');
      const inspectSpeedValue = makeFakeElement('SPAN');
      const scrubber = makeFakeElement('INPUT');
      const bySel: Record<string, unknown> = {
        '#btn-replay-play': playBtn,
        '#btn-replay-inspect-play': inspectPlayBtn,
        '.replay-controls': controls,
        '#replay-speed-slider': speedSlider,
        '#replay-speed-value': speedValue,
        '#replay-inspect-speed-slider': inspectSpeedSlider,
        '#replay-inspect-speed-value': inspectSpeedValue,
        '#replay-scrubber': scrubber,
      };
      const fakeRoot = {
        querySelector: (sel: string) => bySel[sel] ?? null,
        querySelectorAll: () => [],
      } as unknown as HTMLElement;

      ctrl.bind(fakeRoot);

      const dispatchSpace = (target: unknown, extra: Record<string, unknown> = {}) => {
        const preventDefault = vi.fn();
        for (const fn of winListeners.get('keydown') ?? []) {
          fn({ code: 'Space', key: ' ', target, preventDefault, ...extra });
        }
        return preventDefault;
      };

      // Space toggles play ON and shows two-bar pause SVG icon.
      expect(dispatchSpace({ tagName: 'BODY' })).toHaveBeenCalled();
      expect(playBtn.innerHTML).toContain('replay-pause-icon');
      expect((playBtn.innerHTML.match(/<rect /g) ?? [])).toHaveLength(2);
      expect(playBtn.innerHTML).not.toContain('replay-live-dot');
      expect(inspectPlayBtn.innerHTML).toContain('replay-pause-icon');

      // Mid-playback speed change preserves currentOffsetMs cleanly and syncs Inspect slider.
      const internal = ctrl as unknown as { currentOffsetMs: number; speed: number; playing: boolean };
      internal.currentOffsetMs = 2345;
      speedSlider.value = String(replaySpeedToSliderIndex(1.5));
      speedSlider.dispatch('input', { target: speedSlider });
      expect(internal.speed).toBe(1.5);
      expect(internal.currentOffsetMs).toBe(2345);
      expect(speedValue.textContent).toBe('1.5x');
      expect(speedSlider.getAttribute('aria-valuetext')).toBe('1.5x');
      expect(inspectSpeedSlider.value).toBe(String(replaySpeedToSliderIndex(1.5)));
      expect(inspectSpeedValue.textContent).toBe('1.5x');
      expect(inspectSpeedSlider.getAttribute('aria-valuetext')).toBe('1.5x');
      expect(internal.playing).toBe(true);

      // Adjusting Inspect topbar slider syncs back to the normal replay slider up to 10x.
      inspectSpeedSlider.value = String(replaySpeedToSliderIndex(10));
      inspectSpeedSlider.dispatch('input', { target: inspectSpeedSlider });
      expect(internal.speed).toBe(10);
      expect(speedSlider.value).toBe(String(REPLAY_SPEED_STOPS.length - 1));
      expect(speedValue.textContent).toBe('10x');
      expect(inspectSpeedValue.textContent).toBe('10x');

      // Space works when scrubber range input is focused.
      expect(dispatchSpace({ tagName: 'INPUT', type: 'range' })).toHaveBeenCalled();
      expect(internal.playing).toBe(false);
      expect(playBtn.innerHTML).toContain('replay-play-icon');

      // Space is ignored in text inputs, textareas, IME, repeat, or external modals.
      expect(dispatchSpace({ tagName: 'TEXTAREA' })).not.toHaveBeenCalled();
      expect(dispatchSpace({ tagName: 'INPUT', type: 'text' })).not.toHaveBeenCalled();
      expect(dispatchSpace({ tagName: 'BODY' }, { repeat: true })).not.toHaveBeenCalled();
      expect(dispatchSpace({ tagName: 'BODY' }, { isComposing: true, keyCode: 229 })).not.toHaveBeenCalled();
      externalModalOpen = true;
      expect(dispatchSpace({ tagName: 'BODY' })).not.toHaveBeenCalled();
      expect(internal.playing).toBe(false);

      // Space inside modal backdrop is also ignored.
      externalModalOpen = false;
      expect(
        dispatchSpace({
          tagName: 'BUTTON',
          closest: (sel: string) => (sel === '.modal-backdrop' ? {} : null),
        }),
      ).not.toHaveBeenCalled();
      expect(internal.playing).toBe(false);

      ctrl.destroy();
      expect(winListeners.get('keydown') ?? []).toHaveLength(0);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = prevRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = prevCaf;
    }
  });

  it('resolves replay endgame outcomes accurately for solo, MP, forfeit, and draw', () => {
    const soloReplay = makeReplay();
    expect(resolveReplayPlayerOutcome(soloReplay, 'u1', 'FINISHED')).toBe('win');
    expect(
      resolveReplayPlayerOutcome({ ...soloReplay, winnerUserId: null }, 'u1', 'LOST_MINE'),
    ).toBe('loss');

    const mpReplay: StoredReplay = {
      ...soloReplay,
      players: [
        { userId: 'u1', username: 'Alice', isGuest: false, connected: true },
        { userId: 'u2', username: 'Bob', isGuest: false, connected: true },
      ],
      winnerUserId: 'u1',
    };
    expect(resolveReplayPlayerOutcome(mpReplay, 'u1', 'FINISHED')).toBe('win');
    expect(resolveReplayPlayerOutcome(mpReplay, 'u2', 'FINISHED')).toBe('loss');
    expect(resolveReplayPlayerOutcome(mpReplay, 'u2', 'LOST_MINE')).toBe('loss');
    expect(resolveReplayPlayerOutcome(mpReplay, 'u2', 'FORFEITED')).toBe('loss');
    expect(
      resolveReplayPlayerOutcome({ ...mpReplay, winnerUserId: null }, 'u1', 'ENDED'),
    ).toBe('draw');
  });

  it('plays endgame animations at final tick (static in normal view, camera settle in Inspect) and cancels cleanly', () => {
    const prevRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const prevCaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
    const prevNow = performance.now.bind(performance);
    let nextRafId = 1;
    const rafCallbacks = new Map<number, (now: number) => void>();
    const cancelledIds: number[] = [];
    let mockNow = 1000;

    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (
      cb: (now: number) => void,
    ) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    };
    (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = (id: number) => {
      cancelledIds.push(id);
      rafCallbacks.delete(id);
    };
    performance.now = () => mockNow;

    try {
      const ctrl = new ReplayViewController(
        {} as GameClient,
        () => {},
        () => {},
        () => true,
      );
      ctrl.loadLocalReplay(makeReplay());

      const scrubber = makeFakeElement('INPUT');
      const restartBtn = makeFakeElement('BUTTON');
      const fakeRoot = {
        querySelector: (sel: string) =>
          sel === '#replay-scrubber'
            ? scrubber
            : sel === '#btn-replay-restart'
              ? restartBtn
              : null,
        querySelectorAll: () => [],
      } as unknown as HTMLElement;

      const normalRenderer = {
        render: vi.fn(),
        triggerRoundFinish: vi.fn(),
        hasActiveAnimations: vi.fn(() => true),
        resetAnimations: vi.fn(),
        animateToCenter: vi.fn(),
        destroy: vi.fn(),
      };
      const inspectRenderer = {
        render: vi.fn(),
        triggerRoundFinish: vi.fn(),
        hasActiveAnimations: vi.fn(() => true),
        resetAnimations: vi.fn(),
        animateToCenter: vi.fn(),
        setCameraInputLocked: vi.fn(),
        destroy: vi.fn(),
      };

      const internal = ctrl as unknown as {
        renderers: Array<typeof normalRenderer>;
        inspectRenderer: typeof inspectRenderer | null;
        inspectPlayerIdx: number | null;
        playing: boolean;
        endgameAnimActive: boolean;
        endgameRafId: number | null;
        currentOffsetMs: number;
        durationMs: number;
        startPlaybackLoop: (root: HTMLElement) => void;
        cancelEndgameAnimations: (reset?: boolean) => void;
      };

      // Normal view: triggers endgame animation with zero camera zoom/pan call.
      ctrl.bind(fakeRoot);
      internal.renderers = [normalRenderer];
      internal.currentOffsetMs = internal.durationMs - 10;
      internal.playing = true;
      internal.startPlaybackLoop(fakeRoot);

      const firstTick = [...rafCallbacks.values()][0]!;
      rafCallbacks.clear();
      mockNow += 50;
      firstTick(mockNow);

      expect(internal.playing).toBe(false);
      expect(internal.endgameAnimActive).toBe(true);
      expect(normalRenderer.triggerRoundFinish).toHaveBeenCalledWith('win', mockNow);
      expect(normalRenderer.animateToCenter).not.toHaveBeenCalled();
      expect(internal.endgameRafId).not.toBeNull();

      // Scrubbing cancels active endgame animation and resets renderers.
      scrubber.value = '1000';
      scrubber.dispatch('input', { target: scrubber });
      expect(internal.endgameAnimActive).toBe(false);
      expect(internal.endgameRafId).toBeNull();
      expect(normalRenderer.resetAnimations).toHaveBeenCalledTimes(1);
      expect(cancelledIds.length).toBeGreaterThan(0);

      // Inspect mode: reaching final tick triggers both endgame FX and camera settle with lockInput.
      normalRenderer.triggerRoundFinish.mockClear();
      inspectRenderer.triggerRoundFinish.mockClear();
      internal.inspectPlayerIdx = 0;
      internal.inspectRenderer = inspectRenderer;
      internal.currentOffsetMs = internal.durationMs - 10;
      internal.playing = true;
      rafCallbacks.clear();
      internal.startPlaybackLoop(fakeRoot);

      const inspectTick = [...rafCallbacks.values()][0]!;
      rafCallbacks.clear();
      mockNow += 50;
      inspectTick(mockNow);

      expect(internal.endgameAnimActive).toBe(true);
      expect(normalRenderer.triggerRoundFinish).toHaveBeenCalledWith('win', mockNow);
      expect(inspectRenderer.triggerRoundFinish).toHaveBeenCalledWith('win', mockNow);
      expect(inspectRenderer.animateToCenter).toHaveBeenCalledTimes(1);
      expect(inspectRenderer.animateToCenter.mock.calls[0]?.[0]).toBe(1);
      expect(inspectRenderer.animateToCenter.mock.calls[0]?.[3]).toMatchObject({ lockInput: true });

      // Restart button cancels active endgame animations cleanly.
      inspectRenderer.resetAnimations.mockClear();
      inspectRenderer.setCameraInputLocked.mockClear();
      restartBtn.dispatch('click', {});
      expect(internal.endgameAnimActive).toBe(false);
      expect(inspectRenderer.setCameraInputLocked).toHaveBeenCalledWith(false);
      expect(inspectRenderer.resetAnimations).toHaveBeenCalledTimes(1);
      expect(internal.currentOffsetMs).toBe(0);

      // Destroy cancels any active endgame animation loop cleanly.
      internal.endgameAnimActive = true;
      internal.endgameRafId = 999;
      ctrl.destroy();
      expect(internal.endgameAnimActive).toBe(false);
      expect(cancelledIds).toContain(999);
    } finally {
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = prevRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = prevCaf;
      performance.now = prevNow;
    }
  });

  it('resolves replay perspective and semantic win/loss/draw tab dots independently of site theme', async () => {
    const base = makeReplay();
    const players = [
      { userId: 'u_a', username: 'Alice', isGuest: false, connected: true },
      { userId: 'u_b', username: 'Bob', isGuest: false, connected: true },
    ];
    const r1: StoredReplay = { ...base, replayId: 'g1', roundNumber: 1, players, winnerUserId: 'u_a' };
    const r2: StoredReplay = { ...base, replayId: 'g2', roundNumber: 2, players, winnerUserId: 'u_b' };
    const r3: StoredReplay = { ...base, replayId: 'g3', roundNumber: 3, players, winnerUserId: null };

    // Explicit opponent profile perspective overrides logged-in participant.
    expect(resolveReplayPerspectiveUserId(r1, 'u_b', 'u_a')).toBe('u_b');
    expect(resolveSeriesTabDot(r1, 0, 'u_b').dotCls).toBe('is-loss');
    expect(resolveSeriesTabDot(r2, 1, 'u_b').dotCls).toBe('is-win');
    expect(resolveSeriesTabDot(r3, 2, 'u_b').dotCls).toBe('is-draw');

    // Own profile / history / post-match perspective uses logged-in user.
    expect(resolveReplayPerspectiveUserId(r1, 'u_a', 'u_a')).toBe('u_a');
    expect(resolveSeriesTabDot(r1, 0, 'u_a').dotCls).toBe('is-win');
    expect(resolveSeriesTabDot(r2, 1, 'u_a').dotCls).toBe('is-loss');

    // Neutral/direct URL fallback: logged-in participant wins over Player 1; spectator/guest falls back to Player 1.
    expect(resolveReplayPerspectiveUserId(r1, null, 'u_b')).toBe('u_b');
    expect(resolveReplayPerspectiveUserId(r1, 'u_non_participant', 'u_b')).toBe('u_b');
    expect(resolveReplayPerspectiveUserId(r1, null, 'u_spectator')).toBe('u_a');
    expect(resolveReplayPerspectiveUserId(r1, null, null)).toBe('u_a');

    // Preloaded series renders opponent perspective dots immediately and preserves perspective on round switch.
    const byId = new Map<string, StoredReplay>([
      ['g1', r1],
      ['g2', r2],
      ['g3', r3],
    ]);
    const onSeriesRoundChange = vi.fn();
    const fakeClient = {
      fetchReplay: async (id: string) => {
        const found = byId.get(id);
        if (!found) throw new Error('missing');
        return found;
      },
      getSnapshot: () => ({ user: { userId: 'u_a', username: 'Alice', isGuest: false } }),
    } as unknown as GameClient;

    const ctrl = new ReplayViewController(
      fakeClient,
      () => {},
      () => {},
      () => false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      onSeriesRoundChange,
    );
    await ctrl.load('g1', ['g1', 'g2', 'g3'], 'u_b');
    await Promise.resolve();
    await Promise.resolve();

    const html = ctrl.render();
    expect(html).toContain('data-replay-round-idx="0"');
    expect(html).toMatch(/data-replay-round-idx="0"[\s\S]*?replay-tab-dot is-loss/);
    expect(html).toMatch(/data-replay-round-idx="1"[\s\S]*?replay-tab-dot is-win/);
    expect(html).toMatch(/data-replay-round-idx="2"[\s\S]*?replay-tab-dot is-draw/);

    const nextBtn = makeFakeElement('BUTTON');
    const fakeRoot = {
      querySelector: (sel: string) => (sel === '#btn-replay-next-round' ? nextBtn : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    ctrl.bind(fakeRoot);
    nextBtn.dispatch('click', {});
    expect(onSeriesRoundChange).toHaveBeenCalledWith('g2', ['g1', 'g2', 'g3'], 'u_b');
    ctrl.destroy();

    // Fixed semantic result variables stay outside SITE_THEME_CSS_VARS.
    expect(SITE_THEME_CSS_VARS).not.toContain('--result-win' as never);
    expect(SITE_THEME_CSS_VARS).not.toContain('--result-loss' as never);
    expect(SITE_THEME_CSS_VARS).not.toContain('--result-draw' as never);

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.replay-tab-dot\.is-win\s*\{\s*background:\s*var\(--result-win\);\s*\}/);
    expect(css).toMatch(/\.replay-tab-dot\.is-loss\s*\{\s*background:\s*var\(--result-loss\);\s*\}/);
    expect(css).toMatch(/\.replay-tab-dot\.is-draw\s*\{\s*background:\s*var\(--result-draw\);\s*\}/);
  });

  it('hides and removes the Inspect overlay synchronously before destroying the renderer on match-start transition', () => {
    const ctrl = new ReplayViewController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
    );
    const events: string[] = [];
    const overlay = {
      hidden: false,
      remove: () => {
        events.push('remove');
      },
    };
    const fakeRenderer = {
      setCameraInputLocked: () => {},
      destroy: () => {
        events.push(`destroy:hidden=${String(overlay.hidden)}`);
      },
    };
    const internals = ctrl as unknown as {
      inspectPlayerIdx: number | null;
      inspectRenderer: typeof fakeRenderer | null;
    };
    internals.inspectPlayerIdx = 0;
    internals.inspectRenderer = fakeRenderer;

    const fakeRoot = {
      querySelector: (sel: string) => (sel === '#replay-inspect-overlay' ? overlay : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    expect(ctrl.isInspectOpen()).toBe(true);
    ctrl.dismissInspectForTransition(fakeRoot);
    expect(ctrl.isInspectOpen()).toBe(false);
    expect(overlay.hidden).toBe(true);
    expect(events).toEqual(['remove', 'destroy:hidden=true']);

    // Re-binding Replay also hides any stale overlay before tearing down its renderer.
    events.length = 0;
    overlay.hidden = false;
    internals.inspectPlayerIdx = 0;
    internals.inspectRenderer = fakeRenderer;
    ctrl.bind(fakeRoot);
    expect(ctrl.isInspectOpen()).toBe(false);
    expect(overlay.hidden).toBe(true);
    expect(events).toEqual(['destroy:hidden=true']);
  });
});
