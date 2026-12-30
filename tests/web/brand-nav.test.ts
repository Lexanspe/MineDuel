import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  AuthBarController,
  computeDesktopSidebarExpanded,
  DESKTOP_SIDEBAR_EXPANDED_PX,
  DESKTOP_SIDEBAR_HOVER_TRIGGER_PX,
  formatQueueParts,
  handleSocialPlaceholderClick,
} from '../../apps/web/src/views/authBar';
import {
  decideBrandNavigation,
  isPlaySubMenuView,
  shouldShowMobilePlayCta,
  shouldToggleProfileOff,
  type ActiveViewKind,
} from '../../apps/web/src/views/brandNav';
import { LobbyViewController } from '../../apps/web/src/views/lobbyView';
import { parseUrlToRoute } from '../../apps/web/src/navigation/historyRouter';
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
  it('returns noop when already in lobby (including while queued) and never toggles profile off on repeat click', () => {
    expect(shouldToggleProfileOff(true)).toBe(false);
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

  it('returns noop instead of confirm_leave_queue when already on Home while queued', () => {
    expect(
      decideBrandNavigation({
        viewingReplay: false,
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        inQueue: true,
      }),
    ).toEqual({ action: 'noop' });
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
    expect(html).toContain('class="sidebar-label sidebar-brand-label">MineDuel</span>');
    expect(html).toContain('data-nav-tab="play"');
    expect(html).toContain('class="sidebar-label">Play</span>');
    expect(html).toContain('data-nav-action="daily"');
    expect(html).toContain('class="sidebar-label">Daily</span>');
    expect(html).toContain('data-nav-tab="leaderboard"');
    expect(html).toContain('data-nav-tab="history"');
    expect(html).toContain('id="btn-sidebar-social"');
    expect(html).toContain('class="sidebar-label">Social</span>');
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

  it('renders queued stacked timer + mini scan + Cancel on desktop sidebar and integrated queue bar on mobile sticky Play button', () => {
    expect(formatQueueParts(64_200)).toEqual({ mins: '01', secs: '04', clock: '01:04' });

    const leaveQueue = vi.fn();
    const goToPlay = vi.fn();
    const queuedSnap = makeSnapshot({
      queueMode: 'no_guess',
      queueRanked: true,
      queueJoinedAtMs: 1_000,
    });
    const fakeClient = {
      getSnapshot: () => queuedSnap,
      getServerNowMs: () => 65_200,
      leaveQueue,
    } as unknown as GameClient;

    const authBar = new AuthBarController(
      fakeClient,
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
      (tab) => {
        if (tab === 'play') goToPlay();
      },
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
      () => 2,
      () => true,
      () => goToPlay(),
    );

    const desktopHtml = authBar.render(queuedSnap);
    expect(desktopHtml).toContain('class="sidebar-play-row is-queued"');
    expect(desktopHtml).toContain('id="sidebar-queue-min">01</span>');
    expect(desktopHtml).toContain('<span class="sidebar-queue-sep" aria-hidden="true">:</span>');
    expect(desktopHtml).toContain('id="sidebar-queue-sec">04</span>');
    expect(desktopHtml.indexOf('id="sidebar-queue-min"')).toBeLessThan(
      desktopHtml.indexOf('class="sidebar-queue-sep"'),
    );
    expect(desktopHtml.indexOf('class="sidebar-queue-sep"')).toBeLessThan(
      desktopHtml.indexOf('id="sidebar-queue-sec"'),
    );
    expect(desktopHtml).toContain('class="sidebar-queue-scan"');
    expect(desktopHtml).toContain('id="btn-sidebar-queue-cancel"');
    expect(desktopHtml).not.toContain('sidebar-queue-label');

    const bottomHtml = authBar.renderBottomNav();
    expect(bottomHtml).toContain('class="mobile-play-cta-dock is-queued"');
    expect(bottomHtml).toContain('id="mobile-queue-mode">Ranked No-Guess</span>');
    expect(bottomHtml).toContain('id="mobile-queue-elapsed">01:04</span>');
    expect(bottomHtml).toContain('id="btn-mobile-queue-cancel"');

    // Bind and verify Cancel leaves queue without triggering Play navigation
    const desktopHandlers = new Map<string, (ev: unknown) => void>();
    const desktopCancel = {
      addEventListener: (ev: string, cb: (e: unknown) => void) => desktopHandlers.set(`cancel:${ev}`, cb),
    };
    authBar.bind({
      querySelector: (sel: string) => (sel === '#btn-sidebar-queue-cancel' ? desktopCancel : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement);
    desktopHandlers.get('cancel:click')?.({ stopPropagation: vi.fn() });
    expect(leaveQueue).toHaveBeenCalledTimes(1);
    expect(goToPlay).not.toHaveBeenCalled();

    const mobileHandlers = new Map<string, (ev: unknown) => void>();
    const mobileMain = {
      addEventListener: (ev: string, cb: (e: unknown) => void) => mobileHandlers.set(`main:${ev}`, cb),
    };
    const mobileCancel = {
      addEventListener: (ev: string, cb: (e: unknown) => void) => mobileHandlers.set(`cancel:${ev}`, cb),
    };
    authBar.bindBottomNav({
      querySelector: (sel: string) =>
        sel === '#btn-mobile-play-cta'
          ? mobileMain
          : sel === '#btn-mobile-queue-cancel'
            ? mobileCancel
            : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement);
    mobileHandlers.get('cancel:click')?.({ stopPropagation: vi.fn() });
    expect(leaveQueue).toHaveBeenCalledTimes(2);
    expect(goToPlay).not.toHaveBeenCalled();
    mobileHandlers.get('main:click')?.({});
    expect(goToPlay).toHaveBeenCalledTimes(1);

    // Verify syncQueueTicker updates both desktop stacked MM/SS and mobile clock
    const minEl = { textContent: '' };
    const secEl = { textContent: '' };
    const mobileEl = { textContent: '' };
    authBar.syncQueueTicker(
      {
        querySelector: (sel: string) =>
          sel === '#sidebar-queue-min' ? minEl : sel === '#sidebar-queue-sec' ? secEl : null,
      } as unknown as HTMLElement,
      {
        querySelector: (sel: string) => (sel === '#mobile-queue-elapsed' ? mobileEl : null),
      } as unknown as HTMLElement,
      queuedSnap,
    );
    expect(minEl.textContent).toBe('01');
    expect(secEl.textContent).toBe('04');
    expect(mobileEl.textContent).toBe('01:04');
    authBar.destroy();

    // Verify mobile-only hiding of .queue-dock-shell and desktop sidebar hover expansion in CSS
    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toContain('.desktop-sidebar:hover');
    expect(css).toContain('width: var(--sidebar-expanded-w);');
    const mobileIdx = css.indexOf('/* Mobile shell (<= 768px) */');
    expect(mobileIdx).toBeGreaterThan(-1);
    const mobileSlice = css.slice(mobileIdx);
    expect(mobileSlice).toMatch(/\.queue-dock-shell\s*\{\s*display:\s*none\s*!important;\s*\}/);
    expect(css).toContain('.desktop-sidebar.is-hover-expanded');
    expect(css).toContain('.sidebar-queue-sep');
    expect(css).toContain('transform: translate3d(3ch, 0, 0);');
    expect(css).toMatch(/\.desktop-sidebar:hover \.sidebar-queue-scan[\s\S]*?width:\s*5ch;/);
    expect(css).toMatch(/\.desktop-sidebar:hover \.sidebar-queue-badge[\s\S]*?transform:\s*translate3d\(-2px,\s*0,\s*0\)\s*scale\(1\.27\);/);
    expect(css).not.toMatch(/\.sidebar-queue-badge\s*\{[\s\S]*?transition:[^}]*font-size/);
    expect(css).toMatch(/\.desktop-sidebar:hover \.sidebar-play-btn\.is-queued \.sidebar-icon-slot[\s\S]*?width:\s*72px;/);
    expect(css).toMatch(/\.sidebar-queue-sec\s*\{[\s\S]*?transition:\s*transform 160ms ease;/);
    expect(css).toMatch(/\.sidebar-queue-sep\s*\{[\s\S]*?transition:\s*opacity 160ms ease,\s*transform 160ms ease;/);
    expect(css).toMatch(/\.sidebar-queue-text\s*\{[\s\S]*?text-box-trim:\s*trim-both;[\s\S]*?text-box-edge:\s*cap alphabetic;/);
  });

  it('expands desktop sidebar across 2x collapsed width without blocking clicks and closes More menu on active Settings/Profile tap', () => {
    expect(DESKTOP_SIDEBAR_HOVER_TRIGGER_PX).toBe(128);
    expect(DESKTOP_SIDEBAR_EXPANDED_PX).toBe(212);
    expect(computeDesktopSidebarExpanded(-5, false)).toBe(false);
    expect(computeDesktopSidebarExpanded(64, false)).toBe(true);
    expect(computeDesktopSidebarExpanded(128, false)).toBe(true);
    expect(computeDesktopSidebarExpanded(129, false)).toBe(false);
    expect(computeDesktopSidebarExpanded(212, true)).toBe(true);
    expect(computeDesktopSidebarExpanded(213, true)).toBe(false);

    const onRerender = vi.fn();
    const onOpenProfile = vi.fn(); // simulates no-op when already on Profile
    const onOpenSettings = vi.fn(); // simulates no-op when already on Settings
    const authBar = new AuthBarController(
      { getSnapshot: () => makeSnapshot() } as unknown as GameClient,
      () => {},
      onRerender,
      () => true,
      () => {},
      undefined,
      onOpenProfile,
      () => true,
      onOpenSettings,
      () => true,
    );

    const handlers = new Map<string, () => void>();
    const makeBtn = (key: string) => ({
      addEventListener: (ev: string, cb: () => void) => {
        if (ev === 'click') handlers.set(key, cb);
      },
    });
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#btn-bottom-more'
          ? makeBtn('more')
          : sel === '#btn-more-profile'
            ? makeBtn('profile')
            : sel === '#btn-more-settings'
              ? makeBtn('settings')
              : null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    authBar.bindBottomNav(fakeRoot);
    // Open More -> tap active Settings -> menu closes & rerenders
    handlers.get('more')?.();
    expect(authBar.isMoreMenuOpen()).toBe(true);
    onRerender.mockClear();
    handlers.get('settings')?.();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(authBar.isMoreMenuOpen()).toBe(false);
    expect(onRerender).toHaveBeenCalledTimes(1);

    // Open More -> tap active Profile -> menu closes & rerenders
    handlers.get('more')?.();
    expect(authBar.isMoreMenuOpen()).toBe(true);
    onRerender.mockClear();
    handlers.get('profile')?.();
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(authBar.isMoreMenuOpen()).toBe(false);
    expect(onRerender).toHaveBeenCalledTimes(1);
  });

  it('keeps sidebar render key stable across tab switches and updates active classes via patchActiveState', () => {
    let tab: 'home' | 'play' | 'leaderboard' | 'history' | null = 'home';
    let daily = false;
    let settings = false;
    let ownProfile = false;
    let debugLab = false;

    const authBar = new AuthBarController(
      { getSnapshot: () => makeSnapshot() } as unknown as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
      undefined,
      () => {},
      () => ownProfile,
      () => {},
      () => settings,
      undefined,
      () => tab,
      () => {},
      undefined,
      undefined,
      () => true,
      () => debugLab,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => daily,
    );

    const snap = makeSnapshot();
    const baseKey = authBar.getRenderKey(snap);

    tab = 'play';
    expect(authBar.getRenderKey(snap)).toBe(baseKey);
    tab = 'leaderboard';
    expect(authBar.getRenderKey(snap)).toBe(baseKey);
    tab = 'history';
    expect(authBar.getRenderKey(snap)).toBe(baseKey);
    tab = null;
    daily = true;
    expect(authBar.getRenderKey(snap)).toBe(baseKey);
    daily = false;
    settings = true;
    expect(authBar.getRenderKey(snap)).toBe(baseKey);
    settings = false;
    ownProfile = true;
    expect(authBar.getRenderKey(snap)).toBe(baseKey);
    ownProfile = false;
    debugLab = true;
    expect(authBar.getRenderKey(snap)).toBe(baseKey);

    const makeTrackable = (navTab?: string) => {
      const classes = new Set<string>();
      const attrs = new Map<string, string>();
      return {
        dataset: navTab ? { navTab } : {},
        classes,
        attrs,
        classList: {
          toggle: (c: string, force?: boolean) => {
            const next = force ?? !classes.has(c);
            if (next) classes.add(c);
            else classes.delete(c);
            return next;
          },
        },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
      };
    };

    const playBtn = makeTrackable('play');
    const lbBtn = makeTrackable('leaderboard');
    const dailyBtn = makeTrackable();
    const settingsBtn = makeTrackable();
    const debugBtn = makeTrackable();
    const profileBtn = makeTrackable();
    const fakeRoot = {
      querySelector: (sel: string) =>
        sel === '#btn-open-settings'
          ? settingsBtn
          : sel === '#btn-open-debug-lab'
            ? debugBtn
            : sel === '#btn-open-profile'
              ? profileBtn
              : null,
      querySelectorAll: (sel: string) =>
        sel === '.sidebar-nav [data-nav-tab]'
          ? [playBtn, lbBtn]
          : sel === '[data-nav-action="daily"]'
            ? [dailyBtn]
            : [],
    } as unknown as HTMLElement;

    authBar.patchActiveState(fakeRoot);
    expect(debugBtn.classes.has('is-active')).toBe(true);
    expect(debugBtn.attrs.get('aria-pressed')).toBe('true');
    expect(settingsBtn.classes.has('is-active')).toBe(false);

    debugLab = false;
    settings = true;
    authBar.patchActiveState(fakeRoot);
    expect(debugBtn.classes.has('is-active')).toBe(false);
    expect(debugBtn.attrs.get('aria-pressed')).toBe('false');
    expect(settingsBtn.classes.has('is-active')).toBe(true);
    expect(settingsBtn.attrs.get('aria-pressed')).toBe('true');

    settings = false;
    tab = 'leaderboard';
    authBar.patchActiveState(fakeRoot);
    expect(lbBtn.classes.has('is-active')).toBe(true);
    expect(lbBtn.attrs.get('aria-current')).toBe('page');
    expect(playBtn.classes.has('is-active')).toBe(false);
    expect(playBtn.attrs.has('aria-current')).toBe(false);
  });

  it('uses focus-visible (not focus-within) for desktop sidebar expansion and blurs mouse-clicked sidebar buttons', () => {
    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).not.toContain('.desktop-sidebar:focus-within');
    const focusVisibleMatches = css.match(/\.desktop-sidebar:has\(:focus-visible\)/g) ?? [];
    expect(focusVisibleMatches.length).toBe(9);

    const authBar = new AuthBarController(
      { getSnapshot: () => makeSnapshot() } as unknown as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
    );
    let sidebarClickHandler: ((ev: { detail: number; target: unknown }) => void) | null = null;
    const sidebarEl = {
      addEventListener: (ev: string, cb: (e: { detail: number; target: unknown }) => void) => {
        if (ev === 'click') sidebarClickHandler = cb;
      },
    };
    authBar.bind({
      querySelector: (sel: string) => (sel === '.desktop-sidebar' ? sidebarEl : null),
      querySelectorAll: () => [],
    } as unknown as HTMLElement);
    expect(sidebarClickHandler).not.toBeNull();

    const blurSpy = vi.fn();
    const fakeBtn = { blur: blurSpy };
    const target = { closest: (sel: string) => (sel === 'button' ? fakeBtn : null) };
    // Keyboard activation (detail === 0) keeps focus
    sidebarClickHandler!({ detail: 0, target });
    expect(blurSpy).not.toHaveBeenCalled();
    // Mouse click (detail > 0) blurs the clicked button
    sidebarClickHandler!({ detail: 1, target });
    expect(blurSpy).toHaveBeenCalledTimes(1);
  });

  it('triggers view-enter entrance animation consistently on all top-level tab switches', () => {
    const mainSrc = readFileSync(resolve(process.cwd(), 'apps/web/src/main.ts'), 'utf8');
    expect(mainSrc).not.toContain('TOP_LEVEL_TAB_VIEWS');
    expect(mainSrc).toContain('const lobbyTabChanged = !viewChanged && activeTab !== lastRenderedLobbyTab;');
    expect(mainSrc).toContain('if ((viewChanged || lobbyTabChanged) && !matchWipe.isActive()) triggerMainEnter();');
    expect(mainSrc).toContain('if ((viewChanged || profileTargetChanged) && !matchWipe.isActive()) triggerMainEnter();');
    const dailyAndSettingsMatches = mainSrc.match(/if \(viewChanged && !matchWipe\.isActive\(\)\) triggerMainEnter\(\);/g) ?? [];
    expect(dailyAndSettingsMatches.length).toBeGreaterThanOrEqual(2);
    expect(mainSrc).toMatch(/if \(activeView === 'debug_lab'\)[\s\S]*?if \(viewChanged\) triggerMainEnter\(\);/);
  });

  it('syncs initial lobby tab synchronously from URL before first render so /play, /leaderboard, and /history never render or flash Home', () => {
    const snap = makeSnapshot();
    const cases = [
      { path: '/play', expectedTab: 'play' as const, expectedMarker: '1v1 Quick Match', forbiddenMarker: 'id="home-tab-root"' },
      { path: '/leaderboard', expectedTab: 'leaderboard' as const, expectedMarker: 'id="lobby-leaderboard-tbody"', forbiddenMarker: 'id="home-tab-root"' },
      { path: '/history', expectedTab: 'history' as const, expectedMarker: 'Match History', forbiddenMarker: 'id="home-tab-root"' },
      { path: '/', expectedTab: 'home' as const, expectedMarker: 'id="home-tab-root"', forbiddenMarker: 'id="lobby-leaderboard-tbody"' },
    ];

    for (const tc of cases) {
      const route = parseUrlToRoute(tc.path, '');
      expect(route).toEqual({ view: 'lobby', tab: tc.expectedTab });
      const lobby = new LobbyViewController(
        { getSnapshot: () => snap } as unknown as GameClient,
        () => {},
        () => {},
        () => {},
      );
      lobby.setActiveTab(route.view === 'lobby' ? route.tab : 'home');
      const firstHtml = lobby.render(snap);
      expect(firstHtml).toContain(tc.expectedMarker);
      expect(firstHtml).not.toContain(tc.forbiddenMarker);
    }

    const mainSrc = readFileSync(resolve(process.cwd(), 'apps/web/src/main.ts'), 'utf8');
    const lobbyCtorIdx = mainSrc.indexOf('const lobbyView = new LobbyViewController(');
    const syncInitIdx = mainSrc.indexOf('lobbyView.setActiveTab(activeTab);', lobbyCtorIdx);
    const subscribeIdx = mainSrc.indexOf('client.subscribe(');
    expect(lobbyCtorIdx).toBeGreaterThan(-1);
    expect(syncInitIdx).toBeGreaterThan(lobbyCtorIdx);
    expect(syncInitIdx).toBeLessThan(subscribeIdx);
    expect(mainSrc).toContain('if (lobbyView.getActiveTab() !== activeTab)');
    expect(mainSrc).not.toContain("if (initialRoute.view === 'lobby' && initialRoute.tab !== 'play')");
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

describe('Play sub-menu mobile header & sticky Play CTA helpers', () => {
  it('identifies Play sub-menus accurately across all view kinds and gameplay states', () => {
    const allViews: ActiveViewKind[] = [
      'lobby',
      'room',
      'match',
      'replay',
      'profile',
      'solo',
      'daily',
      'settings',
      'debug_lab',
    ];
    for (const view of allViews) {
      expect(isPlaySubMenuView(view, true)).toBe(false);
      expect(isPlaySubMenuView(view, false)).toBe(view === 'solo' || view === 'room');
    }
  });

  it('hides mobile sticky Play CTA inside Play and Play sub-menus while preserving queued status bar rules', () => {
    // Hidden when not queued inside Play, Solo menu, Room, gameplay, match, replay, debug_lab
    expect(
      shouldShowMobilePlayCta({ activeView: 'lobby', activeTab: 'play', inGameplay: false, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'solo', activeTab: 'play', inGameplay: false, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'solo', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'room', activeTab: 'play', inGameplay: false, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'solo', activeTab: 'play', inGameplay: true, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'daily', activeTab: 'home', inGameplay: true, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'match', activeTab: 'play', inGameplay: false, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'replay', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'debug_lab', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(false);

    // Shown on non-Play top-level tabs and screens
    expect(
      shouldShowMobilePlayCta({ activeView: 'lobby', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'lobby', activeTab: 'leaderboard', inGameplay: false, isQueued: false }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'lobby', activeTab: 'history', inGameplay: false, isQueued: false }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'daily', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'profile', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'settings', activeTab: 'home', inGameplay: false, isQueued: false }),
    ).toBe(true);

    // Active queue bar shows on Play and Solo menu, stays hidden in Room and gameplay
    expect(
      shouldShowMobilePlayCta({ activeView: 'lobby', activeTab: 'play', inGameplay: false, isQueued: true }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'solo', activeTab: 'play', inGameplay: false, isQueued: true }),
    ).toBe(true);
    expect(
      shouldShowMobilePlayCta({ activeView: 'room', activeTab: 'play', inGameplay: false, isQueued: true }),
    ).toBe(false);
    expect(
      shouldShowMobilePlayCta({ activeView: 'solo', activeTab: 'play', inGameplay: true, isQueued: true }),
    ).toBe(false);
  });

  it('wires .in-play-submenu in main.ts and hides .mobile-topbar on mobile while styling .submenu-top-bar', () => {
    const mainSrc = readFileSync(resolve(process.cwd(), 'apps/web/src/main.ts'), 'utf8');
    expect(mainSrc).toContain("appShell.classList.toggle('in-play-submenu', inPlaySubMenu);");
    expect(mainSrc).toContain('shouldShowMobilePlayCta({');

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.submenu-top-bar\s*\{[\s\S]*?grid-column:\s*1\s*\/\s*-1;/);
    expect(css).toContain('.submenu-back-btn');

    const mobileIdx = css.indexOf('/* Mobile shell (<= 768px) */');
    expect(mobileIdx).toBeGreaterThan(-1);
    const mobileSlice = css.slice(mobileIdx);
    expect(mobileSlice).toMatch(
      /\.app-shell\.in-play-submenu:not\(\.in-match\):not\(\.in-replay\)\s+\.mobile-topbar\s*\{\s*display:\s*none;\s*\}/,
    );
  });
});
