import { describe, expect, it } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  AuthBarController,
  handleSocialPlaceholderClick,
} from '../../apps/web/src/views/authBar';
import {
  decideBrandNavigation,
  shouldToggleProfileOff,
} from '../../apps/web/src/views/brandNav';
import { isEditableEventTarget, isImeComposingKeyEvent } from '../../apps/web/src/views/inputGuard';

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
    queueEstimatedWaitMs: null,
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
    expect(shouldToggleProfileOff(true)).toBe(true);
    expect(shouldToggleProfileOff(false)).toBe(false);
    expect(shouldToggleProfileOff(true, 'OtherPlayer')).toBe(false);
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

  it('returns to lobby without leaving room from custom room lobby', () => {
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
      leaveRoom: false,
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

  it('closes replay and clears match without leaving room when opened from finished custom match', () => {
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
      leaveRoom: false,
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

describe('AuthBarController Chess.com-style sidebar & mobile shell', () => {
  it('renders desktop slim left icon sidebar with logo icon only, tooltips, no-op Social icon, and bottom utilities', () => {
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
      () => {},
      () => 'play',
      () => {},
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
      () => false,
      () => {},
      () => 5,
      () => true,
      () => {},
    );

    const html = authBar.render(
      makeSnapshot({
        user: {
          userId: 'u_r',
          username: 'RegisteredPro',
          isGuest: false,
          noGuessElo: 1320,
          classicElo: 1245,
          createdAtMs: 0,
        },
        onlineCount: 8,
      }),
    );

    expect(html).toContain('class="desktop-sidebar"');
    expect(html).toContain('id="btn-brand-home"');
    expect(html).toContain('data-tooltip="Home"');
    expect(html).toContain('data-nav-tab="play"');
    expect(html).toContain('data-nav-action="daily"');
    expect(html).toContain('data-nav-tab="leaderboard"');
    expect(html).toContain('data-nav-tab="history"');
    expect(html).toContain('id="btn-sidebar-social"');
    expect(html).toContain('data-tooltip="Social"');
    expect(html).toContain('id="btn-topbar-feedback"');
    expect(html).toContain('id="btn-open-settings"');
    expect(html).toContain('id="btn-open-profile"');

    // Mobile top header bar: avatar + streak left, centered MineDuel logo, Social right
    expect(html).toContain('class="mobile-topbar-row"');
    expect(html).toContain('id="btn-mobile-profile"');
    expect(html).toContain('id="mobile-login-streak"');
    expect(html).toContain('>5</span>');
    expect(html).toContain('id="btn-mobile-home"');
    expect(html).toContain('id="btn-mobile-social"');

    // Social placeholder explicitly does nothing and returns null
    expect(handleSocialPlaceholderClick()).toBeNull();
  });

  it('renders mobile sticky Play CTA and 5-tab bottom nav with More sheet', () => {
    const authBar = new AuthBarController(
      { getSnapshot: () => makeSnapshot() } as unknown as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      () => {},
      () => {},
      () => false,
      () => {},
      () => false,
      () => {},
      () => 'home',
      () => {},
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
      () => false,
      () => {},
      () => 3,
      () => true,
      () => {},
    );

    const navHtml = authBar.renderBottomNav();
    expect(navHtml).toContain('id="btn-mobile-play-cta"');
    expect(navHtml).toContain('data-nav-tab="home"');
    expect(navHtml).toContain('data-nav-action="daily"');
    expect(navHtml).toContain('data-nav-tab="leaderboard"');
    expect(navHtml).toContain('data-nav-tab="history"');
    expect(navHtml).toContain('id="btn-bottom-more"');
    expect(navHtml).not.toContain('id="mobile-more-sheet"');

    // Open More sheet via click handler
    let moreHandler: (() => void) | null = null;
    const moreBtn = {
      addEventListener: (ev: string, cb: () => void) => {
        if (ev === 'click') moreHandler = cb;
      },
    };
    const root = {
      querySelector: (sel: string) => (sel === '#btn-bottom-more' ? moreBtn : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    authBar.bindBottomNav(root);
    moreHandler!();
    expect(authBar.isMoreMenuOpen()).toBe(true);
    const openSheetHtml = authBar.renderBottomNav();
    expect(openSheetHtml).toContain('id="mobile-more-sheet"');
    expect(openSheetHtml).toContain('id="btn-more-profile"');
    expect(openSheetHtml).toContain('id="btn-more-settings"');
    expect(openSheetHtml).toContain('id="btn-more-feedback"');
    authBar.closeMoreMenu();
    expect(authBar.isMoreMenuOpen()).toBe(false);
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
    expect(signedOutHtml).toContain('id="online-players-count">1</span>');
    expect(signedOutHtml).toContain('aria-label="1 player online"');
    expect(signedOutHtml).not.toMatch(/id="online-players-indicator"[^>]*hidden/);

    const guestHtml = authBar.render(
      makeSnapshot({
        user: { userId: 'u_g', username: 'Guest-1', isGuest: true, createdAtMs: 0 },
        onlineCount: 4,
      }),
    );
    expect(guestHtml).toContain('id="online-players-count">4</span>');
    expect(guestHtml).toContain('aria-label="4 players online"');
    expect(guestHtml).toContain('title="4 players online"');

    const regHtml = authBar.render(
      makeSnapshot({
        user: { userId: 'u_r', username: 'ProPlayer', isGuest: false, createdAtMs: 0 },
        onlineCount: 12,
      }),
    );
    expect(regHtml).toContain('id="online-players-count">12</span>');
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

  it('pulses the top-left online indicator subtly only while actively queued with animations enabled', () => {
    const authBar = makeAuthBar();
    expect(authBar.render(makeSnapshot({ onlineCount: 3, queueMode: null }))).not.toContain('is-queued-pulse');
    expect(authBar.render(makeSnapshot({ onlineCount: 3, queueMode: 'no_guess' }))).toContain('is-queued-pulse');

    const classes = new Set<string>();
    const indicator = {
      hidden: false,
      setAttribute: () => {},
      classList: {
        toggle: (cls: string, force?: boolean) => {
          const next = force ?? !classes.has(cls);
          if (next) classes.add(cls);
          else classes.delete(cls);
          return next;
        },
        contains: (cls: string) => classes.has(cls),
      },
    };
    const countEl = { textContent: '' };
    const root = {
      querySelector: (selector: string) =>
        selector === '#online-players-indicator'
          ? indicator
          : selector === '#online-players-count'
            ? countEl
            : null,
    } as unknown as HTMLElement;

    authBar.patchOnlineCount(root, makeSnapshot({ onlineCount: 4, queueMode: 'no_guess' }));
    expect(classes.has('is-queued-pulse')).toBe(true);
    authBar.patchOnlineCount(root, makeSnapshot({ onlineCount: 4, queueMode: null }));
    expect(classes.has('is-queued-pulse')).toBe(false);
  });

  it('shows disconnect-only connection status and keeps Sign In button inside sidebar/mobile when signed out', () => {
    const authBar = makeAuthBar();

    const signedOutHtml = authBar.render(
      makeSnapshot({ user: null, token: null, connectionStatus: 'DISCONNECTED', onlineCount: 2 }),
    );
    expect(signedOutHtml).not.toContain('id="btn-top-guest"');
    expect(signedOutHtml).not.toContain('Play as Guest');
    expect(signedOutHtml).not.toContain('id="topbar-conn-status"');
    expect(signedOutHtml).toContain('id="btn-open-login"');
    expect(signedOutHtml).toContain('id="btn-mobile-login"');

    const connectedGuestHtml = authBar.render(
      makeSnapshot({
        user: { userId: 'u_g', username: 'Guest-42', isGuest: true, createdAtMs: 0 },
        connectionStatus: 'CONNECTED',
        onlineCount: 3,
      }),
    );
    expect(connectedGuestHtml).not.toContain('id="topbar-conn-status"');
    expect(connectedGuestHtml).toContain('id="online-players-indicator"');
    expect(connectedGuestHtml).toContain('id="btn-open-profile"');

    const disconnectedRegHtml = authBar.render(
      makeSnapshot({
        user: { userId: 'u_r', username: 'Alice', isGuest: false, createdAtMs: 0 },
        connectionStatus: 'DISCONNECTED',
        onlineCount: 1,
      }),
    );
    expect(disconnectedRegHtml).toContain('id="topbar-conn-status"');
    expect(disconnectedRegHtml).toContain('topbar-conn-pill');
    expect(disconnectedRegHtml).toContain('offline');
    expect(disconnectedRegHtml).toContain('id="btn-open-profile"');
  });

  it('wires Feedback button inside .sidebar-utils and keeps nav buttons in .sidebar-nav', () => {
    let opened = 0;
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
      () => {
        opened++;
      },
      () => 'play',
      () => {},
    );

    const html = authBar.render(
      makeSnapshot({
        user: { userId: 'u_r', username: 'Alice', isGuest: false, createdAtMs: 0 },
        onlineCount: 5,
      }),
    );
    const navIdx = html.indexOf('class="sidebar-nav"');
    const utilsIdx = html.indexOf('class="sidebar-utils"');
    const feedbackIdx = html.indexOf('id="btn-topbar-feedback"');
    const settingsIdx = html.indexOf('id="btn-open-settings"');
    const profileIdx = html.indexOf('id="btn-open-profile"');
    expect(navIdx).toBeGreaterThan(-1);
    expect(utilsIdx).toBeGreaterThan(navIdx);
    expect(feedbackIdx).toBeGreaterThan(utilsIdx);
    expect(settingsIdx).toBeGreaterThan(feedbackIdx);
    expect(profileIdx).toBeGreaterThan(settingsIdx);

    let clickHandler: (() => void) | null = null;
    const fakeBtn = {
      addEventListener: (event: string, cb: () => void) => {
        if (event === 'click') clickHandler = cb;
      },
    };
    const root = {
      querySelector: (selector: string) => (selector === '#btn-topbar-feedback' ? fakeBtn : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    authBar.bind(root);
    expect(clickHandler).not.toBeNull();
    clickHandler!();
    expect(opened).toBe(1);
  });

  it('disables Android IME buffering on auth modal inputs and stabilizes render key while modal is open', () => {
    const authBar = new AuthBarController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
    );
    authBar.openModal('register');
    expect(authBar.isModalOpen()).toBe(true);

    const html = authBar.render(makeSnapshot({ connectionStatus: 'CONNECTED' }));
    expect(html).toMatch(
      /name="username"[^>]*autocorrect="off"[^>]*autocapitalize="none"[^>]*spellcheck="false"/,
    );
    expect(html).toMatch(
      /name="password"[^>]*autocorrect="off"[^>]*autocapitalize="none"[^>]*spellcheck="false"/,
    );

    const keyConnected = authBar.getRenderKey(makeSnapshot({ connectionStatus: 'CONNECTED' }));
    const keyReconnecting = authBar.getRenderKey(makeSnapshot({ connectionStatus: 'RECONNECTING' }));
    const keyDisconnected = authBar.getRenderKey(makeSnapshot({ connectionStatus: 'DISCONNECTED' }));
    expect(keyReconnecting).toBe(keyConnected);
    expect(keyDisconnected).toBe(keyConnected);

    authBar.closeModal();
    expect(authBar.isModalOpen()).toBe(false);
    expect(authBar.getRenderKey(makeSnapshot({ connectionStatus: 'DISCONNECTED' }))).not.toBe(
      authBar.getRenderKey(makeSnapshot({ connectionStatus: 'CONNECTED' })),
    );
  });

  it('detects editable event targets and IME composition key events accurately', () => {
    expect(isEditableEventTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'textarea' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isEditableEventTarget(null)).toBe(false);

    expect(isImeComposingKeyEvent({ isComposing: true, keyCode: 8 })).toBe(true);
    expect(isImeComposingKeyEvent({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(isImeComposingKeyEvent({ isComposing: false, keyCode: 8 })).toBe(false);
  });
});
