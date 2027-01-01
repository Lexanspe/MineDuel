import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  BOARD_PRESETS,
  CUSTOM_BOARD_LIMITS,
  getMineCountBounds,
  RANKED_BOARD_CONFIG,
  SERIES_LENGTHS,
  TOURNAMENT_SIZES,
  validateCustomBoardConfig,
  type GameMode,
  type SeriesLength,
  type TournamentMatchSlot,
  type TournamentSize,
  type TournamentSnapshot,
  type TournamentSummary,
} from '@minesweeper/protocol';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, modeLabel } from './format';
import { isImeComposingKeyEvent } from './inputGuard';
import { copyTextToClipboard } from './roomView';
import { bindWheelNumberInputs } from './wheelNumberInput';

const COPIED_RESET_MS = 1600;
const ICON_BACK =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const ICON_TROPHY =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>';

function renderCopyContent(label: string, copied: boolean): string {
  if (copied) {
    return '<svg class="room-code-copy-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4 6.4 11.6 12.8 4.8" /></svg><span class="room-code-copy-label">Copied!</span>';
  }
  return `<svg class="room-code-copy-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" /><path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" /></svg><span class="room-code-copy-label">${escapeHtml(label)}</span>`;
}

function statusBadgeLabel(status: TournamentSummary['status']): string {
  switch (status) {
    case 'LOBBY':
      return 'Open';
    case 'IN_PROGRESS':
      return 'Live';
    case 'COMPLETED':
      return 'Finished';
    case 'CANCELLED':
      return 'Closed';
  }
}

function slotStatusLabel(status: TournamentMatchSlot['status']): string {
  switch (status) {
    case 'PENDING':
      return 'Waiting';
    case 'READY':
      return 'Ready';
    case 'IN_PROGRESS':
      return 'In Progress';
    case 'FINISHED':
      return 'Finished';
    case 'BYE':
      return 'Bye';
  }
}

type HubFilter = 'all' | 'LOBBY' | 'IN_PROGRESS' | 'COMPLETED';

export class TournamentViewController {
  private viewMode: 'hub' | 'detail' = 'hub';
  private targetCode: string | null = null;
  private fetchedSnapshot: TournamentSnapshot | null = null;
  private hubList: TournamentSummary[] = [];
  private hubFilter: HubFilter = 'all';
  private hubLoading = false;
  private detailLoading = false;
  private hubError = '';
  private detailError = '';
  private joinCode = '';
  private fetchSeq = 0;
  private detailFetchSeq = 0;

  // Create form state
  private createFormOpen = false;
  private createName = '';
  private createMode: GameMode = 'no_guess';
  private createBestOf: SeriesLength = 1;
  private createMaxPlayers: TournamentSize = 8;
  private createIsPublic = true;
  private createPreset: 'beginner' | 'intermediate' | 'expert' | 'custom' = 'intermediate';
  private createW = RANKED_BOARD_CONFIG.width;
  private createH = RANKED_BOARD_CONFIG.height;
  private createM = RANKED_BOARD_CONFIG.mines;
  private createError = '';

  // Lobby settings draft state (for host custom board)
  private lobbyCustomOpen = false;
  private lobbyDraftCode: string | null = null;
  private lobbyDraftName = '';
  private lobbyDraftW = RANKED_BOARD_CONFIG.width;
  private lobbyDraftH = RANKED_BOARD_CONFIG.height;
  private lobbyDraftM = RANKED_BOARD_CONFIG.mines;
  private lobbyBoardError = '';

  // Invite copy timers
  private copiedCode = false;
  private copiedLink = false;
  private copyCodeEpoch = 0;
  private copyLinkEpoch = 0;
  private copyCodeTimer: ReturnType<typeof setTimeout> | null = null;
  private copyLinkTimer: ReturnType<typeof setTimeout> | null = null;
  private disposeWheelInputs: (() => void) | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onRerender: () => void,
    private readonly onOpenReplay: (
      replayId: string,
      seriesReplayIds?: readonly string[],
      perspectiveUserId?: string,
    ) => void,
    private readonly onOpenProfile?: (username: string) => void,
    private readonly onNavigateHub?: () => void,
    private readonly onNavigateCode?: (code: string) => void,
    private readonly onBackToMenu?: () => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
    private readonly isOffline: () => boolean = () => false,
    private readonly onNetworkFailure?: (err: unknown) => void,
    private readonly onNetworkSuccess?: () => void,
  ) {}

  destroy(): void {
    this.disposeWheelInputs?.();
    this.disposeWheelInputs = null;
    this.fetchSeq += 1;
    this.detailFetchSeq += 1;
    this.copyCodeEpoch += 1;
    this.copyLinkEpoch += 1;
    if (this.copyCodeTimer) {
      clearTimeout(this.copyCodeTimer);
      this.copyCodeTimer = null;
    }
    if (this.copyLinkTimer) {
      clearTimeout(this.copyLinkTimer);
      this.copyLinkTimer = null;
    }
    this.copiedCode = false;
    this.copiedLink = false;
  }

  getViewingCode(): string | null {
    return this.viewMode === 'detail' ? this.targetCode : null;
  }

  isShowingCreateForm(): boolean {
    return this.viewMode === 'hub' && this.createFormOpen;
  }

  openHub(loadList = true): void {
    this.viewMode = 'hub';
    this.targetCode = null;
    this.fetchedSnapshot = null;
    this.detailError = '';
    this.detailLoading = false;
    if (loadList) {
      void this.refreshHub();
    } else {
      this.onRerender();
    }
  }

  openCode(code: string, loadDetail = true): void {
    const normalized = code.trim().toUpperCase();
    this.viewMode = 'detail';
    this.targetCode = normalized;
    this.detailError = '';
    this.createFormOpen = false;
    const live = this.client.getSnapshot().tournament;
    if (live && live.tournamentCode === normalized) {
      this.fetchedSnapshot = null;
      this.detailLoading = false;
      this.onRerender();
      return;
    }
    if (loadDetail) {
      void this.refreshDetail(normalized);
    } else {
      this.onRerender();
    }
  }

  async refreshHub(): Promise<void> {
    if (this.isOffline()) {
      this.hubError = "You're offline. Connect to browse tournaments.";
      this.onRerender();
      return;
    }
    const seq = ++this.fetchSeq;
    this.hubLoading = true;
    this.hubError = '';
    this.onRerender();
    try {
      const res = await this.client.fetchTournaments();
      if (seq !== this.fetchSeq) return;
      this.hubList = [...res.tournaments];
      this.onNetworkSuccess?.();
    } catch (err) {
      if (seq !== this.fetchSeq) return;
      this.hubError = err instanceof Error ? err.message : 'Failed to load tournaments.';
      this.onNetworkFailure?.(err);
    } finally {
      if (seq === this.fetchSeq) {
        this.hubLoading = false;
        this.onRerender();
      }
    }
  }

  async refreshDetail(code: string): Promise<void> {
    if (this.isOffline()) {
      this.detailError = "You're offline. Connect to view this tournament.";
      this.onRerender();
      return;
    }
    const seq = ++this.detailFetchSeq;
    this.detailLoading = true;
    this.detailError = '';
    this.onRerender();
    try {
      const res = await this.client.fetchTournament(code);
      if (seq !== this.detailFetchSeq) return;
      this.fetchedSnapshot = res.tournament;
      this.onNetworkSuccess?.();
    } catch (err) {
      if (seq !== this.detailFetchSeq) return;
      this.fetchedSnapshot = null;
      this.detailError = err instanceof Error ? err.message : 'Tournament not found.';
      this.onNetworkFailure?.(err);
    } finally {
      if (seq === this.detailFetchSeq) {
        this.detailLoading = false;
        this.onRerender();
      }
    }
  }

  private resolveActiveSnapshot(snap: ClientSnapshot): TournamentSnapshot | null {
    if (this.viewMode !== 'detail') return null;
    if (this.targetCode && snap.tournament?.tournamentCode === this.targetCode) {
      return snap.tournament;
    }
    if (this.fetchedSnapshot && (!this.targetCode || this.fetchedSnapshot.tournamentCode === this.targetCode)) {
      return this.fetchedSnapshot;
    }
    return null;
  }

  getRenderKey(snap: ClientSnapshot): string {
    const active = this.resolveActiveSnapshot(snap);
    const activeKey = active
      ? [
          active.tournamentCode,
          active.status,
          active.config.name,
          active.config.mode,
          active.config.bestOf,
          active.config.maxPlayers,
          active.config.isPublic ? '1' : '0',
          `${active.config.boardConfig.width}x${active.config.boardConfig.height}/${active.config.boardConfig.mines}`,
          active.participants.map((p) => `${p.userId}:${p.ready ? 1 : 0}:${p.connected ? 1 : 0}:${p.seed ?? ''}`).join(','),
          (active.bannedUsers ?? []).map((b) => b.userId).join(','),
          active.matches
            .map((m) => `${m.slotId}:${m.status}:${m.playerA?.userId ?? ''}:${m.playerB?.userId ?? ''}:${m.readyUserIds.join('+')}:${m.winnerUserId ?? ''}:${m.replayIds.length}:${m.note ?? ''}`)
            .join(';'),
        ].join('|')
      : 'none';
    return [
      this.viewMode,
      this.targetCode ?? '',
      activeKey,
      snap.activeTournament
        ? `${snap.activeTournament.tournamentCode}:${snap.activeTournament.status}:${snap.activeTournament.participantCount}:${snap.activeTournament.hasReadyMatch ? 1 : 0}`
        : '',
      snap.tournamentNotice?.message ?? '',
      this.hubFilter,
      this.hubLoading ? '1' : '0',
      this.detailLoading ? '1' : '0',
      this.hubError,
      this.detailError,
      this.hubList.map((t) => `${t.tournamentCode}:${t.status}:${t.participantCount}`).join(','),
      this.createFormOpen ? '1' : '0',
      this.createMode,
      this.createBestOf,
      this.createMaxPlayers,
      this.createIsPublic ? '1' : '0',
      this.createPreset,
      this.lobbyCustomOpen ? '1' : '0',
      snap.user?.userId ?? '',
      snap.connectionStatus,
      this.isOffline() ? '1' : '0',
    ].join('||');
  }

  render(snap: ClientSnapshot): string {
    if (this.viewMode === 'hub') {
      return this.renderHub(snap);
    }
    const active = this.resolveActiveSnapshot(snap);
    if (!active) {
      if (this.detailLoading) {
        return `
          <div class="tournament-page stack">
            <div class="submenu-top-bar">
              <button type="button" class="submenu-back-btn" id="btn-tournament-back">${ICON_BACK}<span>Tournaments</span></button>
            </div>
            <div class="play-card"><p class="muted" style="margin:0">Loading tournament...</p></div>
          </div>
        `;
      }
      return `
        <div class="tournament-page stack">
          <div class="submenu-top-bar">
            <button type="button" class="submenu-back-btn" id="btn-tournament-back">${ICON_BACK}<span>Tournaments</span></button>
          </div>
          <div class="play-card stack">
            <div class="toast-error" style="margin:0">${escapeHtml(this.detailError || snap.tournamentNotice?.message || 'Tournament not found.')}</div>
            <div class="row" style="gap:8px">
              ${this.targetCode ? `<button type="button" class="btn btn-sm" id="btn-tournament-retry">Retry</button>` : ''}
              <button type="button" class="btn btn-sm" id="btn-tournament-hub">Browse Tournaments</button>
            </div>
          </div>
        </div>
      `;
    }
    if (active.status === 'LOBBY') {
      return this.renderLobby(active, snap);
    }
    return this.renderBracketView(active, snap);
  }

  private renderHub(snap: ClientSnapshot): string {
    const offline = this.isOffline();
    const canInteract = !offline && Boolean(snap.user && snap.connectionStatus === 'CONNECTED');
    const disabledAttr = canInteract ? '' : 'disabled';
    const noticeHtml = snap.tournamentNotice?.message
      ? `<div class="toast-error" style="margin:0">${escapeHtml(snap.tournamentNotice.message)}</div>`
      : '';

    const activeBannerHtml = snap.activeTournament
      ? `
        <section class="play-card tournament-active-banner" id="tournament-active-banner">
          <div class="tournament-active-banner-info">
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <strong>${escapeHtml(snap.activeTournament.name)}</strong>
              <span class="tournament-status-pill is-${snap.activeTournament.status.toLowerCase()}">${statusBadgeLabel(snap.activeTournament.status)}</span>
              ${snap.activeTournament.hasReadyMatch ? '<span class="tournament-ready-badge">Match Ready!</span>' : ''}
            </div>
            <span class="muted mono" style="font-size:12px">${escapeHtml(snap.activeTournament.tournamentCode)} · ${snap.activeTournament.participantCount}/${snap.activeTournament.maxPlayers} players</span>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-tournament-resume">Return to Tournament</button>
        </section>
      `
      : '';

    const createBounds = getMineCountBounds(this.createW, this.createH, this.createMode);
    const createFormHtml = this.createFormOpen
      ? `
        <section class="play-card tournament-create-card" id="tournament-create-card">
          <div class="play-card-head">
            <h2 class="play-card-title">Create Tournament</h2>
            <button type="button" class="btn btn-sm" id="btn-tournament-create-close">Cancel</button>
          </div>
          <div class="stack" style="gap:12px">
            <div class="field">
              <label for="tournament-create-name">Tournament Name</label>
              <input class="input" type="text" id="tournament-create-name" maxlength="48" placeholder="${escapeHtml(snap.user ? `${snap.user.username}'s Tournament` : 'MineDuel Tournament')}" value="${escapeHtml(this.createName)}" />
            </div>
            <div class="room-select-row">
              <div class="field">
                <label>Bracket Size</label>
                <div class="seg-control" role="group" aria-label="Bracket size">
                  ${TOURNAMENT_SIZES.map(
                    (sz) =>
                      `<button type="button" class="seg-btn${this.createMaxPlayers === sz ? ' is-active' : ''}" data-create-size="${sz}" aria-pressed="${this.createMaxPlayers === sz ? 'true' : 'false'}">${sz} Players</button>`,
                  ).join('')}
                </div>
              </div>
              <div class="field">
                <label>Visibility</label>
                <div class="seg-control" role="group" aria-label="Tournament visibility">
                  <button type="button" class="seg-btn${this.createIsPublic ? ' is-active' : ''}" data-create-public="1" aria-pressed="${this.createIsPublic ? 'true' : 'false'}">Public</button>
                  <button type="button" class="seg-btn${!this.createIsPublic ? ' is-active' : ''}" data-create-public="0" aria-pressed="${!this.createIsPublic ? 'true' : 'false'}">Private</button>
                </div>
              </div>
            </div>
            <div class="room-select-row">
              <div class="field">
                <label for="tournament-create-mode">Mode</label>
                <select class="select" id="tournament-create-mode">
                  <option value="no_guess"${this.createMode === 'no_guess' ? ' selected' : ''}>No-Guess</option>
                  <option value="classic"${this.createMode === 'classic' ? ' selected' : ''}>Classic (50/50)</option>
                </select>
              </div>
              <div class="field">
                <label for="tournament-create-bestof">Match Format</label>
                <select class="select" id="tournament-create-bestof">
                  ${SERIES_LENGTHS.map(
                    (bo) =>
                      `<option value="${bo}"${this.createBestOf === bo ? ' selected' : ''}>Best of ${bo}</option>`,
                  ).join('')}
                </select>
              </div>
            </div>
            <div class="room-preset-grid" role="group" aria-label="Board preset">
              ${BOARD_PRESETS.map((p) => {
                const active = this.createPreset === p.id;
                return `<button type="button" class="room-preset-btn${active ? ' is-active' : ''}" data-create-preset="${p.id}" aria-pressed="${active ? 'true' : 'false'}"><span class="room-preset-label">${p.label}</span><span class="room-preset-dim mono">${p.width}×${p.height}/${p.mines}</span></button>`;
              }).join('')}
              <button type="button" class="room-preset-btn${this.createPreset === 'custom' ? ' is-active' : ''}" data-create-preset="custom" aria-pressed="${this.createPreset === 'custom' ? 'true' : 'false'}"><span class="room-preset-label">Custom</span><span class="room-preset-dim mono">${this.createPreset === 'custom' ? `${this.createW}×${this.createH}/${this.createM}` : 'W×H/M'}</span></button>
            </div>
            ${
              this.createPreset === 'custom'
                ? `
                  <div class="room-custom-row">
                    <div class="field">
                      <label for="tournament-create-w">Width (${CUSTOM_BOARD_LIMITS.minWidth}–${CUSTOM_BOARD_LIMITS.maxWidth})</label>
                      <input class="input mono" type="number" id="tournament-create-w" min="${CUSTOM_BOARD_LIMITS.minWidth}" max="${CUSTOM_BOARD_LIMITS.maxWidth}" value="${this.createW}" />
                    </div>
                    <div class="field">
                      <label for="tournament-create-h">Height (${CUSTOM_BOARD_LIMITS.minHeight}–${CUSTOM_BOARD_LIMITS.maxHeight})</label>
                      <input class="input mono" type="number" id="tournament-create-h" min="${CUSTOM_BOARD_LIMITS.minHeight}" max="${CUSTOM_BOARD_LIMITS.maxHeight}" value="${this.createH}" />
                    </div>
                    <div class="field">
                      <label for="tournament-create-m" id="tournament-create-m-label">Mines (${createBounds.minMines}–${createBounds.maxMines})</label>
                      <input class="input mono" type="number" id="tournament-create-m" min="${createBounds.minMines}" max="${createBounds.maxMines}" value="${this.createM}" />
                    </div>
                  </div>
                `
                : ''
            }
            ${this.createError ? `<div class="toast-error" id="tournament-create-error" style="margin:0">${escapeHtml(this.createError)}</div>` : '<div class="toast-error is-hidden" id="tournament-create-error" style="margin:0" hidden></div>'}
            <button type="button" class="btn btn-primary" id="btn-tournament-create-submit" ${disabledAttr}>Create Tournament</button>
          </div>
        </section>
      `
      : '';

    const filtered = this.hubList.filter((t) =>
      this.hubFilter === 'all' ? true : t.status === this.hubFilter,
    );

    const listHtml = this.hubLoading && this.hubList.length === 0
      ? `<div class="muted" style="padding:14px 0">Loading tournaments...</div>`
      : this.hubError && this.hubList.length === 0
        ? `<div class="toast-error" style="margin:0">${escapeHtml(this.hubError)}</div>`
        : filtered.length === 0
          ? `<div class="muted" style="padding:14px 0">No tournaments found. Create one to start a bracket!</div>`
          : `
            <div class="tournament-hub-list">
              ${filtered
                .map((t) => {
                  const actionLabel = t.status === 'LOBBY' ? 'Open Lobby' : 'View Bracket';
                  return `
                    <div class="tournament-hub-row">
                      <div class="tournament-hub-row-main">
                        <div class="tournament-hub-row-title">
                          <strong>${escapeHtml(t.name)}</strong>
                          <span class="tournament-status-pill is-${t.status.toLowerCase()}">${statusBadgeLabel(t.status)}</span>
                          ${t.isPublic ? '' : '<span class="pill mono">Private</span>'}
                        </div>
                        <div class="tournament-hub-row-meta muted mono">
                          <span>${modeLabel(t.mode)}</span>
                          <span>· ${t.boardConfig.width}×${t.boardConfig.height}/${t.boardConfig.mines}</span>
                          <span>· Bo${t.bestOf}</span>
                          <span>· Host: ${escapeHtml(t.hostUsername)}</span>
                          ${t.winnerUsername ? `<span>· Winner: ${escapeHtml(t.winnerUsername)}</span>` : ''}
                        </div>
                      </div>
                      <div class="tournament-hub-row-side">
                        <span class="mono tournament-player-count">${t.participantCount}/${t.maxPlayers}</span>
                        <button type="button" class="btn btn-sm${t.status === 'LOBBY' ? ' btn-primary' : ''}" data-open-tournament="${escapeHtml(t.tournamentCode)}">${actionLabel}</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `;

    return `
      <div class="tournament-page stack" id="tournament-hub-root">
        <div class="tab-page-head">
          <div class="row" style="gap:8px;align-items:center">
            <span class="tournament-heading-icon" aria-hidden="true">${ICON_TROPHY}</span>
            <h1 class="tab-page-title">Tournaments</h1>
          </div>
          <div class="tab-page-controls">
            <button type="button" class="btn btn-sm" id="btn-tournament-refresh"${offline ? ' disabled' : ''}>Refresh</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-tournament-toggle-create" ${disabledAttr}>${this.createFormOpen ? 'Close' : 'Create Tournament'}</button>
          </div>
        </div>

        ${noticeHtml}
        ${activeBannerHtml}
        ${createFormHtml}

        <section class="play-card">
          <div class="play-card-head">
            <h2 class="play-card-title">Join by Code</h2>
          </div>
          <div class="private-room-join">
            <input class="input mono" type="text" id="tournament-join-code" placeholder="Tournament code" maxlength="12" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" value="${escapeHtml(this.joinCode)}" ${disabledAttr} />
            <button type="button" class="btn" id="btn-tournament-join" ${disabledAttr}>Join</button>
          </div>
          ${!snap.user ? '<p class="muted" style="margin:8px 0 0;font-size:12px">Sign in or play as guest to create or join tournaments.</p>' : ''}
        </section>

        <section class="play-card">
          <div class="play-card-head">
            <h2 class="play-card-title">Browse Tournaments</h2>
            <div class="profile-filter-chips" role="group" aria-label="Filter tournaments">
              <button type="button" class="filter-chip${this.hubFilter === 'all' ? ' is-active' : ''}" data-tournament-filter="all">All</button>
              <button type="button" class="filter-chip${this.hubFilter === 'LOBBY' ? ' is-active' : ''}" data-tournament-filter="LOBBY">Open</button>
              <button type="button" class="filter-chip${this.hubFilter === 'IN_PROGRESS' ? ' is-active' : ''}" data-tournament-filter="IN_PROGRESS">Live</button>
              <button type="button" class="filter-chip${this.hubFilter === 'COMPLETED' ? ' is-active' : ''}" data-tournament-filter="COMPLETED">Finished</button>
            </div>
          </div>
          ${listHtml}
        </section>
      </div>
    `;
  }

  private renderLobby(t: TournamentSnapshot, snap: ClientSnapshot): string {
    const myId = snap.user?.userId ?? null;
    const me = myId ? t.participants.find((p) => p.userId === myId) : undefined;
    const isHost = Boolean(myId && t.hostUserId === myId);
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    const canStart = isHost && t.participants.length >= 2;
    const readyCount = t.participants.filter((p) => p.ready || p.isHost).length;

    const matchedPreset = BOARD_PRESETS.find(
      (p) =>
        t.config.boardConfig.width === p.width &&
        t.config.boardConfig.height === p.height &&
        t.config.boardConfig.mines === p.mines,
    );
    const isCustomSelected = this.lobbyCustomOpen || !matchedPreset;
    if (this.lobbyDraftCode !== t.tournamentCode || !isCustomSelected) {
      this.lobbyDraftCode = t.tournamentCode;
      this.lobbyDraftName = t.config.name;
      this.lobbyDraftW = t.config.boardConfig.width;
      this.lobbyDraftH = t.config.boardConfig.height;
      this.lobbyDraftM = t.config.boardConfig.mines;
      this.lobbyBoardError = '';
    }
    const mineBounds = getMineCountBounds(this.lobbyDraftW, this.lobbyDraftH, t.config.mode);
    const isCustomDirty =
      this.lobbyDraftW !== t.config.boardConfig.width ||
      this.lobbyDraftH !== t.config.boardConfig.height ||
      this.lobbyDraftM !== t.config.boardConfig.mines;

    const participantsHtml = t.participants
      .map((p, idx) => {
        const statusCls = !p.connected
          ? 'is-offline'
          : p.isHost
            ? 'is-host'
            : p.ready
              ? 'is-ready'
              : 'is-not-ready';
        const statusLabel = !p.connected
          ? 'Offline'
          : p.isHost
            ? 'Host'
            : p.ready
              ? 'Ready'
              : 'Not Ready';
        const canKick = isHost && !p.isHost;
        return `
          <div class="room-player-row">
            <div class="room-player-meta">
              <span class="tournament-seed mono muted">#${idx + 1}</span>
              ${
                p.isGuest
                  ? `<strong class="room-player-name">${escapeHtml(p.username)}</strong><span class="room-player-guest">(Guest)</span>`
                  : `<button type="button" class="player-link room-player-name" data-profile-username="${escapeHtml(p.username)}">${escapeHtml(p.username)}</button>`
              }
            </div>
            <div class="room-player-actions">
              <span class="room-status-tag ${statusCls}">${statusLabel}</span>
              ${canKick ? `<button type="button" class="btn btn-sm room-kick-btn" data-tournament-kick="${escapeHtml(p.userId)}">Kick</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    const openSlotsCount = Math.max(0, t.config.maxPlayers - t.participants.length);
    const settingsHtml = isHost
      ? `
        <div class="stack" style="gap:10px">
          <div class="field">
            <label for="tournament-lobby-name">Tournament Name</label>
            <div class="row" style="gap:8px">
              <input class="input" type="text" id="tournament-lobby-name" maxlength="48" value="${escapeHtml(this.lobbyDraftName)}" />
              <button type="button" class="btn btn-sm" id="btn-tournament-save-name">Save</button>
            </div>
          </div>
          <div class="room-select-row">
            <div class="field">
              <label>Bracket Size</label>
              <div class="seg-control" role="group" aria-label="Bracket size">
                ${TOURNAMENT_SIZES.map(
                  (sz) =>
                    `<button type="button" class="seg-btn${t.config.maxPlayers === sz ? ' is-active' : ''}" data-lobby-size="${sz}"${sz < t.participants.length ? ' disabled' : ''}>${sz}</button>`,
                ).join('')}
              </div>
            </div>
            <div class="field">
              <label>Visibility</label>
              <div class="seg-control" role="group" aria-label="Visibility">
                <button type="button" class="seg-btn${t.config.isPublic ? ' is-active' : ''}" data-lobby-public="1">Public</button>
                <button type="button" class="seg-btn${!t.config.isPublic ? ' is-active' : ''}" data-lobby-public="0">Private</button>
              </div>
            </div>
          </div>
          <div class="room-preset-grid" role="group" aria-label="Board preset">
            ${BOARD_PRESETS.map((p) => {
              const active = !this.lobbyCustomOpen && matchedPreset?.id === p.id;
              return `<button type="button" class="room-preset-btn${active ? ' is-active' : ''}" data-lobby-preset="${p.id}"><span class="room-preset-label">${p.label}</span><span class="room-preset-dim mono">${p.width}×${p.height}/${p.mines}</span></button>`;
            }).join('')}
            <button type="button" class="room-preset-btn${isCustomSelected ? ' is-active' : ''}" data-lobby-preset="custom"><span class="room-preset-label">Custom</span><span class="room-preset-dim mono">${isCustomSelected ? `${this.lobbyDraftW}×${this.lobbyDraftH}/${this.lobbyDraftM}` : 'W×H/M'}</span></button>
          </div>
          <div class="room-select-row">
            <div class="field">
              <label for="tournament-lobby-mode">Mode</label>
              <select class="select" id="tournament-lobby-mode">
                <option value="no_guess"${t.config.mode === 'no_guess' ? ' selected' : ''}>No-Guess</option>
                <option value="classic"${t.config.mode === 'classic' ? ' selected' : ''}>Classic (50/50)</option>
              </select>
            </div>
            <div class="field">
              <label for="tournament-lobby-bestof">Match Format</label>
              <select class="select" id="tournament-lobby-bestof">
                ${SERIES_LENGTHS.map(
                  (bo) =>
                    `<option value="${bo}"${t.config.bestOf === bo ? ' selected' : ''}>Best of ${bo}</option>`,
                ).join('')}
              </select>
            </div>
          </div>
          ${
            isCustomSelected
              ? `
                <div class="room-custom-section">
                  <div class="room-custom-row">
                    <div class="field">
                      <label for="tournament-lobby-w">Width</label>
                      <input class="input mono" type="number" id="tournament-lobby-w" min="${CUSTOM_BOARD_LIMITS.minWidth}" max="${CUSTOM_BOARD_LIMITS.maxWidth}" value="${this.lobbyDraftW}" />
                    </div>
                    <div class="field">
                      <label for="tournament-lobby-h">Height</label>
                      <input class="input mono" type="number" id="tournament-lobby-h" min="${CUSTOM_BOARD_LIMITS.minHeight}" max="${CUSTOM_BOARD_LIMITS.maxHeight}" value="${this.lobbyDraftH}" />
                    </div>
                    <div class="field">
                      <label for="tournament-lobby-m" id="tournament-lobby-m-label">Mines (${mineBounds.minMines}–${mineBounds.maxMines})</label>
                      <input class="input mono" type="number" id="tournament-lobby-m" min="${mineBounds.minMines}" max="${mineBounds.maxMines}" value="${this.lobbyDraftM}" />
                    </div>
                  </div>
                  <div class="toast-error${this.lobbyBoardError ? '' : ' is-hidden'}" id="tournament-lobby-board-error" style="margin:0"${this.lobbyBoardError ? '' : ' hidden'}>${escapeHtml(this.lobbyBoardError)}</div>
                  <button type="button" class="btn btn-sm" id="btn-tournament-apply-board"${isCustomDirty ? '' : ' disabled'}>Apply Custom Board</button>
                </div>
              `
              : ''
          }
        </div>
      `
      : `
        <div class="room-guest-summary">
          <div class="room-summary-row"><span class="muted">Mode</span><strong>${modeLabel(t.config.mode)}</strong></div>
          <div class="room-summary-row"><span class="muted">Board</span><strong class="mono">${t.config.boardConfig.width}×${t.config.boardConfig.height} · ${t.config.boardConfig.mines} mines</strong></div>
          <div class="room-summary-row"><span class="muted">Match Format</span><strong>Best of ${t.config.bestOf}</strong></div>
          <div class="room-summary-row"><span class="muted">Bracket Size</span><strong>${t.config.maxPlayers} Players</strong></div>
          <div class="room-summary-row"><span class="muted">Visibility</span><strong>${t.config.isPublic ? 'Public' : 'Private'}</strong></div>
        </div>
      `;

    return `
      <div class="tournament-page stack" id="tournament-lobby-root">
        <div class="submenu-top-bar">
          <button type="button" class="submenu-back-btn" id="btn-tournament-back">${ICON_BACK}<span>Tournaments</span></button>
        </div>

        <section class="play-card room-card">
          <div class="play-card-head">
            <div class="room-title-group">
              <h1 class="play-card-title">${escapeHtml(t.config.name)}</h1>
              <span class="room-code-display mono${this.copiedCode ? ' is-copied' : ''}" id="tournament-code-value">${escapeHtml(t.tournamentCode)}</span>
            </div>
            <div class="row" style="gap:6px">
              <span class="room-tier-badge">${t.config.isPublic ? 'PUBLIC' : 'PRIVATE'}</span>
              <span class="pill mono">${t.participants.length} / ${t.config.maxPlayers}</span>
            </div>
          </div>

          <div class="room-invite-actions">
            <button type="button" class="btn btn-sm room-invite-btn${this.copiedCode ? ' is-copied' : ''}" id="btn-tournament-copy-code">${renderCopyContent('Copy Code', this.copiedCode)}</button>
            <button type="button" class="btn btn-sm room-invite-btn${this.copiedLink ? ' is-copied' : ''}" id="btn-tournament-copy-link">${renderCopyContent('Copy Invite Link', this.copiedLink)}</button>
            ${canShare ? `<button type="button" class="btn btn-sm room-invite-btn" id="btn-tournament-share">Share</button>` : ''}
          </div>

          <div class="room-player-list" id="tournament-participant-list">${participantsHtml}</div>
          ${
            openSlotsCount > 0
              ? `<p class="muted" style="margin:6px 0 0;font-size:12px">${openSlotsCount} open ${openSlotsCount === 1 ? 'slot' : 'slots'} remaining. Odd player counts automatically award first-round byes.</p>`
              : ''
          }

          ${
            isHost && (t.bannedUsers?.length ?? 0) > 0
              ? `
                <div class="room-banned-section">
                  <div class="room-banned-head"><span class="room-banned-title">Removed (${t.bannedUsers!.length})</span></div>
                  <div class="room-banned-list">
                    ${t.bannedUsers!
                      .map(
                        (b) => `
                          <div class="room-banned-row">
                            <span class="room-banned-name">${escapeHtml(b.username)}</span>
                            <button type="button" class="btn btn-sm room-unban-btn" data-tournament-unban="${escapeHtml(b.userId)}">Unban</button>
                          </div>
                        `,
                      )
                      .join('')}
                  </div>
                </div>
              `
              : ''
          }

          <div class="room-actions-row">
            ${
              isHost
                ? `<button type="button" class="btn btn-primary" id="btn-tournament-start"${canStart ? '' : ' disabled'}>Start Tournament (${t.participants.length} players)</button>
                   <button type="button" class="btn room-leave-btn" id="btn-tournament-leave">Leave</button>`
                : me
                  ? `<button type="button" class="btn ${me.ready ? 'btn-danger' : 'btn-success'}" id="btn-tournament-ready">${me.ready ? 'Unready' : 'Ready'}</button>
                     <button type="button" class="btn room-leave-btn" id="btn-tournament-leave">Leave</button>`
                  : `<button type="button" class="btn btn-primary" id="btn-tournament-join-current"${snap.user && !this.isOffline() ? '' : ' disabled'}>Join Tournament</button>`
            }
          </div>
          ${isHost && t.participants.length >= 2 ? `<p class="muted" style="margin:6px 0 0;font-size:12px">${readyCount}/${t.participants.length} players ready. Host can start anytime.</p>` : ''}
        </section>

        <section class="play-card room-card">
          <div class="play-card-head">
            <h2 class="play-card-title">Tournament Settings</h2>
          </div>
          ${settingsHtml}
        </section>
      </div>
    `;
  }

  private renderBracketView(t: TournamentSnapshot, snap: ClientSnapshot): string {
    const myId = snap.user?.userId ?? null;
    const isMember = Boolean(myId && t.participants.some((p) => p.userId === myId));

    const myNextMatch = myId
      ? t.matches.find(
          (m) =>
            (m.status === 'READY' || m.status === 'IN_PROGRESS') &&
            (m.playerA?.userId === myId || m.playerB?.userId === myId),
        ) ?? null
      : null;

    let nextMatchCardHtml = '';
    if (myNextMatch && myId) {
      const opp =
        myNextMatch.playerA?.userId === myId ? myNextMatch.playerB : myNextMatch.playerA;
      const iAmReady = myNextMatch.readyUserIds.includes(myId);
      const isLive = myNextMatch.status === 'IN_PROGRESS';
      nextMatchCardHtml = `
        <section class="play-card tournament-next-match-card" id="tournament-next-match-card">
          <div class="tournament-next-match-info">
            <span class="tournament-status-pill is-${isLive ? 'in_progress' : 'ready'}">${escapeHtml(myNextMatch.roundLabel)}</span>
            <strong>${opp ? `vs ${escapeHtml(opp.username)}` : 'Waiting for opponent'}</strong>
            <span class="muted" style="font-size:12.5px">
              ${
                isLive
                  ? 'Your match is currently in progress.'
                  : iAmReady
                    ? `Ready! Waiting for ${escapeHtml(opp?.username ?? 'opponent')} to click Play Match...`
                    : 'Both players must click Play Match to launch.'
              }
            </span>
          </div>
          <div class="row" style="gap:8px">
            ${
              isLive
                ? ''
                : iAmReady
                  ? `<button type="button" class="btn btn-sm" id="btn-tournament-cancel-ready" data-slot-id="${escapeHtml(myNextMatch.slotId)}">Cancel Ready</button>`
                  : `<button type="button" class="btn btn-primary" id="btn-tournament-play-match" data-slot-id="${escapeHtml(myNextMatch.slotId)}">Play Match</button>`
            }
          </div>
        </section>
      `;
    }

    const podiumHtml =
      t.status === 'COMPLETED' && t.standings.length > 0
        ? `
          <section class="play-card tournament-podium-card" id="tournament-podium-card">
            <div class="play-card-head">
              <div class="row" style="gap:8px;align-items:center">
                <span class="tournament-heading-icon" aria-hidden="true">${ICON_TROPHY}</span>
                <h2 class="play-card-title">Final Standings</h2>
              </div>
            </div>
            <div class="tournament-standings-list">
              ${t.standings
                .map(
                  (s) => `
                    <div class="tournament-standing-row${s.placement === 1 ? ' is-champion' : s.placement === 2 ? ' is-runnerup' : ''}">
                      <span class="tournament-placement-badge mono">${escapeHtml(s.placementLabel)}</span>
                      <span class="tournament-standing-name">
                        ${
                          s.isGuest
                            ? `<strong>${escapeHtml(s.username)}</strong>`
                            : `<button type="button" class="player-link" data-profile-username="${escapeHtml(s.username)}">${escapeHtml(s.username)}</button>`
                        }
                      </span>
                      <span class="mono muted">${s.wins}W–${s.losses}L</span>
                    </div>
                  `,
                )
                .join('')}
            </div>
          </section>
        `
        : '';

    const rounds: TournamentMatchSlot[][] = [];
    for (let r = 1; r <= t.totalRounds; r++) {
      rounds.push(
        t.matches
          .filter((m) => m.roundNumber === r)
          .sort((a, b) => a.matchIndex - b.matchIndex),
      );
    }

    const bracketHtml = `
      <div class="tournament-bracket-scroll">
        <div class="tournament-bracket-grid">
          ${rounds
            .map((roundSlots, rIdx) => {
              const label = roundSlots[0]?.roundLabel ?? `Round ${rIdx + 1}`;
              return `
                <div class="tournament-round-col" data-round="${rIdx + 1}">
                  <div class="tournament-round-header">${escapeHtml(label)}</div>
                  <div class="tournament-round-matches">
                    ${roundSlots.map((slot) => this.renderBracketSlot(slot, myId)).join('')}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    return `
      <div class="tournament-page stack" id="tournament-bracket-root">
        <div class="submenu-top-bar">
          <button type="button" class="submenu-back-btn" id="btn-tournament-back">${ICON_BACK}<span>Tournaments</span></button>
        </div>

        <section class="play-card">
          <div class="play-card-head">
            <div class="room-title-group">
              <h1 class="play-card-title">${escapeHtml(t.config.name)}</h1>
              <span class="room-code-display mono" id="tournament-code-value">${escapeHtml(t.tournamentCode)}</span>
            </div>
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <span class="tournament-status-pill is-${t.status.toLowerCase()}">${statusBadgeLabel(t.status)}</span>
              ${t.config.isPublic ? '' : '<span class="pill mono">Private</span>'}
              ${isMember && t.status === 'IN_PROGRESS' ? `<button type="button" class="btn btn-sm room-leave-btn" id="btn-tournament-leave">Leave</button>` : ''}
            </div>
          </div>
          <div class="muted mono" style="font-size:12px">
            ${modeLabel(t.config.mode)} · ${t.config.boardConfig.width}×${t.config.boardConfig.height}/${t.config.boardConfig.mines} · Best of ${t.config.bestOf} · ${t.participants.length} players
          </div>
        </section>

        ${podiumHtml}
        ${nextMatchCardHtml}

        <section class="play-card tournament-bracket-card">
          <div class="play-card-head">
            <h2 class="play-card-title">Bracket</h2>
            <span class="muted" style="font-size:12px">Click finished matches to watch replay</span>
          </div>
          ${bracketHtml}
        </section>
      </div>
    `;
  }

  private renderBracketSlot(slot: TournamentMatchSlot, myId: string | null): string {
    const canReplay = slot.status === 'FINISHED' && slot.replayIds.length > 0;
    const isMine = Boolean(
      myId && (slot.playerA?.userId === myId || slot.playerB?.userId === myId),
    );
    const renderPlayerRow = (
      p: TournamentMatchSlot['playerA'],
      fallbackText: string,
    ): string => {
      if (!p) {
        return `<div class="tournament-slot-player is-tbd"><span class="muted">${fallbackText}</span><span class="mono muted">—</span></div>`;
      }
      const isWinner = slot.winnerUserId === p.userId;
      const isLoser = Boolean(slot.winnerUserId && slot.winnerUserId !== p.userId);
      const score = slot.scores[p.userId];
      const readyMark =
        slot.status === 'READY' && slot.readyUserIds.includes(p.userId)
          ? '<span class="tournament-ready-dot" title="Ready">●</span>'
          : '';
      return `
        <div class="tournament-slot-player${isWinner ? ' is-winner' : isLoser ? ' is-loser' : ''}">
          <span class="tournament-slot-identity">
            <span class="tournament-seed mono muted">${p.seed}</span>
            <span class="tournament-slot-name">${escapeHtml(p.username)}</span>
            ${readyMark}
          </span>
          <span class="tournament-slot-score mono">${score !== undefined ? score : '—'}</span>
        </div>
      `;
    };

    const inner = `
      <div class="tournament-slot-head">
        <span class="tournament-slot-status is-${slot.status.toLowerCase()}">${slotStatusLabel(slot.status)}</span>
        ${slot.note ? `<span class="tournament-slot-note">${escapeHtml(slot.note)}</span>` : ''}
        ${canReplay ? '<span class="tournament-slot-replay-hint">Replay →</span>' : ''}
      </div>
      ${renderPlayerRow(slot.playerA, slot.status === 'BYE' ? 'Bye' : 'TBD')}
      ${renderPlayerRow(slot.playerB, slot.status === 'BYE' ? 'Bye' : 'TBD')}
    `;

    if (canReplay) {
      return `
        <button
          type="button"
          class="tournament-match-card is-clickable${isMine ? ' is-mine' : ''} is-${slot.status.toLowerCase()}"
          data-tournament-replay-id="${escapeHtml(slot.replayIds[0]!)}"
          data-tournament-replay-ids="${escapeHtml(slot.replayIds.join(','))}"
        >${inner}</button>
      `;
    }
    return `<div class="tournament-match-card${isMine ? ' is-mine' : ''} is-${slot.status.toLowerCase()}">${inner}</div>`;
  }

  bind(root: HTMLElement): void {
    this.disposeWheelInputs?.();
    this.disposeWheelInputs = null;

    root.querySelector('#btn-tournament-back')?.addEventListener('click', () => {
      if (this.viewMode === 'detail') {
        if (this.onNavigateHub) {
          this.onNavigateHub();
        } else {
          this.openHub(true);
        }
        return;
      }
      this.onBackToMenu?.();
    });

    root.querySelector('#btn-tournament-hub')?.addEventListener('click', () => {
      if (this.onNavigateHub) {
        this.onNavigateHub();
      } else {
        this.openHub(true);
      }
    });

    root.querySelector('#btn-tournament-retry')?.addEventListener('click', () => {
      if (this.targetCode) void this.refreshDetail(this.targetCode);
    });

    root.querySelector('#btn-tournament-refresh')?.addEventListener('click', () => {
      void this.refreshHub();
    });

    root.querySelector('#btn-tournament-resume')?.addEventListener('click', () => {
      const code = this.client.getSnapshot().activeTournament?.tournamentCode;
      if (!code) return;
      if (this.onNavigateCode) {
        this.onNavigateCode(code);
      } else {
        this.openCode(code, true);
      }
    });

    root.querySelector('#btn-tournament-toggle-create')?.addEventListener('click', () => {
      this.createFormOpen = !this.createFormOpen;
      this.createError = '';
      this.onRerender();
    });

    root.querySelector('#btn-tournament-create-close')?.addEventListener('click', () => {
      this.createFormOpen = false;
      this.createError = '';
      this.onRerender();
    });

    root.querySelector('#tournament-create-name')?.addEventListener('input', (ev) => {
      this.createName = (ev.target as HTMLInputElement).value;
    });

    root.querySelectorAll<HTMLElement>('[data-create-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.createMaxPlayers = Number(btn.dataset.createSize) as TournamentSize;
        this.onRerender();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-create-public]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.createIsPublic = btn.dataset.createPublic === '1';
        this.onRerender();
      });
    });

    root.querySelector('#tournament-create-mode')?.addEventListener('change', (ev) => {
      this.createMode = (ev.target as HTMLSelectElement).value as GameMode;
      this.createError = '';
      this.onRerender();
    });

    root.querySelector('#tournament-create-bestof')?.addEventListener('change', (ev) => {
      this.createBestOf = Number((ev.target as HTMLSelectElement).value) as SeriesLength;
    });

    root.querySelectorAll<HTMLElement>('[data-create-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.createPreset;
        if (id === 'custom') {
          this.createPreset = 'custom';
          this.createError = '';
          this.onRerender();
          return;
        }
        const preset = BOARD_PRESETS.find((p) => p.id === id);
        if (!preset) return;
        this.createPreset = preset.id as 'beginner' | 'intermediate' | 'expert';
        this.createW = preset.width;
        this.createH = preset.height;
        this.createM = preset.mines;
        this.createError = '';
        this.onRerender();
      });
    });

    for (const [sel, key] of [
      ['#tournament-create-w', 'w'],
      ['#tournament-create-h', 'h'],
      ['#tournament-create-m', 'm'],
    ] as const) {
      root.querySelector(sel)?.addEventListener('input', (ev) => {
        const val = Number((ev.target as HTMLInputElement).value);
        if (key === 'w') this.createW = val;
        else if (key === 'h') this.createH = val;
        else this.createM = val;
        this.createError = '';
        const errEl = root.querySelector('#tournament-create-error') as HTMLElement | null;
        if (errEl) {
          errEl.textContent = '';
          errEl.hidden = true;
          errEl.classList.add('is-hidden');
        }
        if (key === 'w' || key === 'h') {
          const bounds = getMineCountBounds(this.createW, this.createH, this.createMode);
          const lbl = root.querySelector('#tournament-create-m-label');
          if (lbl) lbl.textContent = `Mines (${bounds.minMines}–${bounds.maxMines})`;
        }
      });
    }

    root.querySelector('#btn-tournament-create-submit')?.addEventListener('click', () => {
      const boardRes = validateCustomBoardConfig(
        { width: this.createW, height: this.createH, mines: this.createM },
        this.createMode,
      );
      if (!boardRes.ok) {
        this.createError = boardRes.message;
        const errEl = root.querySelector('#tournament-create-error') as HTMLElement | null;
        if (errEl) {
          errEl.textContent = this.createError;
          errEl.hidden = false;
          errEl.classList.remove('is-hidden');
        }
        return;
      }
      this.createError = '';
      this.createFormOpen = false;
      this.client.createTournament({
        ...(this.createName.trim() ? { name: this.createName.trim() } : {}),
        mode: this.createMode,
        boardConfig: boardRes.value,
        bestOf: this.createBestOf,
        maxPlayers: this.createMaxPlayers,
        isPublic: this.createIsPublic,
      });
    });

    root.querySelector('#tournament-join-code')?.addEventListener('input', (ev) => {
      this.joinCode = (ev.target as HTMLInputElement).value.toUpperCase();
    });
    root.querySelector('#tournament-join-code')?.addEventListener('keydown', (ev) => {
      const keyEv = ev as KeyboardEvent;
      if (isImeComposingKeyEvent(keyEv)) return;
      if (keyEv.key === 'Enter' && this.joinCode.trim()) {
        ev.preventDefault();
        this.client.joinTournament(this.joinCode.trim());
      }
    });
    root.querySelector('#btn-tournament-join')?.addEventListener('click', () => {
      if (this.joinCode.trim()) {
        this.client.joinTournament(this.joinCode.trim());
      }
    });

    root.querySelectorAll<HTMLElement>('[data-tournament-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.hubFilter = (btn.dataset.tournamentFilter as HubFilter) ?? 'all';
        this.onRerender();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-open-tournament]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.openTournament;
        if (!code) return;
        if (this.onNavigateCode) {
          this.onNavigateCode(code);
        } else {
          this.openCode(code, true);
        }
      });
    });

    // Lobby / detail bindings
    const active = this.resolveActiveSnapshot(this.client.getSnapshot());
    if (active) {
      root.querySelector('#btn-tournament-copy-code')?.addEventListener('click', () => {
        const epoch = ++this.copyCodeEpoch;
        void copyTextToClipboard(active.tournamentCode).then((ok) => {
          if (!ok || epoch !== this.copyCodeEpoch) return;
          this.copiedCode = true;
          const btn = root.querySelector('#btn-tournament-copy-code');
          if (btn) {
            btn.classList.toggle('is-copied', true);
            btn.innerHTML = renderCopyContent('Copy Code', true);
            if (this.isAnimationsEnabled()) triggerAnimClass(btn, 'copy-snap', true);
          }
          if (this.copyCodeTimer) clearTimeout(this.copyCodeTimer);
          this.copyCodeTimer = setTimeout(() => {
            this.copyCodeTimer = null;
            this.copiedCode = false;
            const b = root.querySelector('#btn-tournament-copy-code');
            if (b) {
              b.classList.toggle('is-copied', false);
              b.innerHTML = renderCopyContent('Copy Code', false);
            }
          }, COPIED_RESET_MS);
        });
      });

      root.querySelector('#btn-tournament-copy-link')?.addEventListener('click', () => {
        const shareUrl = `${window.location.origin}${active.sharePath}`;
        const epoch = ++this.copyLinkEpoch;
        void copyTextToClipboard(shareUrl).then((ok) => {
          if (!ok || epoch !== this.copyLinkEpoch) return;
          this.copiedLink = true;
          const btn = root.querySelector('#btn-tournament-copy-link');
          if (btn) {
            btn.classList.toggle('is-copied', true);
            btn.innerHTML = renderCopyContent('Copy Invite Link', true);
            if (this.isAnimationsEnabled()) triggerAnimClass(btn, 'copy-snap', true);
          }
          if (this.copyLinkTimer) clearTimeout(this.copyLinkTimer);
          this.copyLinkTimer = setTimeout(() => {
            this.copyLinkTimer = null;
            this.copiedLink = false;
            const b = root.querySelector('#btn-tournament-copy-link');
            if (b) {
              b.classList.toggle('is-copied', false);
              b.innerHTML = renderCopyContent('Copy Invite Link', false);
            }
          }, COPIED_RESET_MS);
        });
      });

      root.querySelector('#btn-tournament-share')?.addEventListener('click', () => {
        const shareUrl = `${window.location.origin}${active.sharePath}`;
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          void navigator
            .share({
              title: active.config.name,
              text: `Join my MineDuel tournament (${active.tournamentCode})`,
              url: shareUrl,
            })
            .catch(() => {});
        }
      });

      root.querySelector('#btn-tournament-join-current')?.addEventListener('click', () => {
        this.client.joinTournament(active.tournamentCode);
      });

      root.querySelector('#btn-tournament-leave')?.addEventListener('click', () => {
        this.client.leaveTournament(active.tournamentCode);
        if (this.onNavigateHub) {
          this.onNavigateHub();
        } else {
          this.openHub(true);
        }
      });

      root.querySelector('#btn-tournament-ready')?.addEventListener('click', () => {
        const me = active.participants.find((p) => p.userId === this.client.getSnapshot().user?.userId);
        this.client.setTournamentReady(!me?.ready);
      });

      root.querySelector('#btn-tournament-start')?.addEventListener('click', () => {
        this.client.startTournament();
      });

      root.querySelectorAll<HTMLElement>('[data-tournament-kick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.tournamentKick;
          if (targetId) this.client.kickTournamentPlayer(targetId);
        });
      });

      root.querySelectorAll<HTMLElement>('[data-tournament-unban]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.tournamentUnban;
          if (targetId) this.client.unbanTournamentPlayer(targetId);
        });
      });

      root.querySelector('#tournament-lobby-name')?.addEventListener('input', (ev) => {
        this.lobbyDraftName = (ev.target as HTMLInputElement).value;
      });
      root.querySelector('#btn-tournament-save-name')?.addEventListener('click', () => {
        const trimmed = this.lobbyDraftName.trim();
        if (trimmed) this.client.updateTournamentConfig({ name: trimmed });
      });

      root.querySelectorAll<HTMLElement>('[data-lobby-size]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sz = Number(btn.dataset.lobbySize) as TournamentSize;
          this.client.updateTournamentConfig({ maxPlayers: sz });
        });
      });
      root.querySelectorAll<HTMLElement>('[data-lobby-public]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.client.updateTournamentConfig({ isPublic: btn.dataset.lobbyPublic === '1' });
        });
      });
      root.querySelector('#tournament-lobby-mode')?.addEventListener('change', (ev) => {
        this.lobbyBoardError = '';
        this.client.updateTournamentConfig({
          mode: (ev.target as HTMLSelectElement).value as GameMode,
        });
      });
      root.querySelector('#tournament-lobby-bestof')?.addEventListener('change', (ev) => {
        this.client.updateTournamentConfig({
          bestOf: Number((ev.target as HTMLSelectElement).value) as SeriesLength,
        });
      });
      root.querySelectorAll<HTMLElement>('[data-lobby-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.lobbyPreset;
          if (id === 'custom') {
            this.lobbyCustomOpen = true;
            this.lobbyDraftW = active.config.boardConfig.width;
            this.lobbyDraftH = active.config.boardConfig.height;
            this.lobbyDraftM = active.config.boardConfig.mines;
            this.lobbyBoardError = '';
            this.onRerender();
            return;
          }
          const preset = BOARD_PRESETS.find((p) => p.id === id);
          if (!preset) return;
          this.lobbyCustomOpen = false;
          this.lobbyBoardError = '';
          this.client.updateTournamentConfig({
            boardConfig: { width: preset.width, height: preset.height, mines: preset.mines },
          });
        });
      });

      const applyLobbyBoard = () => {
        const res = validateCustomBoardConfig(
          { width: this.lobbyDraftW, height: this.lobbyDraftH, mines: this.lobbyDraftM },
          active.config.mode,
        );
        if (!res.ok) {
          this.lobbyBoardError = res.message;
          const errEl = root.querySelector('#tournament-lobby-board-error') as HTMLElement | null;
          if (errEl) {
            errEl.textContent = res.message;
            errEl.hidden = false;
            errEl.classList.remove('is-hidden');
          }
          return;
        }
        this.lobbyBoardError = '';
        this.client.updateTournamentConfig({ boardConfig: res.value });
      };
      root.querySelector('#btn-tournament-apply-board')?.addEventListener('click', applyLobbyBoard);
      for (const [sel, key] of [
        ['#tournament-lobby-w', 'w'],
        ['#tournament-lobby-h', 'h'],
        ['#tournament-lobby-m', 'm'],
      ] as const) {
        root.querySelector(sel)?.addEventListener('input', (ev) => {
          const val = Number((ev.target as HTMLInputElement).value);
          if (key === 'w') this.lobbyDraftW = val;
          else if (key === 'h') this.lobbyDraftH = val;
          else this.lobbyDraftM = val;
          this.lobbyBoardError = '';
          const btn = root.querySelector('#btn-tournament-apply-board') as HTMLButtonElement | null;
          if (btn) {
            btn.disabled =
              this.lobbyDraftW === active.config.boardConfig.width &&
              this.lobbyDraftH === active.config.boardConfig.height &&
              this.lobbyDraftM === active.config.boardConfig.mines;
          }
        });
      }

      root.querySelector('#btn-tournament-play-match')?.addEventListener('click', (ev) => {
        const slotId = (ev.currentTarget as HTMLElement).dataset.slotId;
        if (slotId) this.client.playTournamentMatch(slotId);
      });
      root.querySelector('#btn-tournament-cancel-ready')?.addEventListener('click', (ev) => {
        const slotId = (ev.currentTarget as HTMLElement).dataset.slotId;
        if (slotId) this.client.cancelTournamentPlayMatch(slotId);
      });

      this.disposeWheelInputs = bindWheelNumberInputs({
        widthInput: root.querySelector('#tournament-lobby-w') as HTMLInputElement | null,
        heightInput: root.querySelector('#tournament-lobby-h') as HTMLInputElement | null,
        minesInput: root.querySelector('#tournament-lobby-m') as HTMLInputElement | null,
        getValues: () => ({
          width: this.lobbyDraftW,
          height: this.lobbyDraftH,
          mines: this.lobbyDraftM,
          mode: active.config.mode,
        }),
        onChange: (next) => {
          this.lobbyDraftW = next.width;
          this.lobbyDraftH = next.height;
          this.lobbyDraftM = next.mines;
          this.lobbyBoardError = '';
          const btn = root.querySelector('#btn-tournament-apply-board') as HTMLButtonElement | null;
          if (btn) btn.disabled = false;
        },
      });
    } else if (this.createFormOpen && this.createPreset === 'custom') {
      this.disposeWheelInputs = bindWheelNumberInputs({
        widthInput: root.querySelector('#tournament-create-w') as HTMLInputElement | null,
        heightInput: root.querySelector('#tournament-create-h') as HTMLInputElement | null,
        minesInput: root.querySelector('#tournament-create-m') as HTMLInputElement | null,
        getValues: () => ({
          width: this.createW,
          height: this.createH,
          mines: this.createM,
          mode: this.createMode,
        }),
        onChange: (next) => {
          this.createW = next.width;
          this.createH = next.height;
          this.createM = next.mines;
          this.createError = '';
        },
      });
    }

    root.querySelectorAll<HTMLElement>('[data-tournament-replay-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.tournamentReplayId;
        const idsRaw = btn.dataset.tournamentReplayIds;
        const seriesIds = idsRaw ? idsRaw.split(',').filter(Boolean) : undefined;
        if (id) {
          this.onOpenReplay(id, seriesIds, this.client.getSnapshot().user?.userId);
        }
      });
    });

    root.querySelectorAll<HTMLElement>('[data-profile-username]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile?.(username);
      });
    });
  }
}
