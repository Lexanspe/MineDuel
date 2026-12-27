import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { ProfileMatchesResponse, ProfileResponse } from '@minesweeper/protocol';
import { SITE_THEME_CSS_VARS } from '../../apps/web/src/settings/preferences';
import { renderEloHistoryChart } from '../../apps/web/src/views/eloChart';
import { ProfileViewController } from '../../apps/web/src/views/profileView';

function makeSnap(): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    user: null,
    token: null,
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };
}

function makeProfile(overrides: Partial<ProfileResponse> = {}): ProfileResponse {
  return {
    userId: 'u_alice',
    username: 'AlicePro',
    createdAtMs: Date.UTC(2026, 0, 15),
    isProfilePublic: true,
    isOwner: true,
    isOnline: true,
    isPrivateRestricted: false,
    scope: 'both',
    stats: {
      no_guess: {
        mode: 'no_guess',
        scope: 'both',
        matchesPlayed: 4,
        wins: 3,
        losses: 1,
        draws: 0,
        winRate: 75,
        bestClearTimeMs: 42310,
        avgClearTimeMs: 51100,
        avgMistakes: null,
        avgPenaltyMs: null,
        elo: 1248,
        peakElo: 1260,
        leaderboardRank: 1,
      },
      classic: {
        mode: 'classic',
        scope: 'both',
        matchesPlayed: 2,
        wins: 1,
        losses: 1,
        draws: 0,
        winRate: 50,
        bestClearTimeMs: 61500,
        avgClearTimeMs: 61500,
        avgMistakes: 1.5,
        avgPenaltyMs: 10000,
        elo: 1184,
        peakElo: 1200,
        leaderboardRank: 3,
      },
    },
    eloHistory: {
      no_guess: [
        { matchId: 'm1', timestampMs: Date.UTC(2026, 1, 1), elo: 1216, delta: 16 },
        { matchId: 'm2', timestampMs: Date.UTC(2026, 1, 2), elo: 1248, delta: 32 },
      ],
      classic: [],
    },
    ...overrides,
  };
}

function makeMatches(): ProfileMatchesResponse {
  return {
    userId: 'u_alice',
    username: 'AlicePro',
    isPrivateRestricted: false,
    queue: 'all',
    mode: 'all',
    total: 2,
    matches: [
      {
        matchId: 'm1',
        mode: 'no_guess',
        isRanked: true,
        boardConfig: { width: 16, height: 16, mines: 40 },
        bestOf: 1,
        outcome: 'WIN',
        selfScore: 1,
        opponentScore: 0,
        opponent: { userId: 'u_bob', username: 'BobPro', isGuest: false },
        clearTimeMs: 42310,
        eloDelta: 16,
        replayId: 'rep_1',
        endedAtMs: Date.UTC(2026, 1, 1),
      },
      {
        matchId: 'm2',
        mode: 'classic',
        isRanked: false,
        boardConfig: { width: 16, height: 16, mines: 40 },
        bestOf: 1,
        outcome: 'LOSS',
        selfScore: 0,
        opponentScore: 1,
        opponent: { userId: 'u_guest', username: 'Guest-123ABC', isGuest: true },
        clearTimeMs: null,
        eloDelta: null,
        replayId: 'rep_2',
        endedAtMs: Date.UTC(2026, 1, 2),
      },
    ],
  };
}

describe('ProfileViewController & Elo chart', () => {
  it('renders flat SVG Elo history chart without gradients or filters and handles empty state', () => {
    const empty = renderEloHistoryChart([], 'classic');
    expect(empty).toContain('No Ranked Classic (50/50) Elo history yet.');

    const svg = renderEloHistoryChart(
      [
        { matchId: 'm1', timestampMs: Date.UTC(2026, 1, 1), elo: 1216, delta: 16 },
        { matchId: 'm2', timestampMs: Date.UTC(2026, 1, 2), elo: 1202, delta: -14 },
      ],
      'no_guess',
    );
    expect(svg).toContain('<polyline');
    expect(svg).toContain('data-elo-val="1216"');
    expect(svg).toContain('data-elo-delta="-14"');
    expect(svg).not.toContain('<linearGradient');
    expect(svg).not.toContain('<filter');
  });

  it('shows guest prompt card when a guest opens Profile', () => {
    const ctrl = new ProfileViewController(
      {} as GameClient,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
    );
    ctrl.openGuestGuard();
    const html = ctrl.render(makeSnap());
    expect(html).toContain('Guest accounts do not have public profile pages');
    expect(html).toContain('id="btn-profile-register"');
  });

  it('shows restrained private state without stats or match history for restricted viewers', () => {
    const ctrl = new ProfileViewController(
      {} as GameClient,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
    );
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({
      isOwner: false,
      isProfilePublic: false,
      isPrivateRestricted: true,
      stats: undefined,
      eloHistory: undefined,
    });
    const html = ctrl.render(makeSnap());
    expect(html).toContain('This profile is private.');
    expect(html).not.toContain('id="btn-profile-visibility"');
    expect(html).not.toContain('Statistics');
    expect(html).not.toContain('Match History');
  });

  it('renders scoped cards with Ranked Elo label, compact 0-played mode, inline filters, clickable visibility badge, and unified responsive match rows', () => {
    const ctrl = new ProfileViewController(
      {} as GameClient,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      () => true,
      () => {},
    );
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({
      stats: {
        no_guess: makeProfile().stats!.no_guess,
        classic: {
          mode: 'classic',
          scope: 'both',
          matchesPlayed: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          winRate: 0,
          bestClearTimeMs: null,
          avgClearTimeMs: null,
          avgMistakes: null,
          avgPenaltyMs: null,
          elo: 1200,
          peakElo: 1200,
        },
      },
    });
    (ctrl as unknown as { matchesRes: ProfileMatchesResponse }).matchesRes = makeMatches();
    const htmlBoth = ctrl.render(makeSnap());

    // Entrance animation is owned strictly by main.ts view transitions (no duplicate view-enter on Profile root).
    expect(htmlBoth).toContain('class="profile-page stack" id="profile-root"');
    expect(htmlBoth).not.toContain('profile-page stack view-enter');
    expect(htmlBoth).toContain('id="profile-stats-cards"');
    expect(htmlBoth).toContain('id="profile-chart-slot"');
    expect(htmlBoth).toContain('id="profile-history-slot"');
    expect(ctrl.getRenderKey(makeSnap())).toContain('loaded:AlicePro:');

    // Own profile hides redundant back button and shows clickable status badge linking to Settings > Account
    expect(htmlBoth).not.toContain('id="btn-profile-back"');
    expect(htmlBoth).toContain('id="btn-profile-visibility-link"');
    expect(htmlBoth).toContain('>Public</button>');

    // Ranked Elo label clearly shown for played mode, compact single-line empty state for 0-played Classic
    expect(htmlBoth).toContain('Ranked Elo');
    expect(htmlBoth).toContain('1248');
    expect(htmlBoth).toContain('Peak 1260');
    expect(htmlBoth).toContain('#1');
    expect(htmlBoth).toContain('profile-mode-empty');
    expect(htmlBoth).toContain('No matches yet');
    expect(htmlBoth).not.toContain('Avg Mistakes');

    // Standalone FILTERS aside removed; inline filter chips live inside Match History card
    expect(htmlBoth).not.toContain('profile-filter-panel');
    expect(htmlBoth).toContain('data-filter-queue="ranked"');
    expect(htmlBoth).toContain('data-filter-mode="no_guess"');

    // Unified responsive match rows (desktop + mobile 2-line card)
    expect(htmlBoth).toContain('match-history-desktop');
    expect(htmlBoth).toContain('match-history-mobile');
    expect(htmlBoth).toContain('data-profile-username="BobPro"');
    expect(htmlBoth).not.toContain('data-profile-username="Guest-123ABC"');
    expect(htmlBoth).toContain('+16');
    expect(htmlBoth).toContain('data-replay-id="rep_1"');

    // Viewing another player's profile shows ← Back and hides visibility link badge
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({ isOwner: false });
    const otherHtml = ctrl.render(makeSnap());
    expect(otherHtml).toContain('id="btn-profile-back"');
    expect(otherHtml).toContain('>← Back</button>');
    expect(otherHtml).not.toContain('id="btn-profile-visibility-link"');

    // Unranked scope omits Elo / Peak / Rank line completely.
    (ctrl as unknown as { scope: string }).scope = 'unranked';
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({
      scope: 'unranked',
      stats: {
        no_guess: {
          mode: 'no_guess',
          scope: 'unranked',
          matchesPlayed: 2,
          wins: 1,
          losses: 1,
          draws: 0,
          winRate: 50,
          bestClearTimeMs: null,
          avgClearTimeMs: null,
          avgMistakes: null,
          avgPenaltyMs: null,
        },
        classic: {
          mode: 'classic',
          scope: 'unranked',
          matchesPlayed: 1,
          wins: 0,
          losses: 1,
          draws: 0,
          winRate: 0,
          bestClearTimeMs: null,
          avgClearTimeMs: null,
          avgMistakes: 2,
          avgPenaltyMs: 15000,
        },
      },
    });
    const htmlUnranked = ctrl.render(makeSnap());
    expect(htmlUnranked).not.toContain('profile-ranked-strip');
    expect(htmlUnranked).not.toContain('Peak ');
  });

  it('shows the subtle Logout button only on the signed-in registered user own profile and invokes onLogout', () => {
    let logoutCalls = 0;
    const ctrl = new ProfileViewController(
      {} as GameClient,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      () => true,
      () => {},
      () => {
        logoutCalls++;
      },
    );
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({ isOwner: true });

    // Logged out: hidden even if profile payload says isOwner.
    expect(ctrl.render(makeSnap())).not.toContain('id="btn-profile-logout"');

    // Guest: hidden.
    const guestSnap: ClientSnapshot = {
      ...makeSnap(),
      user: {
        userId: 'u_g',
        username: 'Guest-1',
        isGuest: true,
        createdAtMs: Date.UTC(2026, 0, 15),
      },
    };
    expect(ctrl.render(guestSnap)).not.toContain('id="btn-profile-logout"');

    // Signed-in registered owner: visible alongside Public/Private badge.
    const ownerSnap: ClientSnapshot = {
      ...makeSnap(),
      user: {
        userId: 'u_alice',
        username: 'AlicePro',
        isGuest: false,
        noGuessElo: 1248,
        classicElo: 1184,
        isProfilePublic: true,
        createdAtMs: Date.UTC(2026, 0, 15),
      },
    };
    const ownerHtml = ctrl.render(ownerSnap);
    expect(ownerHtml).toContain('id="btn-profile-visibility-link"');
    expect(ownerHtml).toContain('id="btn-profile-logout"');

    // Clicking Logout triggers the shared logout callback.
    let clickHandler: (() => void) | null = null;
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#btn-profile-logout'
          ? {
              addEventListener: (name: string, fn: () => void) => {
                if (name === 'click') clickHandler = fn;
              },
            }
          : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    ctrl.bind(fakeRoot);
    expect(clickHandler).not.toBeNull();
    clickHandler!();
    expect(logoutCalls).toBe(1);

    // Viewing another player's profile while signed in: hidden.
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({ isOwner: false });
    expect(ctrl.render(ownerSnap)).not.toContain('id="btn-profile-logout"');
  });

  it('triggers entrance animation strictly once per profile open without re-triggering on internal updates', () => {
    const client = {} as GameClient;
    const ctrl = new ProfileViewController(
      client,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
    );
    // Loading state without data yet does not consume the one-shot animation.
    expect(ctrl.shouldAnimateEnter()).toBe(false);

    // Guest guard opens with immediate content -> animates once.
    ctrl.openGuestGuard();
    expect(ctrl.shouldAnimateEnter()).toBe(true);
    ctrl.markEnterAnimated();
    expect(ctrl.shouldAnimateEnter()).toBe(false);

    // Profile loaded -> animates once, stays false across subsequent patches/re-renders.
    ctrl.destroy();
    (ctrl as unknown as { isGuestPrompt: boolean; profile: ProfileResponse | null }).isGuestPrompt = false;
    (ctrl as unknown as { profile: ProfileResponse | null }).profile = null;
    expect(ctrl.shouldAnimateEnter()).toBe(false);
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile();
    expect(ctrl.shouldAnimateEnter()).toBe(true);
    ctrl.markEnterAnimated();
    expect(ctrl.shouldAnimateEnter()).toBe(false);
  });

  it('renders dedicated online/offline presence pills on profiles and keeps online green decoupled from site themes', () => {
    const client = {} as GameClient;
    const ctrl = new ProfileViewController(
      client,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
    );
    const snap = makeSnap();

    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({ isOnline: true });
    const onlineHtml = ctrl.render(snap);
    expect(onlineHtml).toContain('class="pill profile-presence-pill is-online"');
    expect(onlineHtml).toContain('Online');
    expect(onlineHtml).not.toContain('class="pill online"');

    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({ isOnline: false });
    const offlineHtml = ctrl.render(snap);
    expect(offlineHtml).toContain('class="pill profile-presence-pill is-offline"');
    expect(offlineHtml).toContain('Offline');
    expect(offlineHtml).not.toContain('class="pill offline"');

    expect(SITE_THEME_CSS_VARS).not.toContain('--online-green' as never);
    expect(SITE_THEME_CSS_VARS).not.toContain('--online-green-rgb' as never);
    expect(SITE_THEME_CSS_VARS).not.toContain('--online-green-subtle' as never);

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.replay-round-tabs\s*\{[^}]*scrollbar-width:\s*none;/);
    expect(css).toMatch(/\.replay-round-tabs::-webkit-scrollbar\s*\{\s*display:\s*none;\s*\}/);
    expect(css).toMatch(/\.replay-round-tab\s*\{[^}]*width:\s*auto;[^}]*flex:\s*0 0 auto;/);
    expect(css).toMatch(/\.online-indicator-dot\s*\{[^}]*background:\s*var\(--online-green\);/);
    expect(css).toMatch(/\.profile-presence-pill\.is-offline\s*\{[^}]*color:\s*var\(--text-muted\);/);
    expect(css).toMatch(/\.profile-presence-pill\.is-offline\s+\.profile-presence-dot\s*\{\s*background:\s*var\(--text-dim\);\s*\}/);
  });

  it('passes profile owner userId as perspectiveUserId when opening a replay from a profile', () => {
    const opened: Array<{ id: string; series?: readonly string[]; perspective?: string }> = [];
    const ctrl = new ProfileViewController(
      {} as GameClient,
      () => {},
      () => {},
      (id, series, perspective) => opened.push({ id, series, perspective }),
      () => {},
      () => {},
    );
    (ctrl as unknown as { profile: ProfileResponse }).profile = makeProfile({
      userId: 'u_bob',
      username: 'BobPro',
      isOwner: false,
    });

    let clickHandler: (() => void) | null = null;
    const replayBtn = {
      dataset: { replayId: 'r_1', replayIds: 'r_1,r_2,r_3' },
      addEventListener: (event: string, fn: () => void) => {
        if (event === 'click') clickHandler = fn;
      },
    };
    const fakeRoot = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel === '[data-replay-id]' ? [replayBtn] : []),
    } as unknown as HTMLElement;
    ctrl.bind(fakeRoot);
    expect(clickHandler).not.toBeNull();
    clickHandler!();
    expect(opened).toEqual([{ id: 'r_1', series: ['r_1', 'r_2', 'r_3'], perspective: 'u_bob' }]);
  });

  it('uses persistent skeleton shell on cold load and SWR cache without flicker when background data is unchanged', async () => {
    let rerenders = 0;
    let nextProfile = makeProfile({ isOnline: true });
    const nextMatches = makeMatches();
    const fakeClient = {
      getSnapshot: () => makeSnap(),
      fetchProfile: async () => nextProfile,
      fetchProfileMatches: async () => nextMatches,
    } as unknown as GameClient;
    const ctrl = new ProfileViewController(
      fakeClient,
      () => {},
      () => {},
      () => {},
      () => {},
      () => {
        rerenders++;
      },
    );

    // Cold open renders persistent shell immediately (no bare "Loading profile..." card).
    ctrl.open('AlicePro');
    const coldHtml = ctrl.render(makeSnap());
    expect(coldHtml).toContain('id="profile-root"');
    expect(coldHtml).toContain('profile-skeleton-block');
    expect(coldHtml).not.toContain('Loading profile...');

    await new Promise((r) => setTimeout(r, 10));
    expect(ctrl.render(makeSnap())).toContain('1248');

    // Second open serves cache immediately and skips re-render when fresh data is identical.
    rerenders = 0;
    ctrl.open('AlicePro');
    expect(rerenders).toBe(1); // immediate cached render only
    await new Promise((r) => setTimeout(r, 10));
    expect(rerenders).toBe(1); // zero extra re-render on identical background payload

    // Third open triggers a background patch when fresh data differs.
    nextProfile = makeProfile({ isOnline: false });
    rerenders = 0;
    ctrl.open('AlicePro');
    expect(rerenders).toBe(1); // immediate cached render
    await new Promise((r) => setTimeout(r, 10));
    expect(rerenders).toBe(2); // updated once fresh data changed
    expect(ctrl.render(makeSnap())).toContain('Offline');
  });
});
