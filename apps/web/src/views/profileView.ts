import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type {
  GameMode,
  MatchHistoryModeFilter,
  MatchHistoryQueueFilter,
  ProfileMatchesResponse,
  ProfileModeStats,
  ProfileResponse,
  ProfileStatsScope,
} from '@minesweeper/protocol';
import { formatOfflineAwareError, isLikelyNetworkError } from '../offline/networkStatus';
import { renderEloHistoryChart } from './eloChart';
import { escapeHtml, formatTimeMs } from './format';
import { renderMatchHistoryList, type UnifiedMatchRow } from './matchHistoryList';

function formatJoinDate(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
}

function formatClearTime(ms: number | null): string {
  return ms === null ? '—' : formatTimeMs(ms, 2);
}

export class ProfileViewController {
  private targetUsername: string | null = null;
  private isGuestPrompt = false;
  private scope: ProfileStatsScope = 'both';
  private chartMode: GameMode = 'no_guess';
  private queueFilter: MatchHistoryQueueFilter = 'all';
  private modeFilter: MatchHistoryModeFilter = 'all';
  private profile: ProfileResponse | null = null;
  private matchesRes: ProfileMatchesResponse | null = null;
  private loadingProfile = false;
  private loadingMatches = false;
  private error = '';
  private isOfflineError = false;
  private profileReqVersion = 0;
  private matchesReqVersion = 0;
  private enterAnimated = false;
  private readonly profileCache = new Map<string, ProfileResponse>();
  private readonly matchesCache = new Map<string, ProfileMatchesResponse>();

  constructor(
    private readonly client: GameClient,
    private readonly onBackToLobby: () => void,
    private readonly onOpenProfile: (username: string) => void,
    private readonly onOpenReplay: (
      replayId: string,
      seriesReplayIds?: readonly string[],
      perspectiveUserId?: string,
    ) => void,
    private readonly onOpenAuth: (mode: 'login' | 'register') => void,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
    private readonly onOpenAccountSettings?: () => void,
    private readonly onLogout?: () => void,
    private readonly isOffline?: () => boolean,
    private readonly onNetworkError?: (err: unknown) => void,
    private readonly onNetworkSuccess?: () => void,
    private readonly onRetry?: () => void,
  ) {}

  private isTargetOwnProfile(snap: ClientSnapshot): boolean {
    return Boolean(
      this.targetUsername &&
        snap.user &&
        !snap.user.isGuest &&
        this.targetUsername.toLowerCase() === snap.user.username.toLowerCase(),
    );
  }

  private getOfflineMessage(snap: ClientSnapshot): string {
    return this.isTargetOwnProfile(snap)
      ? "You're offline. Connect to load your profile."
      : "You're offline. Connect to load this profile.";
  }

  retryLoad(): void {
    if (!this.targetUsername) return;
    this.error = '';
    this.isOfflineError = false;
    void this.loadProfile();
    void this.loadMatches();
  }

  getTargetUsername(): string | null {
    return this.targetUsername;
  }

  private profileCacheKey(username: string, scope: ProfileStatsScope = this.scope): string {
    return `${username.trim().toLowerCase()}|${scope}`;
  }

  private matchesCacheKey(
    username: string,
    queue: MatchHistoryQueueFilter = this.queueFilter,
    mode: MatchHistoryModeFilter = this.modeFilter,
  ): string {
    return `${username.trim().toLowerCase()}|${queue}|${mode}`;
  }

  open(username: string): void {
    const trimmed = username.trim();
    this.isGuestPrompt = false;
    this.targetUsername = trimmed;
    this.error = '';
    this.isOfflineError = false;
    const cachedProfile = this.profileCache.get(this.profileCacheKey(trimmed)) ?? null;
    const cachedMatches = this.matchesCache.get(this.matchesCacheKey(trimmed)) ?? null;
    this.profile = cachedProfile;
    this.matchesRes = cachedMatches;
    this.enterAnimated = false;
    this.onRerender();
    void this.loadProfile(cachedProfile !== null);
    void this.loadMatches(cachedMatches !== null);
  }

  openGuestGuard(): void {
    this.isGuestPrompt = true;
    this.targetUsername = null;
    this.profile = null;
    this.matchesRes = null;
    this.error = '';
    this.isOfflineError = false;
    this.loadingProfile = false;
    this.loadingMatches = false;
    this.enterAnimated = false;
    this.onRerender();
  }

  shouldAnimateEnter(): boolean {
    return (
      !this.enterAnimated &&
      (this.profile !== null || this.isGuestPrompt || Boolean(this.error))
    );
  }

  markEnterAnimated(): void {
    this.enterAnimated = true;
  }

  destroy(): void {
    this.profileReqVersion++;
    this.matchesReqVersion++;
    this.loadingProfile = false;
    this.loadingMatches = false;
    this.enterAnimated = false;
  }

  private async loadProfile(silent = false): Promise<void> {
    if (!this.targetUsername) return;
    const cacheKey = this.profileCacheKey(this.targetUsername);
    const cached = this.profileCache.get(cacheKey) ?? null;
    if (this.isOffline?.()) {
      this.profileReqVersion++;
      this.loadingProfile = false;
      if (cached) {
        this.profile = cached;
        this.isOfflineError = false;
        this.error = '';
        if (!silent) this.onRerender();
        return;
      }
      this.profile = null;
      this.isOfflineError = true;
      this.error = this.getOfflineMessage(this.client.getSnapshot());
      this.onRerender();
      return;
    }
    const reqVersion = ++this.profileReqVersion;
    const prevSerialized = silent && cached ? JSON.stringify(cached) : null;
    this.loadingProfile = !silent || !cached;
    if (!silent) {
      this.error = '';
      this.isOfflineError = false;
      if (!this.profile) {
        this.onRerender();
      }
    }
    try {
      const data = await this.client.fetchProfile(this.targetUsername, this.scope);
      if (reqVersion !== this.profileReqVersion) return;
      this.profileCache.set(cacheKey, data);
      this.isOfflineError = false;
      this.error = '';
      this.onNetworkSuccess?.();
      if (silent && prevSerialized !== null && JSON.stringify(data) === prevSerialized) {
        this.profile = data;
        return;
      }
      this.profile = data;
      this.loadingProfile = false;
      this.onRerender();
    } catch (err) {
      if (reqVersion !== this.profileReqVersion) return;
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) {
        this.onNetworkError?.(err);
      }
      if (silent && cached) {
        return;
      }
      this.isOfflineError = offlineErr;
      this.error = formatOfflineAwareError(
        err,
        this.getOfflineMessage(this.client.getSnapshot()),
        'Failed to load profile',
        offlineErr,
      );
      this.profile = null;
      this.loadingProfile = false;
      this.onRerender();
    } finally {
      if (reqVersion === this.profileReqVersion && this.loadingProfile) {
        this.loadingProfile = false;
      }
    }
  }

  private async loadMatches(silent = false): Promise<void> {
    if (!this.targetUsername) return;
    if (this.isOffline?.()) return;
    const cacheKey = this.matchesCacheKey(this.targetUsername);
    const cached = this.matchesCache.get(cacheKey) ?? null;
    const reqVersion = ++this.matchesReqVersion;
    const prevSerialized = silent && cached ? JSON.stringify(cached) : null;
    this.loadingMatches = !silent || !cached;
    if (!silent && !this.matchesRes) {
      this.onRerender();
    }
    try {
      const data = await this.client.fetchProfileMatches(this.targetUsername, {
        queue: this.queueFilter,
        mode: this.modeFilter,
        limit: 50,
      });
      if (reqVersion !== this.matchesReqVersion) return;
      this.matchesCache.set(cacheKey, data);
      this.onNetworkSuccess?.();
      if (silent && prevSerialized !== null && JSON.stringify(data) === prevSerialized) {
        this.matchesRes = data;
        return;
      }
      this.matchesRes = data;
      this.loadingMatches = false;
      this.onRerender();
    } catch (err) {
      if (reqVersion !== this.matchesReqVersion) return;
      if (isLikelyNetworkError(err)) {
        this.onNetworkError?.(err);
      }
      if (silent && cached) {
        return;
      }
      this.matchesRes = null;
      this.loadingMatches = false;
      this.onRerender();
    } finally {
      if (reqVersion === this.matchesReqVersion && this.loadingMatches) {
        this.loadingMatches = false;
      }
    }
  }

  private renderModeCard(stats: ProfileModeStats, label: string): string {
    const showRankedLine = stats.scope !== 'unranked' && typeof stats.elo === 'number';
    if (stats.matchesPlayed === 0) {
      const eloSnippet = showRankedLine
        ? `<span class="muted mono">Ranked Elo ${stats.elo}</span>`
        : '';
      return `
        <div class="profile-mode-empty">
          <strong>${escapeHtml(label)}</strong>
          <span class="muted mono">0 played</span>
          ${eloSnippet}
          <span class="muted">— No matches yet</span>
        </div>
      `;
    }

    const rankLabel =
      typeof stats.leaderboardRank === 'number' ? `#${stats.leaderboardRank}` : 'Unranked';
    const rankedStrip = showRankedLine
      ? `
        <div class="profile-ranked-strip mono">
          <span class="profile-ranked-label">Ranked Elo</span>
          <strong>${stats.elo}</strong>
          <span class="muted">· Peak ${stats.peakElo ?? stats.elo}</span>
          <span class="muted">· ${rankLabel}</span>
        </div>
      `
      : '';

    const classicRows =
      stats.mode === 'classic'
        ? `
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Avg Mistakes</span>
            <span class="profile-stat-val mono">${stats.avgMistakes === null ? '—' : stats.avgMistakes.toFixed(2)}</span>
          </div>
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Avg Penalty</span>
            <span class="profile-stat-val mono">${stats.avgPenaltyMs === null ? '—' : `+${(stats.avgPenaltyMs / 1000).toFixed(1)}s`}</span>
          </div>
        `
        : '';

    return `
      <div class="profile-mode-card">
        <div class="profile-mode-card-head">
          <strong>${escapeHtml(label)}</strong>
          <span class="mono muted" style="font-size:11.5px">${stats.matchesPlayed} played</span>
        </div>
        ${rankedStrip}
        <div class="profile-stat-grid">
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Record (W-L-D)</span>
            <span class="profile-stat-val mono">${stats.wins}-${stats.losses}-${stats.draws}</span>
          </div>
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Win Rate</span>
            <span class="profile-stat-val mono">${stats.winRate.toFixed(1)}%</span>
          </div>
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Best Clear</span>
            <span class="profile-stat-val mono">${formatClearTime(stats.bestClearTimeMs)}</span>
          </div>
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Avg Clear</span>
            <span class="profile-stat-val mono">${formatClearTime(stats.avgClearTimeMs)}</span>
          </div>
          ${classicRows}
        </div>
      </div>
    `;
  }

  private renderMatchesBody(): string {
    const matchesData = this.matchesRes;
    if (this.loadingMatches && !matchesData) {
      return `<div class="muted profile-history-empty">Loading match history...</div>`;
    }
    if (!matchesData || matchesData.matches.length === 0) {
      return `<div class="muted profile-history-empty">No matches match the selected filters.</div>`;
    }
    const rows: UnifiedMatchRow[] = matchesData.matches.map((m) => ({
      outcome: m.outcome,
      selfScore: m.selfScore,
      opponentScore: m.opponentScore,
      opponentUsername: m.opponent.username,
      opponentIsGuest: m.opponent.isGuest,
      mode: m.mode,
      isRanked: m.isRanked,
      bestOf: m.bestOf,
      boardConfig: m.boardConfig,
      clearTimeMs: m.clearTimeMs,
      eloDelta: m.eloDelta,
      replayIds: (m.replayIds && m.replayIds.length > 0
        ? m.replayIds
        : m.replayId
          ? [m.replayId]
          : []
      ).filter(Boolean),
      ...(m.tournament ? { tournament: m.tournament } : {}),
    }));
    return renderMatchHistoryList(rows, { showEloColumn: true });
  }

  private renderMatchesSection(_p: ProfileResponse): string {
    const totalCount = this.matchesRes?.total ?? 0;

    return `
      <section class="play-card profile-history-card" aria-labelledby="profile-history-heading">
        <div class="profile-history-head">
          <div class="play-card-head">
            <h2 class="play-card-title" id="profile-history-heading">Match History</h2>
            <span class="mono muted profile-history-count" id="profile-history-count">${totalCount} ${totalCount === 1 ? 'match' : 'matches'}</span>
          </div>
          <div class="profile-history-filters">
            <div class="profile-filter-chips" role="group" aria-label="Filter by queue type">
              <button type="button" class="filter-chip${this.queueFilter === 'all' ? ' is-active' : ''}" data-filter-queue="all">All</button>
              <button type="button" class="filter-chip${this.queueFilter === 'ranked' ? ' is-active' : ''}" data-filter-queue="ranked">Ranked</button>
              <button type="button" class="filter-chip${this.queueFilter === 'unranked' ? ' is-active' : ''}" data-filter-queue="unranked">Unranked</button>
            </div>
            <div class="profile-filter-chips" role="group" aria-label="Filter by game mode">
              <button type="button" class="filter-chip${this.modeFilter === 'all' ? ' is-active' : ''}" data-filter-mode="all">All</button>
              <button type="button" class="filter-chip${this.modeFilter === 'no_guess' ? ' is-active' : ''}" data-filter-mode="no_guess">No-Guess</button>
              <button type="button" class="filter-chip${this.modeFilter === 'classic' ? ' is-active' : ''}" data-filter-mode="classic">Classic</button>
            </div>
          </div>
        </div>
        <div id="profile-history-slot">${this.renderMatchesBody()}</div>
      </section>
    `;
  }

  getRenderKey(snap: ClientSnapshot): string {
    if (this.isGuestPrompt) return 'guest';
    if (this.loadingProfile && !this.profile) return 'loading';
    if (this.error || !this.profile) {
      return `error:${this.isOfflineError ? '1' : '0'}:${this.isOffline?.() ? '1' : '0'}:${this.targetUsername ?? ''}:${snap.user?.username ?? ''}:${this.error}`;
    }
    const p = this.profile;
    if (p.isPrivateRestricted || !p.stats) return `private:${p.username}:${p.isOwner}:${p.isOnline}`;
    const showLogout = Boolean(p.isOwner && snap.user && !snap.user.isGuest && this.onLogout);
    const ds = p.dailyStreaks;
    const dsKey = ds
      ? `${ds.boardStreak}:${ds.maxBoardStreak}:${ds.loginStreak}:${ds.maxLoginStreak}:${ds.bestDailyTimeMs ?? ''}:${ds.totalDailySolved}`
      : '';
    return `loaded:${p.username}:${p.isOwner}:${p.isProfilePublic}:${p.isOnline}:${showLogout}:${dsKey}`;
  }

  render(snap: ClientSnapshot): string {
    void this.isAnimationsEnabled;

    if (this.isGuestPrompt) {
      return `
        <div class="profile-page stack">
          <div class="play-card profile-empty-card">
            <h2 class="play-card-title">Player Profile</h2>
            <p class="muted" style="margin:0;font-size:13px">
              Guest accounts do not have public profile pages, Ranked Elo, or permanent stats. Create a registered account to unlock your profile.
            </p>
            <div class="row">
              <button type="button" class="btn btn-primary btn-sm" id="btn-profile-register">Create Account</button>
              <button type="button" class="btn btn-sm" id="btn-profile-back">Back to Lobby</button>
            </div>
          </div>
        </div>
      `;
    }

    if (this.loadingProfile && !this.profile) {
      const displayUsername = this.targetUsername || (snap.user && !snap.user.isGuest ? snap.user.username : 'Profile');
      const isOwn = this.isTargetOwnProfile(snap);
      return `
        <div class="profile-page stack" id="profile-root">
          <div class="play-card profile-header-card">
            <div class="profile-header-left">
              ${isOwn ? '' : `<button type="button" class="btn btn-sm" id="btn-profile-back">← Back</button>`}
              <div class="profile-identity">
                <div class="row" style="gap:8px">
                  <h1 class="profile-username">${escapeHtml(displayUsername)}</h1>
                </div>
                <div class="muted mono" style="font-size:11.5px;margin-top:2px">—</div>
              </div>
            </div>
          </div>
          <section class="play-card" aria-label="Statistics">
            <div class="play-card-head">
              <h2 class="play-card-title">Statistics</h2>
              <div class="tabs" role="group" aria-label="Statistics scope">
                <button type="button" class="tab-btn${this.scope === 'both' ? ' active' : ''}" data-scope="both">Both</button>
                <button type="button" class="tab-btn${this.scope === 'ranked' ? ' active' : ''}" data-scope="ranked">Ranked</button>
                <button type="button" class="tab-btn${this.scope === 'unranked' ? ' active' : ''}" data-scope="unranked">Unranked</button>
              </div>
            </div>
            <div class="profile-stats-clean" id="profile-stats-cards">
              <div class="profile-skeleton-block" aria-hidden="true"></div>
              <div class="profile-skeleton-block" aria-hidden="true"></div>
            </div>
          </section>
          <section class="play-card" aria-label="Ranked Elo History">
            <div class="play-card-head">
              <h2 class="play-card-title">Ranked Elo History</h2>
            </div>
            <div class="profile-skeleton-chart" aria-hidden="true"></div>
          </section>
          <section class="play-card profile-history-card" aria-label="Match History">
            <div class="play-card-head">
              <h2 class="play-card-title">Match History</h2>
              <span class="mono muted profile-history-count">—</span>
            </div>
            <div class="profile-skeleton-block" aria-hidden="true"></div>
          </section>
        </div>
      `;
    }

    if (this.error || !this.profile) {
      if (this.isOfflineError || this.isOffline?.()) {
        const displayUsername =
          this.targetUsername || (snap.user && !snap.user.isGuest ? snap.user.username : '');
        const isOwn = Boolean(
          snap.user &&
            !snap.user.isGuest &&
            displayUsername &&
            displayUsername.toLowerCase() === snap.user.username.toLowerCase(),
        );
        const logoutBtn =
          isOwn && this.onLogout
            ? `<button type="button" class="profile-logout-btn" id="btn-profile-logout">Logout</button>`
            : '';
        const headerCard = displayUsername
          ? `
            <div class="play-card profile-header-card">
              <div class="profile-header-left">
                ${isOwn ? '' : `<button type="button" class="btn btn-sm" id="btn-profile-back">← Back</button>`}
                <div class="profile-identity">
                  <div class="row" style="gap:8px">
                    <h1 class="profile-username">${escapeHtml(displayUsername)}</h1>
                    <span class="pill profile-presence-pill is-offline">
                      <span class="dot profile-presence-dot" aria-hidden="true"></span>Offline
                    </span>
                  </div>
                </div>
              </div>
              ${logoutBtn ? `<div class="profile-header-right">${logoutBtn}</div>` : ''}
            </div>
          `
          : '';
        const offlineMsg = this.error || this.getOfflineMessage(snap);
        return `
          <div class="profile-page stack">
            ${headerCard}
            <div class="play-card profile-offline-card stack">
              <p class="muted" style="margin:0;font-size:13px">${escapeHtml(offlineMsg)}</p>
              <div class="row" style="gap:8px">
                <button type="button" class="btn btn-sm" id="btn-profile-retry">Retry</button>
                ${displayUsername ? '' : `<button type="button" class="btn btn-sm" id="btn-profile-back">← Back</button>`}
              </div>
            </div>
          </div>
        `;
      }
      return `
        <div class="profile-page stack">
          <div class="play-card stack">
            <div class="toast-error" style="margin-bottom:0">${escapeHtml(this.error || 'Profile not found')}</div>
            <div class="row">
              <button type="button" class="btn btn-sm" id="btn-profile-back">← Back</button>
            </div>
          </div>
        </div>
      `;
    }

    const p = this.profile;
    const visibilityBadge = p.isOwner
      ? `
        <button
          type="button"
          class="profile-vis-badge${p.isProfilePublic ? '' : ' is-private'}"
          id="btn-profile-visibility-link"
          title="Manage visibility in Settings > Account"
          aria-label="Profile visibility: ${p.isProfilePublic ? 'Public' : 'Private'}. Open Account Settings"
        >${p.isProfilePublic ? 'Public' : 'Private'}</button>
      `
      : '';
    const showLogout = Boolean(p.isOwner && snap.user && !snap.user.isGuest && this.onLogout);
    const logoutBtn = showLogout
      ? `<button type="button" class="profile-logout-btn" id="btn-profile-logout">Logout</button>`
      : '';

    const identityStrip = `
      <div class="play-card profile-header-card">
        <div class="profile-header-left">
          ${p.isOwner ? '' : `<button type="button" class="btn btn-sm" id="btn-profile-back">← Back</button>`}
          <div class="profile-identity">
            <div class="row" style="gap:8px">
              <h1 class="profile-username">${escapeHtml(p.username)}</h1>
              <span class="pill profile-presence-pill ${p.isOnline ? 'is-online' : 'is-offline'}">
                <span class="dot profile-presence-dot" aria-hidden="true"></span>${p.isOnline ? 'Online' : 'Offline'}
              </span>
            </div>
            <div class="muted mono" style="font-size:11.5px;margin-top:2px">Joined ${escapeHtml(formatJoinDate(p.createdAtMs))}</div>
          </div>
        </div>
        ${visibilityBadge || logoutBtn ? `<div class="profile-header-right">${visibilityBadge}${logoutBtn}</div>` : ''}
      </div>
    `;

    if (p.isPrivateRestricted || !p.stats) {
      return `
        <div class="profile-page stack">
          ${identityStrip}
          <div class="play-card profile-private-card">
            <div class="play-card-title">Private Profile</div>
            <p class="muted" style="margin:0;font-size:13px">This profile is private.</p>
          </div>
        </div>
      `;
    }

    const chartPoints = p.eloHistory?.[this.chartMode] ?? [];
    const dailyHtml = p.dailyStreaks ? this.renderDailySection(p.dailyStreaks) : '';

    return `
      <div class="profile-page stack" id="profile-root">
        ${identityStrip}

        ${dailyHtml}

        <section class="play-card" aria-label="Statistics">
          <div class="play-card-head">
            <h2 class="play-card-title">Statistics</h2>
            <div class="tabs" role="group" aria-label="Statistics scope">
              <button type="button" class="tab-btn${this.scope === 'both' ? ' active' : ''}" data-scope="both">Both</button>
              <button type="button" class="tab-btn${this.scope === 'ranked' ? ' active' : ''}" data-scope="ranked">Ranked</button>
              <button type="button" class="tab-btn${this.scope === 'unranked' ? ' active' : ''}" data-scope="unranked">Unranked</button>
            </div>
          </div>
          <div class="profile-stats-clean" id="profile-stats-cards">
            ${this.renderModeCard(p.stats.no_guess, 'No-Guess')}
            ${this.renderModeCard(p.stats.classic, 'Classic (50/50)')}
          </div>
        </section>

        <section class="play-card" aria-label="Ranked Elo History">
          <div class="play-card-head">
            <h2 class="play-card-title">Ranked Elo History</h2>
            <div class="tabs" role="group" aria-label="Elo history mode">
              <button type="button" class="tab-btn${this.chartMode === 'no_guess' ? ' active' : ''}" data-chart-mode="no_guess">No-Guess</button>
              <button type="button" class="tab-btn${this.chartMode === 'classic' ? ' active' : ''}" data-chart-mode="classic">Classic</button>
            </div>
          </div>
          <div id="profile-chart-slot">${renderEloHistoryChart(chartPoints, this.chartMode)}</div>
        </section>

        ${this.renderMatchesSection(p)}
      </div>
    `;
  }

  private renderDailySection(ds: NonNullable<ProfileResponse['dailyStreaks']>): string {
    return `
      <section class="play-card profile-daily-card" id="profile-daily-section" aria-label="Daily Challenge">
        <div class="play-card-head">
          <h2 class="play-card-title">Daily Challenge</h2>
          <span class="mono muted" style="font-size:11.5px">${ds.totalDailySolved} solved</span>
        </div>
        <div class="daily-streak-grid">
          <div class="daily-streak-cell">
            <span class="daily-streak-label">Daily Board Streak</span>
            <span class="daily-streak-value mono">${ds.boardStreak} ${ds.boardStreak === 1 ? 'day' : 'days'}</span>
            <span class="daily-streak-sub mono muted">Best ${ds.maxBoardStreak}</span>
          </div>
          <div class="daily-streak-cell">
            <span class="daily-streak-label">Daily Login Streak</span>
            <span class="daily-streak-value mono">${ds.loginStreak} ${ds.loginStreak === 1 ? 'day' : 'days'}</span>
            <span class="daily-streak-sub mono muted">Best ${ds.maxLoginStreak}</span>
          </div>
          <div class="daily-streak-cell">
            <span class="daily-streak-label">Best Daily Time</span>
            <span class="daily-streak-value mono">${formatClearTime(ds.bestDailyTimeMs)}</span>
            <span class="daily-streak-sub mono muted">${ds.totalDailySolved} total</span>
          </div>
        </div>
      </section>
    `;
  }

  patch(root: HTMLElement, _snap: ClientSnapshot): void {
    const p = this.profile;
    if (!p || p.isPrivateRestricted || !p.stats) return;

    root.querySelectorAll<HTMLElement>('[data-scope]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.scope === this.scope);
    });
    root.querySelectorAll<HTMLElement>('[data-chart-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chartMode === this.chartMode);
    });
    root.querySelectorAll<HTMLElement>('[data-filter-queue]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.filterQueue === this.queueFilter);
    });
    root.querySelectorAll<HTMLElement>('[data-filter-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.filterMode === this.modeFilter);
    });

    const dailyEl = root.querySelector('#profile-daily-section');
    if (dailyEl && p.dailyStreaks) {
      dailyEl.outerHTML = this.renderDailySection(p.dailyStreaks);
    }

    const statsEl = root.querySelector('#profile-stats-cards');
    if (statsEl) {
      statsEl.innerHTML = `${this.renderModeCard(p.stats.no_guess, 'No-Guess')}${this.renderModeCard(p.stats.classic, 'Classic (50/50)')}`;
    }

    const presenceEl = root.querySelector('.profile-presence-pill');
    if (presenceEl) {
      presenceEl.className = `pill profile-presence-pill ${p.isOnline ? 'is-online' : 'is-offline'}`;
      presenceEl.innerHTML = `<span class="dot profile-presence-dot" aria-hidden="true"></span>${p.isOnline ? 'Online' : 'Offline'}`;
    }
    const visBtn = root.querySelector('#btn-profile-visibility-link');
    if (visBtn) {
      visBtn.classList.toggle('is-private', !p.isProfilePublic);
      visBtn.textContent = p.isProfilePublic ? 'Public' : 'Private';
    }

    const chartEl = root.querySelector('#profile-chart-slot');
    if (chartEl) {
      const chartPoints = p.eloHistory?.[this.chartMode] ?? [];
      chartEl.innerHTML = renderEloHistoryChart(chartPoints, this.chartMode);
      this.bindEloTooltip(root);
    }

    const countEl = root.querySelector('#profile-history-count');
    if (countEl) {
      const totalCount = this.matchesRes?.total ?? 0;
      countEl.textContent = `${totalCount} ${totalCount === 1 ? 'match' : 'matches'}`;
    }

    const historyEl = root.querySelector('#profile-history-slot');
    if (historyEl) {
      historyEl.innerHTML = this.renderMatchesBody();
      this.bindHistoryLinks(historyEl as HTMLElement);
    }
  }

  private bindHistoryLinks(container: HTMLElement): void {
    container.querySelectorAll<HTMLElement>('[data-profile-username]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile(username);
      });
    });

    container.querySelectorAll<HTMLElement>('[data-replay-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.replayId;
        const idsRaw = btn.dataset.replayIds;
        const seriesIds = idsRaw ? idsRaw.split(',').filter(Boolean) : undefined;
        if (id) this.onOpenReplay(id, seriesIds, this.profile?.userId);
      });
    });
  }

  private bindEloTooltip(root: HTMLElement): void {
    const wrap = root.querySelector('#elo-chart-wrap') as HTMLElement | null;
    const tooltip = root.querySelector('#elo-chart-tooltip') as HTMLElement | null;
    if (!wrap || !tooltip) return;
    const showTip = (dot: Element) => {
      const el = dot as HTMLElement;
      const val = el.dataset.eloVal ?? '';
      const delta = el.dataset.eloDelta ?? '';
      const date = el.dataset.eloDate ?? '';
      tooltip.textContent = `${val} Elo (${delta}) · ${date}`;
      tooltip.classList.remove('is-hidden');
      const wrapRect = wrap.getBoundingClientRect();
      const dotRect = el.getBoundingClientRect();
      const left = dotRect.left - wrapRect.left + dotRect.width / 2;
      const top = Math.max(4, dotRect.top - wrapRect.top - 28);
      tooltip.style.left = `${Math.max(54, Math.min(wrapRect.width - 54, left))}px`;
      tooltip.style.top = `${top}px`;
    };
    const hideTip = () => tooltip.classList.add('is-hidden');
    wrap.querySelectorAll('.elo-chart-dot').forEach((dot) => {
      dot.addEventListener('mouseenter', () => showTip(dot));
      dot.addEventListener('focus', () => showTip(dot));
      dot.addEventListener('mouseleave', hideTip);
      dot.addEventListener('blur', hideTip);
    });
  }

  bind(root: HTMLElement): void {
    root.querySelector('#btn-profile-back')?.addEventListener('click', () => this.onBackToLobby());
    root.querySelector('#btn-profile-retry')?.addEventListener('click', () => {
      if (this.onRetry) {
        this.onRetry();
      } else {
        this.retryLoad();
      }
    });
    root.querySelector('#btn-profile-register')?.addEventListener('click', () => this.onOpenAuth('register'));
    root.querySelector('#btn-profile-visibility-link')?.addEventListener('click', () => {
      this.onOpenAccountSettings?.();
    });
    root.querySelector('#btn-profile-logout')?.addEventListener('click', () => {
      this.onLogout?.();
    });

    root.querySelectorAll<HTMLElement>('[data-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.scope as ProfileStatsScope | undefined;
        if (!next || next === this.scope) return;
        this.scope = next;
        const cached = this.targetUsername
          ? this.profileCache.get(this.profileCacheKey(this.targetUsername, next)) ?? null
          : null;
        if (cached) {
          this.profile = cached;
          this.patch(root, this.client.getSnapshot());
        }
        void this.loadProfile(cached !== null);
      });
    });

    root.querySelectorAll<HTMLElement>('[data-chart-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.chartMode as GameMode | undefined;
        if (!next || next === this.chartMode) return;
        this.chartMode = next;
        this.patch(root, this.client.getSnapshot());
      });
    });

    root.querySelectorAll<HTMLElement>('[data-filter-queue]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filterQueue as MatchHistoryQueueFilter | undefined;
        if (!next || next === this.queueFilter) return;
        this.queueFilter = next;
        const cached = this.targetUsername
          ? this.matchesCache.get(this.matchesCacheKey(this.targetUsername, next, this.modeFilter)) ?? null
          : null;
        if (cached) {
          this.matchesRes = cached;
          this.patch(root, this.client.getSnapshot());
        }
        void this.loadMatches(cached !== null);
      });
    });

    root.querySelectorAll<HTMLElement>('[data-filter-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filterMode as MatchHistoryModeFilter | undefined;
        if (!next || next === this.modeFilter) return;
        this.modeFilter = next;
        const cached = this.targetUsername
          ? this.matchesCache.get(this.matchesCacheKey(this.targetUsername, this.queueFilter, next)) ?? null
          : null;
        if (cached) {
          this.matchesRes = cached;
          this.patch(root, this.client.getSnapshot());
        }
        void this.loadMatches(cached !== null);
      });
    });

    const historyEl = (root.querySelector('#profile-history-slot') as HTMLElement | null) ?? root;
    this.bindHistoryLinks(historyEl);
    this.bindEloTooltip(root);
  }
}
