import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  RANKED_BOARD_CONFIG,
  type ActiveRoomSummary,
  type DailyOverviewResponse,
  type GameMode,
  type LeaderboardEntry,
  type MatchSummaryRecord,
} from '@minesweeper/protocol';
import type { PrimaryTab } from './brandNav';
import { ICON_STREAK_FLAME, LOGIN_STREAK_TOOLTIP } from './authBar';
import {
  loadLobbyMode,
  loadLobbyRanked,
  saveLobbyMode,
  saveLobbyRanked,
} from '../settings/preferences';
import { formatSavedRunClock, type SavedActiveSoloRun } from '../solo/soloEngine';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, formatQueueClock, formatQueueEta, formatTimeMs, modeLabel } from './format';
import { isImeComposingKeyEvent } from './inputGuard';
import { renderMatchHistoryList, type UnifiedMatchRow } from './matchHistoryList';

function formatOnlineAriaLabel(count: number | null): string {
  if (count === null) return '';
  return count === 1 ? '1 player online' : `${count} players online`;
}

export class LobbyViewController {
  private joinCode = '';
  private activeTab: PrimaryTab = 'home';
  private selectedMode: GameMode = loadLobbyMode();
  private selectedRanked: boolean | null = loadLobbyRanked();

  private lbMode: GameMode = 'no_guess';
  private leaderboard: LeaderboardEntry[] = [];
  private recentMatches: MatchSummaryRecord[] = [];
  private dailyOverview: DailyOverviewResponse | null = null;
  private loadedForUserId: string | null | undefined = undefined;
  private refreshVersion = 0;
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private settleLeaderboard = false;
  private lastOnlineCount: number | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onOpenReplay: (
      replayId: string,
      seriesReplayIds?: readonly string[],
      perspectiveUserId?: string,
    ) => void,
    private readonly onRerender: () => void,
    private readonly onOpenAuth: (mode: 'login' | 'register') => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
    private readonly onOpenProfile?: (username: string) => void,
    private readonly onOpenSolo?: () => void,
    private readonly getSoloBestSummary?: () => string | null,
    private readonly onGoToPlay?: () => void,
    private readonly getSavedSoloRun?: () => SavedActiveSoloRun | null,
    private readonly onResumeSolo?: () => void,
    private readonly isOffline?: () => boolean,
    private readonly onNetworkFailure?: (err: unknown) => void,
    private readonly onNetworkSuccess?: () => void,
    private readonly isReconnecting?: () => boolean,
    private readonly onReconnect?: () => void,
    private readonly onSelectionChange?: (patch: {
      lastLobbyMode?: GameMode;
      lastLobbyRanked?: boolean | null;
    }) => void,
    private readonly onReturnToRoom?: (roomCode: string) => void,
    private readonly onLeaveActiveRoom?: () => void,
    private readonly onOpenDaily?: () => void,
    private readonly onGoToHistory?: () => void,
  ) {}

  private resolveActiveRoom(snap: ClientSnapshot): ActiveRoomSummary | null {
    if (snap.activeRoom) return snap.activeRoom;
    if (!snap.room) return null;
    const myId = snap.user?.userId;
    const me = myId ? snap.room.members.find((m) => m.userId === myId) : undefined;
    return {
      roomCode: snap.room.roomCode,
      role: me?.isHost ? 'host' : 'guest',
      memberCount: snap.room.members.length,
      maxMembers: 2,
      status: snap.room.status,
    };
  }

  applySyncedSelections(patch: {
    lastLobbyMode?: GameMode;
    lastLobbyRanked?: boolean | null;
  }): void {
    if (patch.lastLobbyMode !== undefined) {
      this.selectedMode = patch.lastLobbyMode;
      saveLobbyMode(patch.lastLobbyMode);
    }
    if (patch.lastLobbyRanked !== undefined) {
      this.selectedRanked = patch.lastLobbyRanked;
      saveLobbyRanked(patch.lastLobbyRanked);
    }
  }

  setActiveTab(tab: PrimaryTab): void {
    this.activeTab = tab;
  }

  getActiveTab(): PrimaryTab {
    return this.activeTab;
  }

  getLoginStreak(): number | null {
    return this.dailyOverview?.streaks?.loginStreak ?? null;
  }

  private resolveEffectiveRanked(snap: ClientSnapshot): boolean {
    if (this.selectedRanked !== null) return this.selectedRanked;
    return Boolean(snap.user && !snap.user.isGuest);
  }

  async refreshData(): Promise<void> {
    if (this.isOffline?.()) {
      return;
    }
    const reqVersion = ++this.refreshVersion;
    const reqUserId = this.client.getSnapshot().user?.userId ?? null;
    try {
      const [lb, rec, daily] = await Promise.all([
        this.client.fetchLeaderboard(this.lbMode),
        this.client.fetchRecentMatches(20),
        typeof this.client.fetchDaily === 'function'
          ? this.client.fetchDaily().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (reqVersion !== this.refreshVersion) return;
      this.leaderboard = [...lb.entries];
      this.recentMatches = [...rec.matches];
      if (daily) {
        this.dailyOverview = daily;
      }
      this.loadedForUserId = reqUserId;
      this.onNetworkSuccess?.();
    } catch (err) {
      this.onNetworkFailure?.(err);
    } finally {
      if (reqVersion === this.refreshVersion) {
        this.onRerender();
      }
    }
  }

  ensureLoaded(userId: string | null): void {
    if (this.loadedForUserId !== userId) {
      this.recentMatches = [];
      this.loadedForUserId = userId;
      void this.refreshData();
    }
  }

  getStructureKey(snap: ClientSnapshot): string {
    const savedSolo = this.getSavedSoloRun?.() ?? null;
    const activeRoom = this.resolveActiveRoom(snap);
    return [
      this.activeTab,
      this.selectedMode,
      this.selectedRanked === null ? 'auto' : this.selectedRanked ? '1' : '0',
      savedSolo ? `${savedSolo.runId}:${Math.floor(savedSolo.elapsedMs / 1000)}` : '',
      activeRoom ? `${activeRoom.roomCode}:${activeRoom.role}:${activeRoom.memberCount}:${activeRoom.status}` : '',
      snap.user?.userId ?? '',
      snap.user?.isGuest ? '1' : '0',
      snap.connectionStatus,
      this.isOffline?.() ? '1' : '0',
      this.isReconnecting?.() ? '1' : '0',
      this.lbMode,
      this.recentMatches.length === 0 ? 'empty' : 'has',
    ].join('|');
  }

  private bindProfileAndReplayLinks(container: Element): void {
    container.querySelectorAll?.<HTMLElement>('[data-replay-id]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.replayId;
        const idsRaw = btn.dataset.replayIds;
        const seriesIds = idsRaw ? idsRaw.split(',').filter(Boolean) : undefined;
        if (id) this.onOpenReplay(id, seriesIds, this.client.getSnapshot().user?.userId);
      });
    });
    container.querySelectorAll?.<HTMLElement>('[data-profile-username]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile?.(username);
      });
    });
  }

  patchData(root: HTMLElement, snap: ClientSnapshot): void {
    this.patchQueueDock(root, snap);
    this.patchOnlineCount(root, snap);

    if (this.activeTab === 'leaderboard') {
      const tbody = root.querySelector('#lobby-leaderboard-tbody');
      if (tbody) {
        const offline = Boolean(this.isOffline?.());
        const emptyText = offline
          ? 'Offline — connect to view the leaderboard.'
          : 'No registered players ranked yet.';
        tbody.innerHTML =
          this.leaderboard.length === 0
            ? `<tr><td colspan="4" class="muted tab-empty-cell">${emptyText}</td></tr>`
            : this.leaderboard
                .slice(0, 50)
                .map(
                  (e) => `
                  <tr>
                    <td class="mono muted">#${e.rank}</td>
                    <td><button type="button" class="player-link" data-profile-username="${escapeHtml(e.username)}">${escapeHtml(e.username)}</button></td>
                    <td class="mono"><strong>${e.elo}</strong></td>
                    <td class="mono muted">${e.wins}-${e.losses}-${e.draws}</td>
                  </tr>
                `,
                )
                .join('');
        this.bindProfileAndReplayLinks(tbody);
      }
      return;
    }

    if (this.activeTab === 'history' && snap.user && this.recentMatches.length > 0) {
      const slot = root.querySelector('#lobby-history-list-slot');
      if (slot) {
        const myId = snap.user.userId;
        const rows: UnifiedMatchRow[] = this.recentMatches.map((m) => {
          const selfEntry = m.players.find((p) => p.userId === myId) ?? m.players[0];
          const oppEntry = m.players.find((p) => p.userId !== myId) ?? m.players[1];
          const oppName = oppEntry?.username ?? '?';
          const oppGuest = oppEntry?.isGuest ?? oppName.startsWith('Guest-');
          return {
            outcome: m.winnerUserId === null ? 'DRAW' : m.winnerUserId === myId ? 'WIN' : 'LOSS',
            selfScore: selfEntry ? (m.finalScores[selfEntry.userId] ?? 0) : 0,
            opponentScore: oppEntry ? (m.finalScores[oppEntry.userId] ?? 0) : 0,
            opponentUsername: oppName,
            opponentIsGuest: oppGuest,
            mode: m.mode,
            isRanked: m.isRanked,
            bestOf: m.bestOf,
            boardConfig: m.boardConfig,
            clearTimeMs: null,
            eloDelta: null,
            replayIds: m.replayIds.filter(Boolean),
            ...(m.tournament ? { tournament: m.tournament } : {}),
          };
        });
        slot.innerHTML = renderMatchHistoryList(rows, { showEloColumn: false });
        this.bindProfileAndReplayLinks(slot);
      }
      return;
    }

    if (this.activeTab === 'home') {
      const dv = this.dailyOverview;
      const streaks = dv?.streaks ?? null;
      const attempt = dv?.myAttempt ?? null;
      const streakEl = root.querySelector('#home-login-streak');
      if (streakEl && snap.user) {
        const days = streaks?.loginStreak ?? 0;
        streakEl.setAttribute('aria-label', `Daily Login Streak: ${days} ${days === 1 ? 'day' : 'days'}`);
        const textSpan = streakEl.querySelector('span');
        if (textSpan) textSpan.textContent = `${days} ${days === 1 ? 'Day' : 'Days'}`;
      }
      const statusEl = root.querySelector('#home-daily-status');
      if (statusEl) {
        const label = attempt
          ? attempt.status === 'SOLVED' && attempt.timeMs !== null
            ? `Solved · ${formatTimeMs(attempt.timeMs, 2)}`
            : 'DNF'
          : 'Unplayed';
        statusEl.textContent = label;
        statusEl.className = `result-outcome-tag mono ${attempt ? (attempt.status === 'SOLVED' ? 'is-win' : 'is-loss') : ''}`;
      }
      const boardStreakEl = root.querySelector('#home-daily-board-streak');
      if (boardStreakEl) {
        const dailyBoardStreak = streaks?.boardStreak ?? 0;
        boardStreakEl.textContent = streaks
          ? `Board Streak: ${dailyBoardStreak} ${dailyBoardStreak === 1 ? 'day' : 'days'}`
          : 'Solver-verified logic puzzle · Zero guessing · One ranked attempt daily.';
      }
      const openDailyBtn = root.querySelector('#btn-open-daily');
      if (openDailyBtn) {
        openDailyBtn.textContent = attempt ? 'View Daily' : 'Play Daily';
      }
      const bestDailyVal = root.querySelector('#home-daily-best-val');
      if (bestDailyVal) {
        bestDailyVal.textContent =
          streaks && streaks.bestDailyTimeMs !== null ? formatTimeMs(streaks.bestDailyTimeMs, 2) : '—';
      }
      const bestDailySub = root.querySelector('#home-daily-best-sub');
      if (bestDailySub) {
        bestDailySub.textContent = streaks ? `${streaks.totalDailySolved} solved` : 'Daily board';
      }
    }
  }

  getRenderKey(snap: ClientSnapshot): string {
    const savedSolo = this.getSavedSoloRun?.() ?? null;
    const activeRoom = this.resolveActiveRoom(snap);
    return [
      this.activeTab,
      this.selectedMode,
      this.selectedRanked === null ? 'auto' : this.selectedRanked ? '1' : '0',
      this.getSoloBestSummary?.() ?? '',
      savedSolo ? `${savedSolo.runId}:${Math.floor(savedSolo.elapsedMs / 1000)}` : '',
      activeRoom ? `${activeRoom.roomCode}:${activeRoom.role}:${activeRoom.memberCount}:${activeRoom.status}` : '',
      snap.user?.userId ?? '',
      snap.user?.isGuest ? '1' : '0',
      snap.user?.noGuessElo ?? '',
      snap.user?.classicElo ?? '',
      snap.user?.noGuessBestTimeMs ?? '',
      snap.user?.classicBestTimeMs ?? '',
      snap.connectionStatus,
      this.isOffline?.() ? '1' : '0',
      this.isReconnecting?.() ? '1' : '0',
      this.lbMode,
      this.loadedForUserId ?? '',
      this.leaderboard.map((e) => `${e.userId}:${e.elo}`).join(','),
      this.recentMatches.length,
      this.recentMatches[0]?.matchId ?? '',
      this.dailyOverview
        ? `${this.dailyOverview.date}:${this.dailyOverview.myAttempt?.status ?? ''}:${this.dailyOverview.myAttempt?.timeMs ?? ''}:${this.dailyOverview.streaks?.boardStreak ?? ''}:${this.dailyOverview.streaks?.loginStreak ?? ''}`
        : '',
    ].join('|');
  }

  private getFindMatchButtonState(snap: ClientSnapshot): {
    label: string;
    cls: string;
    disabled: boolean;
    queuedExact: boolean;
  } {
    const offline = Boolean(this.isOffline?.());
    const canQueueAny = !offline && Boolean(snap.user && snap.connectionStatus === 'CONNECTED');
    const isGuest = Boolean(snap.user?.isGuest);
    const effectiveRanked = this.resolveEffectiveRanked(snap);
    const isQueuedNow = !offline && snap.queueMode !== null;
    const queuedRanked = snap.queueRanked !== false;
    const queuedExact = isQueuedNow && snap.queueMode === this.selectedMode && queuedRanked === effectiveRanked;

    if (queuedExact) {
      return {
        label: 'Searching · Cancel',
        cls: 'btn btn-danger play-cta-btn is-queued',
        disabled: false,
        queuedExact: true,
      };
    }

    const blockedByGuest = isGuest && effectiveRanked;
    const canStart = canQueueAny && !blockedByGuest;
    return {
      label: isQueuedNow ? 'Switch Queue' : 'Find Match',
      cls: 'btn btn-primary play-cta-btn',
      disabled: !canStart,
      queuedExact: false,
    };
  }

  patchQueueDock(root: HTMLElement, snap: ClientSnapshot): void {
    const shell = root.querySelector('#queue-dock-shell');
    if (shell) {
      shell.classList.toggle('is-open', snap.queueMode !== null);
    }
    const modeEl = root.querySelector('#queue-dock-mode');
    if (modeEl && snap.queueMode) {
      const tier = snap.queueRanked === false ? 'Unranked' : 'Ranked';
      modeEl.textContent = `${tier} ${modeLabel(snap.queueMode)}`;
    }
    const elapsedEl = root.querySelector('#queue-elapsed');
    if (elapsedEl) {
      const elapsed =
        snap.queueMode && snap.queueJoinedAtMs
          ? Math.max(0, this.client.getServerNowMs() - snap.queueJoinedAtMs)
          : 0;
      elapsedEl.textContent = formatQueueClock(elapsed);
    }

    const etaEl = root.querySelector('#queue-eta') as HTMLElement | null;
    if (etaEl) {
      const etaText = snap.queueMode ? formatQueueEta(snap.queueEstimatedWaitMs) : '';
      etaEl.hidden = !etaText;
      etaEl.textContent = etaText;
    }

    this.patchOnlineCount(root, snap);

    const ctaBtn = root.querySelector('#btn-play-find-match') as HTMLButtonElement | null;
    if (ctaBtn) {
      const state = this.getFindMatchButtonState(snap);
      ctaBtn.textContent = state.label;
      ctaBtn.className = state.cls;
      ctaBtn.disabled = state.disabled;
    }

    this.syncQueueTicker(snap, root);
  }

  patchOnlineCount(root: HTMLElement, snap: ClientSnapshot): void {
    const prev = this.lastOnlineCount;
    this.lastOnlineCount = snap.onlineCount;
    const shouldAnimate =
      prev !== null &&
      snap.onlineCount !== null &&
      snap.onlineCount !== prev &&
      snap.queueMode !== null &&
      this.isAnimationsEnabled();
    const animCls =
      shouldAnimate && snap.onlineCount !== null && prev !== null
        ? snap.onlineCount > prev
          ? 'queue-count-up'
          : 'queue-count-down'
        : null;

    const indicator = root.querySelector('#play-online-indicator') as HTMLElement | null;
    if (!indicator) return;
    const countEl = root.querySelector('#play-online-count') as HTMLElement | null;
    const offline = Boolean(this.isOffline?.());
    const pulseOn = !offline && snap.queueMode !== null && this.isAnimationsEnabled();
    indicator.classList?.toggle('is-queued-pulse', pulseOn);
    if (offline || snap.onlineCount === null) {
      indicator.hidden = true;
      indicator.setAttribute('aria-label', '');
      if (countEl) countEl.textContent = '';
      return;
    }
    indicator.hidden = false;
    indicator.setAttribute('aria-label', formatOnlineAriaLabel(snap.onlineCount));
    if (countEl) {
      countEl.textContent = String(snap.onlineCount);
      if (animCls && countEl.classList) {
        countEl.classList.remove('queue-count-up', 'queue-count-down');
        triggerAnimClass(countEl, animCls, true);
      }
    }
  }

  syncQueueTicker(snap: ClientSnapshot, root: HTMLElement): void {
    if (snap.queueMode && this.activeTab === 'play') {
      if (!this.queueTimer) {
        this.queueTimer = setInterval(() => {
          const el = root.querySelector('#queue-elapsed');
          const cur = this.client.getSnapshot();
          if (el && cur.queueJoinedAtMs) {
            el.textContent = formatQueueClock(Math.max(0, this.client.getServerNowMs() - cur.queueJoinedAtMs));
          }
        }, 250);
      }
    } else if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
  }

  destroy(): void {
    if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
  }

  private renderQueueDock(snap: ClientSnapshot): string {
    const queueElapsed =
      snap.queueMode && snap.queueJoinedAtMs
        ? formatQueueClock(Math.max(0, this.client.getServerNowMs() - snap.queueJoinedAtMs))
        : '00:00';
    const dockModeLabel = snap.queueMode
      ? `${snap.queueRanked === false ? 'Unranked' : 'Ranked'} ${modeLabel(snap.queueMode)}`
      : 'Matchmaking';
    const etaText = snap.queueMode ? formatQueueEta(snap.queueEstimatedWaitMs) : '';

    return `
      <div class="queue-dock-shell ${snap.queueMode ? 'is-open' : ''}" id="queue-dock-shell" aria-live="polite">
        <div class="queue-dock-inner">
          <div class="queue-dock">
            <div class="queue-dock-meta">
              <span class="queue-dock-dot" aria-hidden="true"></span>
              <strong id="queue-dock-mode">${dockModeLabel}</strong>
              <span class="muted mono queue-dock-elapsed" id="queue-elapsed">${queueElapsed}</span>
              <span class="muted mono queue-dock-eta" id="queue-eta"${etaText ? '' : ' hidden'}>${escapeHtml(etaText)}</span>
            </div>
            <button type="button" class="btn btn-sm" id="btn-leave-queue">Cancel</button>
            <div class="queue-scan-track" aria-hidden="true">
              <div class="queue-scan-bar"></div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderHome(snap: ClientSnapshot): string {
    const offline = Boolean(this.isOffline?.());
    const dv = this.dailyOverview;
    const attempt = dv?.myAttempt ?? null;
    const streaks = dv?.streaks ?? null;
    const savedSolo = this.getSavedSoloRun?.() ?? null;
    const soloBest = this.getSoloBestSummary?.() ?? null;
    const user = snap.user;
    const isRegistered = Boolean(user && !user.isGuest);
    const avatarInitial = user?.username ? user.username.trim().charAt(0).toUpperCase() || 'M' : 'M';
    const hasOnline = !offline && snap.onlineCount !== null;
    const onlineAria = formatOnlineAriaLabel(snap.onlineCount);

    const loginStreakDays = streaks?.loginStreak ?? 0;
    const loginStreakBadge = user
      ? `<span class="streak-pill mono" id="home-login-streak" title="${escapeHtml(LOGIN_STREAK_TOOLTIP)}" aria-label="Daily Login Streak: ${loginStreakDays} ${loginStreakDays === 1 ? 'day' : 'days'}">${ICON_STREAK_FLAME}<span>${loginStreakDays} ${loginStreakDays === 1 ? 'Day' : 'Days'}</span></span>`
      : '';

    const profileStripHtml = user
      ? `
        <section class="play-card home-profile-strip" aria-label="Player overview">
          <div class="home-profile-left">
            <button type="button" class="home-avatar-btn" id="btn-home-profile" aria-label="Open profile for ${escapeHtml(user.username)}">
              <span class="home-avatar" aria-hidden="true">${escapeHtml(avatarInitial)}</span>
              <span class="home-profile-meta">
                <strong class="home-username">${escapeHtml(user.username)}</strong>
                <span class="muted mono home-user-sub">${user.isGuest ? 'Guest account' : `${user.noGuessElo ?? 1200} NG · ${user.classicElo ?? 1200} CL`}</span>
              </span>
            </button>
          </div>
          <div class="home-profile-right">
            <span
              class="play-online-indicator home-online-indicator${!offline && snap.queueMode !== null && this.isAnimationsEnabled() ? ' is-queued-pulse' : ''}"
              id="play-online-indicator"
              aria-label="${escapeHtml(onlineAria)}"
              ${hasOnline ? '' : 'hidden'}
            ><span class="online-indicator-dot" aria-hidden="true"></span><span class="mono" id="play-online-count">${hasOnline ? String(snap.onlineCount) : ''}</span> online</span>
            ${loginStreakBadge}
          </div>
        </section>
      `
      : `
        <section class="play-card home-profile-strip" aria-label="Welcome">
          <div class="home-profile-left">
            <span class="home-avatar" aria-hidden="true">M</span>
            <span class="home-profile-meta">
              <strong class="home-username">MineDuel</strong>
              <span class="muted home-user-sub">${offline ? 'Offline — Solo Play is ready.' : 'Live 1v1 &amp; daily No-Guess Minesweeper.'}</span>
            </span>
          </div>
          <div class="home-profile-right">
            <button type="button" class="btn btn-sm" id="btn-hero-guest"${offline ? ' disabled' : ''}>Play as Guest</button>
            <button type="button" class="btn btn-sm" id="btn-home-signin"${offline ? ' disabled' : ''}>Sign In</button>
          </div>
        </section>
      `;

    const resumeCardHtml = savedSolo
      ? `
        <section class="play-card home-resume-card" id="home-resume-card" aria-label="Resume solo game">
          <div class="play-card-head">
            <h2 class="play-card-title">Resume Solo Game</h2>
            <span class="play-card-meta mono">${escapeHtml(formatSavedRunClock(savedSolo.elapsedMs))}</span>
          </div>
          <div class="solo-play-row">
            <p class="play-card-desc">${escapeHtml(savedSolo.mode === 'no_guess' ? 'No-Guess' : 'Classic')} · ${savedSolo.boardConfig.width}×${savedSolo.boardConfig.height} / ${savedSolo.boardConfig.mines}</p>
            <div class="solo-play-actions">
              <button type="button" class="btn btn-primary btn-sm" id="btn-home-resume-solo">Resume</button>
              <button type="button" class="btn btn-sm" id="btn-home-open-solo">Solo Menu</button>
            </div>
          </div>
        </section>
      `
      : '';

    const dailyStatusLabel = attempt
      ? attempt.status === 'SOLVED' && attempt.timeMs !== null
        ? `Solved · ${formatTimeMs(attempt.timeMs, 2)}`
        : 'DNF'
      : 'Unplayed';
    const dailyStatusCls = attempt
      ? attempt.status === 'SOLVED'
        ? 'is-win'
        : 'is-loss'
      : '';
    const dailyBoardStreak = streaks?.boardStreak ?? 0;
    const dailyBodyText = streaks
      ? `Board Streak: ${dailyBoardStreak} ${dailyBoardStreak === 1 ? 'day' : 'days'}`
      : 'Solver-verified logic puzzle · Zero guessing · One ranked attempt daily.';
    const dailyCtaText = attempt ? 'View Daily' : 'Play Daily';

    const dailyCardHtml = `
      <section class="play-card home-daily-card${offline ? ' is-offline-card' : ''}" id="home-daily-card" aria-labelledby="home-daily-title">
        <div class="play-card-head">
          <div class="row" style="gap:8px;align-items:center">
            <h2 class="play-card-title" id="home-daily-title">Daily Challenge</h2>
            <span class="result-outcome-tag mono ${dailyStatusCls}" id="home-daily-status">${escapeHtml(dailyStatusLabel)}</span>
          </div>
          <span class="play-card-meta mono">${dv ? escapeHtml(`${dv.date} UTC`) : '16×16 · 40'}</span>
        </div>
        <div class="solo-play-row">
          <p class="play-card-desc mono" id="home-daily-board-streak">${escapeHtml(dailyBodyText)}</p>
          <div class="solo-play-actions">
            <button type="button" class="btn btn-sm play-secondary-btn" id="btn-open-daily"${offline ? ' disabled' : ''}>${dailyCtaText}</button>
          </div>
        </div>
      </section>
    `;

    const statsCardHtml = `
      <section class="play-card home-stats-card" id="home-stats-card" aria-labelledby="home-stats-title">
        <div class="play-card-head">
          <h2 class="play-card-title" id="home-stats-title">Stats &amp; Ratings</h2>
          ${soloBest ? `<span class="play-card-meta mono">${escapeHtml(soloBest)}</span>` : ''}
        </div>
        <div class="home-stats-grid">
          <div class="home-stat-cell">
            <span class="home-stat-label">No-Guess Elo</span>
            <span class="home-stat-value mono">${isRegistered ? (user?.noGuessElo ?? 1200) : '—'}</span>
            <span class="home-stat-sub mono muted">${isRegistered ? `${user?.noGuessWins ?? 0}-${user?.noGuessLosses ?? 0}-${user?.noGuessDraws ?? 0}` : 'Registered only'}</span>
          </div>
          <div class="home-stat-cell">
            <span class="home-stat-label">Classic Elo</span>
            <span class="home-stat-value mono">${isRegistered ? (user?.classicElo ?? 1200) : '—'}</span>
            <span class="home-stat-sub mono muted">${isRegistered ? `${user?.classicWins ?? 0}-${user?.classicLosses ?? 0}-${user?.classicDraws ?? 0}` : 'Registered only'}</span>
          </div>
          <div class="home-stat-cell">
            <span class="home-stat-label">Best Daily</span>
            <span class="home-stat-value mono" id="home-daily-best-val">${streaks && streaks.bestDailyTimeMs !== null ? formatTimeMs(streaks.bestDailyTimeMs, 2) : '—'}</span>
            <span class="home-stat-sub mono muted" id="home-daily-best-sub">${streaks ? `${streaks.totalDailySolved} solved` : 'Daily board'}</span>
          </div>
        </div>
      </section>
    `;

    const recentSlice = user ? this.recentMatches.slice(0, 3) : [];
    const recentHtml =
      recentSlice.length > 0
        ? `
          <section class="play-card home-recent-card" id="home-recent-card" aria-labelledby="home-recent-title">
            <div class="play-card-head">
              <h2 class="play-card-title" id="home-recent-title">Recent Activity</h2>
              <button type="button" class="player-link home-view-all-btn" id="btn-home-view-history">View all</button>
            </div>
            ${renderMatchHistoryList(
              recentSlice.map((m) => {
                const myId = user!.userId;
                const selfEntry = m.players.find((p) => p.userId === myId) ?? m.players[0];
                const oppEntry = m.players.find((p) => p.userId !== myId) ?? m.players[1];
                const oppName = oppEntry?.username ?? '?';
                return {
                  outcome: m.winnerUserId === null ? 'DRAW' : m.winnerUserId === myId ? 'WIN' : 'LOSS',
                  selfScore: selfEntry ? (m.finalScores[selfEntry.userId] ?? 0) : 0,
                  opponentScore: oppEntry ? (m.finalScores[oppEntry.userId] ?? 0) : 0,
                  opponentUsername: oppName,
                  opponentIsGuest: oppEntry?.isGuest ?? oppName.startsWith('Guest-'),
                  mode: m.mode,
                  isRanked: m.isRanked,
                  bestOf: m.bestOf,
                  boardConfig: m.boardConfig,
                  clearTimeMs: null,
                  eloDelta: null,
                  replayIds: m.replayIds.filter(Boolean),
                  ...(m.tournament ? { tournament: m.tournament } : {}),
                };
              }),
              { showEloColumn: false },
            )}
          </section>
        `
        : '';

    return `
      <div class="home-page stack" id="home-tab-root">
        ${profileStripHtml}
        ${resumeCardHtml}
        ${dailyCardHtml}
        ${statsCardHtml}
        ${recentHtml}
      </div>
    `;
  }

  private renderPlay(snap: ClientSnapshot): string {
    const offline = Boolean(this.isOffline?.());
    const disabledAttr = offline || !snap.user || snap.connectionStatus !== 'CONNECTED' ? 'disabled' : '';
    const isGuest = Boolean(snap.user?.isGuest);
    const effectiveRanked = this.resolveEffectiveRanked(snap);
    const showRegisteredElo = Boolean(snap.user && !snap.user.isGuest);
    const modeElo =
      showRegisteredElo && this.selectedMode === 'no_guess'
        ? snap.user?.noGuessElo
        : showRegisteredElo
          ? snap.user?.classicElo
          : undefined;
    const modeBestTimeMs =
      showRegisteredElo && this.selectedMode === 'no_guess'
        ? snap.user?.noGuessBestTimeMs
        : showRegisteredElo
          ? snap.user?.classicBestTimeMs
          : null;
    const hasBestTime = typeof modeBestTimeMs === 'number' && modeBestTimeMs > 0;
    const hasElo = typeof modeElo === 'number';
    const ruleSummary =
      this.selectedMode === 'no_guess'
        ? 'No guessing — any mistake ends the round.'
        : 'Random board — hitting a mine locks your board briefly.';
    const cta = this.getFindMatchButtonState(snap);
    const soloBest = this.getSoloBestSummary?.() ?? null;
    const savedSolo = this.getSavedSoloRun?.() ?? null;
    const activeRoom = this.resolveActiveRoom(snap);
    const savedSoloClock = savedSolo ? formatSavedRunClock(savedSolo.elapsedMs) : '';
    const savedSoloMeta = savedSolo
      ? `Paused: ${savedSolo.mode === 'no_guess' ? 'No-Guess' : 'Classic'} · ${savedSolo.boardConfig.width}×${savedSolo.boardConfig.height} · ${savedSoloClock}`
      : '';
    const hasOnline = !offline && snap.onlineCount !== null;
    const onlineAria = formatOnlineAriaLabel(snap.onlineCount);

    const welcomeBanner = !snap.user
      ? `
        <section class="play-welcome">
          <div class="play-welcome-copy">${offline ? 'Offline — Solo Play is ready below. Connect to play online.' : 'Play live 1v1 matches or offline Solo Minesweeper.'}</div>
          <div class="play-welcome-actions">
            <button type="button" class="btn btn-sm" id="btn-hero-guest"${offline ? ' disabled' : ''}>Play as Guest</button>
            <button type="button" class="btn btn-sm" id="btn-hero-register"${offline ? ' disabled' : ''}>Create Account</button>
          </div>
        </section>
      `
      : '';

    return `
      <div class="play-home stack" id="play-tab-root">
        ${welcomeBanner}

        <section class="play-card play-card-primary${offline ? ' is-offline-card' : ''}" aria-labelledby="play-quickmatch-title">
          <div class="play-card-head">
            <h2 class="play-card-title" id="play-quickmatch-title">1v1 Quick Match</h2>
            <span class="play-card-meta-group">
              <span
                class="play-online-indicator${!offline && snap.queueMode !== null && this.isAnimationsEnabled() ? ' is-queued-pulse' : ''}"
                id="play-online-indicator"
                aria-label="${escapeHtml(onlineAria)}"
                ${hasOnline ? '' : 'hidden'}
              ><span class="online-indicator-dot" aria-hidden="true"></span><span class="mono" id="play-online-count">${hasOnline ? String(snap.onlineCount) : ''}</span> online</span>
              <span class="play-card-meta mono">${RANKED_BOARD_CONFIG.width}×${RANKED_BOARD_CONFIG.height} · ${RANKED_BOARD_CONFIG.mines} mines</span>
            </span>
          </div>

          <div class="play-toggles">
            <div class="seg-control" role="group" aria-label="Game mode">
              <button type="button" class="seg-btn${this.selectedMode === 'no_guess' ? ' is-active' : ''}" id="btn-mode-ng" aria-pressed="${this.selectedMode === 'no_guess' ? 'true' : 'false'}">No-Guess</button>
              <button type="button" class="seg-btn${this.selectedMode === 'classic' ? ' is-active' : ''}" id="btn-mode-classic" aria-pressed="${this.selectedMode === 'classic' ? 'true' : 'false'}">Classic (50/50)</button>
            </div>
            <div class="seg-control" role="group" aria-label="Queue type">
              <button type="button" class="seg-btn${effectiveRanked ? ' is-active' : ''}" id="btn-tier-ranked" aria-pressed="${effectiveRanked ? 'true' : 'false'}">Ranked</button>
              <button type="button" class="seg-btn${!effectiveRanked ? ' is-active' : ''}" id="btn-tier-unranked" aria-pressed="${!effectiveRanked ? 'true' : 'false'}">Unranked</button>
            </div>
          </div>

          <div class="play-mode-summary">
            <span class="play-rule-text">${ruleSummary}</span>
            ${
              hasBestTime || hasElo
                ? `<span class="play-mode-metrics mono">${
                    hasBestTime
                      ? `<span class="play-best-readout" id="play-mode-best-readout">Best ${formatTimeMs(modeBestTimeMs, 2)}</span>`
                      : ''
                  }${
                    hasBestTime && hasElo
                      ? `<span class="play-metric-sep" aria-hidden="true">·</span>`
                      : ''
                  }${hasElo ? `<span class="play-elo-readout">${modeElo} Elo</span>` : ''}</span>`
                : ''
            }
          </div>

          ${
            offline
              ? `<div class="play-offline-note"><span>Offline — connect to play online</span>${this.onReconnect ? `<button type="button" class="btn btn-sm" id="btn-lobby-reconnect"${this.isReconnecting?.() ? ' disabled' : ''}>${this.isReconnecting?.() ? 'Connecting...' : 'Reconnect'}</button>` : ''}</div>`
              : isGuest && effectiveRanked
                ? `<div class="play-guest-note">
                    <span>Ranked matchmaking requires a free account.</span>
                    <button type="button" class="btn btn-sm" id="btn-upgrade-register">Create Account</button>
                  </div>`
                : ''
          }

          <button type="button" class="${cta.cls}" id="btn-play-find-match"${cta.disabled ? ' disabled' : ''}>${cta.label}</button>
        </section>

        <section class="play-card solo-play-card" id="card-open-solo" aria-labelledby="play-solo-title">
          <div class="play-card-head">
            <h2 class="play-card-title" id="play-solo-title">Solo Play</h2>
            ${soloBest ? `<span class="play-card-meta mono" id="solo-best-readout">${escapeHtml(soloBest)}</span>` : `<span class="play-card-meta">${offline ? 'Offline Ready' : 'Offline'}</span>`}
          </div>
          <div class="solo-play-row">
            <p class="play-card-desc">${savedSolo ? escapeHtml(savedSoloMeta) : 'No-Guess &amp; Classic practice with personal bests and seed replays.'}</p>
            <div class="solo-play-actions">
              ${
                savedSolo
                  ? `<button type="button" class="btn solo-resume-btn" id="btn-resume-solo">Resume · ${savedSoloClock}</button>`
                  : ''
              }
              <button type="button" class="btn play-secondary-btn" id="btn-open-solo">New Game</button>
            </div>
          </div>
        </section>

        <section class="play-card private-room-card${offline ? ' is-offline-card' : ''}" aria-labelledby="play-private-title">
          <div class="play-card-head">
            <h2 class="play-card-title" id="play-private-title">Private Room</h2>
            <span class="play-card-meta">${
              offline
                ? 'Offline — connect to play online'
                : activeRoom
                  ? `${activeRoom.role === 'host' ? 'Host' : 'Guest'} · ${activeRoom.memberCount}/${activeRoom.maxMembers} players${activeRoom.status === 'IN_MATCH' ? ' · In match' : ''}`
                  : 'Unranked · Shareable link'
            }</span>
          </div>
          ${
            activeRoom
              ? `
                <div class="private-room-active-bar" id="active-room-card">
                  <div class="private-room-active-info">
                    <span class="private-room-active-dot" aria-hidden="true"></span>
                    <span class="private-room-active-text">Active room: <strong class="mono" id="active-room-code">${escapeHtml(activeRoom.roomCode)}</strong></span>
                    <span class="private-room-active-role">${activeRoom.role === 'host' ? 'Host' : 'Guest'}</span>
                  </div>
                  <div class="private-room-active-actions">
                    <button type="button" class="btn btn-primary btn-sm" id="btn-rejoin-room" ${disabledAttr}>Return to Room</button>
                    <button type="button" class="btn btn-sm" id="btn-leave-active-room" ${disabledAttr}>Leave</button>
                  </div>
                </div>
              `
              : `
                <div class="private-room-bar">
                  <button type="button" class="btn" id="btn-create-room" ${disabledAttr}>Create Room</button>
                  <div class="private-room-join">
                    <input class="input mono" type="text" id="join-room-code" placeholder="Room code" maxlength="10" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" value="${escapeHtml(this.joinCode)}" ${disabledAttr} />
                    <button type="button" class="btn" id="btn-join-room" ${disabledAttr}>Join</button>
                  </div>
                </div>
              `
          }
        </section>
      </div>
    `;
  }

  private renderLeaderboard(): string {
    const offline = Boolean(this.isOffline?.());
    const emptyText = offline
      ? 'Offline — connect to view the leaderboard.'
      : 'No registered players ranked yet.';
    const lbRows =
      this.leaderboard.length === 0
        ? `<tr><td colspan="4" class="muted tab-empty-cell">${emptyText}</td></tr>`
        : this.leaderboard
            .slice(0, 50)
            .map(
              (e) => `
              <tr>
                <td class="mono muted">#${e.rank}</td>
                <td><button type="button" class="player-link" data-profile-username="${escapeHtml(e.username)}">${escapeHtml(e.username)}</button></td>
                <td class="mono"><strong>${e.elo}</strong></td>
                <td class="mono muted">${e.wins}-${e.losses}-${e.draws}</td>
              </tr>
            `,
            )
            .join('');

    return `
      <div class="tab-page stack" id="leaderboard-tab-root">
        <div class="tab-page-head">
          <h1 class="tab-page-title">Leaderboard</h1>
          <div class="tab-page-controls">
            <div class="seg-control seg-control-compact" role="group" aria-label="Leaderboard mode">
              <button type="button" class="seg-btn${this.lbMode === 'no_guess' ? ' is-active' : ''}" id="tab-lb-ng" aria-pressed="${this.lbMode === 'no_guess' ? 'true' : 'false'}">No-Guess</button>
              <button type="button" class="seg-btn${this.lbMode === 'classic' ? ' is-active' : ''}" id="tab-lb-classic" aria-pressed="${this.lbMode === 'classic' ? 'true' : 'false'}">Classic</button>
            </div>
            <button type="button" class="btn btn-sm" id="btn-refresh-data" aria-label="Refresh leaderboard" title="Refresh"${offline ? ' disabled' : ''}>Refresh</button>
          </div>
        </div>
        ${offline && this.leaderboard.length > 0 ? `<div class="tab-offline-note">Offline — showing cached data</div>` : ''}
        <div class="play-card tab-table-card">
          <div class="table-scroll">
            <table class="table calm-table">
              <thead>
                <tr><th>Rank</th><th>Player</th><th>Elo</th><th>W-L-D</th></tr>
              </thead>
              <tbody id="lobby-leaderboard-tbody"${this.settleLeaderboard && this.isAnimationsEnabled() ? ' class="table-settle"' : ''}>${lbRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  private renderHistory(snap: ClientSnapshot): string {
    const offline = Boolean(this.isOffline?.());
    if (!snap.user) {
      return `
        <div class="tab-page stack" id="history-tab-root">
          <div class="tab-page-head">
            <h1 class="tab-page-title">Match History</h1>
          </div>
          <div class="play-card tab-empty-card">
            <p class="tab-empty-text">${offline ? 'Offline — connect to view online match history.' : 'Sign in to view your match history and replays.'}</p>
            <div class="row">
              <button type="button" class="btn btn-sm" id="btn-history-signin"${offline ? ' disabled' : ''}>Sign In</button>
              <button type="button" class="btn btn-sm" id="btn-history-register"${offline ? ' disabled' : ''}>Create Account</button>
            </div>
          </div>
        </div>
      `;
    }

    if (this.recentMatches.length === 0) {
      return `
        <div class="tab-page stack" id="history-tab-root">
          <div class="tab-page-head">
            <h1 class="tab-page-title">Match History</h1>
            <button type="button" class="btn btn-sm" id="btn-refresh-data"${offline ? ' disabled' : ''}>Refresh</button>
          </div>
          <div class="play-card tab-empty-card">
            <p class="tab-empty-text">${offline ? 'Offline — connect to view online match history.' : 'No matches played yet. Finish a 1v1 match to see your results and replays here.'}</p>
            <div class="row">
              <button type="button" class="btn btn-sm" id="btn-history-go-play">Go to Play</button>
            </div>
          </div>
        </div>
      `;
    }

    const myId = snap.user.userId;
    const rows: UnifiedMatchRow[] = this.recentMatches.map((m) => {
      const selfEntry = m.players.find((p) => p.userId === myId) ?? m.players[0];
      const oppEntry = m.players.find((p) => p.userId !== myId) ?? m.players[1];
      const oppName = oppEntry?.username ?? '?';
      const oppGuest = oppEntry?.isGuest ?? oppName.startsWith('Guest-');
      const selfScore = selfEntry ? (m.finalScores[selfEntry.userId] ?? 0) : 0;
      const oppScore = oppEntry ? (m.finalScores[oppEntry.userId] ?? 0) : 0;
      const outcome: UnifiedMatchRow['outcome'] =
        m.winnerUserId === null ? 'DRAW' : m.winnerUserId === myId ? 'WIN' : 'LOSS';
      return {
        outcome,
        selfScore,
        opponentScore: oppScore,
        opponentUsername: oppName,
        opponentIsGuest: oppGuest,
        mode: m.mode,
        isRanked: m.isRanked,
        bestOf: m.bestOf,
        boardConfig: m.boardConfig,
        clearTimeMs: null,
        eloDelta: null,
        replayIds: m.replayIds.filter(Boolean),
        ...(m.tournament ? { tournament: m.tournament } : {}),
      };
    });

    return `
      <div class="tab-page stack" id="history-tab-root">
        <div class="tab-page-head">
          <h1 class="tab-page-title">Match History</h1>
          <button type="button" class="btn btn-sm" id="btn-refresh-data"${offline ? ' disabled' : ''}>Refresh</button>
        </div>
        ${offline ? `<div class="tab-offline-note">Offline — showing cached data</div>` : ''}
        <div class="play-card tab-table-card" id="lobby-history-list-slot">
          ${renderMatchHistoryList(rows, { showEloColumn: false })}
        </div>
      </div>
    `;
  }

  render(snap: ClientSnapshot): string {
    if (this.activeTab === 'home') {
      return this.renderHome(snap);
    }
    if (this.activeTab === 'leaderboard') {
      return this.renderLeaderboard();
    }
    if (this.activeTab === 'history') {
      return this.renderHistory(snap);
    }
    return `${this.renderQueueDock(snap)}${this.renderPlay(snap)}`;
  }

  bind(root: HTMLElement): void {
    root.querySelector('#btn-hero-guest')?.addEventListener('click', () => {
      if (this.isOffline?.()) return;
      void this.client.loginAsGuest().catch((err) => this.onNetworkFailure?.(err));
    });
    root.querySelector('#btn-lobby-reconnect')?.addEventListener('click', () => {
      this.onReconnect?.();
    });
    root.querySelector('#btn-hero-register')?.addEventListener('click', () => {
      this.onOpenAuth('register');
    });
    root.querySelector('#btn-upgrade-register')?.addEventListener('click', () => {
      this.onOpenAuth('register');
    });

    root.querySelector('#btn-mode-ng')?.addEventListener('click', () => {
      if (this.selectedMode === 'no_guess') return;
      this.selectedMode = 'no_guess';
      saveLobbyMode('no_guess');
      this.onSelectionChange?.({ lastLobbyMode: 'no_guess' });
      this.onRerender();
    });
    root.querySelector('#btn-mode-classic')?.addEventListener('click', () => {
      if (this.selectedMode === 'classic') return;
      this.selectedMode = 'classic';
      saveLobbyMode('classic');
      this.onSelectionChange?.({ lastLobbyMode: 'classic' });
      this.onRerender();
    });
    root.querySelector('#btn-tier-ranked')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      if (this.resolveEffectiveRanked(snap)) return;
      this.selectedRanked = true;
      saveLobbyRanked(true);
      this.onSelectionChange?.({ lastLobbyRanked: true });
      this.onRerender();
    });
    root.querySelector('#btn-tier-unranked')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      if (!this.resolveEffectiveRanked(snap)) return;
      this.selectedRanked = false;
      saveLobbyRanked(false);
      this.onSelectionChange?.({ lastLobbyRanked: false });
      this.onRerender();
    });

    root.querySelector('#btn-play-find-match')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      const effectiveRanked = this.resolveEffectiveRanked(snap);
      if (snap.queueMode === this.selectedMode && (snap.queueRanked !== false) === effectiveRanked) {
        this.client.leaveQueue();
      } else {
        this.client.joinQueue(this.selectedMode, effectiveRanked);
      }
    });
    root.querySelector('#btn-leave-queue')?.addEventListener('click', () => {
      this.client.leaveQueue();
    });

    root.querySelector('#join-room-code')?.addEventListener('input', (ev) => {
      this.joinCode = (ev.target as HTMLInputElement).value.toUpperCase();
    });
    root.querySelector('#join-room-code')?.addEventListener('keydown', (ev) => {
      const keyEv = ev as KeyboardEvent;
      if (isImeComposingKeyEvent(keyEv)) return;
      if (keyEv.key === 'Enter' && this.joinCode.trim()) {
        ev.preventDefault();
        this.client.joinRoom(this.joinCode.trim());
      }
    });

    root.querySelector('#btn-create-room')?.addEventListener('click', () => {
      this.client.createRoom({
        mode: 'no_guess',
        boardConfig: { ...RANKED_BOARD_CONFIG },
        bestOf: 3,
      });
    });

    root.querySelector('#btn-join-room')?.addEventListener('click', () => {
      if (this.joinCode.trim()) {
        this.client.joinRoom(this.joinCode.trim());
      }
    });

    root.querySelector('#btn-rejoin-room')?.addEventListener('click', () => {
      const activeRoom = this.resolveActiveRoom(this.client.getSnapshot());
      if (!activeRoom) return;
      if (this.onReturnToRoom) {
        this.onReturnToRoom(activeRoom.roomCode);
      } else {
        this.client.reclaimRoom(activeRoom.roomCode);
      }
    });

    root.querySelector('#btn-leave-active-room')?.addEventListener('click', () => {
      if (this.onLeaveActiveRoom) {
        this.onLeaveActiveRoom();
      } else {
        this.client.leaveRoom();
      }
    });

    root.querySelector('#tab-lb-ng')?.addEventListener('click', () => {
      this.lbMode = 'no_guess';
      this.settleLeaderboard = true;
      void this.refreshData().finally(() => {
        this.settleLeaderboard = false;
      });
    });
    root.querySelector('#tab-lb-classic')?.addEventListener('click', () => {
      this.lbMode = 'classic';
      this.settleLeaderboard = true;
      void this.refreshData().finally(() => {
        this.settleLeaderboard = false;
      });
    });
    root.querySelector('#btn-refresh-data')?.addEventListener('click', () => {
      this.settleLeaderboard = true;
      void this.refreshData().finally(() => {
        this.settleLeaderboard = false;
      });
    });

    root.querySelector('#btn-history-signin')?.addEventListener('click', () => {
      this.onOpenAuth('login');
    });
    root.querySelector('#btn-history-register')?.addEventListener('click', () => {
      this.onOpenAuth('register');
    });
    root.querySelector('#btn-history-go-play')?.addEventListener('click', () => {
      this.onGoToPlay?.();
    });

    root.querySelectorAll('[data-replay-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const id = el.dataset.replayId;
        const idsRaw = el.dataset.replayIds;
        const seriesIds = idsRaw ? idsRaw.split(',').filter(Boolean) : undefined;
        if (id) this.onOpenReplay(id, seriesIds, this.client.getSnapshot().user?.userId);
      });
    });

    root.querySelectorAll<HTMLElement>('[data-profile-username]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile?.(username);
      });
    });

    root.querySelector('#btn-resume-solo')?.addEventListener('click', () => {
      this.onResumeSolo?.();
    });

    root.querySelector('#btn-open-solo')?.addEventListener('click', () => {
      this.onOpenSolo?.();
    });

    root.querySelector('#btn-open-daily')?.addEventListener('click', () => {
      this.onOpenDaily?.();
    });
    root.querySelector('#btn-home-signin')?.addEventListener('click', () => {
      this.onOpenAuth('login');
    });
    root.querySelector('#btn-home-profile')?.addEventListener('click', () => {
      const username = this.client.getSnapshot().user?.username;
      if (username) this.onOpenProfile?.(username);
    });
    root.querySelector('#btn-home-resume-solo')?.addEventListener('click', () => {
      this.onResumeSolo?.();
    });
    root.querySelector('#btn-home-open-solo')?.addEventListener('click', () => {
      this.onOpenSolo?.();
    });
    root.querySelector('#btn-home-view-history')?.addEventListener('click', () => {
      if (this.onGoToHistory) {
        this.onGoToHistory();
      } else {
        this.activeTab = 'history';
        void this.refreshData();
        this.onRerender();
      }
    });
  }
}
