import { describe, expect, it } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { AuthBarController } from '../../apps/web/src/views/authBar';
import { decideBrandNavigation } from '../../apps/web/src/views/brandNav';

function makeSnapshot(overrides: Partial<ClientSnapshot> = {}): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: 'tok',
    user: {
      userId: 'u1',
      username: 'Alice',
      isGuest: true,
      noGuessElo: 1200,
      classicElo: 1200,
      noGuessWins: 0,
      noGuessLosses: 0,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      createdAtMs: 0,
    },
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    room: null,
    match: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
    ...overrides,
  };
}

describe('decideBrandNavigation', () => {
  it('returns noop when already in lobby without queue', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: false,
      }),
    ).toEqual({ action: 'noop' });
  });

  it('asks to confirm cancelling queue when in lobby with active queue', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: true,
      }),
    ).toEqual({ action: 'confirm_leave_queue' });
  });

  it('leaves room and returns to lobby from custom room lobby', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: true,
        inQueue: false,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: false,
      clearMatch: false,
      leaveRoom: true,
    });
  });

  it('clears match and returns to lobby from finished ranked match summary', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: false,
        hasEndedMatch: true,
        hasRoom: false,
        inQueue: false,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: false,
      clearMatch: true,
      leaveRoom: false,
    });
  });

  it('clears match and leaves room from finished custom room match summary', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: false,
        hasEndedMatch: true,
        hasRoom: true,
        inQueue: false,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: false,
      clearMatch: true,
      leaveRoom: true,
    });
  });

  it('closes replay and returns to lobby without clearing when opened from lobby', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: true,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: false,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: true,
      clearMatch: false,
      leaveRoom: false,
    });
  });

  it('closes replay and stays queued when inspecting replay from lobby while queued', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: true,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: true,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: true,
      clearMatch: false,
      leaveRoom: false,
    });
  });

  it('closes replay, clears match, and leaves room when opened from finished custom match', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: true,
        hasActiveMatch: false,
        hasEndedMatch: true,
        hasRoom: true,
        inQueue: false,
      }),
    ).toEqual({
      action: 'return_to_lobby',
      closeReplay: true,
      clearMatch: true,
      leaveRoom: true,
    });
  });

  it('prompts for confirmation when in an active live match', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: true,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: false,
      }),
    ).toEqual({ action: 'confirm_leave_match' });
  });

  it('prompts for confirmation when inspecting a mid-series replay during an active match', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: true,
        hasActiveMatch: true,
        hasEndedMatch: false,
        hasRoom: true,
        inQueue: false,
      }),
    ).toEqual({ action: 'confirm_leave_match' });
  });
});

describe('AuthBarController brand button', () => {
  it('renders an accessible clickable button for the MineDuel brand header', () => {
    const authBar = new AuthBarController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
    );
    const html = authBar.render(makeSnapshot());
    expect(html).toContain('<button type="button" class="brand" id="btn-brand-home" aria-label="Back to lobby">');
    expect(html).not.toContain('<div class="brand" id="btn-brand-home">');
    const brandButtonMatch = html.match(/<button[^>]*id="btn-brand-home"[^>]*>([\s\S]*?)<\/button>/);
    expect(brandButtonMatch).not.toBeNull();
    expect(brandButtonMatch![1]).not.toContain('<div');
  });

  it('renders an ultra-minimal top bar with brand, Live status, profile link, and Settings (no Elo badges, ANIM, or Logout)', () => {
    const authBar = new AuthBarController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
      () => {},
      () => false,
      () => {},
      () => false,
    );

    const guestHtml = authBar.render(
      makeSnapshot({
        user: {
          userId: 'u_g',
          username: 'Guest-ABC123',
          isGuest: true,
          createdAtMs: 0,
        },
      }),
    );
    expect(guestHtml).not.toContain('topbar-elo-ng');
    expect(guestHtml).not.toContain('topbar-elo-cl');
    expect(guestHtml).not.toContain('id="btn-toggle-anim"');
    expect(guestHtml).not.toContain('id="btn-logout"');
    expect(guestHtml).not.toContain('id="btn-open-profile"');
    expect(guestHtml).toContain('id="btn-open-settings"');
    expect(guestHtml).toContain('(Guest)');
    expect(guestHtml).toContain('Live');

    const regHtml = authBar.render(
      makeSnapshot({
        user: {
          userId: 'u_r',
          username: 'RegisteredPro',
          isGuest: false,
          noGuessElo: 1320,
          classicElo: 1245,
          noGuessWins: 5,
          noGuessLosses: 2,
          noGuessDraws: 0,
          classicWins: 3,
          classicLosses: 1,
          classicDraws: 0,
          createdAtMs: 0,
        },
      }),
    );
    expect(regHtml).not.toContain('topbar-elo-ng');
    expect(regHtml).not.toContain('topbar-elo-cl');
    expect(regHtml).not.toContain('id="btn-toggle-anim"');
    expect(regHtml).not.toContain('id="btn-logout"');
    expect(regHtml).toContain('id="btn-open-profile"');
    expect(regHtml).toContain('>RegisteredPro</button>');
    expect(regHtml).toContain('id="btn-open-settings"');
    expect(regHtml).toContain('Live');
    expect(regHtml).not.toContain('>Profile</button>');
  });
});

describe('AuthBarController online players indicator', () => {
  const makeAuthBar = () =>
    new AuthBarController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
      () => {},
      () => false,
      () => {},
      () => false,
    );

  it('hides indicator when onlineCount is null and shows dot + count for signed-out, guest, and registered snapshots', () => {
    const authBar = makeAuthBar();

    const hiddenHtml = authBar.render(makeSnapshot({ onlineCount: null }));
    expect(hiddenHtml).toMatch(/id="online-players-indicator"[^>]*hidden/);

    const signedOutHtml = authBar.render(
      makeSnapshot({ user: null, token: null, connectionStatus: 'DISCONNECTED', onlineCount: 1 }),
    );
    expect(signedOutHtml).toContain('class="online-indicator-dot"');
    expect(signedOutHtml).toContain('id="online-players-count">1</span> online');
    expect(signedOutHtml).toContain('aria-label="1 player online"');
    expect(signedOutHtml).not.toMatch(/id="online-players-indicator"[^>]*hidden/);

    const guestHtml = authBar.render(
      makeSnapshot({
        user: { userId: 'u_g', username: 'Guest-1', isGuest: true, createdAtMs: 0 },
        onlineCount: 4,
      }),
    );
    expect(guestHtml).toContain('id="online-players-count">4</span> online');
    expect(guestHtml).toContain('aria-label="4 players online"');
    expect(guestHtml).toContain('title="4 players online"');

    const regHtml = authBar.render(
      makeSnapshot({
        user: { userId: 'u_r', username: 'ProPlayer', isGuest: false, createdAtMs: 0 },
        onlineCount: 12,
      }),
    );
    expect(regHtml).toContain('id="online-players-count">12</span> online');
    expect(regHtml).toContain('aria-label="12 players online"');
  });

  it('keeps getRenderKey stable when only onlineCount changes', () => {
    const authBar = makeAuthBar();
    const kNull = authBar.getRenderKey(makeSnapshot({ onlineCount: null }));
    const k1 = authBar.getRenderKey(makeSnapshot({ onlineCount: 1 }));
    const k5 = authBar.getRenderKey(makeSnapshot({ onlineCount: 5 }));
    expect(k1).toBe(kNull);
    expect(k5).toBe(kNull);
  });

  it('patches hidden state, count text, and aria-label/title surgically via patchOnlineCount', () => {
    const authBar = makeAuthBar();
    const indicatorAttrs = new Map<string, string>();
    const indicator = {
      hidden: true,
      setAttribute: (name: string, value: string) => {
        indicatorAttrs.set(name, value);
      },
    };
    const countEl = { textContent: '' };
    const root = {
      querySelector: (selector: string) => {
        if (selector === '#online-players-indicator') return indicator;
        if (selector === '#online-players-count') return countEl;
        return null;
      },
    } as unknown as HTMLElement;

    authBar.patchOnlineCount(root, makeSnapshot({ onlineCount: 1 }));
    expect(indicator.hidden).toBe(false);
    expect(countEl.textContent).toBe('1');
    expect(indicatorAttrs.get('aria-label')).toBe('1 player online');
    expect(indicatorAttrs.get('title')).toBe('1 player online');

    authBar.patchOnlineCount(root, makeSnapshot({ onlineCount: 7 }));
    expect(indicator.hidden).toBe(false);
    expect(countEl.textContent).toBe('7');
    expect(indicatorAttrs.get('aria-label')).toBe('7 players online');
    expect(indicatorAttrs.get('title')).toBe('7 players online');

    authBar.patchOnlineCount(root, makeSnapshot({ onlineCount: null }));
    expect(indicator.hidden).toBe(true);
    expect(countEl.textContent).toBe('');
    expect(indicatorAttrs.get('aria-label')).toBe('');
    expect(indicatorAttrs.get('title')).toBe('');
  });
});
