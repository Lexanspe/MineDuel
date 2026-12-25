import {
  getReplayDurationMs,
  reconstructReplayBoard,
  replayPlayerAtOffset,
  type MineBoard,
} from '@minesweeper/core';
import type { GameClient } from '@minesweeper/client-sdk';
import type { BoardConfig, GameMode, Point, PublicCellState, StoredReplay } from '@minesweeper/protocol';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, formatTimeMs, modeLabel, reasonLabel } from './format';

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

  async load(replayId: string, seriesReplayIds?: readonly string[]): Promise<void> {
    this.stop();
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
        metaEl.textContent = `${snap.state.revealedSafeCount}/${this.board!.totalSafeCells} safe · Flags ${snap.state.flagCount} · Mistakes ${snap.state.mistakeCount} (+${(snap.state.penaltyMs / 1000).toFixed(0)}s)`;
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
      return `<div class="card"><div class="muted">Loading replay...</div></div>`;
    }
    if (this.error || !this.replay) {
      return `
        <div class="card stack">
          <div class="toast-error">${escapeHtml(this.error || 'Replay unavailable')}</div>
          <div><button class="btn" id="btn-replay-back">Back</button></div>
        </div>
      `;
    }

    const r = this.replay;
    const statsRows = r.stats
      .map(
        (s) => `
        <tr>
          <td><strong>${escapeHtml(s.username)}</strong></td>
          <td class="mono">${formatTimeMs(s.elapsedMs, 2)}</td>
          <td class="mono">+${(s.penaltyMs / 1000).toFixed(0)}s</td>
          <td class="mono"><strong>${formatTimeMs(s.finalTimeMs, 2)}</strong></td>
          <td class="mono">${s.threeBvPerSec.toFixed(2)}</td>
          <td class="mono">${s.efficiency.toFixed(1)}%</td>
          <td class="mono">${s.clicks.left}/${s.clicks.right}/${s.clicks.chord}</td>
          <td class="mono">${s.flagCount}</td>
        </tr>
      `,
      )
      .join('');

    const hasSeriesNav = this.seriesReplayIds.length > 1;
    const seriesNavHtml = hasSeriesNav
      ? `
        <div class="card replay-series-bar" role="navigation" aria-label="Series games">
          <button
            type="button"
            class="btn btn-sm"
            id="btn-replay-prev-round"
            ${this.activeSeriesIndex <= 0 ? 'disabled' : ''}
          >← Prev</button>
          <div class="replay-round-tabs" role="tablist" aria-label="Select game in series">
            ${this.seriesReplayIds
              .map((id, idx) => {
                const isActive = idx === this.activeSeriesIndex;
                const cached = this.seriesCache.get(id);
                const winnerName = cached
                  ? cached.winnerUserId
                    ? cached.players.find((p) => p.userId === cached.winnerUserId)?.username ?? null
                    : 'Draw'
                  : null;
                const outcomeBadge = winnerName
                  ? `<span class="replay-round-outcome">${escapeHtml(winnerName)}</span>`
                  : '';
                return `<button
                  type="button"
                  role="tab"
                  aria-selected="${isActive ? 'true' : 'false'}"
                  class="filter-chip replay-round-tab${isActive ? ' is-active' : ''}"
                  data-replay-round-idx="${idx}"
                ><span>Game ${idx + 1}</span>${outcomeBadge}</button>`;
              })
              .join('')}
          </div>
          <button
            type="button"
            class="btn btn-sm"
            id="btn-replay-next-round"
            ${this.activeSeriesIndex >= this.seriesReplayIds.length - 1 ? 'disabled' : ''}
          >Next →</button>
        </div>
      `
      : '';

    return `
      <div class="stack${this.isAnimationsEnabled() ? ' view-enter' : ''}">
        <div class="row">
          <button class="btn btn-sm" id="btn-replay-back">← Back</button>
          <span class="pill is-active">${modeLabel(r.mode)}</span>
          ${hasSeriesNav ? `<span class="pill mono">Game ${this.activeSeriesIndex + 1} / ${this.seriesReplayIds.length}</span>` : ''}
          <span class="pill mono">${r.boardConfig.width}×${r.boardConfig.height} / ${r.boardConfig.mines}</span>
          <span class="pill mono">3BV ${r.threeBv}</span>
          <span class="pill">${reasonLabel(r.reason)}</span>
          <div class="spacer"></div>
          <span class="muted mono" style="font-size:11px">Seed: ${escapeHtml(r.seed)}</span>
          ${
            this.soloSeedContext
              ? `<button class="btn btn-primary btn-sm" type="button" id="btn-replay-this-seed">Replay this Seed</button>`
              : ''
          }
        </div>
        ${seriesNavHtml}

        <div class="card">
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
          <div class="replay-boards">
            ${r.players
              .map(
                (p, i) => `
                <div class="stack" style="gap:6px">
                  <div class="row" style="justify-content:space-between">
                    <strong>${escapeHtml(p.username)}</strong>
                    <span class="muted mono" style="font-size:11.5px" id="replay-meta-${i}"></span>
                  </div>
                  <div class="board-stage" style="min-height:240px">
                    <canvas id="replay-canvas-${i}"></canvas>
                  </div>
                </div>
              `,
              )
              .join('')}
          </div>
        </div>

        <div class="card">
          <h2 class="card-title"><span>Round Stats</span></h2>
          <div class="table-scroll">
            <table class="table">
              <thead>
                <tr><th>Player</th><th>Time</th><th>Penalty</th><th>Final</th><th>3BV/s</th><th>IOE</th><th>L/R/Ch</th><th>Flags</th></tr>
              </thead>
              <tbody>${statsRows}</tbody>
            </table>
          </div>
        </div>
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
