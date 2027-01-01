import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { RoomSnapshot, TournamentSnapshot } from '@minesweeper/protocol';
import { AuthBarController } from '../../apps/web/src/views/authBar';
import { renderMatchHistoryList } from '../../apps/web/src/views/matchHistoryList';
import { RoomViewController } from '../../apps/web/src/views/roomView';
import { TournamentViewController } from '../../apps/web/src/views/tournamentView';
import { parseUrlToRoute, routeToUrl } from '../../apps/web/src/navigation/historyRouter';
import { getSettingsBackLabel } from '../../apps/web/src/views/settingsView';

function makeSnapshot(overrides: Partial<ClientSnapshot> = {}): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: 'tok',
    user: {
      userId: 'u1',
      username: 'Alice',
      isGuest: false,
      noGuessElo: 1300,
      classicElo: 1210,
      createdAtMs: 0,
    },
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: 4,
    ...overrides,
  };
}

function makeRoom(): RoomSnapshot {
  return {
    roomCode: 'ABC123',
    status: 'LOBBY',
    activeMatchId: null,
    sharePath: '/?room=ABC123',
    createdAtMs: 0,
    config: {
      mode: 'no_guess',
      bestOf: 3,
      boardConfig: { width: 16, height: 16, mines: 40 },
    },
    members: [
      {
        userId: 'u1',
        username: 'Alice',
        isGuest: false,
        isHost: true,
        ready: true,
        connected: true,
      },
    ],
  };
}

function makeTournament(overrides: Partial<TournamentSnapshot> = {}): TournamentSnapshot {
  return {
    tournamentId: 't_1',
    tournamentCode: 'CUP123',
    sharePath: '/?tournament=CUP123',
    hostUserId: 'u1',
    status: 'LOBBY',
    config: {
      name: 'Winter Cup',
      mode: 'no_guess',
      boardConfig: { width: 9, height: 9, mines: 10 },
      bestOf: 1,
      maxPlayers: 4,
      isPublic: true,
    },
    participants: [
      { userId: 'u1', username: 'Alice', isGuest: false, isHost: true, ready: true, connected: true, seed: 1, joinedAtMs: 1 },
      { userId: 'u2', username: 'Bob', isGuest: false, isHost: false, ready: true, connected: true, seed: 2, joinedAtMs: 2 },
      { userId: 'u3', username: 'Carol', isGuest: false, isHost: false, ready: false, connected: true, seed: 3, joinedAtMs: 3 },
    ],
    bracketSize: 0,
    totalRounds: 0,
    matches: [],
    standings: [],
    winnerUserId: null,
    createdAtMs: 1,
    startedAtMs: null,
    endedAtMs: null,
    ...overrides,
  };
}

describe('Tournament routes & settings back label', () => {
  it('parses and formats /tournaments, /tournaments/:code, and ?tournament=CODE', () => {
    expect(parseUrlToRoute('/tournaments', '')).toEqual({ view: 'tournament', code: null });
    expect(parseUrlToRoute('/tournaments/cup123', '')).toEqual({ view: 'tournament', code: 'CUP123' });
    expect(parseUrlToRoute('/', '?tournament=cup123')).toEqual({ view: 'tournament', code: 'CUP123' });
    expect(routeToUrl({ view: 'tournament', code: null })).toBe('/tournaments');
    expect(routeToUrl({ view: 'tournament', code: 'CUP123' })).toBe('/tournaments/CUP123');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        viewingReplay: false,
        viewingSolo: false,
        viewingTournament: true,
        viewingProfile: false,
      }),
    ).toBe('← Back to Tournament');
  });
});

describe('RoomViewController Tournament toggle', () => {
  it('renders Format toggle for host in LOBBY and triggers convert callback', () => {
    const onConvert = vi.fn();
    const snap = makeSnapshot({ room: makeRoom() });
    const roomView = new RoomViewController(
      { getSnapshot: () => snap } as unknown as GameClient,
      () => {},
      () => true,
      () => {},
      () => {},
      onConvert,
    );

    const html = roomView.render(snap);
    expect(html).toContain('id="btn-room-format-1v1"');
    expect(html).toContain('id="btn-room-format-tournament"');
    expect(html).toContain('Tournament (4–16)');

    let clickCb: (() => void) | null = null;
    const toggleBtn = {
      addEventListener: (ev: string, cb: () => void) => {
        if (ev === 'click') clickCb = cb;
      },
    };
    roomView.bind({
      querySelector: (sel: string) => (sel === '#btn-room-format-tournament' ? toggleBtn : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement);
    clickCb!();
    expect(onConvert).toHaveBeenCalledTimes(1);
  });
});

describe('TournamentViewController & match history tags', () => {
  it('renders Lobby, live Bracket with Play Match CTA, clickable replay, and Final Standings', () => {
    const onOpenReplay = vi.fn();
    const playTournamentMatch = vi.fn();
    let curSnap = makeSnapshot({ tournament: makeTournament() });
    const client = {
      getSnapshot: () => curSnap,
      playTournamentMatch,
      fetchTournaments: vi.fn().mockResolvedValue({ tournaments: [] }),
      fetchTournament: vi.fn(),
    } as unknown as GameClient;

    const view = new TournamentViewController(
      client,
      () => {},
      onOpenReplay,
    );

    // Hub view
    const hubHtml = view.render(curSnap);
    expect(hubHtml).toContain('id="tournament-hub-root"');
    expect(hubHtml).toContain('id="btn-tournament-toggle-create"');
    expect(hubHtml).toContain('id="tournament-join-code"');

    // Lobby view
    view.openCode('CUP123', false);
    const lobbyHtml = view.render(curSnap);
    expect(lobbyHtml).toContain('Winter Cup');
    expect(lobbyHtml).toContain('id="btn-tournament-start"');
    expect(lobbyHtml).toContain('id="btn-tournament-copy-code"');
    expect(lobbyHtml).toContain('id="btn-tournament-copy-link"');

    // Live Bracket with Play Match CTA + clickable finished replay
    curSnap = makeSnapshot({
      tournament: makeTournament({
        status: 'IN_PROGRESS',
        bracketSize: 4,
        totalRounds: 2,
        matches: [
          {
            slotId: 'r1_m1',
            roundNumber: 1,
            roundLabel: 'Semifinal',
            matchIndex: 0,
            playerA: { userId: 'u1', username: 'Alice', isGuest: false, seed: 1 },
            playerB: null,
            status: 'BYE',
            readyUserIds: [],
            matchId: null,
            scores: {},
            winnerUserId: 'u1',
            replayIds: [],
            nextSlotId: 'r2_m1',
            nextSlotSide: 'A',
            note: 'Bye',
          },
          {
            slotId: 'r1_m2',
            roundNumber: 1,
            roundLabel: 'Semifinal',
            matchIndex: 1,
            playerA: { userId: 'u2', username: 'Bob', isGuest: false, seed: 2 },
            playerB: { userId: 'u3', username: 'Carol', isGuest: false, seed: 3 },
            status: 'FINISHED',
            readyUserIds: [],
            matchId: 'm_1',
            scores: { u2: 1, u3: 0 },
            winnerUserId: 'u2',
            replayIds: ['rep_semi_1'],
            nextSlotId: 'r2_m1',
            nextSlotSide: 'B',
          },
          {
            slotId: 'r2_m1',
            roundNumber: 2,
            roundLabel: 'Final',
            matchIndex: 0,
            playerA: { userId: 'u1', username: 'Alice', isGuest: false, seed: 1 },
            playerB: { userId: 'u2', username: 'Bob', isGuest: false, seed: 2 },
            status: 'READY',
            readyUserIds: [],
            matchId: null,
            scores: {},
            winnerUserId: null,
            replayIds: [],
            nextSlotId: null,
            nextSlotSide: null,
          },
        ],
      }),
    });
    const bracketHtml = view.render(curSnap);
    expect(bracketHtml).toContain('id="tournament-next-match-card"');
    expect(bracketHtml).toContain('id="btn-tournament-play-match"');
    expect(bracketHtml).toContain('data-tournament-replay-id="rep_semi_1"');
    expect(bracketHtml).toContain('Replay →');

    let playClick: ((ev: unknown) => void) | null = null;
    let replayClick: (() => void) | null = null;
    const playBtn = {
      dataset: { slotId: 'r2_m1' },
      addEventListener: (ev: string, cb: (e: unknown) => void) => {
        if (ev === 'click') playClick = cb;
      },
    };
    const replayCard = {
      dataset: { tournamentReplayId: 'rep_semi_1', tournamentReplayIds: 'rep_semi_1' },
      addEventListener: (ev: string, cb: () => void) => {
        if (ev === 'click') replayClick = cb;
      },
    };
    view.bind({
      querySelector: (sel: string) => (sel === '#btn-tournament-play-match' ? playBtn : null),
      querySelectorAll: (sel: string) => (sel === '[data-tournament-replay-id]' ? [replayCard] : []),
    } as unknown as HTMLElement);
    playClick!({ currentTarget: playBtn });
    expect(playTournamentMatch).toHaveBeenCalledWith('r2_m1');
    replayClick!();
    expect(onOpenReplay).toHaveBeenCalledWith('rep_semi_1', ['rep_semi_1'], 'u1');

    // Completed Podium
    curSnap = makeSnapshot({
      tournament: makeTournament({
        status: 'COMPLETED',
        winnerUserId: 'u1',
        totalRounds: 2,
        bracketSize: 4,
        standings: [
          { placement: 1, placementLabel: '1st', userId: 'u1', username: 'Alice', isGuest: false, wins: 1, losses: 0 },
          { placement: 2, placementLabel: '2nd', userId: 'u2', username: 'Bob', isGuest: false, wins: 1, losses: 1 },
        ],
      }),
    });
    const podiumHtml = view.render(curSnap);
    expect(podiumHtml).toContain('id="tournament-podium-card"');
    expect(podiumHtml).toContain('Final Standings');
    expect(podiumHtml).toContain('1st');
    view.destroy();
  });

  it('renders tournament name and round label in match history list', () => {
    const html = renderMatchHistoryList([
      {
        outcome: 'WIN',
        selfScore: 2,
        opponentScore: 0,
        opponentUsername: 'Bob',
        opponentIsGuest: false,
        mode: 'no_guess',
        isRanked: false,
        bestOf: 3,
        boardConfig: { width: 16, height: 16, mines: 40 },
        clearTimeMs: 42000,
        eloDelta: null,
        replayIds: ['rep_1'],
        tournament: {
          tournamentId: 't_1',
          tournamentCode: 'CUP123',
          tournamentName: 'Winter Cup',
          roundNumber: 2,
          roundLabel: 'Semifinal',
          matchSlotId: 'r2_m1',
          isPublic: true,
        },
      },
    ]);
    expect(html).toContain('mh-tournament-tag');
    expect(html).toContain('Winter Cup · Semifinal');
    expect(html).toContain('Bob');
  });
});

describe('AuthBarController Tournaments tab & full-screen mobile More panel', () => {
  it('adds Tournaments to desktop sidebar with stable getRenderKey and renders full-screen grouped More panel', () => {
    let viewingTournament = false;
    const onOpenTournament = vi.fn();
    const onOpenSolo = vi.fn();
    const authBar = new AuthBarController(
      { getSnapshot: () => makeSnapshot() } as unknown as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      undefined,
      () => {},
      () => false,
      () => {},
      () => false,
      () => {},
      () => 'home',
      () => {},
      undefined,
      undefined,
      () => true,
      () => false,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => false,
      () => {},
      () => 3,
      () => true,
      () => {},
      () => viewingTournament,
      onOpenTournament,
      onOpenSolo,
    );

    const snap = makeSnapshot();
    const keyBefore = authBar.getRenderKey(snap);
    const desktopHtml = authBar.render(snap);
    expect(desktopHtml).toContain('id="btn-sidebar-tournaments"');
    expect(desktopHtml).toContain('data-nav-action="tournaments"');
    viewingTournament = true;
    expect(authBar.getRenderKey(snap)).toBe(keyBefore);

    // Open mobile More panel
    let moreClick: (() => void) | null = null;
    const moreBtn = {
      addEventListener: (ev: string, cb: () => void) => {
        if (ev === 'click') moreClick = cb;
      },
    };
    authBar.bindBottomNav({
      querySelector: (sel: string) => (sel === '#btn-bottom-more' ? moreBtn : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement);
    moreClick!();

    const moreHtml = authBar.renderBottomNav();
    expect(moreHtml).toContain('id="mobile-more-sheet"');
    expect(moreHtml).toContain('Play &amp; Compete');
    expect(moreHtml).toContain('Stats &amp; Activity');
    expect(moreHtml).toContain('App &amp; Preferences');
    expect(moreHtml).toContain('Developer');
    expect(moreHtml).toContain('id="btn-more-tournaments"');
    expect(moreHtml).toContain('id="btn-more-solo"');
    expect(moreHtml).toContain('id="btn-more-profile"');
    expect(moreHtml).toContain('id="btn-more-settings"');
    expect(moreHtml).toContain('id="btn-more-feedback"');
    expect(moreHtml).toContain('id="btn-more-debug-lab"');
    expect(moreHtml).toContain('class="bottom-nav-bar"');
    // Sticky Play CTA hidden while full-screen More panel is open.
    expect(moreHtml).not.toContain('id="btn-mobile-play-cta"');

    // Verify CSS positions full-screen More panel above persistent bottom-nav-bar.
    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.mobile-more-sheet\s*\{[\s\S]*?top:\s*0;[\s\S]*?left:\s*0;[\s\S]*?right:\s*0;/);
    expect(css).toMatch(/\.bottom-nav-bar\s*\{[\s\S]*?z-index:\s*48;/);
    authBar.destroy();
  });
});
