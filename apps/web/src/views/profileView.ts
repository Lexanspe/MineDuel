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
  private togglingVisibility = false;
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
    this.togglingVisibility = false;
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
    const rankLabel =
      typeof stats.leaderboardRank === 'number' ? `#${stats.leaderboardRank}` : 'Unranked';
    const rankedStrip = showRankedLine
      ? `
        <div class="profile-ranked-strip mono">
          <span class="profile-ranked-tag">${stats.scope === 'both' ? 'RANKED' : 'RATING'}</span>
          <span><strong>${stats.elo}</strong> Elo</span>
          <span class="muted">Peak ${stats.peakElo ?? stats.elo}</span>
          <span class="muted">Rank ${rankLabel}</span>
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
          <span class="mono muted" style="font-size:11px">${stats.matchesPlayed} played</span>
        </div>
        ${rankedStrip}
        <div class="profile-stat-grid">
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Record (W-L-D)</span>
            <span class="profile-stat-val mono">${stats.wins}-${stats.losses}-${stats.draws}</span>
          </div>
          <div class="profile-stat-cell">
            <span class="profile-stat-label">Win Rate</span>
            <span class="profile-stat-val mono">${stats.matchesPlayed > 0 ? `${stats.winRate.toFixed(1)}%` : '—'}</span>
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

  private renderMatchesSection(p: ProfileResponse): string {
    const matchesData = this.matchesRes;
    const rowsHtml =
      this.loadingMatches && !matchesData
        ? `<tr><td colspan="6" class="muted">Loading match history...</td></tr>`
        : !matchesData || matchesData.matches.length === 0
          ? `<tr><td colspan="6" class="muted">No matches match the selected filters.</td></tr>`
          : matchesData.matches
              .map((m) => {
                const modePill = `<span class="pill ${m.mode === 'no_guess' ? 'ng' : 'classic'}" style="padding:2px 7px;font-size:10.5px">${m.mode === 'no_guess' ? 'NG' : 'CL'}</span>`;
                const queueTag = `<span class="muted" style="font-size:11px;margin-left:5px">${m.isRanked ? 'Ranked' : 'Unranked'}</span>`;
                const oppHtml = m.opponent.isGuest
                  ? `<span>${escapeHtml(m.opponent.username)}</span>`
                  : `<button type="button" class="player-link" data-profile-username="${escapeHtml(m.opponent.username)}">${escapeHtml(m.opponent.username)}</button>`;
                const outcomeCls =
                  m.outcome === 'WIN' ? 'is-win' : m.outcome === 'LOSS' ? 'is-loss' : 'is-draw';
                const eloCell =
                  m.isRanked && m.eloDelta !== null
                    ? `<span class="mono ${m.eloDelta > 0 ? 'profile-delta-pos' : m.eloDelta < 0 ? 'profile-delta-neg' : 'muted'}">${m.eloDelta >= 0 ? '+' : ''}${m.eloDelta}</span>`
                    : `<span class="mono muted">—</span>`;
                const seriesIds = (
                  m.replayIds && m.replayIds.length > 0
                    ? m.replayIds
                    : m.replayId
                      ? [m.replayId]
                      : []
                ).filter(Boolean);
                const seriesTag =
                  m.bestOf > 1
                    ? `<span class="muted mono" style="font-size:10.5px;margin-left:4px">BO${m.bestOf}</span>`
                    : '';
                const replayBtn = seriesIds[0]
                  ? `<button type="button" class="btn btn-sm" data-replay-id="${escapeHtml(seriesIds[0])}" data-replay-ids="${escapeHtml(seriesIds.join(','))}">${seriesIds.length > 1 ? `Replays (${seriesIds.length})` : 'Replay'}</button>`
                  : `<span class="muted mono" style="font-size:11px">—</span>`;
                return `
                  <tr>
                    <td>${modePill}${queueTag}${seriesTag}</td>
                    <td>${oppHtml}</td>
                    <td class="mono"><span class="profile-outcome ${outcomeCls}">${m.outcome}</span> <span class="muted">${m.selfScore}:${m.opponentScore}</span></td>
                    <td class="mono muted">${m.boardConfig.width}×${m.boardConfig.height}/${m.boardConfig.mines} · ${formatClearTime(m.clearTimeMs)}</td>
                    <td style="text-align:right">${eloCell}</td>
                    <td style="text-align:right">${replayBtn}</td>
                  </tr>
                `;
              })
              .join('');

    const totalCount = matchesData?.total ?? 0;

    return `
      <div class="profile-history-grid">
        <div class="card">
          <h2 class="card-title">
            <span>Match History</span>
            <span class="mono muted" style="font-size:11px">${totalCount} ${totalCount === 1 ? 'match' : 'matches'} · ${escapeHtml(p.username)}</span>
          </h2>
          <div class="table-scroll">
            <table class="table">
              <thead>
                <tr>
                  <th>Mode</th>
                  <th>Opponent</th>
                  <th>Result</th>
                  <th>Board / Time</th>
                  <th style="text-align:right">Elo</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>

        <aside class="card profile-filter-panel">
          <h2 class="card-title"><span>Filters</span></h2>
          <div class="profile-filter-group">
            <div class="profile-filter-label mono">Queue Type</div>
            <div class="profile-filter-options" role="group" aria-label="Filter by queue type">
              <button type="button" class="filter-chip${this.queueFilter === 'all' ? ' is-active' : ''}" data-filter-queue="all">All</button>
              <button type="button" class="filter-chip${this.queueFilter === 'ranked' ? ' is-active' : ''}" data-filter-queue="ranked">Ranked</button>
              <button type="button" class="filter-chip${this.queueFilter === 'unranked' ? ' is-active' : ''}" data-filter-queue="unranked">Unranked</button>
            </div>
          </div>
          <div class="profile-filter-group">
            <div class="profile-filter-label mono">Game Mode</div>
            <div class="profile-filter-options" role="group" aria-label="Filter by game mode">
              <button type="button" class="filter-chip${this.modeFilter === 'all' ? ' is-active' : ''}" data-filter-mode="all">All</button>
              <button type="button" class="filter-chip${this.modeFilter === 'no_guess' ? ' is-active' : ''}" data-filter-mode="no_guess">No-Guess</button>
              <button type="button" class="filter-chip${this.modeFilter === 'classic' ? ' is-active' : ''}" data-filter-mode="classic">Classic (50/50)</button>
            </div>
          </div>
        </aside>
      </div>
    `;
  }

  render(_snap: ClientSnapshot): string {
    const enterCls = this.isAnimationsEnabled() ? ' view-enter' : '';

    if (this.isGuestPrompt) {
      return `
        <div class="stack${enterCls}">
          <div class="card profile-empty-card">
            <h2 class="card-title"><span>Player Profile</span></h2>
            <p class="muted" style="margin:0 0 14px;font-size:13px">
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
        <div class="stack${enterCls}">
          <div class="card"><span class="muted">Loading profile...</span></div>
        </div>
      `;
    }

    if (this.error || !this.profile) {
      return `
        <div class="stack${enterCls}">
          <div class="card stack">
            <div class="toast-error" style="margin-bottom:0">${escapeHtml(this.error || 'Profile not found')}</div>
            <div class="row">
              <button type="button" class="btn btn-sm" id="btn-profile-back">← Back to Lobby</button>
            </div>
          </div>
        </div>
      `;
    }

    const p = this.profile;
    const visibilityBtn = p.isOwner
      ? `
        <button
          type="button"
          class="btn btn-sm mono profile-vis-btn${p.isProfilePublic ? '' : ' is-private'}"
          id="btn-profile-visibility"
          aria-pressed="${p.isProfilePublic ? 'false' : 'true'}"
          ${this.togglingVisibility ? 'disabled' : ''}
        >Profile: ${p.isProfilePublic ? 'Public' : 'Private'}</button>
      `
      : '';

    const identityStrip = `
      <div class="card profile-header">
        <div class="row" style="gap:10px">
          <button type="button" class="btn btn-sm" id="btn-profile-back">← Lobby</button>
          <div>
            <div class="row" style="gap:8px">
              <h1 class="profile-username">${escapeHtml(p.username)}</h1>
              <span class="pill ${p.isOnline ? 'online' : 'offline'}" style="padding:2px 8px;font-size:10.5px">
                <span class="dot"></span>${p.isOnline ? 'Online' : 'Offline'}
              </span>
            </div>
            <div class="muted mono" style="font-size:11.5px;margin-top:2px">Joined ${escapeHtml(formatJoinDate(p.createdAtMs))}</div>
          </div>
        </div>
        <div class="row">
          ${visibilityBtn}
        </div>
      </div>
    `;

    if (p.isPrivateRestricted || !p.stats) {
      return `
        <div class="stack${enterCls}">
          ${identityStrip}
          <div class="card profile-private-card">
            <div class="mono" style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase">Private Profile</div>
            <p class="muted" style="margin:6px 0 0;font-size:13px">This profile is private.</p>
          </div>
        </div>
      `;
    }

    const chartPoints = p.eloHistory?.[this.chartMode] ?? [];

    return `
      <div class="stack${enterCls}">
        ${identityStrip}

        <div class="card stack" style="gap:12px">
          <div class="card-title" style="margin-bottom:0">
            <span>Statistics</span>
            <div class="tabs" role="group" aria-label="Statistics scope">
              <button type="button" class="tab-btn${this.scope === 'both' ? ' active' : ''}" data-scope="both">Both</button>
              <button type="button" class="tab-btn${this.scope === 'ranked' ? ' active' : ''}" data-scope="ranked">Ranked</button>
              <button type="button" class="tab-btn${this.scope === 'unranked' ? ' active' : ''}" data-scope="unranked">Unranked</button>
            </div>
          </div>
          <div class="profile-stats-grid">
            ${this.renderModeCard(p.stats.no_guess, 'No-Guess')}
            ${this.renderModeCard(p.stats.classic, 'Classic (50/50)')}
          </div>
        </div>

        <div class="card">
          <div class="card-title">
            <span>Ranked Elo History</span>
            <div class="tabs" role="group" aria-label="Elo history mode">
              <button type="button" class="tab-btn${this.chartMode === 'no_guess' ? ' active' : ''}" data-chart-mode="no_guess">No-Guess</button>
              <button type="button" class="tab-btn${this.chartMode === 'classic' ? ' active' : ''}" data-chart-mode="classic">Classic</button>
            </div>
          </div>
          ${renderEloHistoryChart(chartPoints, this.chartMode)}
        </div>

        ${this.renderMatchesSection(p)}
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    root.querySelector('#btn-profile-back')?.addEventListener('click', () => this.onBackToLobby());
    root.querySelector('#btn-profile-register')?.addEventListener('click', () => this.onOpenAuth('register'));

    root.querySelector('#btn-profile-visibility')?.addEventListener('click', () => {
      if (!this.profile || !this.profile.isOwner || this.togglingVisibility) return;
      const nextPublic = !this.profile.isProfilePublic;
      this.togglingVisibility = true;
      this.onRerender();
      void this.client
        .updateProfileVisibility(nextPublic)
        .then((res) => {
          if (this.profile) {
            this.profile = { ...this.profile, isProfilePublic: res.isProfilePublic };
          }
        })
        .catch(() => {
          // leave existing visibility untouched on error
        })
        .finally(() => {
          this.togglingVisibility = false;
          this.onRerender();
        });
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
