import { describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@minesweeper/client-sdk';
import type { StoredReplay } from '@minesweeper/protocol';
import { isTextEntryEventTarget } from '../../apps/web/src/views/inputGuard';
import {
  formatReplaySpeed,
  REPLAY_SPEED_MAX,
  REPLAY_SPEED_MIN,
  REPLAY_SPEED_STEP,
  ReplayViewController,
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
  it('snaps and formats replay speeds cleanly without floating-point artifacts', () => {
    expect(REPLAY_SPEED_MIN).toBe(0.25);
    expect(REPLAY_SPEED_MAX).toBe(4);
    expect(REPLAY_SPEED_STEP).toBe(0.25);

    expect(snapReplaySpeed(NaN)).toBe(1);
    expect(snapReplaySpeed(0)).toBe(0.25);
    expect(snapReplaySpeed(10)).toBe(4);
    expect(snapReplaySpeed(1.3000000001)).toBe(1.25);
    expect(snapReplaySpeed(1.9231)).toBe(2);

    expect(formatReplaySpeed(0.25)).toBe('0.25x');
    expect(formatReplaySpeed(0.5)).toBe('0.5x');
    expect(formatReplaySpeed(1)).toBe('1x');
    expect(formatReplaySpeed(1.5)).toBe('1.5x');
    expect(formatReplaySpeed(1.3000000001)).toBe('1.25x');
    expect(formatReplaySpeed(1.9231)).toBe('2x');
    expect(formatReplaySpeed(4)).toBe('4x');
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
      expect(html).toContain('id="replay-speed-value">1x</span>');
      expect(html).not.toContain('data-replay-speed=');
      expect(html).not.toContain('replay-live-dot');
      expect(html).toContain('replay-play-icon');

      const playBtn = makeFakeElement('BUTTON');
      const inspectPlayBtn = makeFakeElement('BUTTON');
      const controls = makeFakeElement('DIV');
      const speedSlider = makeFakeElement('INPUT');
      const speedValue = makeFakeElement('SPAN');
      const scrubber = makeFakeElement('INPUT');
      const bySel: Record<string, unknown> = {
        '#btn-replay-play': playBtn,
        '#btn-replay-inspect-play': inspectPlayBtn,
        '.replay-controls': controls,
        '#replay-speed-slider': speedSlider,
        '#replay-speed-value': speedValue,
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

      // Mid-playback speed change preserves currentOffsetMs cleanly.
      const internal = ctrl as unknown as { currentOffsetMs: number; speed: number; playing: boolean };
      internal.currentOffsetMs = 2345;
      speedSlider.value = '1.75';
      speedSlider.dispatch('input', { target: speedSlider });
      expect(internal.speed).toBe(1.75);
      expect(internal.currentOffsetMs).toBe(2345);
      expect(speedValue.textContent).toBe('1.75x');
      expect(speedSlider.getAttribute('aria-valuetext')).toBe('1.75x');
      expect(internal.playing).toBe(true);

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
});
