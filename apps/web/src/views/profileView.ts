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
  private profileReqVersion = 0;
  private matchesReqVersion = 0;

  constructor(
    private readonly client: GameClient,
    private readonly onBackToLobby: () => void,
    private readonly onOpenProfile: (username: string) => void,
    private readonly onOpenReplay: (replayId: string, seriesReplayIds?: readonly string[]) => void,
    private readonly onOpenAuth: (mode: 'login' | 'register') => void,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
    private readonly onOpenAccountSettings?: () => void,
    private readonly onLogout?: () => void,
  ) {}

  getTargetUsername(): string | null {
    return this.targetUsername;
  }

  open(username: string): void {
    const trimmed = username.trim();
    this.isGuestPrompt = false;
    this.targetUsername = trimmed;
    this.error = '';
    this.profile = null;
    this.matchesRes = null;
    this.onRerender();
    void this.loadProfile();
    void this.loadMatches();
  }

  openGuestGuard(): void {
    this.isGuestPrompt = true;
    this.targetUsername = null;
    this.profile = null;
    this.matchesRes = null;
    this.error = '';
    this.loadingProfile = false;
    this.loadingMatches = false;
    this.onRerender();
  }

  destroy(): void {
    this.profileReqVersion++;
    this.matchesReqVersion++;
    this.loadingProfile = false;
    this.loadingMatches = false;
  }

  private async loadProfile(): Promise<void> {
    if (!this.targetUsername) return;
    const reqVersion = ++this.profileReqVersion;
    this.loadingProfile = true;
    this.error = '';
    this.onRerender();
    try {
      const data = await this.client.fetchProfile(this.targetUsername, this.scope);
      if (reqVersion !== this.profileReqVersion) return;
      this.profile = data;
    } catch (err) {
      if (reqVersion !== this.profileReqVersion) return;
      this.error = err instanceof Error ? err.message : 'Failed to load profile';
      this.profile = null;
    } finally {
      if (reqVersion === this.profileReqVersion) {
        this.loadingProfile = false;
        this.onRerender();
      }
    }
  }

  private async loadMatches(): Promise<void> {
    if (!this.targetUsername) return;
    const reqVersion = ++this.matchesReqVersion;
    this.loadingMatches = true;
    this.onRerender();
    try {
      const data = await this.client.fetchProfileMatches(this.targetUsername, {
        queue: this.queueFilter,
        mode: this.modeFilter,
        limit: 50,
      });
      if (reqVersion !== this.matchesReqVersion) return;
      this.matchesRes = data;
    } catch {
      if (reqVersion !== this.matchesReqVersion) return;
      this.matchesRes = null;
    } finally {
      if (reqVersion === this.matchesReqVersion) {
        this.loadingMatches = false;
        this.onRerender();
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

  private renderMatchesSection(_p: ProfileResponse): string {
    const matchesData = this.matchesRes;
    const totalCount = matchesData?.total ?? 0;

    let bodyHtml: string;
    if (this.loadingMatches && !matchesData) {
      bodyHtml = `<div class="muted profile-history-empty">Loading match history...</div>`;
    } else if (!matchesData || matchesData.matches.length === 0) {
      bodyHtml = `<div class="muted profile-history-empty">No matches match the selected filters.</div>`;
    } else {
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
      }));
      bodyHtml = renderMatchHistoryList(rows, { showEloColumn: true });
    }

    return `
      <section class="play-card profile-history-card" aria-labelledby="profile-history-heading">
        <div class="profile-history-head">
          <div class="play-card-head">
            <h2 class="play-card-title" id="profile-history-heading">Match History</h2>
            <span class="mono muted profile-history-count">${totalCount} ${totalCount === 1 ? 'match' : 'matches'}</span>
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
        ${bodyHtml}
      </section>
    `;
  }

  render(snap: ClientSnapshot): string {
    const enterCls = this.isAnimationsEnabled() ? ' view-enter' : '';

    if (this.isGuestPrompt) {
      return `
        <div class="profile-page stack${enterCls}">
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
      return `
        <div class="profile-page stack${enterCls}">
          <div class="play-card"><span class="muted">Loading profile...</span></div>
        </div>
      `;
    }

    if (this.error || !this.profile) {
      return `
        <div class="profile-page stack${enterCls}">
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
              <span class="pill ${p.isOnline ? 'online' : 'offline'}" style="padding:2px 8px;font-size:10.5px">
                <span class="dot"></span>${p.isOnline ? 'Online' : 'Offline'}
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
        <div class="profile-page stack${enterCls}">
          ${identityStrip}
          <div class="play-card profile-private-card">
            <div class="play-card-title">Private Profile</div>
            <p class="muted" style="margin:0;font-size:13px">This profile is private.</p>
          </div>
        </div>
      `;
    }

    const chartPoints = p.eloHistory?.[this.chartMode] ?? [];

    return `
      <div class="profile-page stack${enterCls}">
        ${identityStrip}

        <section class="play-card" aria-label="Statistics">
          <div class="play-card-head">
            <h2 class="play-card-title">Statistics</h2>
            <div class="tabs" role="group" aria-label="Statistics scope">
              <button type="button" class="tab-btn${this.scope === 'both' ? ' active' : ''}" data-scope="both">Both</button>
              <button type="button" class="tab-btn${this.scope === 'ranked' ? ' active' : ''}" data-scope="ranked">Ranked</button>
              <button type="button" class="tab-btn${this.scope === 'unranked' ? ' active' : ''}" data-scope="unranked">Unranked</button>
            </div>
          </div>
          <div class="profile-stats-clean">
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
          ${renderEloHistoryChart(chartPoints, this.chartMode)}
        </section>

        ${this.renderMatchesSection(p)}
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    root.querySelector('#btn-profile-back')?.addEventListener('click', () => this.onBackToLobby());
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
        void this.loadProfile();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-chart-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.chartMode as GameMode | undefined;
        if (!next || next === this.chartMode) return;
        this.chartMode = next;
        this.onRerender();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-filter-queue]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filterQueue as MatchHistoryQueueFilter | undefined;
        if (!next || next === this.queueFilter) return;
        this.queueFilter = next;
        void this.loadMatches();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-filter-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filterMode as MatchHistoryModeFilter | undefined;
        if (!next || next === this.modeFilter) return;
        this.modeFilter = next;
        void this.loadMatches();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-profile-username]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile(username);
      });
    });

    root.querySelectorAll<HTMLElement>('[data-replay-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.replayId;
        const idsRaw = btn.dataset.replayIds;
        const seriesIds = idsRaw ? idsRaw.split(',').filter(Boolean) : undefined;
        if (id) this.onOpenReplay(id, seriesIds);
      });
    });

    // Hover / focus tooltip for Elo history markers.
    const wrap = root.querySelector('#elo-chart-wrap') as HTMLElement | null;
    const tooltip = root.querySelector('#elo-chart-tooltip') as HTMLElement | null;
    if (wrap && tooltip) {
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
  }
}
