import {
  getReplayDurationMs,
  reconstructReplayBoard,
  replayPlayerAtOffset,
  type MineBoard,
} from '@minesweeper/core';
import type { GameClient } from '@minesweeper/client-sdk';
import type {
  BoardConfig,
  GameMode,
  PlayerRoundStats,
  Point,
  PublicCellState,
  StoredReplay,
} from '@minesweeper/protocol';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, formatTimeMs, modeLabel } from './format';
import { copyTextToClipboard } from './roomView';

/**
 * Spectator-safe, explicit player-attributed outcome text (never "Opponent Hit Mine").
 */
export function formatReplayOutcome(r: StoredReplay): string {
  const winner = r.winnerUserId
    ? r.players.find((p) => p.userId === r.winnerUserId) ?? null
    : null;
  const loser = r.winnerUserId
    ? r.players.find((p) => p.userId !== r.winnerUserId) ?? null
    : null;
  const mineLoserStat = r.stats.find((s) => s.status === 'LOST_MINE');
  const mineLoserName = mineLoserStat?.username ?? loser?.username ?? null;

  switch (r.reason) {
    case 'SOLVED_FIRST':
      return winner ? `${winner.username} cleared the board` : 'Board cleared';
    case 'OPPONENT_HIT_MINE':
      return mineLoserName ? `${mineLoserName} hit a mine` : 'Mine hit';
    case 'LOWER_FINAL_TIME':
      return winner ? `${winner.username} finished faster` : 'Lower final time';
    case 'OPPONENT_EXCEEDED_TIME':
      return loser ? `${loser.username} ran out of time` : 'Time exceeded';
    case 'FORFEIT':
      return loser ? `${loser.username} forfeited` : 'Forfeit';
    case 'DRAW':
      return 'Round ended in a draw';
  }
}

/**
 * Formats the Final column/metric in Round Stats so mine hits and forfeits read clearly as Mine/Forfeit/DNF.
 */
export function formatReplayStatFinal(s: PlayerRoundStats): {
  readonly label: string;
  readonly isDnf: boolean;
} {
  if (s.status === 'LOST_MINE') {
    return { label: 'Mine', isDnf: true };
  }
  if (s.status === 'FORFEITED') {
    return { label: 'Forfeit', isDnf: true };
  }
  if (s.status === 'ENDED' || s.finalTimeMs === null) {
    return { label: 'DNF', isDnf: true };
  }
  return { label: formatTimeMs(s.finalTimeMs, 2), isDnf: false };
}

export class ReplayViewController {
  private replay: StoredReplay | null = null;
  private board: MineBoard | null = null;
  private durationMs = 0;
  private currentOffsetMs = 0;
  private playing = false;
  private speed = 1;
  private lastTickMs = 0;
  private rafId: number | null = null;
  private error = '';
  private loading = false;
  private renderers: BoardRenderer[] = [];
  private soloSeedContext: { mode: GameMode; boardConfig: BoardConfig; seed: string; startCell?: Point } | null = null;
  private seriesReplayIds: string[] = [];
  private activeSeriesIndex = 0;
  private readonly seriesCache = new Map<string, StoredReplay>();
  private loadSeq = 0;
  private detailsOpen = false;
  private copiedSeed = false;
  private copySeedTimer: ReturnType<typeof setTimeout> | null = null;
  private boardFocus: 'both' | number = 'both';

  constructor(
    private readonly client: GameClient,
    private readonly onBack: () => void,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean,
    private readonly onReplaySeed?: (opts: {
      mode: GameMode;
      boardConfig: BoardConfig;
      seed: string;
      startCell?: Point;
    }) => void,
    private readonly getUiTheme?: () => UiTheme,
    private readonly getBoardColors?: () => BoardColors,
    private readonly getNumberColorMode?: () => NumberColorMode,
  ) {}

  setUiTheme(theme: UiTheme, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setUiTheme(theme);
    }
    this.paintBoards(root);
  }

  setBoardColors(colors: BoardColors, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setBoardColors(colors);
    }
    this.paintBoards(root);
  }

  setNumberColorMode(mode: NumberColorMode, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setNumberColorMode(mode);
    }
    this.paintBoards(root);
  }

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setAnimationsEnabled(enabled);
    }
    this.paintBoards(root);
  }

  private clearCopySeedTimer(): void {
    if (this.copySeedTimer !== null) {
      clearTimeout(this.copySeedTimer);
      this.copySeedTimer = null;
    }
    this.copiedSeed = false;
  }

  async load(replayId: string, seriesReplayIds?: readonly string[]): Promise<void> {
    this.stop();
    this.clearCopySeedTimer();
    this.detailsOpen = false;
    this.soloSeedContext = null;
    const normalizedSeries = Array.from(
      new Set((seriesReplayIds && seriesReplayIds.length > 0 ? seriesReplayIds : [replayId]).filter(Boolean)),
    );
    if (!normalizedSeries.includes(replayId)) {
      normalizedSeries.unshift(replayId);
    }
    const sameSeries =
      normalizedSeries.length === this.seriesReplayIds.length &&
      normalizedSeries.every((id, i) => id === this.seriesReplayIds[i]);
    if (!sameSeries) {
      this.seriesCache.clear();
      this.boardFocus = 'both';
    }
    this.seriesReplayIds = normalizedSeries;
    this.activeSeriesIndex = Math.max(0, this.seriesReplayIds.indexOf(replayId));

    const cached = this.seriesCache.get(replayId);
    if (cached) {
      this.loading = false;
      this.error = '';
      this.replay = cached;
      this.board = reconstructReplayBoard(cached);
      this.durationMs = getReplayDurationMs(cached);
      this.currentOffsetMs = this.durationMs;
      this.playing = false;
      this.onRerender();
      return;
    }

    const reqId = ++this.loadSeq;
    this.loading = true;
    this.error = '';
    this.replay = null;
    this.board = null;
    this.onRerender();
    try {
      const replay = await this.client.fetchReplay(replayId);
      if (reqId !== this.loadSeq) return;
      this.seriesCache.set(replayId, replay);
      this.replay = replay;
      this.board = reconstructReplayBoard(replay);
      this.durationMs = getReplayDurationMs(replay);
      this.currentOffsetMs = this.durationMs;
      this.playing = false;
    } catch (err) {
      if (reqId !== this.loadSeq) return;
      this.error = err instanceof Error ? err.message : 'Failed to load replay';
    } finally {
      if (reqId === this.loadSeq) {
        this.loading = false;
        this.onRerender();
      }
    }
  }

  loadLocalReplay(
    replay: StoredReplay,
    seedCtx?: { mode: GameMode; boardConfig: BoardConfig; seed: string; startCell?: Point },
  ): void {
    this.stop();
    this.clearCopySeedTimer();
    this.detailsOpen = false;
    this.boardFocus = 'both';
    this.loadSeq++;
    this.loading = false;
    this.error = '';
    this.seriesReplayIds = [];
    this.activeSeriesIndex = 0;
    this.seriesCache.clear();
    this.replay = replay;
    this.board = reconstructReplayBoard(replay);
    this.durationMs = getReplayDurationMs(replay);
    this.currentOffsetMs = this.durationMs;
    this.playing = false;
    this.soloSeedContext = seedCtx
      ? {
          mode: seedCtx.mode,
          boardConfig: { ...seedCtx.boardConfig },
          seed: seedCtx.seed,
          ...(seedCtx.startCell ? { startCell: { ...seedCtx.startCell } } : {}),
        }
      : null;
    this.onRerender();
  }

  private stop(): void {
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  destroy(): void {
    this.stop();
    this.clearCopySeedTimer();
    this.loadSeq++;
    for (const r of this.renderers) r.destroy();
    this.renderers = [];
  }

  private paintBoards(root: HTMLElement): void {
    if (!this.replay || !this.board) return;
    const total = this.board.totalCells;

    this.replay.players.forEach((player, i) => {
      const canvas = root.querySelector(`#replay-canvas-${i}`) as HTMLCanvasElement | null;
      if (!canvas) return;
      if (!this.renderers[i]) {
        this.renderers[i] = new BoardRenderer(canvas, {
          interactive: false,
          maxWidthPx: 540,
          maxHeightPx: 420,
          callbacks: {
            isAnimationsEnabled: () => this.playing && this.isAnimationsEnabled(),
            getUiTheme: () => this.getUiTheme?.() ?? 'classic',
            getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
            getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
          },
        });
      }
      const snap = replayPlayerAtOffset(this.board!, this.replay!, player.userId, this.currentOffsetMs);
      const cells = new Array<PublicCellState>(total);
      const values = new Int8Array(total).fill(-1);
      for (let idx = 0; idx < total; idx++) {
        if (snap.state.explodedMines[idx] === 1) {
          cells[idx] = 'mine_hit';
        } else if (snap.state.revealed[idx] === 1) {
          cells[idx] = 'revealed';
          values[idx] = this.board!.adjCounts[idx]!;
        } else if (snap.state.flagged[idx] === 1) {
          cells[idx] = 'flagged';
        } else {
          cells[idx] = 'hidden';
        }
      }

      const atEnd = this.currentOffsetMs >= this.durationMs;
      const isCleared = snap.state.status === 'FINISHED';
      this.renderers[i]!.render({
        boardKey: `${this.replay!.replayId}:${player.userId}`,
        width: this.board!.width,
        height: this.board!.height,
        cells,
        values,
        autoFlagMines: atEnd && isCleared ? this.replay!.mines : undefined,
        minesOverlay: atEnd && !isCleared ? this.replay!.mines : undefined,
        nowMs: performance.now(),
      });

      const metaEl = root.querySelector(`#replay-meta-${i}`);
      if (metaEl) {
        metaEl.textContent = `${snap.state.revealedSafeCount}/${this.board!.totalSafeCells} safe · Flags ${snap.state.flagCount} · Mistakes ${snap.state.mistakeCount}`;
      }
    });

    const slider = root.querySelector('#replay-scrubber') as HTMLInputElement | null;
    if (slider) slider.value = String(Math.round(this.currentOffsetMs));
    const timeEl = root.querySelector('#replay-time');
    if (timeEl) timeEl.textContent = `${formatTimeMs(this.currentOffsetMs, 2)} / ${formatTimeMs(this.durationMs, 2)}`;
  }

  private syncPlaybackControls(root: HTMLElement): void {
    const controls = root.querySelector('.replay-controls');
    controls?.classList.toggle('is-playing', this.playing);
    const playBtn = root.querySelector('#btn-replay-play');
    if (playBtn) {
      playBtn.classList.toggle('is-playing', this.playing);
      playBtn.innerHTML = `${this.playing ? '<span class="replay-live-dot" aria-hidden="true"></span>Pause' : 'Play'}`;
    }
    root.querySelectorAll<HTMLElement>('[data-replay-speed]').forEach((btn) => {
      const sp = Number(btn.dataset.replaySpeed);
      btn.classList.toggle('active', sp === this.speed);
    });
  }

  private syncFocusUi(root: HTMLElement): void {
    const focusVal = this.boardFocus === 'both' ? 'both' : String(this.boardFocus);
    root.querySelectorAll<HTMLButtonElement>('[data-replay-focus]').forEach((btn) => {
      const active = btn.dataset.replayFocus === focusVal;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const boardsEl = root.querySelector('.replay-boards');
    boardsEl?.classList.toggle('is-single-focus', this.boardFocus !== 'both');
    root.querySelectorAll<HTMLElement>('[data-replay-board-col]').forEach((col) => {
      const idx = Number(col.dataset.replayBoardCol);
      col.hidden = this.boardFocus !== 'both' && idx !== this.boardFocus;
    });
  }

  private startPlaybackLoop(root: HTMLElement): void {
    if (this.rafId !== null) return;
    this.lastTickMs = performance.now();
    const step = (now: number) => {
      if (!this.playing) {
        this.rafId = null;
        return;
      }
      const dt = (now - this.lastTickMs) * this.speed;
      this.lastTickMs = now;
      this.currentOffsetMs = Math.min(this.durationMs, this.currentOffsetMs + dt);
      this.paintBoards(root);
      if (this.currentOffsetMs >= this.durationMs) {
        this.playing = false;
        this.rafId = null;
        this.syncPlaybackControls(root);
        return;
      }
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  render(): string {
    if (this.loading) {
      return `<div class="play-card"><div class="muted">Loading replay...</div></div>`;
    }
    if (this.error || !this.replay) {
      return `
        <div class="play-card stack">
          <div class="toast-error">${escapeHtml(this.error || 'Replay unavailable')}</div>
          <div><button class="btn btn-sm" id="btn-replay-back">← Back</button></div>
        </div>
      `;
    }

    const r = this.replay;
    const outcomeText = formatReplayOutcome(r);
    const winner = r.winnerUserId
      ? r.players.find((p) => p.userId === r.winnerUserId) ?? null
      : null;
    const isMultiPlayer = r.players.length > 1;

    const bannerHtml = isMultiPlayer
      ? winner
        ? `<strong class="replay-winner-name">${escapeHtml(winner.username)} won</strong><span class="muted"> · ${escapeHtml(outcomeText)}</span>`
        : `<strong>Draw</strong><span class="muted"> · ${escapeHtml(outcomeText)}</span>`
      : `<span>${escapeHtml(outcomeText)}</span>`;

    const desktopStatsRows = r.stats
      .map((s) => {
        const finalInfo = formatReplayStatFinal(s);
        return `
          <tr>
            <td><strong>${escapeHtml(s.username)}</strong></td>
            <td class="mono">${formatTimeMs(s.elapsedMs, 2)}</td>
            <td class="mono">+${(s.penaltyMs / 1000).toFixed(0)}s</td>
            <td class="mono${finalInfo.isDnf ? ' replay-stat-dnf' : ''}"><strong>${escapeHtml(finalInfo.label)}</strong></td>
            <td class="mono">${s.threeBvPerSec.toFixed(2)}</td>
            <td class="mono">${s.efficiency.toFixed(1)}%</td>
            <td class="mono">${s.clicks.left}/${s.clicks.right}/${s.clicks.chord}</td>
            <td class="mono">${s.flagCount}</td>
          </tr>
        `;
      })
      .join('');

    const mobileStatsCards = r.stats
      .map((s) => {
        const finalInfo = formatReplayStatFinal(s);
        return `
          <div class="replay-stat-card">
            <div class="replay-stat-card-head">
              <strong>${escapeHtml(s.username)}</strong>
              <span class="mono${finalInfo.isDnf ? ' replay-stat-dnf' : ''}"><strong>${escapeHtml(finalInfo.label)}</strong></span>
            </div>
            <div class="replay-stat-grid mono">
              <div><span class="muted">Time</span><span>${formatTimeMs(s.elapsedMs, 2)}</span></div>
              <div><span class="muted">Penalty</span><span>+${(s.penaltyMs / 1000).toFixed(0)}s</span></div>
              <div><span class="muted">3BV/s</span><span>${s.threeBvPerSec.toFixed(2)}</span></div>
              <div><span class="muted">IOE</span><span>${s.efficiency.toFixed(1)}%</span></div>
              <div><span class="muted">L/R/Ch</span><span>${s.clicks.left}/${s.clicks.right}/${s.clicks.chord}</span></div>
              <div><span class="muted">Flags</span><span>${s.flagCount}</span></div>
            </div>
          </div>
        `;
      })
      .join('');

    const hasSeriesNav = this.seriesReplayIds.length > 1;
    const seriesNavHtml = hasSeriesNav
      ? `
        <div class="play-card replay-series-bar" role="navigation" aria-label="Series games">
          <button
            type="button"
            class="btn btn-sm replay-nav-btn"
            id="btn-replay-prev-round"
            ${this.activeSeriesIndex <= 0 ? 'disabled' : ''}
          >← Prev</button>
          <div class="replay-round-tabs" role="tablist" aria-label="Select game in series">
            ${this.seriesReplayIds
              .map((id, idx) => {
                const isActive = idx === this.activeSeriesIndex;
                const cached = this.seriesCache.get(id);
                let dotCls = 'is-unknown';
                let title = `Game ${idx + 1}`;
                if (cached) {
                  if (cached.winnerUserId === null) {
                    dotCls = 'is-draw';
                    title = `Game ${idx + 1}: Draw`;
                  } else if (cached.winnerUserId === cached.players[0]?.userId) {
                    dotCls = 'is-p0';
                    title = `Game ${idx + 1}: ${cached.players[0]?.username ?? 'Player 1'} won`;
                  } else {
                    dotCls = 'is-p1';
                    const p1 = cached.players.find((p) => p.userId === cached.winnerUserId);
                    title = `Game ${idx + 1}: ${p1?.username ?? 'Player 2'} won`;
                  }
                }
                return `<button
                  type="button"
                  role="tab"
                  aria-selected="${isActive ? 'true' : 'false'}"
                  class="filter-chip replay-round-tab${isActive ? ' is-active' : ''}"
                  data-replay-round-idx="${idx}"
                  title="${escapeHtml(title)}"
                ><span>Game ${idx + 1}</span><span class="replay-tab-dot ${dotCls}" aria-hidden="true"></span></button>`;
              })
              .join('')}
          </div>
          <button
            type="button"
            class="btn btn-sm replay-nav-btn"
            id="btn-replay-next-round"
            ${this.activeSeriesIndex >= this.seriesReplayIds.length - 1 ? 'disabled' : ''}
          >Next →</button>
        </div>
      `
      : '';

    const focusSwitcherHtml = isMultiPlayer
      ? `
        <div class="seg-control replay-focus-switch" role="group" aria-label="Board view focus">
          <button type="button" class="seg-btn${this.boardFocus === 'both' ? ' is-active' : ''}" data-replay-focus="both" aria-pressed="${this.boardFocus === 'both' ? 'true' : 'false'}">Both</button>
          ${r.players
            .map(
              (p, i) =>
                `<button type="button" class="seg-btn${this.boardFocus === i ? ' is-active' : ''}" data-replay-focus="${i}" aria-pressed="${this.boardFocus === i ? 'true' : 'false'}">${escapeHtml(p.username)}</button>`,
            )
            .join('')}
        </div>
      `
      : '';

    return `
      <div class="replay-page stack${this.isAnimationsEnabled() ? ' view-enter' : ''}">
        <div class="replay-topbar">
          <div class="row" style="gap:6px">
            <button class="btn btn-sm" id="btn-replay-back">← Back</button>
            <span class="pill is-active">${modeLabel(r.mode)}</span>
            ${hasSeriesNav ? `<span class="pill mono">Game ${this.activeSeriesIndex + 1} / ${this.seriesReplayIds.length}</span>` : ''}
            <span class="pill mono">${r.boardConfig.width}×${r.boardConfig.height} / ${r.boardConfig.mines}</span>
          </div>
          <div class="row" style="gap:6px">
            <button
              type="button"
              class="btn btn-sm"
              id="btn-replay-toggle-details"
              aria-expanded="${this.detailsOpen ? 'true' : 'false'}"
              aria-controls="replay-details-drawer"
            >Seed / Details</button>
            ${
              this.soloSeedContext
                ? `<button class="btn btn-primary btn-sm" type="button" id="btn-replay-this-seed">Replay this Seed</button>`
                : ''
            }
          </div>
        </div>

        <div class="replay-details-drawer" id="replay-details-drawer"${this.detailsOpen ? '' : ' hidden'}>
          <div class="replay-details-row">
            <span class="muted">Seed</span>
            <span class="mono replay-seed-text" id="replay-seed-value">${escapeHtml(r.seed)}</span>
            <button type="button" class="btn btn-sm${this.copiedSeed ? ' is-copied' : ''}" id="btn-replay-copy-seed">${this.copiedSeed ? 'Copied!' : 'Copy'}</button>
          </div>
          <div class="replay-details-meta mono muted">3BV: ${r.threeBv}</div>
        </div>

        ${seriesNavHtml}

        <div class="replay-outcome-banner">${bannerHtml}</div>

        <div class="play-card replay-stage-card">
          <div class="replay-controls${this.playing ? ' is-playing' : ''}">
            <button class="btn btn-primary btn-sm${this.playing ? ' is-playing' : ''}" id="btn-replay-play">${this.playing ? '<span class="replay-live-dot" aria-hidden="true"></span>Pause' : 'Play'}</button>
            <button class="btn btn-sm" id="btn-replay-restart">Restart</button>
            <input type="range" id="replay-scrubber" min="0" max="${Math.max(1, Math.round(this.durationMs))}" value="${Math.round(this.currentOffsetMs)}" />
            <span class="mono" id="replay-time" style="font-size:12.5px">${formatTimeMs(this.currentOffsetMs, 2)} / ${formatTimeMs(this.durationMs, 2)}</span>
            <div class="tabs speed-tabs" role="group" aria-label="Playback speed">
              ${[0.5, 1, 2, 4]
                .map(
                  (sp) =>
                    `<button class="tab-btn${this.speed === sp ? ' active' : ''}" type="button" data-replay-speed="${sp}">${sp}x</button>`,
                )
                .join('')}
            </div>
          </div>
          ${focusSwitcherHtml}
          <div class="replay-boards${this.boardFocus !== 'both' || r.players.length === 1 ? ' is-single-focus' : ''}">
            ${r.players
              .map(
                (p, i) => `
                <div class="replay-board-col stack" data-replay-board-col="${i}" style="gap:6px"${this.boardFocus !== 'both' && this.boardFocus !== i ? ' hidden' : ''}>
                  <div class="row" style="justify-content:space-between">
                    <strong>${escapeHtml(p.username)}</strong>
                    <span class="muted mono" style="font-size:11.5px" id="replay-meta-${i}"></span>
                  </div>
                  <div class="replay-board-stage">
                    <canvas id="replay-canvas-${i}"></canvas>
                  </div>
                </div>
              `,
              )
              .join('')}
          </div>
        </div>

        <section class="play-card replay-stats-card" aria-label="Round Stats">
          <div class="play-card-head">
            <h2 class="play-card-title">Round Stats</h2>
          </div>
          <div class="replay-stats-desktop">
            <div class="table-scroll">
              <table class="table calm-table">
                <thead>
                  <tr><th>Player</th><th>Time</th><th>Penalty</th><th>Final</th><th>3BV/s</th><th>IOE</th><th>L/R/Ch</th><th>Flags</th></tr>
                </thead>
                <tbody>${desktopStatsRows}</tbody>
              </table>
            </div>
          </div>
          <div class="replay-stats-mobile">
            ${mobileStatsCards}
          </div>
        </section>
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    this.renderers.forEach((r) => r.destroy());
    this.renderers = [];

    root.querySelector('#btn-replay-back')?.addEventListener('click', () => {
      this.stop();
      this.onBack();
    });
    root.querySelector('#btn-replay-this-seed')?.addEventListener('click', () => {
      if (!this.soloSeedContext) return;
      this.stop();
      this.onReplaySeed?.({
        mode: this.soloSeedContext.mode,
        boardConfig: { ...this.soloSeedContext.boardConfig },
        seed: this.soloSeedContext.seed,
        ...(this.soloSeedContext.startCell ? { startCell: { ...this.soloSeedContext.startCell } } : {}),
      });
    });

    root.querySelector('#btn-replay-toggle-details')?.addEventListener('click', () => {
      this.detailsOpen = !this.detailsOpen;
      const drawer = root.querySelector('#replay-details-drawer') as HTMLElement | null;
      const toggle = root.querySelector('#btn-replay-toggle-details');
      if (drawer) drawer.hidden = !this.detailsOpen;
      if (toggle) toggle.setAttribute('aria-expanded', this.detailsOpen ? 'true' : 'false');
    });

    root.querySelector('#btn-replay-copy-seed')?.addEventListener('click', () => {
      if (!this.replay) return;
      void copyTextToClipboard(this.replay.seed).then((ok) => {
        if (!ok) return;
        this.copiedSeed = true;
        const btn = root.querySelector('#btn-replay-copy-seed');
        if (btn) {
          btn.textContent = 'Copied!';
          btn.classList.add('is-copied');
        }
        if (this.copySeedTimer !== null) clearTimeout(this.copySeedTimer);
        this.copySeedTimer = setTimeout(() => {
          this.copySeedTimer = null;
          this.copiedSeed = false;
          const curBtn = root.querySelector('#btn-replay-copy-seed');
          if (curBtn) {
            curBtn.textContent = 'Copy';
            curBtn.classList.remove('is-copied');
          }
        }, 1600);
      });
    });

    if (this.seriesReplayIds.length > 1) {
      const switchRound = (nextIdx: number) => {
        if (nextIdx < 0 || nextIdx >= this.seriesReplayIds.length || nextIdx === this.activeSeriesIndex) return;
        const targetId = this.seriesReplayIds[nextIdx];
        if (targetId) {
          void this.load(targetId, this.seriesReplayIds);
        }
      };
      root.querySelector('#btn-replay-prev-round')?.addEventListener('click', () => {
        switchRound(this.activeSeriesIndex - 1);
      });
      root.querySelector('#btn-replay-next-round')?.addEventListener('click', () => {
        switchRound(this.activeSeriesIndex + 1);
      });
      root.querySelectorAll<HTMLElement>('[data-replay-round-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.replayRoundIdx);
          if (Number.isInteger(idx)) switchRound(idx);
        });
      });
    }

    root.querySelectorAll<HTMLButtonElement>('[data-replay-focus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.replayFocus;
        this.boardFocus = raw === 'both' ? 'both' : Number(raw);
        this.syncFocusUi(root);
        this.paintBoards(root);
      });
    });

    if (!this.replay || !this.board) return;

    this.paintBoards(root);

    root.querySelector('#btn-replay-play')?.addEventListener('click', () => {
      if (this.playing) {
        this.stop();
      } else {
        if (this.currentOffsetMs >= this.durationMs) {
          this.currentOffsetMs = 0;
          this.paintBoards(root);
        }
        this.playing = true;
        this.startPlaybackLoop(root);
      }
      this.syncPlaybackControls(root);
      triggerAnimClass(root.querySelector('#btn-replay-play'), 'copy-snap', this.isAnimationsEnabled());
    });

    root.querySelector('#btn-replay-restart')?.addEventListener('click', () => {
      this.currentOffsetMs = 0;
      this.playing = true;
      this.paintBoards(root);
      this.startPlaybackLoop(root);
      this.syncPlaybackControls(root);
      triggerAnimClass(root.querySelector('#replay-time'), 'num-tick', this.isAnimationsEnabled());
    });

    const scrubber = root.querySelector('#replay-scrubber');
    const clearScrub = () => root.querySelector('#replay-time')?.classList.remove('is-scrubbing');
    scrubber?.addEventListener('input', (ev) => {
      this.currentOffsetMs = Number((ev.target as HTMLInputElement).value);
      root.querySelector('#replay-time')?.classList.add('is-scrubbing');
      this.paintBoards(root);
    });
    scrubber?.addEventListener('change', clearScrub);
    scrubber?.addEventListener('pointerup', clearScrub);

    root.querySelectorAll<HTMLElement>('[data-replay-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.speed = Number(btn.dataset.replaySpeed) || 1;
        this.syncPlaybackControls(root);
        triggerAnimClass(btn, 'copy-snap', this.isAnimationsEnabled());
      });
    });

    if (this.playing) {
      this.startPlaybackLoop(root);
    }
  }
}
