import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { RoomSnapshot } from '@minesweeper/protocol';
import { LobbyViewController } from '../../apps/web/src/views/lobbyView';
import { RoomViewController } from '../../apps/web/src/views/roomView';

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
    room,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
  };
}

describe('Minimal Lobby Private Room card & in-room configuration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('renders only Create, ROOM CODE input, and Join inside the Lobby Custom / Private Room card', () => {
    const fakeClient = {
      getServerNowMs: () => 0,
    } as unknown as GameClient;
    const lobby = new LobbyViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
    );
    const html = lobby.render(makeSnapshot('u_host'));

    const cardStart = html.indexOf('Custom / Private Room');
    const cardEnd = html.indexOf('Leaderboard', cardStart);
    expect(cardStart).toBeGreaterThan(-1);
    expect(cardEnd).toBeGreaterThan(cardStart);
    const cardHtml = html.slice(cardStart, cardEnd);

    expect(cardHtml).toContain('id="btn-create-room"');
    expect(cardHtml).toContain('>Create</button>');
    expect(cardHtml).toContain('id="join-room-code"');
    expect(cardHtml).toContain('placeholder="ROOM CODE"');
    expect(cardHtml).toContain('id="btn-join-room"');
    expect(cardHtml).toContain('>Join</button>');

    // Removed configuration controls must not appear in Lobby
    expect(cardHtml).not.toContain('data-preset=');
    expect(cardHtml).not.toContain('custom-mode');
    expect(cardHtml).not.toContain('custom-bestof');
    expect(cardHtml).not.toContain('custom-width');
    expect(cardHtml).not.toContain('custom-height');
    expect(cardHtml).not.toContain('custom-mines');
    expect(cardHtml).not.toContain('Beginner');
    expect(cardHtml).not.toContain('Intermediate');
    expect(cardHtml).not.toContain('Expert');
  });

  it('shows live editable settings for the room host and read-only synced settings for non-hosts', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
    const room = makeRoom();
    const roomView = new RoomViewController({} as GameClient, () => {});

    const hostHtml = roomView.render(makeSnapshot('u_host', room));
    expect(hostHtml).toContain('data-room-preset="beginner"');
    expect(hostHtml).toContain('data-room-preset="intermediate"');
    expect(hostHtml).toContain('data-room-preset="expert"');
    expect(hostHtml).toContain('id="room-mode"');
    expect(hostHtml).toContain('id="room-bestof"');
    expect(hostHtml).toContain('id="room-width"');
    expect(hostHtml).toContain('id="room-height"');
    expect(hostHtml).toContain('id="room-mines"');
    expect(hostHtml).toContain('id="btn-apply-board"');
    expect(hostHtml).toContain('Changing settings resets opponent ready status.');
    // Active intermediate preset highlighted
    expect(hostHtml).toMatch(/data-room-preset="intermediate" aria-pressed="true"/);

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
