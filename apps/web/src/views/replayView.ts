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
import {
  BoardAnimationController,
  easeInOutCubic,
  evalSoloCurve,
  type BoardFinishOutcome,
} from '../canvas/boardAnimations';
import { BoardRenderer } from '../canvas/boardRenderer';
import { formatOfflineAwareError, isLikelyNetworkError } from '../offline/networkStatus';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  loadSoloWinCurve,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, formatTimeMs, modeLabel } from './format';
import { isEditableEventTarget, isImeComposingKeyEvent, isTextEntryEventTarget } from './inputGuard';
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

export function resolveReplayPerspectiveUserId(
  replay: StoredReplay | undefined,
  explicitPerspectiveUserId?: string | null,
  viewerUserId?: string | null,
): string | undefined {
  if (!replay) {
    return explicitPerspectiveUserId ?? viewerUserId ?? undefined;
  }
  if (explicitPerspectiveUserId && replay.players.some((p) => p.userId === explicitPerspectiveUserId)) {
    return explicitPerspectiveUserId;
  }
  if (viewerUserId && replay.players.some((p) => p.userId === viewerUserId)) {
    return viewerUserId;
  }
  return replay.players[0]?.userId;
}

export function resolveSeriesTabDot(
  cached: StoredReplay | undefined,
  idx: number,
  perspectiveUserId?: string,
): { dotCls: 'is-win' | 'is-loss' | 'is-draw' | 'is-unknown'; title: string } {
  if (!cached) {
    return { dotCls: 'is-unknown', title: `Game ${idx + 1}` };
  }
  if (cached.winnerUserId === null) {
    return { dotCls: 'is-draw', title: `Game ${idx + 1}: Draw` };
  }
  const targetId = resolveReplayPerspectiveUserId(cached, perspectiveUserId);
  const perspectivePlayer = targetId ? cached.players.find((p) => p.userId === targetId) : undefined;
  const winnerPlayer = cached.players.find((p) => p.userId === cached.winnerUserId);
  if (targetId && cached.winnerUserId === targetId) {
    return {
      dotCls: 'is-win',
      title: `Game ${idx + 1}: ${perspectivePlayer?.username ?? winnerPlayer?.username ?? 'Player'} won`,
    };
  }
  return {
    dotCls: 'is-loss',
    title: `Game ${idx + 1}: ${perspectivePlayer?.username ?? 'Player'} lost (${winnerPlayer?.username ?? 'Opponent'} won)`,
  };
}

const INSPECT_ZOOM_STEP = 1.35;
const REPLAY_ENDGAME_MAX_MS = 2600;
const REPLAY_INSPECT_ENDGAME_CAMERA_MS = 750;

export const REPLAY_SPEED_STOPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10] as const;
export const REPLAY_SPEED_MIN = REPLAY_SPEED_STOPS[0];
export const REPLAY_SPEED_MAX = REPLAY_SPEED_STOPS[REPLAY_SPEED_STOPS.length - 1];

export function snapReplaySpeed(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  let best: number = REPLAY_SPEED_STOPS[0];
  let bestDist = Math.abs(raw - best);
  for (let i = 1; i < REPLAY_SPEED_STOPS.length; i++) {
    const candidate = REPLAY_SPEED_STOPS[i]!;
    const dist = Math.abs(raw - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function replaySpeedToSliderIndex(speed: number): number {
  const snapped = snapReplaySpeed(speed);
  const idx = REPLAY_SPEED_STOPS.indexOf(snapped as (typeof REPLAY_SPEED_STOPS)[number]);
  return idx >= 0 ? idx : REPLAY_SPEED_STOPS.indexOf(1);
}

export function sliderIndexToReplaySpeed(index: number): number {
  if (!Number.isFinite(index)) return 1;
  const clamped = Math.max(0, Math.min(REPLAY_SPEED_STOPS.length - 1, Math.round(index)));
  return REPLAY_SPEED_STOPS[clamped]!;
}

export function formatReplaySpeed(speed: number): string {
  const s = snapReplaySpeed(speed);
  return `${Number(s.toFixed(2))}x`;
}

export function resolveReplayPlayerOutcome(
  replay: StoredReplay,
  userId: string,
  finalStatus: string,
): BoardFinishOutcome {
  if (finalStatus === 'LOST_MINE' || finalStatus === 'FORFEITED') {
    return 'loss';
  }
  if (finalStatus === 'FINISHED' && (replay.players.length === 1 || replay.winnerUserId === userId)) {
    return 'win';
  }
  if (replay.winnerUserId === null) {
    return 'draw';
  }
  return replay.winnerUserId === userId ? 'win' : 'loss';
}

const REPLAY_ICON_PLAY =
  '<svg class="replay-btn-icon replay-play-icon" width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><polygon points="2.5,1.5 10.5,6 2.5,10.5"/></svg>';
const REPLAY_ICON_PAUSE =
  '<svg class="replay-btn-icon replay-pause-icon" width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="0.6"/><rect x="7" y="1.5" width="3" height="9" rx="0.6"/></svg>';

export function renderReplayPlayButtonContent(playing: boolean): string {
  return `${playing ? REPLAY_ICON_PAUSE : REPLAY_ICON_PLAY}<span>${playing ? 'Pause' : 'Play'}</span>`;
}

export class ReplayViewController {
  private replay: StoredReplay | null = null;
  private board: MineBoard | null = null;
  private durationMs = 0;
  private currentOffsetMs = 0;
  private playing = false;
  private endgameAnimActive = false;
  private speed = 1;
  private lastTickMs = 0;
  private rafId: number | null = null;
  private endgameRafId: number | null = null;
  private error = '';
  private isOfflineError = false;
  private loading = false;
  private lastLoadArgs: {
    replayId: string;
    seriesReplayIds?: readonly string[];
    perspectiveUserId?: string;
  } | null = null;
  private renderers: BoardRenderer[] = [];
  private soloSeedContext: { mode: GameMode; boardConfig: BoardConfig; seed: string; startCell?: Point } | null = null;
  private seriesReplayIds: string[] = [];
  private activeSeriesIndex = 0;
  private perspectiveUserId: string | null = null;
  private readonly seriesCache = new Map<string, StoredReplay>();
  private readonly seriesInflight = new Map<string, Promise<StoredReplay>>();
  private seriesLoadToken = 0;
  private boundRoot: HTMLElement | null = null;
  private loadSeq = 0;
  private detailsOpen = false;
  private copiedSeed = false;
  private copySeedTimer: ReturnType<typeof setTimeout> | null = null;
  private shareDailyStatus = '';
  private shareDailyTimer: ReturnType<typeof setTimeout> | null = null;
  private shareDailyBusy = false;
  private boardFocus: 'both' | number = 'both';
  private inspectPlayerIdx: number | null = null;
  private inspectRenderer: BoardRenderer | null = null;
  private inspectKeydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private replayKeydownHandler: ((ev: KeyboardEvent) => void) | null = null;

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
    private readonly onInspectOpen?: () => void,
    private readonly onInspectClose?: () => void,
    private readonly onSeriesRoundChange?: (
      replayId: string,
      seriesReplayIds: readonly string[],
      perspectiveUserId?: string,
    ) => void,
    private readonly isExternalModalOpen?: () => boolean,
    private readonly isOffline?: () => boolean,
    private readonly onNetworkError?: (err: unknown) => void,
    private readonly onNetworkSuccess?: () => void,
    private readonly onRetry?: () => void,
  ) {}

  retryLoad(): void {
    if (!this.lastLoadArgs) return;
    const { replayId, seriesReplayIds, perspectiveUserId } = this.lastLoadArgs;
    void this.load(replayId, seriesReplayIds, perspectiveUserId);
  }

  hasReplay(): boolean {
    return this.replay !== null;
  }

  isInspectOpen(): boolean {
    return this.inspectPlayerIdx !== null;
  }

  setUiTheme(theme: UiTheme, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setUiTheme(theme);
    }
    this.inspectRenderer?.setUiTheme(theme);
    this.paintBoards(root);
  }

  setBoardColors(colors: BoardColors, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setBoardColors(colors);
    }
    this.inspectRenderer?.setBoardColors(colors);
    this.paintBoards(root);
  }

  setNumberColorMode(mode: NumberColorMode, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setNumberColorMode(mode);
    }
    this.inspectRenderer?.setNumberColorMode(mode);
    this.paintBoards(root);
  }

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    for (const r of this.renderers) {
      r.setAnimationsEnabled(enabled);
    }
    this.inspectRenderer?.setAnimationsEnabled(enabled);
    this.paintBoards(root);
  }

  private clearCopySeedTimer(): void {
    if (this.copySeedTimer !== null) {
      clearTimeout(this.copySeedTimer);
      this.copySeedTimer = null;
    }
    if (this.shareDailyTimer !== null) {
      clearTimeout(this.shareDailyTimer);
      this.shareDailyTimer = null;
    }
    this.copiedSeed = false;
    this.shareDailyStatus = '';
  }

  private unbindReplayKeydown(): void {
    if (this.replayKeydownHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.replayKeydownHandler);
    }
    this.replayKeydownHandler = null;
  }

  private closeInspectState(): void {
    if (this.inspectKeydownHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.inspectKeydownHandler);
    }
    this.inspectKeydownHandler = null;
    this.inspectRenderer?.setCameraInputLocked(false);
    this.inspectRenderer?.destroy();
    this.inspectRenderer = null;
    this.inspectPlayerIdx = null;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('replay-inspect-open');
    }
  }

  private closeInspect(root: HTMLElement, fromHistory = false, removeOverlay = false): void {
    const wasOpen = this.inspectPlayerIdx !== null;
    // Hide or remove the overlay DOM BEFORE destroying the renderer so its chrome never flashes
    // with a blank/cleared canvas during teardown or match-start transitions.
    const overlay = root.querySelector('#replay-inspect-overlay') as HTMLElement | null;
    if (overlay) {
      overlay.hidden = true;
      if (removeOverlay && typeof overlay.remove === 'function') {
        overlay.remove();
      }
    }
    this.closeInspectState();
    if (wasOpen && !fromHistory) {
      this.onInspectClose?.();
    }
  }

  closeInspectFromHistory(root: HTMLElement): void {
    this.closeInspect(root, true, false);
  }

  dismissInspectForTransition(root: HTMLElement): void {
    this.closeInspect(root, true, true);
  }

  private syncInspectZoomLabel(root: HTMLElement): void {
    const btn = root.querySelector('#btn-replay-inspect-zoom-reset');
    if (!btn) return;
    const zoom = this.inspectRenderer?.getZoom() ?? 1;
    btn.textContent = `${Math.round(zoom * 100)}%`;
  }

  private openInspect(root: HTMLElement, playerIdx: number): void {
    if (!this.replay || !this.board) return;
    const player = this.replay.players[playerIdx];
    if (!player) return;

    const wasOpen = this.inspectPlayerIdx !== null;
    this.closeInspectState();
    this.inspectPlayerIdx = playerIdx;
    if (!wasOpen) {
      this.onInspectOpen?.();
    }

    const overlay = root.querySelector('#replay-inspect-overlay') as HTMLElement | null;
    const canvas = root.querySelector('#replay-inspect-canvas') as HTMLCanvasElement | null;
    const playerEl = root.querySelector('#replay-inspect-player');
    if (playerEl) playerEl.textContent = player.username;
    if (overlay) overlay.hidden = false;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('replay-inspect-open');
    }
    if (typeof window !== 'undefined') {
      this.inspectKeydownHandler = (ev: KeyboardEvent) => {
        if (isEditableEventTarget(ev.target) || isImeComposingKeyEvent(ev)) return;
        if (ev.key === 'Escape') {
          this.closeInspect(root);
        }
      };
      window.addEventListener('keydown', this.inspectKeydownHandler);
    }

    if (canvas) {
      const viewport = canvas.parentElement;
      const vpW = viewport?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 900);
      const vpH = viewport?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight - 120 : 620);
      this.inspectRenderer = new BoardRenderer(canvas, {
        interactive: true,
        desktopCameraControls: true,
        panOnLeftDrag: true,
        maxWidthPx: Math.max(780, vpW - 24),
        maxHeightPx: Math.max(560, vpH - 24),
        anim: new BoardAnimationController({
          pacing: this.replay.players.length === 1 ? 'solo' : 'default',
        }),
        callbacks: {
          isInputEnabled: () => false,
          isAnimationsEnabled: () => (this.playing || this.endgameAnimActive) && this.isAnimationsEnabled(),
          getUiTheme: () => this.getUiTheme?.() ?? 'classic',
          getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
          getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
          onZoomChange: () => this.syncInspectZoomLabel(root),
        },
      });
    }

    this.syncInspectZoomLabel(root);
    this.paintBoards(root);
    this.syncPlaybackControls(root);
  }

  private prefetchSeries(ids: readonly string[], token: number): void {
    for (const id of ids) {
      if (this.seriesCache.has(id) || this.seriesInflight.has(id)) continue;
      const promise = this.client.fetchReplay(id);
      this.seriesInflight.set(id, promise);
      promise.then(
        (replay) => {
          if (token !== this.seriesLoadToken) return;
          this.seriesInflight.delete(id);
          this.seriesCache.set(id, replay);
          this.syncSeriesTabDots();
        },
        () => {
          if (token !== this.seriesLoadToken) return;
          this.seriesInflight.delete(id);
        },
      );
    }
  }

  private getActivePerspectiveUserId(fallbackReplay?: StoredReplay): string | undefined {
    const viewerUserId =
      typeof this.client.getSnapshot === 'function' ? (this.client.getSnapshot()?.user?.userId ?? null) : null;
    return resolveReplayPerspectiveUserId(
      this.replay ?? fallbackReplay,
      this.perspectiveUserId,
      viewerUserId,
    );
  }

  private syncSeriesTabDots(): void {
    if (!this.boundRoot || this.seriesReplayIds.length <= 1) return;
    this.boundRoot.querySelectorAll<HTMLElement>('[data-replay-round-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.replayRoundIdx);
      const id = this.seriesReplayIds[idx];
      if (!id) return;
      const cached = this.seriesCache.get(id);
      const { dotCls, title } = resolveSeriesTabDot(
        cached,
        idx,
        this.getActivePerspectiveUserId(cached),
      );
      btn.setAttribute('title', title);
      const dot = btn.querySelector('.replay-tab-dot');
      if (dot) {
        dot.classList.remove('is-unknown', 'is-draw', 'is-win', 'is-loss');
        dot.classList.add(dotCls);
      }
    });
  }

  async load(
    replayId: string,
    seriesReplayIds?: readonly string[],
    perspectiveUserId?: string,
  ): Promise<void> {
    this.stop();
    this.unbindReplayKeydown();
    this.closeInspectState();
    this.clearCopySeedTimer();
    this.detailsOpen = false;
    this.soloSeedContext = null;
    this.lastLoadArgs = { replayId, seriesReplayIds, perspectiveUserId };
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
      this.seriesLoadToken++;
      this.seriesCache.clear();
      this.seriesInflight.clear();
      this.boardFocus = 'both';
    }
    if (perspectiveUserId !== undefined) {
      this.perspectiveUserId = perspectiveUserId || null;
    } else if (!sameSeries) {
      this.perspectiveUserId = null;
    }
    this.seriesReplayIds = normalizedSeries;
    this.activeSeriesIndex = Math.max(0, this.seriesReplayIds.indexOf(replayId));

    const seriesToken = this.seriesLoadToken;
    const cached = this.seriesCache.get(replayId);
    if (cached) {
      this.loadSeq++;
      this.loading = false;
      this.error = '';
      this.isOfflineError = false;
      this.replay = cached;
      this.board = reconstructReplayBoard(cached);
      this.durationMs = getReplayDurationMs(cached);
      this.currentOffsetMs = this.durationMs;
      this.playing = false;
      this.onRerender();
      return;
    }

    if (this.isOffline?.()) {
      this.loadSeq++;
      this.loading = false;
      this.isOfflineError = true;
      this.error = "You're offline. Connect to load this replay.";
      this.replay = null;
      this.board = null;
      this.onRerender();
      return;
    }

    this.prefetchSeries(normalizedSeries, seriesToken);

    const reqId = ++this.loadSeq;
    this.loading = true;
    this.error = '';
    this.isOfflineError = false;
    this.replay = null;
    this.board = null;
    this.onRerender();
    try {
      const inflight = this.seriesInflight.get(replayId) ?? this.client.fetchReplay(replayId);
      const replay = await inflight;
      if (seriesToken === this.seriesLoadToken) {
        this.seriesInflight.delete(replayId);
        this.seriesCache.set(replayId, replay);
      }
      if (reqId !== this.loadSeq) return;
      this.isOfflineError = false;
      this.onNetworkSuccess?.();
      this.replay = replay;
      this.board = reconstructReplayBoard(replay);
      this.durationMs = getReplayDurationMs(replay);
      this.currentOffsetMs = this.durationMs;
      this.playing = false;
    } catch (err) {
      if (reqId !== this.loadSeq) return;
      const offlineErr = Boolean(this.isOffline?.()) || isLikelyNetworkError(err);
      if (offlineErr) {
        this.onNetworkError?.(err);
      }
      this.isOfflineError = offlineErr;
      this.error = formatOfflineAwareError(
        err,
        "You're offline. Connect to load this replay.",
        'Failed to load replay',
        offlineErr,
      );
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
    this.unbindReplayKeydown();
    this.closeInspectState();
    this.clearCopySeedTimer();
    this.detailsOpen = false;
    this.boardFocus = 'both';
    this.loadSeq++;
    this.seriesLoadToken++;
    this.seriesInflight.clear();
    this.loading = false;
    this.error = '';
    this.isOfflineError = false;
    this.seriesReplayIds = [];
    this.activeSeriesIndex = 0;
    this.perspectiveUserId = null;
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

  private cancelEndgameAnimations(resetRenderers = true): void {
    if (this.endgameRafId !== null) {
      cancelAnimationFrame(this.endgameRafId);
      this.endgameRafId = null;
    }
    this.endgameAnimActive = false;
    this.inspectRenderer?.setCameraInputLocked(false);
    if (resetRenderers) {
      for (const r of this.renderers) r.resetAnimations();
      this.inspectRenderer?.resetAnimations();
    }
  }

  private stop(): void {
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.cancelEndgameAnimations(true);
  }

  destroy(): void {
    this.stop();
    this.unbindReplayKeydown();
    this.closeInspectState();
    this.clearCopySeedTimer();
    this.loadSeq++;
    this.seriesLoadToken++;
    this.seriesInflight.clear();
    this.boundRoot = null;
    for (const r of this.renderers) r.destroy();
    this.renderers = [];
  }

  private buildPlayerFrame(userId: string): {
    cells: PublicCellState[];
    values: Int8Array;
    autoFlagMines: readonly number[] | undefined;
    minesOverlay: readonly number[] | undefined;
    metaText: string;
  } {
    const board = this.board!;
    const replay = this.replay!;
    const total = board.totalCells;
    const snap = replayPlayerAtOffset(board, replay, userId, this.currentOffsetMs);
    const cells = new Array<PublicCellState>(total);
    const values = new Int8Array(total).fill(-1);
    for (let idx = 0; idx < total; idx++) {
      if (snap.state.explodedMines[idx] === 1) {
        cells[idx] = 'mine_hit';
      } else if (snap.state.lockedFlags[idx] === 1) {
        cells[idx] = 'locked_flag';
      } else if (snap.state.revealed[idx] === 1) {
        cells[idx] = 'revealed';
        values[idx] = board.adjCounts[idx]!;
      } else if (snap.state.flagged[idx] === 1) {
        cells[idx] = 'flagged';
      } else {
        cells[idx] = 'hidden';
      }
    }
    const atEnd = this.currentOffsetMs >= this.durationMs;
    const isCleared = snap.state.status === 'FINISHED';
    return {
      cells,
      values,
      autoFlagMines: atEnd && isCleared ? replay.mines : undefined,
      minesOverlay: atEnd && !isCleared ? replay.mines : undefined,
      metaText:
        replay.mode === 'classic'
          ? `${snap.state.revealedSafeCount}/${board.totalSafeCells} safe · Flags ${snap.state.flagCount} · Mistakes ${snap.state.mistakeCount}`
          : `${snap.state.revealedSafeCount}/${board.totalSafeCells} safe · Flags ${snap.state.flagCount}`,
    };
  }

  private paintBoards(root: HTMLElement, nowMs = performance.now()): void {
    if (!this.replay || !this.board) return;

    this.replay.players.forEach((player, i) => {
      const canvas = root.querySelector(`#replay-canvas-${i}`) as HTMLCanvasElement | null;
      if (!canvas) return;
      if (!this.renderers[i]) {
        this.renderers[i] = new BoardRenderer(canvas, {
          interactive: false,
          maxWidthPx: 540,
          maxHeightPx: 420,
          anim: new BoardAnimationController({
            pacing: this.replay!.players.length === 1 ? 'solo' : 'default',
          }),
          callbacks: {
            isAnimationsEnabled: () => (this.playing || this.endgameAnimActive) && this.isAnimationsEnabled(),
            getUiTheme: () => this.getUiTheme?.() ?? 'classic',
            getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
            getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
          },
        });
      }
      const frame = this.buildPlayerFrame(player.userId);
      this.renderers[i]!.render({
        boardKey: `${this.replay!.replayId}:${player.userId}`,
        mode: this.replay!.mode,
        width: this.board!.width,
        height: this.board!.height,
        cells: frame.cells,
        values: frame.values,
        autoFlagMines: frame.autoFlagMines,
        minesOverlay: frame.minesOverlay,
        nowMs,
      });

      const metaEl = root.querySelector(`#replay-meta-${i}`);
      if (metaEl) metaEl.textContent = frame.metaText;

      if (this.inspectPlayerIdx === i && this.inspectRenderer) {
        this.inspectRenderer.render({
          boardKey: `inspect:${this.replay!.replayId}:${player.userId}`,
          mode: this.replay!.mode,
          width: this.board!.width,
          height: this.board!.height,
          cells: frame.cells,
          values: frame.values,
          autoFlagMines: frame.autoFlagMines,
          minesOverlay: frame.minesOverlay,
          nowMs,
        });
        const inspectMetaEl = root.querySelector('#replay-inspect-meta');
        if (inspectMetaEl) inspectMetaEl.textContent = frame.metaText;
      }
    });

    const sliderVal = String(Math.round(this.currentOffsetMs));
    const timeText = `${formatTimeMs(this.currentOffsetMs, 2)} / ${formatTimeMs(this.durationMs, 2)}`;
    const slider = root.querySelector('#replay-scrubber') as HTMLInputElement | null;
    if (slider) slider.value = sliderVal;
    const timeEl = root.querySelector('#replay-time');
    if (timeEl) timeEl.textContent = timeText;
    const inspectSlider = root.querySelector('#replay-inspect-scrubber') as HTMLInputElement | null;
    if (inspectSlider) inspectSlider.value = sliderVal;
    const inspectTimeEl = root.querySelector('#replay-inspect-time');
    if (inspectTimeEl) inspectTimeEl.textContent = timeText;
  }

  private syncPlaybackControls(root: HTMLElement): void {
    const controls = root.querySelector('.replay-controls');
    controls?.classList.toggle('is-playing', this.playing);
    const playHtml = renderReplayPlayButtonContent(this.playing);
    const playBtn = root.querySelector('#btn-replay-play');
    if (playBtn) {
      playBtn.classList.toggle('is-playing', this.playing);
      playBtn.innerHTML = playHtml;
    }
    const inspectPlayBtn = root.querySelector('#btn-replay-inspect-play');
    if (inspectPlayBtn) {
      inspectPlayBtn.classList.toggle('is-playing', this.playing);
      inspectPlayBtn.innerHTML = playHtml;
    }
    const speedIdxStr = String(replaySpeedToSliderIndex(this.speed));
    const speedLabel = formatReplaySpeed(this.speed);
    const syncSliderPair = (sliderSel: string, valSel: string) => {
      const speedSlider = root.querySelector(sliderSel) as HTMLInputElement | null;
      if (speedSlider) {
        speedSlider.value = speedIdxStr;
        speedSlider.setAttribute('aria-valuetext', speedLabel);
      }
      const speedVal = root.querySelector(valSel);
      if (speedVal) {
        speedVal.textContent = speedLabel;
      }
    };
    syncSliderPair('#replay-speed-slider', '#replay-speed-value');
    syncSliderPair('#replay-inspect-speed-slider', '#replay-inspect-speed-value');
  }

  private syncFocusUi(root: HTMLElement): void {
    const focusVal = this.boardFocus === 'both' ? 'both' : String(this.boardFocus);
    root.querySelectorAll<HTMLButtonElement>('[data-replay-focus]').forEach((btn) => {
      const active = btn.dataset.replayFocus === focusVal;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const boardsEl = root.querySelector('.replay-boards');
    const singleFocus = this.boardFocus !== 'both' || this.replay?.players.length === 1;
    boardsEl?.classList.toggle('is-single-focus', singleFocus);
    root.querySelectorAll<HTMLElement>('[data-replay-board-col]').forEach((col) => {
      const idx = Number(col.dataset.replayBoardCol);
      col.hidden = this.boardFocus !== 'both' && idx !== this.boardFocus;
    });
  }

  private startEndgameAnimationLoop(root: HTMLElement, startedAtMs: number): void {
    if (this.endgameRafId !== null) {
      cancelAnimationFrame(this.endgameRafId);
      this.endgameRafId = null;
    }
    const step = (now: number) => {
      if (!this.endgameAnimActive) {
        this.endgameRafId = null;
        return;
      }
      this.paintBoards(root, now);
      const anyActive =
        this.renderers.some((r) => r.hasActiveAnimations(now)) ||
        Boolean(this.inspectRenderer?.hasActiveAnimations(now));
      if (!anyActive || now - startedAtMs >= REPLAY_ENDGAME_MAX_MS) {
        this.endgameAnimActive = false;
        this.endgameRafId = null;
        this.paintBoards(root, now);
        return;
      }
      this.endgameRafId = requestAnimationFrame(step);
    };
    this.endgameRafId = requestAnimationFrame(step);
  }

  private triggerReplayEndgame(root: HTMLElement, nowMs: number): void {
    if (!this.replay || !this.board || !this.isAnimationsEnabled()) {
      this.paintBoards(root, nowMs);
      return;
    }
    if (this.endgameRafId !== null) {
      cancelAnimationFrame(this.endgameRafId);
      this.endgameRafId = null;
    }
    this.endgameAnimActive = true;

    const outcomes: BoardFinishOutcome[] = this.replay.players.map((player) => {
      const snap = replayPlayerAtOffset(this.board!, this.replay!, player.userId, this.durationMs);
      return resolveReplayPlayerOutcome(this.replay!, player.userId, snap.state.status);
    });

    this.replay.players.forEach((_player, i) => {
      const outcome = outcomes[i] ?? 'draw';
      this.renderers[i]?.triggerRoundFinish(outcome, nowMs);
    });

    if (this.inspectPlayerIdx !== null && this.inspectRenderer) {
      const inspectOutcome = outcomes[this.inspectPlayerIdx] ?? 'draw';
      this.inspectRenderer.triggerRoundFinish(inspectOutcome, nowMs);
      if (this.replay.players.length === 1 && inspectOutcome === 'win') {
        const winCurve = loadSoloWinCurve();
        this.inspectRenderer.animateToCenter(
          1,
          winCurve.durationMs,
          (t) => evalSoloCurve(t, winCurve),
          { lockInput: true, onComplete: () => this.syncInspectZoomLabel(root) },
        );
      } else {
        this.inspectRenderer.animateToCenter(
          1,
          REPLAY_INSPECT_ENDGAME_CAMERA_MS,
          easeInOutCubic,
          { lockInput: true, onComplete: () => this.syncInspectZoomLabel(root) },
        );
      }
    }

    this.paintBoards(root, nowMs);
    this.startEndgameAnimationLoop(root, nowMs);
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
      if (this.currentOffsetMs >= this.durationMs) {
        this.playing = false;
        this.rafId = null;
        this.triggerReplayEndgame(root, now);
        this.syncPlaybackControls(root);
        return;
      }
      this.paintBoards(root, now);
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  render(): string {
    if (this.loading) {
      return `<div class="play-card"><div class="muted">Loading replay...</div></div>`;
    }
    if (this.error || !this.replay) {
      if (this.isOfflineError) {
        return `
          <div class="play-card profile-offline-card stack">
            <p class="muted" style="margin:0;font-size:13px">${escapeHtml(this.error || "You're offline. Connect to load this replay.")}</p>
            <div class="row" style="gap:8px">
              <button type="button" class="btn btn-sm" id="btn-replay-retry">Retry</button>
              <button type="button" class="btn btn-sm" id="btn-replay-back">← Back</button>
            </div>
          </div>
        `;
      }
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
                const { dotCls, title } = resolveSeriesTabDot(
                  cached,
                  idx,
                  this.getActivePerspectiveUserId(cached),
                );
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

    const viewerId =
      typeof this.client.getSnapshot === 'function'
        ? (this.client.getSnapshot()?.user?.userId ?? null)
        : null;
    const isDailyOwner = Boolean(
      r.isDaily && viewerId && r.players.some((p) => p.userId === viewerId),
    );
    const dailyShareLabel = this.shareDailyStatus
      ? this.shareDailyStatus
      : r.isPublic
        ? 'Copy Share Link'
        : 'Share';

    return `
      <div class="replay-page stack${this.isAnimationsEnabled() ? ' view-enter' : ''}">
        <div class="replay-topbar">
          <div class="row" style="gap:6px">
            <button class="btn btn-sm" id="btn-replay-back">← Back</button>
            <span class="pill is-active">${modeLabel(r.mode)}</span>
            ${r.tournament ? `<span class="pill is-active mono" id="replay-tournament-badge">${escapeHtml(r.tournament.tournamentName)} · ${escapeHtml(r.tournament.roundLabel)}</span>` : ''}
            ${r.isDaily ? `<span class="pill mono">${r.isDailyRetry ? 'Daily Retry' : 'Daily'}${r.dailyDate ? ` · ${escapeHtml(r.dailyDate)}` : ''}</span>` : ''}
            ${hasSeriesNav ? `<span class="pill mono">Game ${this.activeSeriesIndex + 1} / ${this.seriesReplayIds.length}</span>` : ''}
            <span class="pill mono">${r.boardConfig.width}×${r.boardConfig.height} / ${r.boardConfig.mines}</span>
          </div>
          <div class="row" style="gap:6px">
            ${
              isDailyOwner
                ? `<button type="button" class="btn btn-sm" id="btn-replay-toggle-daily-vis"${this.shareDailyBusy ? ' disabled' : ''}>${r.isPublic ? 'Make Private' : 'Make Public'}</button>
                   <button type="button" class="btn btn-primary btn-sm" id="btn-replay-share-daily"${this.shareDailyBusy ? ' disabled' : ''}>${escapeHtml(dailyShareLabel)}</button>`
                : ''
            }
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
            <button class="btn btn-primary btn-sm replay-play-btn${this.playing ? ' is-playing' : ''}" id="btn-replay-play">${renderReplayPlayButtonContent(this.playing)}</button>
            <button class="btn btn-sm" id="btn-replay-restart">Restart</button>
            <input type="range" id="replay-scrubber" min="0" max="${Math.max(1, Math.round(this.durationMs))}" value="${Math.round(this.currentOffsetMs)}" />
            <span class="mono" id="replay-time" style="font-size:12.5px">${formatTimeMs(this.currentOffsetMs, 2)} / ${formatTimeMs(this.durationMs, 2)}</span>
            <div class="replay-speed-control" role="group" aria-label="Playback speed">
              <label class="replay-speed-label muted" for="replay-speed-slider">Speed</label>
              <input
                type="range"
                class="replay-speed-slider"
                id="replay-speed-slider"
                min="0"
                max="${REPLAY_SPEED_STOPS.length - 1}"
                step="1"
                value="${replaySpeedToSliderIndex(this.speed)}"
                aria-label="Playback speed"
                aria-valuetext="${formatReplaySpeed(this.speed)}"
              />
              <span class="mono replay-speed-value" id="replay-speed-value">${formatReplaySpeed(this.speed)}</span>
            </div>
          </div>
          ${focusSwitcherHtml}
          <div class="replay-boards${this.boardFocus !== 'both' || r.players.length === 1 ? ' is-single-focus' : ''}">
            ${r.players
              .map(
                (p, i) => `
                <div class="replay-board-col stack" data-replay-board-col="${i}" style="gap:6px"${this.boardFocus !== 'both' && this.boardFocus !== i ? ' hidden' : ''}>
                  <div class="replay-board-head">
                    <div class="replay-board-title">
                      <strong>${escapeHtml(p.username)}</strong>
                      <span class="muted mono replay-board-meta" id="replay-meta-${i}"></span>
                    </div>
                    <button
                      type="button"
                      class="btn btn-sm replay-inspect-btn"
                      data-replay-inspect="${i}"
                      aria-label="Inspect ${escapeHtml(p.username)}'s board fullscreen"
                      title="Inspect board (pan & zoom)"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="11" cy="11" r="7"></circle>
                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                        <line x1="11" y1="8" x2="11" y2="14"></line>
                        <line x1="8" y1="11" x2="14" y2="11"></line>
                      </svg>
                      <span>Inspect</span>
                    </button>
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

        <div
          class="replay-inspect-overlay"
          id="replay-inspect-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen replay board inspector"
          ${this.inspectPlayerIdx === null ? 'hidden' : ''}
        >
          <div class="replay-inspect-topbar">
            <div class="replay-inspect-title">
              <strong id="replay-inspect-player">${escapeHtml(this.inspectPlayerIdx !== null ? (r.players[this.inspectPlayerIdx]?.username ?? '') : '')}</strong>
              <span class="muted mono replay-board-meta" id="replay-inspect-meta"></span>
            </div>
            <div class="replay-speed-control replay-inspect-speed-control" role="group" aria-label="Playback speed">
              <label class="replay-speed-label muted" for="replay-inspect-speed-slider">Speed</label>
              <input
                type="range"
                class="replay-speed-slider replay-inspect-speed-slider"
                id="replay-inspect-speed-slider"
                min="0"
                max="${REPLAY_SPEED_STOPS.length - 1}"
                step="1"
                value="${replaySpeedToSliderIndex(this.speed)}"
                aria-label="Playback speed"
                aria-valuetext="${formatReplaySpeed(this.speed)}"
              />
              <span class="mono replay-speed-value" id="replay-inspect-speed-value">${formatReplaySpeed(this.speed)}</span>
            </div>
            <div class="replay-inspect-actions">
              <div class="replay-inspect-zoom" role="group" aria-label="Zoom controls">
                <button type="button" class="btn btn-sm replay-inspect-zoom-btn" id="btn-replay-inspect-zoom-out" aria-label="Zoom out">-</button>
                <button type="button" class="btn btn-sm mono replay-inspect-zoom-pct" id="btn-replay-inspect-zoom-reset" aria-label="Reset zoom to 100%">100%</button>
                <button type="button" class="btn btn-sm replay-inspect-zoom-btn" id="btn-replay-inspect-zoom-in" aria-label="Zoom in">+</button>
              </div>
              <button type="button" class="btn btn-sm" id="btn-replay-inspect-close">Close</button>
            </div>
          </div>
          <div class="board-viewport is-live replay-inspect-viewport">
            <canvas id="replay-inspect-canvas"></canvas>
          </div>
          <div class="replay-inspect-footer">
            <button type="button" class="btn btn-primary btn-sm replay-play-btn${this.playing ? ' is-playing' : ''}" id="btn-replay-inspect-play">${renderReplayPlayButtonContent(this.playing)}</button>
            <input type="range" id="replay-inspect-scrubber" min="0" max="${Math.max(1, Math.round(this.durationMs))}" value="${Math.round(this.currentOffsetMs)}" aria-label="Replay timeline" />
            <span class="mono replay-inspect-time" id="replay-inspect-time">${formatTimeMs(this.currentOffsetMs, 2)} / ${formatTimeMs(this.durationMs, 2)}</span>
          </div>
        </div>
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    this.boundRoot = root;
    this.unbindReplayKeydown();
    this.renderers.forEach((r) => r.destroy());
    this.renderers = [];
    this.closeInspect(root, true, false);

    root.querySelector('#btn-replay-back')?.addEventListener('click', () => {
      this.stop();
      this.onBack();
    });
    root.querySelector('#btn-replay-retry')?.addEventListener('click', () => {
      if (this.onRetry) {
        this.onRetry();
      } else {
        this.retryLoad();
      }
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

    root.querySelector('#btn-replay-toggle-daily-vis')?.addEventListener('click', () => {
      if (!this.replay || !this.replay.isDaily || this.shareDailyBusy) return;
      const nextPublic = !this.replay.isPublic;
      this.shareDailyBusy = true;
      const visBtn = root.querySelector('#btn-replay-toggle-daily-vis') as HTMLButtonElement | null;
      const shareBtn = root.querySelector('#btn-replay-share-daily') as HTMLButtonElement | null;
      if (visBtn) visBtn.disabled = true;
      if (shareBtn) shareBtn.disabled = true;
      void this.client
        .setDailyVisibility({
          date: this.replay.dailyDate,
          replayId: this.replay.replayId,
          isPublic: nextPublic,
        })
        .then((res) => {
          this.replay = this.replay ? { ...this.replay, isPublic: res.isReplayPublic } : null;
          this.shareDailyStatus = '';
          const curVisBtn = root.querySelector('#btn-replay-toggle-daily-vis') as HTMLButtonElement | null;
          if (curVisBtn) {
            curVisBtn.textContent = res.isReplayPublic ? 'Make Private' : 'Make Public';
            curVisBtn.disabled = false;
          }
          const curShareBtn = root.querySelector('#btn-replay-share-daily') as HTMLButtonElement | null;
          if (curShareBtn) {
            curShareBtn.textContent = res.isReplayPublic ? 'Copy Share Link' : 'Share';
            curShareBtn.disabled = false;
          }
        })
        .catch(() => {
          const curVisBtn = root.querySelector('#btn-replay-toggle-daily-vis') as HTMLButtonElement | null;
          const curShareBtn = root.querySelector('#btn-replay-share-daily') as HTMLButtonElement | null;
          if (curVisBtn) curVisBtn.disabled = false;
          if (curShareBtn) curShareBtn.disabled = false;
        })
        .finally(() => {
          this.shareDailyBusy = false;
        });
    });

    root.querySelector('#btn-replay-share-daily')?.addEventListener('click', () => {
      if (!this.replay || !this.replay.isDaily || this.shareDailyBusy) return;
      this.shareDailyBusy = true;
      const btn = root.querySelector('#btn-replay-share-daily') as HTMLButtonElement | null;
      const visBtn = root.querySelector('#btn-replay-toggle-daily-vis') as HTMLButtonElement | null;
      if (btn) btn.disabled = true;
      if (visBtn) visBtn.disabled = true;
      void this.client
        .shareDaily({ date: this.replay.dailyDate, replayId: this.replay.replayId })
        .then(async (res) => {
          this.replay = this.replay ? { ...this.replay, isPublic: true } : null;
          const origin =
            typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
          const copied = await copyTextToClipboard(`${origin}${res.sharePath}`);
          this.shareDailyStatus = copied ? 'Copied · Public' : 'Replay Public';
          const curBtn = root.querySelector('#btn-replay-share-daily') as HTMLButtonElement | null;
          if (curBtn) {
            curBtn.textContent = this.shareDailyStatus;
            curBtn.disabled = false;
          }
          const curVisBtn = root.querySelector('#btn-replay-toggle-daily-vis') as HTMLButtonElement | null;
          if (curVisBtn) {
            curVisBtn.textContent = 'Make Private';
            curVisBtn.disabled = false;
          }
          if (this.shareDailyTimer !== null) clearTimeout(this.shareDailyTimer);
          this.shareDailyTimer = setTimeout(() => {
            this.shareDailyTimer = null;
            this.shareDailyStatus = '';
            const resetBtn = root.querySelector('#btn-replay-share-daily');
            if (resetBtn) resetBtn.textContent = 'Copy Share Link';
          }, 2600);
        })
        .catch(() => {
          const curBtn = root.querySelector('#btn-replay-share-daily') as HTMLButtonElement | null;
          const curVisBtn = root.querySelector('#btn-replay-toggle-daily-vis') as HTMLButtonElement | null;
          if (curBtn) curBtn.disabled = false;
          if (curVisBtn) curVisBtn.disabled = false;
        })
        .finally(() => {
          this.shareDailyBusy = false;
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
          const perspective = this.perspectiveUserId ?? undefined;
          this.onSeriesRoundChange?.(targetId, this.seriesReplayIds, perspective);
          void this.load(targetId, this.seriesReplayIds, perspective);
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

    this.syncSeriesTabDots();
    this.paintBoards(root);

    root.querySelectorAll<HTMLButtonElement>('[data-replay-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.replayInspect);
        if (Number.isInteger(idx)) {
          this.openInspect(root, idx);
        }
      });
    });

    root.querySelector('#btn-replay-inspect-close')?.addEventListener('click', () => {
      this.closeInspect(root);
    });
    root.querySelector('#btn-replay-inspect-zoom-in')?.addEventListener('click', () => {
      if (!this.inspectRenderer) return;
      this.inspectRenderer.setZoom(this.inspectRenderer.getZoom() * INSPECT_ZOOM_STEP);
      this.syncInspectZoomLabel(root);
    });
    root.querySelector('#btn-replay-inspect-zoom-out')?.addEventListener('click', () => {
      if (!this.inspectRenderer) return;
      this.inspectRenderer.setZoom(this.inspectRenderer.getZoom() / INSPECT_ZOOM_STEP);
      this.syncInspectZoomLabel(root);
    });
    root.querySelector('#btn-replay-inspect-zoom-reset')?.addEventListener('click', () => {
      if (!this.inspectRenderer) return;
      this.inspectRenderer.setZoom(1, { center: true });
      this.syncInspectZoomLabel(root);
    });

    const togglePlay = (triggerBtn: Element | null) => {
      if (this.playing) {
        this.stop();
      } else {
        if (this.currentOffsetMs >= this.durationMs) {
          this.cancelEndgameAnimations(true);
          this.currentOffsetMs = 0;
          this.paintBoards(root);
        }
        this.playing = true;
        this.startPlaybackLoop(root);
      }
      this.syncPlaybackControls(root);
      triggerAnimClass(triggerBtn, 'copy-snap', this.isAnimationsEnabled());
    };

    root.querySelector('#btn-replay-play')?.addEventListener('click', (ev) => {
      togglePlay(ev.currentTarget as Element | null);
    });
    root.querySelector('#btn-replay-inspect-play')?.addEventListener('click', (ev) => {
      togglePlay(ev.currentTarget as Element | null);
    });

    root.querySelector('#btn-replay-restart')?.addEventListener('click', () => {
      this.cancelEndgameAnimations(true);
      this.currentOffsetMs = 0;
      this.playing = true;
      this.paintBoards(root);
      this.startPlaybackLoop(root);
      this.syncPlaybackControls(root);
      triggerAnimClass(root.querySelector('#replay-time'), 'num-tick', this.isAnimationsEnabled());
    });

    const bindScrubber = (scrubber: Element | null) => {
      const clearScrub = () => {
        root.querySelector('#replay-time')?.classList.remove('is-scrubbing');
        root.querySelector('#replay-inspect-time')?.classList.remove('is-scrubbing');
      };
      scrubber?.addEventListener('input', (ev) => {
        this.cancelEndgameAnimations(true);
        this.currentOffsetMs = Number((ev.target as HTMLInputElement).value);
        root.querySelector('#replay-time')?.classList.add('is-scrubbing');
        root.querySelector('#replay-inspect-time')?.classList.add('is-scrubbing');
        this.paintBoards(root);
      });
      scrubber?.addEventListener('change', clearScrub);
      scrubber?.addEventListener('pointerup', clearScrub);
    };
    bindScrubber(root.querySelector('#replay-scrubber'));
    bindScrubber(root.querySelector('#replay-inspect-scrubber'));

    const bindSpeedSlider = (slider: Element | null) => {
      slider?.addEventListener('input', (ev) => {
        this.speed = sliderIndexToReplaySpeed(Number((ev.target as HTMLInputElement).value));
        this.syncPlaybackControls(root);
      });
    };
    bindSpeedSlider(root.querySelector('#replay-speed-slider'));
    bindSpeedSlider(root.querySelector('#replay-inspect-speed-slider'));

    if (typeof window !== 'undefined') {
      this.replayKeydownHandler = (ev: KeyboardEvent) => {
        if (ev.code !== 'Space' && ev.key !== ' ') return;
        if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        if (isTextEntryEventTarget(ev.target) || isImeComposingKeyEvent(ev)) return;
        if (this.isExternalModalOpen?.()) return;
        const target = ev.target as { closest?: (sel: string) => unknown } | null;
        if (target && typeof target.closest === 'function' && target.closest('.modal-backdrop')) {
          return;
        }
        ev.preventDefault();
        const triggerBtn =
          this.inspectPlayerIdx !== null
            ? root.querySelector('#btn-replay-inspect-play')
            : root.querySelector('#btn-replay-play');
        togglePlay(triggerBtn);
      };
      window.addEventListener('keydown', this.replayKeydownHandler);
    }

    if (this.playing) {
      this.startPlaybackLoop(root);
    }
  }
}
