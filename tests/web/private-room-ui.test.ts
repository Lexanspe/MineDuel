import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { RoomSnapshot } from '@minesweeper/protocol';
import { LobbyViewController } from '../../apps/web/src/views/lobbyView';
import { formatQueueEta } from '../../apps/web/src/views/format';
import { RoomViewController, copyTextToClipboard } from '../../apps/web/src/views/roomView';
import {
  WHEEL_BOUND_TOAST_MS,
  bindWheelNumberInputs,
  stepBoundedInteger,
} from '../../apps/web/src/views/wheelNumberInput';

function makeRoom(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    roomCode: 'AB12CD',
    config: {
      mode: 'no_guess',
      boardConfig: { width: 16, height: 16, mines: 40 },
      bestOf: 3,
    },
    members: [
      {
        userId: 'u_host',
        username: 'HostPlayer',
        isGuest: false,
        noGuessElo: 1200,
        classicElo: 1200,
        isHost: true,
        ready: true,
        connected: true,
      },
      {
        userId: 'u_guest',
        username: 'GuestPlayer',
        isGuest: true,
        isHost: false,
        ready: false,
        connected: true,
      },
    ],
    status: 'LOBBY',
    activeMatchId: null,
    sharePath: '/?room=AB12CD',
    createdAtMs: 0,
    ...overrides,
  };
}

function makeSnapshot(userId: string, room: RoomSnapshot | null = null): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: 'tok',
    user: {
      userId,
      username: userId === 'u_host' ? 'HostPlayer' : 'GuestPlayer',
      isGuest: userId !== 'u_host',
      createdAtMs: 0,
    },
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };
}

describe('Minimal Lobby Private Room card & in-room configuration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('renders streamlined Play view with single primary CTA, Solo Play second, minimal Private Room third, and separate Leaderboard/History tabs', () => {
    const fakeClient = {
      getServerNowMs: () => 0,
    } as unknown as GameClient;
    const lobby = new LobbyViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
      () => 'Best 42.10s',
    );
    // Home dashboard defaults with profile strip, Daily Challenge (board streak only), and stats card
    const homeHtml = lobby.render(makeSnapshot('u_host'));
    expect(homeHtml).toContain('id="home-tab-root"');
    expect(homeHtml).toContain('id="home-login-streak"');
    expect(homeHtml).toContain('id="home-daily-card"');
    expect(homeHtml).toContain('id="home-stats-card"');
    expect(homeHtml).not.toContain('id="btn-play-find-match"');

    lobby.setActiveTab('play');
    const html = lobby.render(makeSnapshot('u_host'));
    expect(html).not.toContain('id="card-open-daily"');

    // Single bright green primary CTA on Play view
    const primaryMatches = html.match(/btn-primary/g) ?? [];
    expect(primaryMatches).toHaveLength(1);
    expect(html).toContain('class="btn btn-primary play-cta-btn" id="btn-play-find-match"');

    // Section ordering: Quick Match -> Solo Play -> Private Room
    const qmIdx = html.indexOf('1v1 Quick Match');
    const soloIdx = html.indexOf('Solo Play');
    const roomIdx = html.indexOf('Private Room');
    expect(qmIdx).toBeGreaterThan(-1);
    expect(soloIdx).toBeGreaterThan(qmIdx);
    expect(roomIdx).toBeGreaterThan(soloIdx);

    // Segmented Mode and Queue controls
    expect(html).toContain('id="btn-mode-ng"');
    expect(html).toContain('id="btn-mode-classic"');
    expect(html).toContain('id="btn-tier-ranked"');
    expect(html).toContain('id="btn-tier-unranked"');

    // Solo local best summary shown
    expect(html).toContain('Best 42.10s');
    expect(html).not.toContain('Best 42.10s · Int');
    expect(html).toContain('id="btn-open-solo"');
    expect(html).toContain('>New Game</button>');
    expect(html).not.toContain('id="btn-resume-solo"');

    // When a saved unfinished Solo run exists, show prominent Resume · M:SS beside New Game (still only 1 btn-primary!)
    const lobbyWithSaved = new LobbyViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
      () => 'Best 42.10s',
      undefined,
      () => ({
        version: 1,
        runId: 'solo_saved_1',
        mode: 'no_guess',
        preset: 'intermediate',
        boardConfig: { width: 16, height: 16, mines: 40 },
        seed: 'abc',
        noGuessFallback: false,
        isSeedReplay: false,
        startCell: { x: 0, y: 0 },
        mines: [],
        revealed: [],
        flagged: [],
        explodedMines: [],
        mistakeCount: 0,
        penaltyMs: 0,
        clicks: { left: 1, right: 0, chord: 0, wasted: 0 },
        moves: [],
        elapsedMs: 42_500,
        timerStarted: true,
        savedAtMs: 1000,
      }),
      () => {},
    );
    lobbyWithSaved.setActiveTab('play');
    const savedHtml = lobbyWithSaved.render(makeSnapshot('u_host'));
    expect(savedHtml.match(/btn-primary/g) ?? []).toHaveLength(1);
    expect(savedHtml).toContain('id="btn-resume-solo"');
    expect(savedHtml).toContain('Resume · 0:42');
    expect(savedHtml).toContain('Paused: No-Guess · 16×16 · 0:42');

    // Leaderboard & Recent Matches removed from Play view
    expect(html).not.toContain('id="leaderboard-tab-root"');
    expect(html).not.toContain('id="history-tab-root"');
    expect(html).not.toContain('Your Recent Matches');

    // Minimal Private Room card with secondary Create Room button and zero config controls
    const cardHtml = html.slice(roomIdx);
    expect(cardHtml).toContain('id="btn-create-room"');
    expect(cardHtml).toContain('>Create Room</button>');
    expect(cardHtml).not.toContain('btn-primary');
    expect(cardHtml).toContain('id="join-room-code"');
    expect(cardHtml).toContain('placeholder="Room code"');
    expect(cardHtml).toContain('id="btn-join-room"');
    expect(cardHtml).toContain('>Join</button>');
    expect(cardHtml).not.toContain('data-preset=');
    expect(cardHtml).not.toContain('custom-mode');
    expect(cardHtml).not.toContain('custom-bestof');
    expect(cardHtml).not.toContain('custom-width');
    expect(cardHtml).not.toContain('custom-height');
    expect(cardHtml).not.toContain('custom-mines');
    expect(cardHtml).not.toContain('Beginner');
    expect(cardHtml).not.toContain('Intermediate');
    expect(cardHtml).not.toContain('Expert');

    // Dedicated Leaderboard tab
    lobby.setActiveTab('leaderboard');
    const lbHtml = lobby.render(makeSnapshot('u_host'));
    expect(lbHtml).toContain('id="leaderboard-tab-root"');
    expect(lbHtml).toContain('id="tab-lb-ng"');
    expect(lbHtml).toContain('id="tab-lb-classic"');
    expect(lbHtml).toContain('id="btn-refresh-data"');
    expect(lbHtml).not.toContain('id="btn-play-find-match"');

    // Dedicated History tab (empty, signed-out, and BO3 series replay button + outcome coloring)
    lobby.setActiveTab('history');
    const emptyHistoryHtml = lobby.render(makeSnapshot('u_host'));
    expect(emptyHistoryHtml).toContain('id="history-tab-root"');
    expect(emptyHistoryHtml).toContain('No matches played yet.');
    expect(emptyHistoryHtml).toContain('id="btn-history-go-play"');

    const signedOutSnap: ClientSnapshot = { ...makeSnapshot('u_host'), user: null, token: null };
    const signedOutHistoryHtml = lobby.render(signedOutSnap);
    expect(signedOutHistoryHtml).toContain('Sign in to view your match history and replays.');
    expect(signedOutHistoryHtml).toContain('id="btn-history-signin"');

    (lobby as unknown as { recentMatches: unknown[] }).recentMatches = [
      {
        matchId: 'm_bo3',
        mode: 'no_guess',
        isRanked: true,
        boardConfig: { width: 16, height: 16, mines: 40 },
        bestOf: 3,
        players: [
          { userId: 'u_host', username: 'HostPlayer', isGuest: false },
          { userId: 'u_opp', username: 'RivalPro', isGuest: false },
        ],
        winnerUserId: 'u_host',
        finalScores: { u_host: 2, u_opp: 1 },
        replayIds: ['rep_1', 'rep_2', 'rep_3'],
        createdAtMs: 0,
        endedAtMs: 1000,
      },
    ];
    const populatedHistoryHtml = lobby.render(makeSnapshot('u_host'));
    expect(populatedHistoryHtml).toContain('class="history-outcome is-win">Win</span>');
    expect(populatedHistoryHtml).toContain('RivalPro');
    expect(populatedHistoryHtml).toContain('2:1');
    expect(populatedHistoryHtml).toContain('BO3');
    expect(populatedHistoryHtml).toContain('data-replay-ids="rep_1,rep_2,rep_3"');
    expect(populatedHistoryHtml).toContain('>Replays (3)</button>');
  });

  it('renders and surgically patches mobile online count inside the Play 1v1 Quick Match card header without changing getRenderKey', () => {
    const fakeClient = {
      getServerNowMs: () => 0,
    } as unknown as GameClient;
    const lobby = new LobbyViewController(fakeClient, () => {}, () => {}, () => {});
    lobby.setActiveTab('play');

    const nullSnap = makeSnapshot('u_host');
    const liveSnap: ClientSnapshot = { ...nullSnap, onlineCount: 7 };
    expect(lobby.getRenderKey(liveSnap)).toBe(lobby.getRenderKey(nullSnap));

    const hiddenHtml = lobby.render(nullSnap);
    expect(hiddenHtml).toMatch(/id="play-online-indicator"[^>]*hidden/);

    const shownHtml = lobby.render(liveSnap);
    expect(shownHtml).toContain('id="play-online-count">7</span> online');
    expect(shownHtml).not.toMatch(/id="play-online-indicator"[^>]*hidden/);

    const attrs = new Map<string, string>();
    const indicator = {
      hidden: true,
      setAttribute: (k: string, v: string) => attrs.set(k, v),
    };
    const countEl = { textContent: '' };
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#play-online-indicator' ? indicator : sel === '#play-online-count' ? countEl : null,
    } as unknown as HTMLElement;

    lobby.patchOnlineCount(fakeRoot, { ...nullSnap, onlineCount: 1 });
    expect(indicator.hidden).toBe(false);
    expect(countEl.textContent).toBe('1');
    expect(attrs.get('aria-label')).toBe('1 player online');

    lobby.patchOnlineCount(fakeRoot, nullSnap);
    expect(indicator.hidden).toBe(true);
    expect(countEl.textContent).toBe('');
  });

  it('shows 4 presets, hides custom inputs on standard preset, removes duplicate Host badge, and shows read-only view for guests', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
    const room = makeRoom();
    const roomView = new RoomViewController({} as GameClient, () => {});

    const hostHtml = roomView.render(makeSnapshot('u_host', room));
    expect(hostHtml).toContain('data-room-preset="beginner"');
    expect(hostHtml).toContain('data-room-preset="intermediate"');
    expect(hostHtml).toContain('data-room-preset="expert"');
    expect(hostHtml).toContain('data-room-preset="custom"');
    expect(hostHtml).toContain('id="room-mode"');
    expect(hostHtml).toContain('id="room-bestof"');
    // Standard preset hides custom inputs & apply button
    expect(hostHtml).not.toContain('id="room-width"');
    expect(hostHtml).not.toContain('id="room-height"');
    expect(hostHtml).not.toContain('id="room-mines"');
    expect(hostHtml).not.toContain('id="btn-apply-board"');
    expect(hostHtml).toContain('Changing settings resets opponent ready status.');
    expect(hostHtml).toMatch(/data-room-preset="intermediate" aria-pressed="true"/);

    // Host row shows dedicated amber Host badge (no duplicate left pill or green Online); unready guest shows Not Ready
    expect((hostHtml.match(/>Host</g) ?? [])).toHaveLength(1);
    expect(hostHtml).toContain('class="room-status-tag is-host">Host</span>');
    expect(hostHtml).toContain('class="room-status-tag is-not-ready">Not Ready</span>');
    expect(hostHtml).not.toContain('>Online</span>');
    // Host sees Kick button strictly next to guest (never next to host).
    expect((hostHtml.match(/data-room-kick=/g) ?? [])).toHaveLength(1);
    expect(hostHtml).toContain('data-room-kick="u_guest"');
    expect(hostHtml).not.toContain('data-room-kick="u_host"');

    // Guest sees read-only summary and zero Kick buttons
    const guestHtmlCheck = roomView.render(makeSnapshot('u_guest', room));
    expect(guestHtmlCheck).not.toContain('data-room-kick=');

    // Clicking Kick invokes client.kickRoomPlayer(targetUserId).
    const kickRoomPlayer = vi.fn();
    const hostSnap = makeSnapshot('u_host', room);
    const kickView = new RoomViewController(
      { getSnapshot: () => hostSnap, kickRoomPlayer } as unknown as GameClient,
      () => {},
    );
    const kickBtn = Object.assign(makeFakeElement(), { dataset: { roomKick: 'u_guest' } });
    kickView.bind(makeFakeRoot({}, { '[data-room-kick]': [kickBtn] }));
    kickBtn.dispatch('click');
    expect(kickRoomPlayer).toHaveBeenCalledWith('u_guest');

    const readyRoom = makeRoom({
      members: [
        makeRoom().members[0]!,
        { ...makeRoom().members[1]!, ready: true },
      ],
    });
    const readyHtml = roomView.render(makeSnapshot('u_host', readyRoom));
    expect(readyHtml).toContain('class="room-status-tag is-ready">Ready</span>');

    const offlineRoom = makeRoom({
      members: [
        makeRoom().members[0]!,
        { ...makeRoom().members[1]!, connected: false },
      ],
    });
    const offlineHtml = roomView.render(makeSnapshot('u_host', offlineRoom));
    expect(offlineHtml).toContain('class="room-status-tag is-offline">Offline</span>');

    // Selecting Custom reveals compact 3-col inputs with Apply Custom Board disabled until dirty and error hidden
    roomView.setCustomModeOpen(true);
    const customHtml = roomView.render(makeSnapshot('u_host', room));
    expect(customHtml).toContain('id="room-width"');
    expect(customHtml).toContain('id="room-height"');
    expect(customHtml).toContain('id="room-mines"');
    expect(customHtml).toMatch(/id="btn-apply-board"[^>]*disabled/);
    expect(customHtml).toMatch(/id="room-board-error"[^>]*hidden/);

    // Guest sees read-only summary
    const guestHtml = roomView.render(makeSnapshot('u_guest', room));
    expect(guestHtml).not.toContain('data-room-preset=');
    expect(guestHtml).not.toContain('id="room-mode"');
    expect(guestHtml).not.toContain('id="room-bestof"');
    expect(guestHtml).not.toContain('id="btn-apply-board"');
    expect(guestHtml).toContain('No-Guess');
    expect(guestHtml).toContain('16×16 · 40 mines');
    expect(guestHtml).toContain('Best of 3');
    expect(guestHtml).toContain('Only the host can change room settings.');
  });
});

interface FakeClassList {
  add: (...tokens: string[]) => void;
  remove: (...tokens: string[]) => void;
  toggle: (token: string, force?: boolean) => boolean;
  contains: (token: string) => boolean;
}

interface FakeElement {
  innerHTML: string;
  offsetWidth: number;
  classList: FakeClassList;
  attributes: Map<string, string>;
  listeners: Map<string, Array<(ev: unknown) => void>>;
  addEventListener: (event: string, listener: (ev: unknown) => void) => void;
  dispatch: (event: string, payload?: unknown) => void;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | undefined;
}

function makeFakeElement(): FakeElement {
  const classes = new Set<string>();
  const attributes = new Map<string, string>();
  const listeners = new Map<string, Array<(ev: unknown) => void>>();

  const classList: FakeClassList = {
    add: (...tokens: string[]) => {
      for (const token of tokens) classes.add(token);
    },
    remove: (...tokens: string[]) => {
      for (const token of tokens) classes.delete(token);
    },
    toggle: (token: string, force?: boolean) => {
      const next = force ?? !classes.has(token);
      if (next) classes.add(token);
      else classes.delete(token);
      return next;
    },
    contains: (token: string) => classes.has(token),
  };

  return {
    innerHTML: '',
    offsetWidth: 0,
    classList,
    attributes,
    listeners,
    addEventListener: (event, listener) => {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    dispatch: (event, payload) => {
      for (const listener of listeners.get(event) ?? []) {
        listener(payload);
      }
    },
    setAttribute: (name, value) => {
      attributes.set(name, value);
    },
    getAttribute: (name) => attributes.get(name),
  };
}

function makeFakeRoot(
  elements: Record<string, FakeElement>,
  lists: Record<string, FakeElement[]> = {},
): HTMLElement {
  return {
    querySelector: (selector: string) => elements[selector] ?? null,
    querySelectorAll: (selector: string) => lists[selector] ?? [],
  } as unknown as HTMLElement;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Private Room code Copy button', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders prominent room code, UNRANKED badge, Copy Code & Copy Invite Link (no raw URL box), and optional Share button', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
    vi.stubGlobal('navigator', {});
    const room = makeRoom();
    const roomView = new RoomViewController({} as GameClient, () => {});

    for (const userId of ['u_host', 'u_guest']) {
      const html = roomView.render(makeSnapshot(userId, room));
      expect(html).toContain('id="room-code-value">AB12CD</span>');
      expect(html).toContain('UNRANKED');
      expect(html).not.toContain('id="share-url-input"');
      expect(html).toContain('id="btn-copy-code"');
      expect(html).toContain('>Copy Code</span>');
      expect(html).toContain('id="btn-copy-link"');
      expect(html).toContain('>Copy Invite Link</span>');
      expect(html).not.toContain('id="btn-share-room"');
      expect(html).not.toContain('is-copied');
    }

    vi.stubGlobal('navigator', { share: vi.fn().mockResolvedValue(undefined) });
    expect(roomView.render(makeSnapshot('u_host', room))).toContain('id="btn-share-room"');
  });

  it('copies room code, switches to Copied! confirmation across re-renders, and reverts after 1600ms', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const room = makeRoom();
    const snap = makeSnapshot('u_host', room);
    const fakeClient = { getSnapshot: () => snap } as unknown as GameClient;
    const roomView = new RoomViewController(fakeClient, () => {});

    const copyBtn = makeFakeElement();
    const codeBadge = makeFakeElement();
    const root = makeFakeRoot({
      '#btn-copy-code': copyBtn,
      '#room-code-value': codeBadge,
    });
    roomView.bind(root);

    copyBtn.dispatch('click');
    await flushMicrotasks();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('AB12CD');
    expect(copyBtn.classList.contains('is-copied')).toBe(true);
    expect(codeBadge.classList.contains('is-copied')).toBe(true);
    expect(copyBtn.innerHTML).toContain('Copied!');
    expect(copyBtn.innerHTML).toContain('M3.2 8.4 6.4 11.6 12.8 4.8');
    expect(copyBtn.getAttribute('aria-label')).toBe('Room code copied');
    expect(copyBtn.getAttribute('title')).toBe('Copied!');

    const rerendered = roomView.render(snap);
    expect(rerendered).toContain('room-code-display mono is-copied');
    expect(rerendered).toContain('room-invite-btn is-copied');
    expect(rerendered).toContain('aria-label="Room code copied"');
    expect(rerendered).toContain('<span class="room-code-copy-label">Copied!</span>');

    vi.advanceTimersByTime(1599);
    expect(copyBtn.classList.contains('is-copied')).toBe(true);

    vi.advanceTimersByTime(1);
    expect(copyBtn.classList.contains('is-copied')).toBe(false);
    expect(codeBadge.classList.contains('is-copied')).toBe(false);
    expect(copyBtn.innerHTML).toContain('>Copy Code</span>');
    expect(copyBtn.innerHTML).toContain('<rect x="5.5" y="5.5"');
    expect(copyBtn.getAttribute('aria-label')).toBe('Copy room code');
    expect(copyBtn.getAttribute('title')).toBe('Copy room code');
  });

  it('resets the 1600ms revert timer when clicked again', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const snap = makeSnapshot('u_host', makeRoom());
    const roomView = new RoomViewController(
      { getSnapshot: () => snap } as unknown as GameClient,
      () => {},
    );

    const copyBtn = makeFakeElement();
    const codeBadge = makeFakeElement();
    roomView.bind(
      makeFakeRoot({
        '#btn-copy-code': copyBtn,
        '#room-code-value': codeBadge,
      }),
    );

    copyBtn.dispatch('click');
    await flushMicrotasks();
    vi.advanceTimersByTime(1000);

    copyBtn.dispatch('click');
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(1599);
    expect(copyBtn.classList.contains('is-copied')).toBe(true);

    vi.advanceTimersByTime(1);
    expect(copyBtn.classList.contains('is-copied')).toBe(false);
  });

  it('clears timer, resets state, and ignores in-flight clipboard resolution on destroy()', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });

    const deferred: { resolve: () => void } = { resolve: () => {} };
    const writeText = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const snap = makeSnapshot('u_host', makeRoom());
    const roomView = new RoomViewController(
      { getSnapshot: () => snap } as unknown as GameClient,
      () => {},
    );

    const copyBtn = makeFakeElement();
    const codeBadge = makeFakeElement();
    roomView.bind(
      makeFakeRoot({
        '#btn-copy-code': copyBtn,
        '#room-code-value': codeBadge,
      }),
    );

    copyBtn.dispatch('click');
    roomView.destroy();
    deferred.resolve();
    await flushMicrotasks();

    expect(copyBtn.classList.contains('is-copied')).toBe(false);
    expect(codeBadge.classList.contains('is-copied')).toBe(false);
    expect(roomView.render(snap)).not.toContain('is-copied');

    // Verify active timer is also cleared and state resets on destroy().
    writeText.mockResolvedValueOnce(undefined);
    copyBtn.dispatch('click');
    await flushMicrotasks();
    expect(copyBtn.classList.contains('is-copied')).toBe(true);
    roomView.destroy();
    expect(roomView.render(snap)).not.toContain('is-copied');
    vi.advanceTimersByTime(2000);
    expect(roomView.render(snap)).not.toContain('is-copied');
  });

  it('falls back to document.execCommand when clipboard API is missing or rejects, and does not show Copied if both fail', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });

    const appended: unknown[] = [];
    const remove = vi.fn();
    const select = vi.fn();
    const execCommand = vi.fn().mockReturnValue(true);
    const fakeTextarea = {
      value: '',
      style: { position: '', opacity: '', pointerEvents: '' },
      setAttribute: vi.fn(),
      select,
      remove,
    };

    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {
      body: {
        appendChild: (node: unknown) => {
          appended.push(node);
        },
      },
      createElement: () => fakeTextarea,
      execCommand,
    });

    expect(await copyTextToClipboard('AB12CD')).toBe(true);
    expect(fakeTextarea.value).toBe('AB12CD');
    expect(fakeTextarea.setAttribute).toHaveBeenCalledWith('readonly', '');
    expect(appended).toHaveLength(1);
    expect(select).toHaveBeenCalledTimes(1);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(remove).toHaveBeenCalledTimes(1);

    // Rejecting clipboard API falls back to execCommand.
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    expect(await copyTextToClipboard('XY99ZZ')).toBe(true);
    expect(fakeTextarea.value).toBe('XY99ZZ');
    expect(execCommand).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledTimes(2);

    // If both clipboard API and execCommand fail, button stays unchanged.
    execCommand.mockReturnValue(false);
    const snap = makeSnapshot('u_host', makeRoom());
    const roomView = new RoomViewController(
      { getSnapshot: () => snap } as unknown as GameClient,
      () => {},
    );
    const copyBtn = makeFakeElement();
    const codeBadge = makeFakeElement();
    roomView.bind(
      makeFakeRoot({
        '#btn-copy-code': copyBtn,
        '#room-code-value': codeBadge,
      }),
    );

    copyBtn.dispatch('click');
    await flushMicrotasks();

    expect(copyBtn.classList.contains('is-copied')).toBe(false);
    expect(codeBadge.classList.contains('is-copied')).toBe(false);
    expect(copyBtn.innerHTML).toBe('');
    expect(roomView.render(snap)).not.toContain('is-copied');
  });
});

describe('Custom board mouse-wheel input adjustment', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('steps bounded integers cleanly and flags min/max hits', () => {
    expect(stepBoundedInteger(16, 1, 5, 40)).toEqual({ value: 17, hitBound: null });
    expect(stepBoundedInteger(16, -1, 5, 40)).toEqual({ value: 15, hitBound: null });
    expect(stepBoundedInteger(5, -1, 5, 40)).toEqual({ value: 5, hitBound: 'min' });
    expect(stepBoundedInteger(40, 1, 5, 40)).toEqual({ value: 40, hitBound: 'max' });
    expect(stepBoundedInteger(NaN, 1, 5, 40)).toEqual({ value: 6, hitBound: null });
  });

  it('prevents page scroll, clamps mines dynamically, and shows temporary boundary toast', () => {
    vi.useFakeTimers();

    const makeToastEl = () => {
      const classes = new Set<string>();
      const attrs = new Map<string, string>();
      return {
        className: '',
        textContent: '',
        hidden: false,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        classList: {
          add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
          remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
          contains: (t: string) => classes.has(t),
        },
      };
    };

    type FakeToast = ReturnType<typeof makeToastEl>;

    const makeWheelField = (initialValue: number) => {
      let toast: FakeToast | null = null;
      const listeners = new Map<string, Array<(ev: unknown) => void>>();
      const field = {
        querySelector: (sel: string) => (sel === '.field-wheel-toast' ? toast : null),
        appendChild: (node: FakeToast) => {
          toast = node;
        },
      };
      const input = {
        value: String(initialValue),
        closest: (sel: string) => (sel === '.field' ? field : null),
        addEventListener: (k: string, fn: (ev: unknown) => void) => {
          const list = listeners.get(k) ?? [];
          list.push(fn);
          listeners.set(k, list);
        },
        removeEventListener: (k: string, fn: (ev: unknown) => void) => {
          listeners.set(k, (listeners.get(k) ?? []).filter((f) => f !== fn));
        },
        wheel: (deltaY: number) => {
          const preventDefault = vi.fn();
          for (const fn of listeners.get('wheel') ?? []) {
            fn({ deltaY, preventDefault });
          }
          return preventDefault;
        },
        getToast: () => toast,
      };
      return input;
    };

    vi.stubGlobal('document', {
      createElement: () => makeToastEl(),
    });

    const state = { width: 10, height: 10, mines: 28, mode: 'no_guess' as const };
    const wInput = makeWheelField(state.width);
    const hInput = makeWheelField(state.height);
    const mInput = makeWheelField(state.mines);
    const onChange = vi.fn((next: { width: number; height: number; mines: number }) => {
      state.width = next.width;
      state.height = next.height;
      state.mines = next.mines;
    });

    const dispose = bindWheelNumberInputs({
      widthInput: wInput as unknown as HTMLInputElement,
      heightInput: hInput as unknown as HTMLInputElement,
      minesInput: mInput as unknown as HTMLInputElement,
      getValues: () => state,
      onChange,
    });

    // Scroll down on width shrinks board (10x10 -> 9x10) and clamps mines down to new No-Guess max (25).
    expect(wInput.wheel(100)).toHaveBeenCalledTimes(1);
    expect(state.width).toBe(9);
    expect(state.mines).toBe(25);
    expect(wInput.value).toBe('9');
    expect(mInput.value).toBe('25');

    // Scroll up on mines at max bound keeps value clamped and shows temporary boundary toast.
    expect(mInput.wheel(-100)).toHaveBeenCalledTimes(1);
    expect(state.mines).toBe(25);
    expect(mInput.getToast()?.hidden).toBe(false);
    expect(mInput.getToast()?.textContent).toBe('Max mines: 25');

    // Toast fades and hides cleanly after WHEEL_BOUND_TOAST_MS.
    vi.advanceTimersByTime(WHEEL_BOUND_TOAST_MS);
    expect(mInput.getToast()?.hidden).toBe(true);

    // Scroll down on height down to min (5) and past min shows "Min height is 5".
    state.height = 5;
    hInput.value = '5';
    expect(hInput.wheel(100)).toHaveBeenCalledTimes(1);
    expect(state.height).toBe(5);
    expect(hInput.getToast()?.hidden).toBe(false);
    expect(hInput.getToast()?.textContent).toBe('Min height is 5');

    // Scroll up on width at max (40) shows "Max width is 40".
    state.width = 40;
    wInput.value = '40';
    expect(wInput.wheel(-100)).toHaveBeenCalledTimes(1);
    expect(wInput.getToast()?.hidden).toBe(false);
    expect(wInput.getToast()?.textContent).toBe('Max width is 40');

    dispose();
  });
});

describe('Queue ETA display & online count roll animation', () => {
  it('formats threshold-gated ETA cleanly and hides ETA when null', () => {
    expect(formatQueueEta(null)).toBe('');
    expect(formatQueueEta(undefined)).toBe('');
    expect(formatQueueEta(0)).toBe('');
    expect(formatQueueEta(9_000)).toBe('Est. wait < 15s');
    expect(formatQueueEta(24_000)).toBe('Est. wait ~25s');
    expect(formatQueueEta(60_000)).toBe('Est. wait ~1m');
    expect(formatQueueEta(75_000)).toBe('Est. wait ~1m 15s');

    const lobby = new LobbyViewController(
      { getServerNowMs: () => 0 } as unknown as GameClient,
      () => {},
      () => {},
      () => {},
      () => true,
    );
    const queuedNoEta: ClientSnapshot = {
      ...makeSnapshot('u_host', null),
      queueMode: 'no_guess',
      queueRanked: true,
      queueJoinedAtMs: 0,
      queueEstimatedWaitMs: null,
      onlineCount: 4,
    };
    // Queue dock banner renders strictly on the Play tab (hidden on Home, Leaderboard, History)
    lobby.setActiveTab('home');
    expect(lobby.render(queuedNoEta)).not.toContain('queue-dock-shell');
    lobby.setActiveTab('leaderboard');
    expect(lobby.render(queuedNoEta)).not.toContain('queue-dock-shell');
    lobby.setActiveTab('history');
    expect(lobby.render(queuedNoEta)).not.toContain('queue-dock-shell');

    lobby.setActiveTab('play');
    const noEtaHtml = lobby.render(queuedNoEta);
    expect(noEtaHtml).toContain('id="queue-dock-shell"');
    expect(noEtaHtml).toContain('id="btn-leave-queue"');
    expect(noEtaHtml).toMatch(/id="queue-eta"[^>]*hidden/);
    expect(noEtaHtml).not.toContain('Estimating');
    expect(noEtaHtml).not.toContain('queue-online-indicator');
    expect(noEtaHtml).not.toContain('queue-online-count');
    expect(noEtaHtml).toMatch(/play-online-indicator.*is-queued-pulse/);

    const queuedWithEta: ClientSnapshot = {
      ...queuedNoEta,
      queueEstimatedWaitMs: 24_000,
      onlineCount: 8,
    };
    const withEtaHtml = lobby.render(queuedWithEta);
    expect(withEtaHtml).toContain('id="queue-eta">Est. wait ~25s</span>');
    expect(withEtaHtml).not.toMatch(/id="queue-eta"[^>]*hidden/);
    expect(lobby.getRenderKey(queuedWithEta)).toBe(lobby.getRenderKey(queuedNoEta));

    const etaEl = { hidden: true, textContent: '' };
    const playIndicator = Object.assign(makeFakeElement(), { hidden: true });
    const playCountEl = Object.assign(makeFakeElement(), { textContent: '' });
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#queue-eta'
          ? etaEl
          : sel === '#play-online-indicator'
            ? playIndicator
            : sel === '#play-online-count'
              ? playCountEl
              : null,
    } as unknown as HTMLElement;

    lobby.patchQueueDock(fakeRoot, queuedNoEta);
    expect(etaEl.hidden).toBe(true);
    expect(playCountEl.textContent).toBe('4');
    expect(playIndicator.classList.contains('is-queued-pulse')).toBe(true);

    lobby.patchQueueDock(fakeRoot, { ...queuedWithEta, onlineCount: 6 });
    expect(etaEl.hidden).toBe(false);
    expect(etaEl.textContent).toBe('Est. wait ~25s');
    expect(playCountEl.textContent).toBe('6');
    expect(playCountEl.classList.contains('queue-count-up')).toBe(true);
    lobby.destroy();

    lobby.patchOnlineCount(fakeRoot, { ...queuedWithEta, onlineCount: 5 });
    expect(playCountEl.textContent).toBe('5');
    expect(playCountEl.classList.contains('queue-count-down')).toBe(true);
    expect(playCountEl.classList.contains('queue-count-up')).toBe(false);

    lobby.patchOnlineCount(fakeRoot, { ...queuedWithEta, queueMode: null, onlineCount: 5 });
    expect(playIndicator.classList.contains('is-queued-pulse')).toBe(false);
  });

  it('shows active private room card with Return to Room and Leave buttons in Lobby and updates render key', () => {
    const fakeClient = {
      getServerNowMs: () => 0,
      reclaimRoom: vi.fn(),
      leaveRoom: vi.fn(),
    } as unknown as GameClient;
    const onReturnToRoom = vi.fn();
    const onLeaveActiveRoom = vi.fn();
    const lobby = new LobbyViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      onReturnToRoom,
      onLeaveActiveRoom,
    );

    const idleSnap = makeSnapshot('u_host');
    const activeSnap: ClientSnapshot = {
      ...idleSnap,
      activeRoom: {
        roomCode: 'XYZ789',
        role: 'host',
        memberCount: 2,
        maxMembers: 2,
        status: 'LOBBY',
      },
    };
    expect(lobby.getRenderKey(activeSnap)).not.toBe(lobby.getRenderKey(idleSnap));

    const html = lobby.render(activeSnap);
    lobby.setActiveTab('play');
    const playActiveHtml = lobby.render(activeSnap);
    expect(html).toContain('id="home-tab-root"');
    expect(playActiveHtml).toContain('id="active-room-card"');
    expect(playActiveHtml).toContain('Active room:');
    expect(playActiveHtml).toContain('XYZ789');
    expect(playActiveHtml).toContain('Host');
    expect(playActiveHtml).toContain('2/2 players');
    expect(playActiveHtml).toContain('id="btn-rejoin-room"');
    expect(playActiveHtml).toContain('>Return to Room</button>');
    expect(playActiveHtml).toContain('id="btn-leave-active-room"');
    expect(playActiveHtml).toContain('>Leave</button>');
    expect(playActiveHtml).not.toContain('id="btn-create-room"');

    const listeners = new Map<string, () => void>();
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#btn-rejoin-room' || sel === '#btn-leave-active-room'
          ? {
              addEventListener: (ev: string, fn: () => void) => {
                if (ev === 'click') listeners.set(sel, fn);
              },
            }
          : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    const origGetSnap = fakeClient.getSnapshot;
    (fakeClient as unknown as { getSnapshot: () => ClientSnapshot }).getSnapshot = () => activeSnap;
    lobby.bind(fakeRoot);
    listeners.get('#btn-rejoin-room')?.();
    listeners.get('#btn-leave-active-room')?.();
    expect(onReturnToRoom).toHaveBeenCalledWith('XYZ789');
    expect(onLeaveActiveRoom).toHaveBeenCalledTimes(1);
    (fakeClient as unknown as { getSnapshot: typeof origGetSnap }).getSnapshot = origGetSnap;
  });

  it('shows host-only Banned list with Unban button in RoomView and keeps Lobby getRenderKey stable across queue changes', () => {
    const unbanRoomPlayer = vi.fn();
    const fakeClient = {
      getSnapshot: () => makeSnapshot('u_host', makeRoom({
        bannedUsers: [{ userId: 'u_bad', username: 'SpamGuest' }],
      })),
      getServerNowMs: () => 0,
      unbanRoomPlayer,
    } as unknown as GameClient;
    const roomView = new RoomViewController(fakeClient, () => {}, () => true);

    const hostHtml = roomView.render(fakeClient.getSnapshot());
    expect(hostHtml).toContain('id="room-banned-section"');
    expect(hostHtml).toContain('Banned (1)');
    expect(hostHtml).toContain('SpamGuest');
    expect(hostHtml).toContain('data-room-unban="u_bad"');

    let unbanClick: (() => void) | null = null;
    const unbanBtn = {
      dataset: { roomUnban: 'u_bad' },
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === 'click') unbanClick = fn;
      },
    };
    const fakeRoomRoot = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel === '[data-room-unban]' ? [unbanBtn] : []),
    } as unknown as HTMLElement;
    roomView.bind(fakeRoomRoot);
    expect(unbanClick).not.toBeNull();
    unbanClick!();
    expect(unbanRoomPlayer).toHaveBeenCalledWith('u_bad');

    // Guest never sees the Banned section even if present on fixture.
    const guestHtml = roomView.render(
      makeSnapshot('u_guest', makeRoom({ bannedUsers: [{ userId: 'u_bad', username: 'SpamGuest' }] })),
    );
    expect(guestHtml).not.toContain('id="room-banned-section"');
    expect(guestHtml).not.toContain('data-room-unban');

    // Lobby render key remains stable when entering/leaving queue so CSS grid-template-rows animates cleanly.
    const lobby = new LobbyViewController(fakeClient, () => {}, () => {}, () => {});
    lobby.setActiveTab('play');
    const idle = makeSnapshot('u_host');
    const queued: ClientSnapshot = { ...idle, queueMode: 'no_guess', queueRanked: true };
    expect(lobby.getRenderKey(queued)).toBe(lobby.getRenderKey(idle));
  });

  it('shows Best Time for the selected/last-selected mode in Lobby and updates when toggling modes', () => {
    const fakeClient = {
      getServerNowMs: () => 0,
    } as unknown as GameClient;
    const lobby = new LobbyViewController(fakeClient, () => {}, () => {}, () => {});
    lobby.setActiveTab('play');
    const snap: ClientSnapshot = {
      ...makeSnapshot('u_host'),
      user: {
        userId: 'u_host',
        username: 'HostPlayer',
        isGuest: false,
        noGuessElo: 1280,
        classicElo: 1190,
        noGuessBestTimeMs: 38450,
        classicBestTimeMs: 51200,
        createdAtMs: 0,
      },
    };

    const ngHtml = lobby.render(snap);
    expect(ngHtml).toContain('id="play-mode-best-readout">Best 38.45s</span>');
    expect(ngHtml).toContain('1280 Elo');

    const prevKey = lobby.getRenderKey(snap);
    expect(
      lobby.getRenderKey({
        ...snap,
        user: { ...snap.user!, noGuessBestTimeMs: 35000 },
      }),
    ).not.toBe(prevKey);

    lobby.applySyncedSelections({ lastLobbyMode: 'classic' });
    const classicHtml = lobby.render(snap);
    expect(classicHtml).toContain('id="play-mode-best-readout">Best 51.20s</span>');
    expect(classicHtml).toContain('1190 Elo');
    expect(classicHtml).not.toContain('38.45s');
  });

  it('renders top-left Back button before Private Room card for host and guest and navigates back without leaving the room', () => {
    const leaveRoom = vi.fn();
    const onLeaveRoom = vi.fn();
    const onBack = vi.fn();
    const room = makeRoom();
    const hostSnap = makeSnapshot('u_host', room);
    const guestSnap = makeSnapshot('u_guest', room);
    const fakeClient = {
      getSnapshot: () => hostSnap,
      leaveRoom,
    } as unknown as GameClient;

    const roomView = new RoomViewController(fakeClient, () => {}, () => true, onLeaveRoom, onBack);

    for (const snap of [hostSnap, guestSnap]) {
      const html = roomView.render(snap);
      const backBarIdx = html.indexOf('class="submenu-top-bar"');
      const backBtnIdx = html.indexOf('id="btn-room-back"');
      const cardIdx = html.indexOf('<section class="play-card room-card">');
      expect(backBarIdx).toBeGreaterThan(-1);
      expect(backBtnIdx).toBeGreaterThan(backBarIdx);
      expect(cardIdx).toBeGreaterThan(backBtnIdx);
    }

    const backBtn = makeFakeElement();
    roomView.bind(makeFakeRoot({ '#btn-room-back': backBtn }));
    backBtn.dispatch('click');
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onLeaveRoom).not.toHaveBeenCalled();
    expect(leaveRoom).not.toHaveBeenCalled();
  });
});
