import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { SoundEngine } from '../audio/soundEngine';
import {
  BOARD_PRESETS,
  CUSTOM_BOARD_LIMITS,
  getMineCountBounds,
  validateCustomBoardConfig,
  type BoardConfig,
  type GameMode,
  type Point,
  type SoloPresetId,
  type SoloRunRecord,
  type StoredReplay,
} from '@minesweeper/protocol';
import { BoardAnimationController, evalSoloCurve } from '../canvas/boardAnimations';
import { BOARD_MAX_ZOOM, BOARD_MIN_ZOOM } from '../canvas/boardInput';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  loadInputMode,
  loadLeftClickChord,
  loadSoloOpeningCurve,
  loadSoloSelectionPrefs,
  loadSoloWinCurve,
  saveInputMode,
  saveSoloSelectionPrefs,
  type BoardColors,
  type BoardInputMode,
  type NumberColorMode,
  type SoloSelectionPrefs,
  type UiTheme,
} from '../settings/preferences';
import {
  formatSavedRunClock,
  resolvePresetId,
  SoloGameSession,
  soloRunToStoredReplay,
  type SavedActiveSoloRun,
} from '../solo/soloEngine';
import { filterPersonalLeaderboard, SoloRunStore } from '../solo/soloStorage';
import { escapeHtml, formatTimeMs, modeLabel } from './format';
import { LockoutOverlayController, renderLockoutOverlayHtml } from './lockoutOverlay';
import {
  captureResultTransitionBefore,
  playResultTransition,
  shouldAnimateResultTransition,
} from './resultTransition';
import { bindWheelNumberInputs } from './wheelNumberInput';

const CLEAN_ICON_BACK =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const CLEAN_ICON_RESTART =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
const CLEAN_ICON_MINE_SM =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>';
const CLEAN_ICON_THEME =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>';
const CLEAN_ICON_SETTINGS =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const MODE_ICON_MINE =
  '<svg class="mode-icon-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>';
const MODE_ICON_FLAG =
  '<svg class="mode-icon-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4"/><path d="M6 4h11l-2.5 4.5L17 13H6" fill="currentColor"/></svg>';

function formatRunDate(tsMs: number): string {
  const d = new Date(tsMs);
  const mon = d.toLocaleString('en-US', { month: 'short' });
  const day = d.getDate();
  const yr = d.getFullYear();
  return `${mon} ${day}, ${yr}`;
}

export const SOLO_SETTLE_CAMERA_MS = 900;
export const SOLO_WIN_RESULT_DELAY_MS = 1650;
export const SOLO_LOSS_RESULT_DELAY_MS = 1750;

export class SoloViewController {
  private readonly boardAnim = new BoardAnimationController({ pacing: 'solo' });
  private readonly lockoutOverlayCtrl = new LockoutOverlayController();
  private renderer: BoardRenderer | null = null;
  private boundCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;

  private subView: 'menu' | 'play' = 'menu';
  private preset: SoloPresetId;
  private mode: GameMode;
  private customWidth: number;
  private customHeight: number;
  private customMines: number;
  private leftClickChord = loadLeftClickChord();
  private showMinesAfterEnd = true;
  private inputMode: BoardInputMode = loadInputMode();
  private boardZoom = 1;

  private session: SoloGameSession | null = null;
  private lastRunRecord: SoloRunRecord | null = null;
  private lastRunSaved = false;
  private lastRunDiscarded = false;
  private lastResultKey = '';
  private activeScopeKey = 'guest_local';
  private cachedRuns: SoloRunRecord[] = [];
  private syncing = false;
  private setupError = '';
  private pendingPlayEnterAnim = false;
  private resultDismissed = false;
  private resultCardReady = false;
  private endgameMinesReady = false;
  private confirmingDiscardSaved = false;
  private skipOpeningWave = false;
  private exitTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingExitCallback: (() => void) | null = null;
  private resultRevealTimer: ReturnType<typeof setTimeout> | null = null;
  private resultDismissTimer: ReturnType<typeof setTimeout> | null = null;
  private cleanupResultTransition: (() => void) | null = null;
  private disposeWheelInputs: (() => void) | null = null;
  private boundRoot: HTMLElement | null = null;
  private lifecycleBound = false;

  constructor(
    private readonly client: GameClient,
    private readonly store: SoloRunStore,
    private readonly onBackToLobby: () => void,
    private readonly onOpenLocalReplay: (
      replay: StoredReplay,
      seedCtx: { mode: GameMode; boardConfig: BoardConfig; seed: string; startCell?: Point },
    ) => void,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean,
    private readonly sound?: SoundEngine,
    private readonly getUiTheme?: () => UiTheme,
    private readonly onOpenSettings?: () => void,
    private readonly onToggleUiTheme?: () => void,
    private readonly getBoardColors?: () => BoardColors,
    private readonly onOpenFeedback?: () => void,
    private readonly getNumberColorMode?: () => NumberColorMode,
    private readonly isTouchHoverEnabled?: () => boolean,
    private readonly onEnterPlay?: () => void,
    private readonly onExitToMenu?: () => void,
    private readonly onSelectionChange?: (
      patch: Partial<SoloSelectionPrefs>,
      debounceMs: number,
    ) => void,
  ) {
    const prefs = loadSoloSelectionPrefs();
    this.preset = prefs.preset;
    this.mode = prefs.mode;
    this.customWidth = prefs.customWidth;
    this.customHeight = prefs.customHeight;
    this.customMines = prefs.customMines;
    this.cachedRuns = this.store.listRuns(this.activeScopeKey);
  }

  private persistSelectionPrefs(debounceMs: number): void {
    const prefs: SoloSelectionPrefs = {
      mode: this.mode,
      preset: this.preset,
      customWidth: this.customWidth,
      customHeight: this.customHeight,
      customMines: this.customMines,
    };
    saveSoloSelectionPrefs(prefs);
    this.onSelectionChange?.(prefs, debounceMs);
  }

  applySyncedSelections(patch: Partial<SoloSelectionPrefs>): void {
    if (patch.mode !== undefined) this.mode = patch.mode;
    if (patch.preset !== undefined) this.preset = patch.preset;
    if (patch.customWidth !== undefined) this.customWidth = patch.customWidth;
    if (patch.customHeight !== undefined) this.customHeight = patch.customHeight;
    if (patch.customMines !== undefined) this.customMines = patch.customMines;
    saveSoloSelectionPrefs(patch);
  }

  private syncThemeToggleButton(root: HTMLElement, theme: UiTheme): void {
    const btn = root.querySelector('#btn-solo-clean-theme');
    if (!btn) return;
    const isClean = theme === 'clean';
    btn.classList.toggle('is-active', isClean);
    btn.setAttribute('aria-pressed', isClean ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isClean ? 'Board style: Clean (switch to Classic)' : 'Board style: Classic (switch to Clean)',
    );
    btn.setAttribute(
      'title',
      isClean ? 'Board style: Clean (click for Classic)' : 'Board style: Classic (click for Clean)',
    );
  }

  setUiTheme(theme: UiTheme, root: HTMLElement): void {
    this.syncThemeToggleButton(root, theme);
    this.renderer?.setUiTheme(theme);
    this.paintFrame(root);
  }

  setBoardColors(colors: BoardColors, root: HTMLElement): void {
    this.renderer?.setBoardColors(colors);
    this.paintFrame(root);
  }

  setNumberColorMode(mode: NumberColorMode, root: HTMLElement): void {
    this.renderer?.setNumberColorMode(mode);
    this.paintFrame(root);
  }

  setTouchHoverEnabled(enabled: boolean): void {
    this.renderer?.setTouchHoverEnabled(enabled);
  }

  setLeftClickChord(enabled: boolean): void {
    this.leftClickChord = enabled;
  }

  private getScopeKey(snap = this.client.getSnapshot()): string {
    return snap.user?.userId ?? 'guest_local';
  }

  private ensureScopeSynced(): void {
    const scope = this.getScopeKey();
    if (scope !== this.activeScopeKey) {
      this.activeScopeKey = scope;
      this.cachedRuns = this.store.listRuns(scope);
    }
  }

  isPlaying(): boolean {
    return this.subView === 'play' && this.session !== null;
  }

  getMountKey(): string {
    return this.subView === 'play' && this.session ? `play:${this.session.runId}` : 'menu';
  }

  private clearTimers(): void {
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    this.pendingExitCallback = null;
    if (this.resultRevealTimer !== null) {
      clearTimeout(this.resultRevealTimer);
      this.resultRevealTimer = null;
    }
    if (this.resultDismissTimer !== null) {
      clearTimeout(this.resultDismissTimer);
      this.resultDismissTimer = null;
    }
  }

  private persistActiveRun(): void {
    if (!this.session || this.session.isFinished()) return;
    const snap = this.session.toActiveSnapshot(performance.now());
    if (snap) {
      this.store.saveActiveRun(snap);
    }
  }

  getSavedActiveRun(): SavedActiveSoloRun | null {
    if (this.session && !this.session.isFinished() && !this.session.isAwaitingFirstClick()) {
      return this.session.toActiveSnapshot(performance.now());
    }
    return this.store.loadActiveRun();
  }

  resumeSavedRun(notify = true): boolean {
    if (this.session && !this.session.isFinished() && !this.session.isAwaitingFirstClick()) {
      this.session.pauseTimer(performance.now());
    } else {
      const saved = this.store.loadActiveRun();
      if (!saved) return false;
      this.session = SoloGameSession.fromActiveSnapshot(saved, performance.now());
    }

    this.mode = this.session.mode;
    this.preset = this.session.preset;
    if (this.preset === 'custom') {
      this.customWidth = this.session.boardConfig.width;
      this.customHeight = this.session.boardConfig.height;
      this.customMines = this.session.boardConfig.mines;
    }

    this.clearTimers();
    this.cleanupResultTransition?.();
    this.cleanupResultTransition = null;
    this.boardAnim.reset();
    this.lockoutOverlayCtrl.reset();
    this.boardZoom = 1;
    this.lastRunRecord = null;
    this.lastRunSaved = false;
    this.lastRunDiscarded = false;
    this.lastResultKey = '';
    this.resultDismissed = false;
    this.resultCardReady = false;
    this.endgameMinesReady = false;
    this.confirmingDiscardSaved = false;
    this.skipOpeningWave = true;
    this.pendingPlayEnterAnim = this.isAnimationsEnabled();
    this.subView = 'play';
    this.setupError = '';
    if (notify) {
      this.onEnterPlay?.();
    }
    this.onRerender();
    return true;
  }

  private pauseActiveTimer(): void {
    if (!this.session || this.session.isFinished()) return;
    this.session.pauseTimer(performance.now());
    this.stopLoop();
    this.persistActiveRun();
  }

  private resumeActiveTimer(): void {
    if (
      this.subView !== 'play' ||
      !this.boundRoot ||
      !this.session ||
      this.session.isFinished() ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      return;
    }
    this.session.resumeTimer(performance.now());
    this.paintFrame(this.boundRoot);
    this.startLoop(this.boundRoot);
  }

  private onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.pauseActiveTimer();
    } else {
      this.resumeActiveTimer();
    }
  };

  private onPageHide = (): void => {
    this.pauseActiveTimer();
  };

  private onBeforeUnload = (): void => {
    this.pauseActiveTimer();
  };

  private onPageShow = (): void => {
    if (typeof document === 'undefined' || !document.hidden) {
      this.resumeActiveTimer();
    }
  };

  private bindLifecycleListeners(): void {
    if (this.lifecycleBound) return;
    this.lifecycleBound = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onPageShow);
      window.addEventListener('beforeunload', this.onBeforeUnload);
    }
  }

  private unbindLifecycleListeners(): void {
    if (!this.lifecycleBound) return;
    this.lifecycleBound = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
      window.removeEventListener('pageshow', this.onPageShow);
      window.removeEventListener('beforeunload', this.onBeforeUnload);
    }
  }

  openMenu(notify = true): void {
    this.pauseActiveTimer();
    this.stopLoop();
    this.clearTimers();
    this.unbindLifecycleListeners();
    this.boundRoot = null;
    this.pendingPlayEnterAnim = false;
    this.confirmingDiscardSaved = false;
    this.resultDismissed = false;
    this.resultCardReady = false;
    this.subView = 'menu';
    this.setupError = '';
    if (typeof document !== 'undefined') {
      document.querySelector('.app-shell')?.classList.remove('has-result');
    }
    this.ensureScopeSynced();
    if (notify && this.onExitToMenu) {
      this.onExitToMenu();
      return;
    }
    this.onRerender();
    void this.syncCloud();
  }

  animateExitPlay(root: HTMLElement, onComplete: () => void): boolean {
    if (this.subView !== 'play') return false;
    if (this.exitTimer !== null) {
      this.pendingExitCallback = onComplete;
      return true;
    }
    const playLayout = root.querySelector('.solo-play-layout');
    if (!this.isAnimationsEnabled() || !playLayout) {
      return false;
    }
    this.pauseActiveTimer();
    playLayout.classList.remove('solo-board-enter');
    playLayout.classList.add('solo-board-exit');
    root.querySelector('#solo-clean-header')?.classList.add('solo-chrome-exit');
    root.querySelector('.board-controls-bar')?.classList.add('solo-chrome-exit');
    this.pendingExitCallback = onComplete;
    this.exitTimer = setTimeout(() => {
      this.exitTimer = null;
      const cb = this.pendingExitCallback;
      this.pendingExitCallback = null;
      cb?.();
    }, 190);
    return true;
  }

  cancelExitAnimation(root?: HTMLElement | null): void {
    if (this.exitTimer !== null) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    this.pendingExitCallback = null;
    if (root) {
      root.querySelector('.solo-play-layout')?.classList.remove('solo-board-exit');
      root.querySelector('#solo-clean-header')?.classList.remove('solo-chrome-exit');
      root.querySelector('.board-controls-bar')?.classList.remove('solo-chrome-exit');
    }
  }

  requestExitToMenu(root: HTMLElement): void {
    if (!this.animateExitPlay(root, () => this.openMenu(true))) {
      this.openMenu(true);
    }
  }

  private getSelectedBoardConfig(): BoardConfig | null {
    if (this.preset !== 'custom') {
      const p = BOARD_PRESETS.find((x) => x.id === this.preset) ?? BOARD_PRESETS[1]!;
      return { width: p.width, height: p.height, mines: p.mines };
    }
    const width = Math.floor(this.customWidth);
    const height = Math.floor(this.customHeight);
    const mines = Math.floor(this.customMines);
    const res = validateCustomBoardConfig({ width, height, mines }, this.mode);
    if (!res.ok) {
      this.setupError = res.message;
      return null;
    }
    return res.value;
  }

  startRun(opts?: {
    mode?: GameMode;
    boardConfig?: BoardConfig;
    seed?: string;
    startCell?: Point;
    isSeedReplay?: boolean;
  }): void {
    this.setupError = '';
    if (opts?.mode) this.mode = opts.mode;
    if (opts?.boardConfig) {
      const resolved = resolvePresetId(opts.boardConfig);
      this.preset = resolved;
      if (resolved === 'custom') {
        this.customWidth = opts.boardConfig.width;
        this.customHeight = opts.boardConfig.height;
        this.customMines = opts.boardConfig.mines;
      }
    }

    const cfg = opts?.boardConfig ?? this.getSelectedBoardConfig();
    if (!cfg) {
      this.onRerender();
      return;
    }

    this.clearTimers();
    this.cleanupResultTransition?.();
    this.cleanupResultTransition = null;
    this.confirmingDiscardSaved = false;
    this.skipOpeningWave = false;
    this.store.clearActiveRun();
    this.ensureScopeSynced();
    this.boardAnim.reset();
    this.lockoutOverlayCtrl.reset();
    this.boardZoom = 1;
    this.lastRunRecord = null;
    this.lastRunSaved = false;
    this.lastRunDiscarded = false;
    this.lastResultKey = '';
    this.resultDismissed = false;
    this.resultCardReady = false;
    this.endgameMinesReady = false;
    this.pendingPlayEnterAnim = this.isAnimationsEnabled();
    this.session = new SoloGameSession({
      mode: this.mode,
      boardConfig: cfg,
      seed: opts?.seed,
      startCell: opts?.startCell,
      isSeedReplay: opts?.isSeedReplay,
    });
    this.subView = 'play';
    this.onEnterPlay?.();
    this.onRerender();
  }

  async syncCloud(): Promise<void> {
    const snap = this.client.getSnapshot();
    const scope = this.getScopeKey(snap);
    this.activeScopeKey = scope;
    if (!snap.token) {
      this.cachedRuns = this.store.listRuns(scope);
      return;
    }
    if (this.syncing) return;
    this.syncing = true;
    try {
      this.cachedRuns = await this.store.syncWithCloud(scope, {
        fetchSoloRuns: () => this.client.fetchSoloRuns(),
        saveSoloRun: (run) => this.client.saveSoloRun(run),
        deleteSoloRun: (runId) => this.client.deleteSoloRun(runId),
      });
    } finally {
      this.syncing = false;
      if (this.subView === 'menu') {
        this.onRerender();
      }
    }
  }

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    this.renderer?.setAnimationsEnabled(enabled);
    this.paintFrame(root);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  destroy(): void {
    this.disposeWheelInputs?.();
    this.disposeWheelInputs = null;
    this.pauseActiveTimer();
    this.stopLoop();
    this.clearTimers();
    this.cleanupResultTransition?.();
    this.cleanupResultTransition = null;
    this.unbindLifecycleListeners();
    this.boundRoot = null;
    this.boardAnim.reset();
    this.lockoutOverlayCtrl.destroy();
    if (this.renderer) {
      this.renderer.destroy();
      this.renderer = null;
    }
    this.boundCanvas = null;
    if (typeof document !== 'undefined') {
      document.querySelector('.app-shell')?.classList.remove('has-result', 'result-transitioning');
    }
  }

  private handleRunFinished(root: HTMLElement): void {
    if (!this.session || !this.session.isFinished()) return;
    if (!this.lastRunRecord) {
      const record = this.session.toRunRecord();
      this.lastRunRecord = record;
      this.lastRunDiscarded = false;
      this.resultDismissed = false;
      const outcome = record.won ? 'win' : 'loss';
      this.renderer?.clearInteractionState();
      this.boardAnim.triggerRoundFinish(outcome, performance.now());

      // Auto-save winning runs locally by default and queue cloud sync when authenticated.
      if (record.won) {
        this.ensureScopeSynced();
        this.cachedRuns = this.store.saveLocalAndQueue(this.activeScopeKey, record);
        this.lastRunSaved = true;
        if (this.client.getSnapshot().token) {
          void this.syncCloud();
        }
      } else {
        this.lastRunSaved = false;
      }

      const animate = shouldAnimateResultTransition(this.isAnimationsEnabled());
      const winCurve = outcome === 'win' ? loadSoloWinCurve() : null;
      if (animate) {
        this.resultCardReady = false;
        this.endgameMinesReady = false;
        this.renderer?.setCameraInputLocked(true);
        if (winCurve) {
          this.renderer?.animateToCenter(
            1,
            winCurve.durationMs,
            (t) => evalSoloCurve(t, winCurve),
            { lockInput: false },
          );
        } else {
          this.renderer?.animateToCenter(1, SOLO_SETTLE_CAMERA_MS, undefined, { lockInput: false });
        }
        if (this.resultRevealTimer !== null) clearTimeout(this.resultRevealTimer);
        const resultDelayMs = winCurve
          ? Math.max(450, winCurve.durationMs + 250)
          : SOLO_LOSS_RESULT_DELAY_MS;
        this.resultRevealTimer = setTimeout(() => {
          this.resultRevealTimer = null;
          this.endgameMinesReady = true;
          this.resultCardReady = true;
          this.renderer?.setCameraInputLocked(false);
          this.paintFrame(root);
          this.patchResultSlot(root);
        }, resultDelayMs);
        this.syncPostGameBar(root);
        return;
      }
      this.renderer?.animateToCenter(1, 0);
      this.renderer?.setCameraInputLocked(false);
      this.endgameMinesReady = true;
      this.resultCardReady = true;
    }
    this.patchResultSlot(root);
  }

  private dismissResultCard(root: HTMLElement): void {
    if (!this.lastRunRecord || this.resultDismissed || this.resultDismissTimer !== null) return;
    const card = root.querySelector('.solo-result-card');
    if (!this.isAnimationsEnabled() || !card) {
      this.resultDismissed = true;
      this.lastResultKey = '';
      this.patchResultSlot(root);
      return;
    }
    card.classList.add('is-dismissing');
    this.resultDismissTimer = setTimeout(() => {
      this.resultDismissTimer = null;
      this.resultDismissed = true;
      this.lastResultKey = '';
      this.patchResultSlot(root);
    }, 165);
  }

  private reopenResultCard(root: HTMLElement): void {
    if (!this.lastRunRecord) return;
    this.resultDismissed = false;
    this.resultCardReady = true;
    this.lastResultKey = '';
    this.patchResultSlot(root);
  }

  private syncPostGameBar(root: HTMLElement): void {
    const bar = root.querySelector('#solo-postgame-bar') as HTMLElement | null;
    const controls = root.querySelector('.board-controls-bar') as HTMLElement | null;
    const showPostGame = Boolean(this.lastRunRecord && this.resultDismissed);
    if (bar) {
      bar.hidden = !showPostGame;
      bar.classList.toggle('is-visible', showPostGame);
      bar.querySelectorAll<HTMLElement>('[data-postgame-preset]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.postgamePreset === this.preset);
      });
    }
    if (controls) {
      controls.classList.toggle('is-hidden-postgame', showPostGame);
    }
  }

  private discardLastRun(root: HTMLElement): void {
    if (!this.lastRunRecord || this.lastRunDiscarded) return;
    const runId = this.lastRunRecord.id;
    this.ensureScopeSynced();
    this.store.clearActiveRun();
    this.cachedRuns = this.store.discardLocalAndQueue(this.activeScopeKey, runId);
    this.lastRunSaved = false;
    this.lastRunDiscarded = true;
    this.lastResultKey = '';
    if (this.client.getSnapshot().token) {
      void this.syncCloud();
    }
    this.patchResultSlot(root);
  }

  private ensureRenderer(canvas: HTMLCanvasElement, root: HTMLElement): void {
    if (this.boundCanvas === canvas && this.renderer) return;
    this.renderer?.destroy();
    this.boundCanvas = canvas;
    this.renderer = new BoardRenderer(canvas, {
      interactive: true,
      desktopCameraControls: true,
      maxWidthPx: 880,
      maxHeightPx: 560,
      anim: this.boardAnim,
      callbacks: {
        onReveal: (x, y) => {
          if (!this.session) return;
          this.sound?.unlock();
          const wasAwaitingFirstClick = this.session.isAwaitingFirstClick();
          const out = this.session.reveal(x, y);
          if (out.changed) {
            if (out.event) {
              this.sound?.play(out.event, { fatal: out.fatalMineHit });
            }
            if (out.won) {
              this.sound?.play('win');
            }
            this.afterAction(root);
            if (wasAwaitingFirstClick && !out.won && !out.fatalMineHit) {
              const openCurve = loadSoloOpeningCurve();
              this.renderer?.animateOpeningFocus({ x, y }, {
                durationMs: openCurve.durationMs,
                easingFn: (t) => evalSoloCurve(t, openCurve),
              });
            }
          }
        },
        onFlag: (x, y) => {
          if (!this.session) return;
          this.sound?.unlock();
          const out = this.session.toggleFlag(x, y);
          if (out.changed) {
            if (out.event) {
              this.sound?.play(out.event);
            }
            this.afterAction(root);
          }
        },
        onChord: (x, y) => {
          if (!this.session) return;
          this.sound?.unlock();
          const out = this.session.chord(x, y);
          if (out.changed) {
            if (out.event) {
              this.sound?.play(out.event, { fatal: out.fatalMineHit });
            }
            if (out.won) {
              this.sound?.play('win');
            }
            this.afterAction(root);
          }
        },
        isLeftClickChordEnabled: () => this.leftClickChord,
        getInputMode: () => (this.session?.isAwaitingFirstClick() ? 'reveal' : this.inputMode),
        onZoomChange: (zoom) => {
          this.boardZoom = zoom;
          this.syncZoomControls(root);
        },
        isInputEnabled: () =>
          Boolean(this.session && !this.session.isFinished() && !this.session.isLockedOut()),
        isAnimationsEnabled: () => this.isAnimationsEnabled(),
        getUiTheme: () => this.getUiTheme?.() ?? 'classic',
        getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
        getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
        isTouchHoverEnabled: () => this.isTouchHoverEnabled?.() ?? DEFAULT_TOUCH_HOVER_HIGHLIGHT,
      },
    });
  }

  private afterAction(root: HTMLElement): void {
    if (this.session?.isFinished()) {
      this.store.clearActiveRun();
      this.handleRunFinished(root);
    } else {
      this.persistActiveRun();
    }
    this.paintFrame(root);
    this.startLoop(root);
  }

  private syncZoomControls(root: HTMLElement): void {
    const readout = root.querySelector('#solo-btn-zoom-reset');
    const isZoomed = this.boardZoom > BOARD_MIN_ZOOM + 0.001;
    root.querySelector('.zoom-controls')?.classList.toggle('is-zoomed', isZoomed);
    if (readout) {
      readout.textContent = `${Math.round(this.boardZoom * 100)}%`;
      readout.classList.toggle('is-zoomed', isZoomed);
    }
    const outBtn = root.querySelector('#solo-btn-zoom-out') as HTMLButtonElement | null;
    if (outBtn) outBtn.disabled = !isZoomed;
    const inBtn = root.querySelector('#solo-btn-zoom-in') as HTMLButtonElement | null;
    if (inBtn) inBtn.disabled = this.boardZoom >= BOARD_MAX_ZOOM - 0.001;
  }

  private paintFrame(root: HTMLElement): void {
    if (!this.session) return;
    const perfNow = performance.now();
    const snap = this.session.getSnapshot(perfNow);

    const canvas = root.querySelector('#solo-board-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.ensureRenderer(canvas, root);
      this.renderer?.render(
        this.session.getRenderData(this.showMinesAfterEnd && this.endgameMinesReady, perfNow),
      );
    }

    const tapPrompt = root.querySelector('#solo-tap-prompt') as HTMLElement | null;
    if (tapPrompt) {
      tapPrompt.hidden = !this.session.isAwaitingFirstClick();
    }

    const minesEl = root.querySelector('#solo-hud-mines');
    if (minesEl) minesEl.textContent = String(snap.remainingMinesEstimate);
    const cleanMinesEl = root.querySelector('#solo-clean-mines');
    if (cleanMinesEl) cleanMinesEl.textContent = String(snap.remainingMinesEstimate);
    const elapsedText = formatTimeMs(snap.elapsedMs, 2);
    const elapsedEl = root.querySelector('#solo-hud-elapsed');
    if (elapsedEl) elapsedEl.textContent = elapsedText;
    const cleanElapsedEl = root.querySelector('#solo-clean-elapsed');
    if (cleanElapsedEl) {
      cleanElapsedEl.textContent = elapsedText;
      cleanElapsedEl.classList.toggle('is-danger', snap.status === 'LOST_MINE');
    }
    const lockoutOverlay = root.querySelector('#solo-lockout-overlay') as HTMLElement | null;
    if (lockoutOverlay) {
      const remMs = snap.lockoutRemainingMs;
      const locked = snap.status === 'PLAYING' && remMs > 0;
      const uiTheme = this.getUiTheme?.() ?? 'classic';
      const boardColors = this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS;
      const revHex = boardColors.revealed ?? (uiTheme === 'clean' ? '#22211e' : '#22211e');
      this.lockoutOverlayCtrl.update(lockoutOverlay, {
        locked,
        remainingMs: remMs,
        revealedBoardHex: revHex,
        animationsEnabled: this.isAnimationsEnabled(),
      });
    }
    const col3Label = root.querySelector('#solo-hud-col3-label');
    const col3Val = root.querySelector('#solo-hud-col3');
    const myPct = snap.totalSafeCells > 0 ? ((snap.revealedSafeCount / snap.totalSafeCells) * 100).toFixed(1) : '0.0';
    if (col3Label) col3Label.textContent = snap.mode === 'classic' ? 'Mistakes' : 'Cleared';
    if (col3Val) {
      col3Val.textContent = snap.mode === 'classic' ? String(snap.mistakeCount) : `${myPct}%`;
      col3Val.classList.toggle('penalty', snap.mode === 'classic' && snap.mistakeCount > 0);
    }
    const col4Val = root.querySelector('#solo-hud-col4');
    if (col4Val) {
      const text =
        snap.status === 'FINISHED'
          ? 'CLEARED'
          : snap.status === 'LOST_MINE'
            ? 'MINE'
            : snap.lockoutRemainingMs > 0
              ? 'LOCKED'
              : 'LIVE';
      col4Val.textContent = text;
      col4Val.className = `value mono${snap.status === 'FINISHED' ? ' success' : snap.status === 'LOST_MINE' || snap.lockoutRemainingMs > 0 ? ' danger' : ''}`;
    }
  }

  private startLoop(root: HTMLElement): void {
    this.stopLoop();
    if (!this.session || typeof requestAnimationFrame !== 'function') return;
    const live = !this.session.isFinished();
    const animating = Boolean(this.renderer?.hasActiveAnimations(performance.now()));
    if (!live && !animating) return;

    const tick = () => {
      if (!this.session) {
        this.rafId = null;
        return;
      }
      this.paintFrame(root);
      const stillLive = !this.session.isFinished();
      const stillAnimating = Boolean(this.renderer?.hasActiveAnimations(performance.now()));
      if (!stillLive && !stillAnimating) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private patchResultSlot(root: HTMLElement): void {
    const appShell = root.closest('.app-shell') as HTMLElement | null;
    const wasHasResult = Boolean(appShell?.classList.contains('has-result'));
    const before = captureResultTransitionBefore(root);
    const slot = root.querySelector('#solo-result-slot');
    const showCard = Boolean(this.lastRunRecord && this.resultCardReady && !this.resultDismissed);
    appShell?.classList.toggle('has-result', showCard);
    this.syncPostGameBar(root);
    if (!slot) return;
    if (!showCard || !this.lastRunRecord) {
      if (this.lastResultKey !== '') {
        this.lastResultKey = '';
        slot.innerHTML = '';
      }
      if (wasHasResult) {
        this.cleanupResultTransition?.();
        this.cleanupResultTransition = playResultTransition({
          appShell,
          root,
          before,
          renderer: this.renderer,
          animate: shouldAnimateResultTransition(this.isAnimationsEnabled()),
          fitBoard: false,
          targetZoom: 1,
          durationMs: 360,
        });
      }
      return;
    }

    const r = this.lastRunRecord;
    const key = `${r.id}|${this.lastRunSaved ? '1' : '0'}|${this.lastRunDiscarded ? '1' : '0'}|${this.showMinesAfterEnd ? '1' : '0'}`;
    if (key === this.lastResultKey) return;
    this.lastResultKey = key;

    const tagCls = r.won ? 'is-win' : 'is-loss';
    const tagText = r.won ? 'CLEARED' : 'MINE HIT';
    const statusNote = r.won
      ? this.lastRunDiscarded
        ? `<span class="muted mono" style="font-size:11px">Discarded</span>`
        : `<span class="muted mono" style="font-size:11px">Saved</span>`
      : `<span class="muted mono" style="font-size:11px">Not ranked</span>`;
    const animateCard = !wasHasResult && shouldAnimateResultTransition(this.isAnimationsEnabled());

    slot.innerHTML = `
      <div class="card result-panel solo-result-card${animateCard ? ' result-animate' : ''}">
        <div class="solo-result-head">
          <div class="result-banner-main">
            <span class="result-outcome-tag mono ${tagCls}">${tagText}</span>
            <span class="result-headline mono">${formatTimeMs(r.finalTimeMs, 2)}</span>
            ${statusNote}
          </div>
          <div class="row" style="gap:6px">
            ${
              r.won
                ? ''
                : `<label class="pill toggle-pill${this.showMinesAfterEnd ? ' is-checked' : ''}" style="font-size:11px;font-weight:500;text-transform:none;letter-spacing:0">
                    <input type="checkbox" id="solo-chk-show-mines" ${this.showMinesAfterEnd ? 'checked' : ''} /> Mines
                  </label>`
            }
            <button type="button" class="btn btn-sm solo-dismiss-btn" id="btn-solo-dismiss-result" aria-label="Dismiss result card" title="Close to restart bar">✕</button>
          </div>
        </div>
        <div class="solo-result-metrics mono">
          <span class="solo-metric-chip"><strong>${formatTimeMs(r.elapsedMs, 2)}</strong> time</span>
          ${r.penaltyMs > 0 ? `<span class="solo-metric-chip is-penalty"><strong>+${(r.penaltyMs / 1000).toFixed(0)}s</strong> (${r.mistakeCount})</span>` : ''}
          <span class="solo-metric-chip"><strong>${r.threeBv}</strong> 3BV</span>
          <span class="solo-metric-chip"><strong>${r.threeBvPerSec.toFixed(2)}</strong> /s</span>
          <span class="solo-metric-chip"><strong>${r.efficiency.toFixed(1)}%</strong> IOE</span>
          <span class="solo-metric-chip"><strong>${r.clicks.left}/${r.clicks.right}/${r.clicks.chord}</strong> L/R/Ch</span>
        </div>
        <div class="row result-actions solo-result-actions">
          <button type="button" class="btn btn-primary btn-sm" id="btn-solo-new-board">New Board</button>
          <button type="button" class="btn btn-sm" id="btn-solo-same-seed">Replay Seed</button>
          <button type="button" class="btn btn-sm" id="btn-solo-watch-replay">Watch Replay</button>
          ${this.onOpenFeedback ? `<button type="button" class="btn btn-sm" id="btn-solo-feedback">Feedback</button>` : ''}
          ${r.won && this.lastRunSaved && !this.lastRunDiscarded ? `<button type="button" class="btn btn-sm solo-discard-btn" id="btn-solo-discard">Discard</button>` : ''}
          <div class="spacer"></div>
          <span class="muted mono solo-seed-readout">Seed: ${escapeHtml(r.seed)}</span>
        </div>
      </div>
    `;

    slot.querySelector('#solo-chk-show-mines')?.addEventListener('change', (ev) => {
      const checked = (ev.target as HTMLInputElement).checked;
      this.showMinesAfterEnd = checked;
      (ev.target as HTMLElement).closest('.toggle-pill')?.classList.toggle('is-checked', checked);
      this.paintFrame(root);
    });
    slot.querySelector('#btn-solo-dismiss-result')?.addEventListener('click', () => {
      this.dismissResultCard(root);
    });
    slot.querySelector('#btn-solo-new-board')?.addEventListener('click', () => {
      this.startRun({ mode: r.mode, boardConfig: r.boardConfig });
    });
    slot.querySelector('#btn-solo-same-seed')?.addEventListener('click', () => {
      this.startRun({
        mode: r.mode,
        boardConfig: r.boardConfig,
        seed: r.seed,
        startCell: { ...r.startCell },
        isSeedReplay: true,
      });
    });
    slot.querySelector('#btn-solo-watch-replay')?.addEventListener('click', () => {
      const playerName = this.client.getSnapshot().user?.username ?? 'Solo';
      this.onOpenLocalReplay(soloRunToStoredReplay(r, playerName), {
        mode: r.mode,
        boardConfig: { ...r.boardConfig },
        seed: r.seed,
        startCell: { ...r.startCell },
      });
    });
    slot.querySelector('#btn-solo-discard')?.addEventListener('click', () => {
      this.discardLastRun(root);
    });
    slot.querySelector('#btn-solo-feedback')?.addEventListener('click', () => {
      this.onOpenFeedback?.();
    });

    if (!wasHasResult && showCard) {
      this.cleanupResultTransition?.();
      this.cleanupResultTransition = playResultTransition({
        appShell,
        root,
        before,
        renderer: this.renderer,
        animate: animateCard,
        fitBoard: true,
        targetZoom: 1,
      });
    }
  }

  private buildLeaderboardMetaAndRows(): { presetMeta: string; rowsHtml: string } {
    this.ensureScopeSynced();
    const customCfg =
      this.preset === 'custom'
        ? { width: this.customWidth, height: this.customHeight, mines: this.customMines }
        : undefined;
    const presetMeta =
      this.preset === 'custom'
        ? `Custom ${this.customWidth}×${this.customHeight}/${this.customMines}`
        : (() => {
            const p = BOARD_PRESETS.find((x) => x.id === this.preset) ?? BOARD_PRESETS[1]!;
            return `${p.label} ${p.width}×${p.height}/${p.mines}`;
          })();
    const runs = filterPersonalLeaderboard(this.cachedRuns, this.preset, this.mode, customCfg);

    // Strictly 3 columns only: DATE, TIME, REPLAY.
    const rowsHtml =
      runs.length === 0
        ? `<tr><td colspan="3" class="muted">No solo runs saved yet.</td></tr>`
        : runs
            .slice(0, 50)
            .map(
              (r) => `
                <tr>
                  <td class="mono muted">${escapeHtml(formatRunDate(r.createdAtMs))}</td>
                  <td class="mono"><strong>${formatTimeMs(r.finalTimeMs, 2)}</strong></td>
                  <td style="text-align:right"><button type="button" class="btn btn-sm" data-solo-replay-id="${escapeHtml(r.id)}">Replay</button></td>
                </tr>
              `,
            )
            .join('');
    return { presetMeta, rowsHtml };
  }

  private bindLeaderboardReplayButtons(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-solo-replay-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.soloReplayId;
        if (!id) return;
        this.ensureScopeSynced();
        const run = this.cachedRuns.find((r) => r.id === id);
        if (!run) return;
        const playerName = this.client.getSnapshot().user?.username ?? 'Solo';
        this.onOpenLocalReplay(soloRunToStoredReplay(run, playerName), {
          mode: run.mode,
          boardConfig: { ...run.boardConfig },
          seed: run.seed,
          startCell: { ...run.startCell },
        });
      });
    });
  }

  patchMenu(root: HTMLElement): void {
    if (this.subView !== 'menu') return;
    const { presetMeta, rowsHtml } = this.buildLeaderboardMetaAndRows();

    root.querySelectorAll<HTMLElement>('[data-solo-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.soloPreset === this.preset);
    });
    root.querySelectorAll<HTMLElement>('[data-solo-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.soloMode === this.mode);
    });
    root.querySelector('#solo-custom-fields')?.classList.toggle('is-hidden', this.preset !== 'custom');
    const mineBounds = getMineCountBounds(this.customWidth, this.customHeight, this.mode);
    const minesLabel = root.querySelector('#solo-custom-mines-label');
    if (minesLabel) minesLabel.textContent = `Mines (${mineBounds.minMines}–${mineBounds.maxMines})`;
    const minesInput = root.querySelector('#solo-custom-mines') as HTMLInputElement | null;
    if (minesInput) {
      minesInput.min = String(mineBounds.minMines);
      minesInput.max = String(mineBounds.maxMines);
      if (this.preset === 'custom' && (typeof document === 'undefined' || document.activeElement !== minesInput)) {
        minesInput.value = String(this.customMines);
      }
    }

    const errEl = root.querySelector('#solo-setup-error') as HTMLElement | null;
    if (errEl) {
      errEl.textContent = this.setupError;
      errEl.hidden = !this.setupError;
      errEl.classList.toggle('is-hidden', !this.setupError);
    }

    const metaEl = root.querySelector('#solo-lb-meta');
    if (metaEl) metaEl.textContent = `${modeLabel(this.mode)} · ${presetMeta}`;

    const tbody = root.querySelector('#solo-leaderboard-tbody');
    if (tbody) {
      tbody.innerHTML = rowsHtml;
      this.bindLeaderboardReplayButtons(root);
    }

    const confirmEl = root.querySelector('#solo-discard-confirm') as HTMLElement | null;
    if (confirmEl) {
      confirmEl.hidden = !this.confirmingDiscardSaved;
    }
  }

  private renderMenu(): string {
    const { presetMeta, rowsHtml } = this.buildLeaderboardMetaAndRows();
    const mineBounds = getMineCountBounds(this.customWidth, this.customHeight, this.mode);
    const saved = this.getSavedActiveRun();
    const savedClock = saved ? formatSavedRunClock(saved.elapsedMs) : '';

    const presetButtons = [
      ...BOARD_PRESETS.map(
        (p) =>
          `<button type="button" class="filter-chip${this.preset === p.id ? ' is-active' : ''}" data-solo-preset="${p.id}">${p.label} (${p.width}×${p.height}/${p.mines})</button>`,
      ),
      `<button type="button" class="filter-chip${this.preset === 'custom' ? ' is-active' : ''}" data-solo-preset="custom">Custom</button>`,
    ].join('');

    const actionsHtml = saved
      ? `
        <div class="solo-saved-meta mono">Saved: ${escapeHtml(modeLabel(saved.mode))} · ${saved.boardConfig.width}×${saved.boardConfig.height} · ${savedClock}</div>
        <div class="solo-menu-actions">
          <button type="button" class="btn btn-primary" id="btn-solo-resume">Resume · ${savedClock}</button>
          <button type="button" class="btn" id="btn-solo-play">New Game</button>
        </div>
        <div class="solo-discard-confirm" id="solo-discard-confirm"${this.confirmingDiscardSaved ? '' : ' hidden'}>
          <span>Discard current solo game (${savedClock})?</span>
          <div class="solo-discard-confirm-actions">
            <button type="button" class="btn btn-sm" id="btn-solo-cancel-discard">Cancel</button>
            <button type="button" class="btn btn-danger btn-sm" id="btn-solo-confirm-new">Discard &amp; Start</button>
          </div>
        </div>
      `
      : `<button type="button" class="btn btn-primary" id="btn-solo-play" style="width:100%;margin-top:4px">New Game</button>`;

    return `
      <div class="stack" id="solo-menu-root">
        <div class="submenu-top-bar">
          <button type="button" class="submenu-back-btn" id="btn-solo-back" aria-label="Back to previous menu" title="Back">
            ${CLEAN_ICON_BACK}<span>Back</span>
          </button>
        </div>
        <div class="card profile-header">
          <div class="row" style="gap:10px">
            <div>
              <div class="row" style="gap:8px">
                <h1 class="profile-username">Singleplayer</h1>
                <span class="pill mono" style="padding:2px 8px;font-size:10.5px">Offline · Local</span>
              </div>
              <div class="muted" style="font-size:12px;margin-top:2px">100% client-side. Runs stay private to your account and device.</div>
            </div>
          </div>
        </div>

        <div class="solo-menu-grid">
          <div class="card stack">
            <h2 class="card-title"><span>Setup</span></h2>
            <div class="toast-error${this.setupError ? '' : ' is-hidden'}" id="solo-setup-error" style="margin-bottom:0"${this.setupError ? '' : ' hidden'}>${escapeHtml(this.setupError)}</div>
            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Difficulty</div>
              <div class="solo-preset-grid" role="group" aria-label="Difficulty preset">
                ${presetButtons}
              </div>
            </div>
            <div class="field-row${this.preset === 'custom' ? '' : ' is-hidden'}" id="solo-custom-fields">
              <div class="field">
                <label>Width (${CUSTOM_BOARD_LIMITS.minWidth}–${CUSTOM_BOARD_LIMITS.maxWidth})</label>
                <input class="input mono" type="number" id="solo-custom-width" min="${CUSTOM_BOARD_LIMITS.minWidth}" max="${CUSTOM_BOARD_LIMITS.maxWidth}" value="${this.customWidth}" />
              </div>
              <div class="field">
                <label>Height (${CUSTOM_BOARD_LIMITS.minHeight}–${CUSTOM_BOARD_LIMITS.maxHeight})</label>
                <input class="input mono" type="number" id="solo-custom-height" min="${CUSTOM_BOARD_LIMITS.minHeight}" max="${CUSTOM_BOARD_LIMITS.maxHeight}" value="${this.customHeight}" />
              </div>
              <div class="field">
                <label id="solo-custom-mines-label" for="solo-custom-mines">Mines (${mineBounds.minMines}–${mineBounds.maxMines})</label>
                <input class="input mono" type="number" id="solo-custom-mines" min="${mineBounds.minMines}" max="${mineBounds.maxMines}" value="${this.customMines}" />
              </div>
            </div>
            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Mode</div>
              <div class="mode-actions" role="group" aria-label="Game mode">
                <button type="button" class="filter-chip${this.mode === 'no_guess' ? ' is-active' : ''}" data-solo-mode="no_guess">No-Guess</button>
                <button type="button" class="filter-chip${this.mode === 'classic' ? ' is-active' : ''}" data-solo-mode="classic">Classic (50/50)</button>
              </div>
            </div>
            ${actionsHtml}
          </div>

          <div class="card">
            <h2 class="card-title">
              <span>Personal Bests</span>
              <span class="mono muted" id="solo-lb-meta" style="font-size:11px">${escapeHtml(modeLabel(this.mode))} · ${escapeHtml(presetMeta)}</span>
            </h2>
            <div class="table-scroll">
              <table class="table" id="solo-leaderboard-table">
                <thead>
                  <tr><th>Date</th><th>Time</th><th style="text-align:right">Replay</th></tr>
                </thead>
                <tbody id="solo-leaderboard-tbody">${rowsHtml}</tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderPlay(): string {
    if (!this.session) return this.renderMenu();
    const s = this.session.getSnapshot();
    const myPct = s.totalSafeCells > 0 ? ((s.revealedSafeCount / s.totalSafeCells) * 100).toFixed(1) : '0.0';
    const isCleanTheme = (this.getUiTheme?.() ?? 'classic') === 'clean';

    return `
      <div class="clean-play-header" id="solo-clean-header">
        <div class="clean-header-left">
          <button type="button" class="clean-icon-btn" id="btn-solo-clean-menu" aria-label="Back to Solo menu" title="Solo menu">${CLEAN_ICON_BACK}</button>
          <button type="button" class="clean-icon-btn" id="btn-solo-clean-restart" aria-label="Restart board" title="Restart">${CLEAN_ICON_RESTART}</button>
        </div>
        <div class="clean-header-center">
          <span class="clean-stat mono" aria-label="Mines remaining">${CLEAN_ICON_MINE_SM}<span id="solo-clean-mines">${s.remainingMinesEstimate}</span></span>
          <span class="clean-stat mono clean-timer${s.status === 'LOST_MINE' ? ' is-danger' : ''}" id="solo-clean-elapsed">${formatTimeMs(s.elapsedMs, 2)}</span>
        </div>
        <div class="clean-header-right">
          <button type="button" class="clean-icon-btn${isCleanTheme ? ' is-active' : ''}" id="btn-solo-clean-theme" aria-pressed="${isCleanTheme ? 'true' : 'false'}" aria-label="${isCleanTheme ? 'Board style: Clean (switch to Classic)' : 'Board style: Classic (switch to Clean)'}" title="${isCleanTheme ? 'Board style: Clean (click for Classic)' : 'Board style: Classic (click for Clean)'}">${CLEAN_ICON_THEME}</button>
          <button type="button" class="clean-icon-btn" id="btn-solo-clean-settings" aria-label="Open settings" title="Settings">${CLEAN_ICON_SETTINGS}</button>
        </div>
      </div>

      <div class="match-header solo-play-header-classic">
        <div class="row">
          <button type="button" class="btn btn-sm" id="btn-solo-menu">← Solo</button>
          <span class="pill is-active">${modeLabel(s.mode)}</span>
          <span class="pill mono">${s.boardConfig.width}×${s.boardConfig.height} / ${s.boardConfig.mines}</span>
          <span class="pill mono">Local</span>
          ${s.isSeedReplay ? `<span class="pill mono">Seed Replay</span>` : ''}
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm" id="btn-solo-restart">Restart</button>
        </div>
      </div>

      <div class="solo-play-layout">
        <div class="hud-strip">
          <div class="hud-stat">
            <div class="label">Mines Left</div>
            <div class="value mono" id="solo-hud-mines">${s.remainingMinesEstimate}</div>
          </div>
          <div class="hud-stat">
            <div class="label">Elapsed</div>
            <div class="value mono" id="solo-hud-elapsed">${formatTimeMs(s.elapsedMs, 2)}</div>
          </div>
          <div class="hud-stat">
            <div class="label" id="solo-hud-col3-label">${s.mode === 'classic' ? 'Mistakes' : 'Cleared'}</div>
            <div class="value mono${s.mode === 'classic' && s.mistakeCount > 0 ? ' penalty' : ''}" id="solo-hud-col3">${s.mode === 'classic' ? String(s.mistakeCount) : `${myPct}%`}</div>
          </div>
          <div class="hud-stat">
            <div class="label">Status</div>
            <div class="value mono" id="solo-hud-col4">${s.lockoutRemainingMs > 0 ? 'LOCKED' : 'LIVE'}</div>
          </div>
        </div>

        <div class="board-stage-frame">
          <div class="board-viewport${s.status === 'PLAYING' ? ' is-live' : ''}" id="solo-board-viewport">
            <canvas id="solo-board-canvas"></canvas>
            <div class="solo-tap-prompt mono" id="solo-tap-prompt"${this.session.isAwaitingFirstClick() ? '' : ' hidden'}>Tap to reveal</div>
          </div>
          ${renderLockoutOverlayHtml('solo')}
        </div>

        <div class="board-controls-bar">
          <div class="mode-switch" role="group" aria-label="Board input mode">
            <button type="button" class="mode-switch-btn${this.inputMode === 'reveal' ? ' is-active' : ''}" id="solo-btn-mode-reveal" aria-label="Reveal mode" aria-pressed="${this.inputMode === 'reveal' ? 'true' : 'false'}">${MODE_ICON_MINE}<span class="mode-switch-label">Reveal</span></button>
            <button type="button" class="mode-switch-btn mode-flag${this.inputMode === 'flag' ? ' is-active' : ''}" id="solo-btn-mode-flag" aria-label="Flag mode" aria-pressed="${this.inputMode === 'flag' ? 'true' : 'false'}">${MODE_ICON_FLAG}<span class="mode-switch-label"><span class="flag-glyph" aria-hidden="true">⚑</span> Flag</span></button>
          </div>
          <span class="board-mode-hint mono" id="solo-board-mode-hint">${this.inputMode === 'flag' ? 'Tap: Flag · Hold: Reveal' : 'Tap: Reveal · Hold: Flag'}</span>
          <div class="spacer"></div>
          <div class="zoom-controls${this.boardZoom > BOARD_MIN_ZOOM + 0.001 ? ' is-zoomed' : ''}" role="group" aria-label="Board zoom">
            <button type="button" class="btn btn-sm zoom-btn" id="solo-btn-zoom-out" aria-label="Zoom out" ${this.boardZoom <= BOARD_MIN_ZOOM ? 'disabled' : ''}>−</button>
            <button type="button" class="btn btn-sm zoom-readout mono${this.boardZoom > BOARD_MIN_ZOOM + 0.001 ? ' is-zoomed' : ''}" id="solo-btn-zoom-reset" title="Reset zoom">${Math.round(this.boardZoom * 100)}%</button>
            <button type="button" class="btn btn-sm zoom-btn" id="solo-btn-zoom-in" aria-label="Zoom in" ${this.boardZoom >= BOARD_MAX_ZOOM ? 'disabled' : ''}>+</button>
          </div>
        </div>

        <div id="solo-result-slot"></div>

        <div class="solo-postgame-bar" id="solo-postgame-bar" hidden>
          <div class="solo-postgame-presets" role="group" aria-label="Select difficulty">
            ${BOARD_PRESETS.map(
              (p) =>
                `<button type="button" class="filter-chip solo-postgame-chip${this.preset === p.id ? ' is-active' : ''}" data-postgame-preset="${p.id}">${escapeHtml(p.label)}</button>`,
            ).join('')}
            ${this.preset === 'custom' ? `<button type="button" class="filter-chip solo-postgame-chip is-active" data-postgame-preset="custom">Custom</button>` : ''}
          </div>
          <div class="solo-postgame-actions">
            <button type="button" class="btn btn-sm" id="btn-solo-reopen-result">Stats</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-solo-start-new-game">Start new game</button>
          </div>
        </div>
      </div>
    `;
  }

  render(_snap: ClientSnapshot): string {
    return this.subView === 'play' ? this.renderPlay() : this.renderMenu();
  }

  bind(root: HTMLElement): void {
    this.disposeWheelInputs?.();
    this.disposeWheelInputs = null;
    if (this.subView === 'menu') {
      root.querySelector('#btn-solo-back')?.addEventListener('click', () => {
        this.onBackToLobby();
      });
      root.querySelectorAll<HTMLElement>('[data-solo-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = btn.dataset.soloPreset as SoloPresetId | undefined;
          if (!next) return;
          this.preset = next;
          this.persistSelectionPrefs(0);
          this.setupError = '';
          this.patchMenu(root);
        });
      });
      root.querySelectorAll<HTMLElement>('[data-solo-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = btn.dataset.soloMode as GameMode | undefined;
          if (!next) return;
          this.mode = next;
          if (this.preset === 'custom') {
            const bounds = getMineCountBounds(this.customWidth, this.customHeight, next);
            this.customMines = Math.max(bounds.minMines, Math.min(bounds.maxMines, this.customMines));
          }
          this.persistSelectionPrefs(0);
          this.setupError = '';
          this.patchMenu(root);
        });
      });
      const onCustomChange = (field: 'w' | 'h' | 'm', ev: Event) => {
        const val = Number((ev.target as HTMLInputElement).value);
        if (field === 'w') this.customWidth = val || 16;
        else if (field === 'h') this.customHeight = val || 16;
        else this.customMines = val || 40;
        this.persistSelectionPrefs(400);
        this.setupError = '';
        this.patchMenu(root);
      };
      root.querySelector('#solo-custom-width')?.addEventListener('change', (ev) => onCustomChange('w', ev));
      root.querySelector('#solo-custom-height')?.addEventListener('change', (ev) => onCustomChange('h', ev));
      root.querySelector('#solo-custom-mines')?.addEventListener('change', (ev) => onCustomChange('m', ev));
      this.disposeWheelInputs = bindWheelNumberInputs({
        widthInput: root.querySelector('#solo-custom-width') as HTMLInputElement | null,
        heightInput: root.querySelector('#solo-custom-height') as HTMLInputElement | null,
        minesInput: root.querySelector('#solo-custom-mines') as HTMLInputElement | null,
        getValues: () => ({
          width: this.customWidth,
          height: this.customHeight,
          mines: this.customMines,
          mode: this.mode,
        }),
        onChange: (next) => {
          this.customWidth = next.width;
          this.customHeight = next.height;
          this.customMines = next.mines;
          this.persistSelectionPrefs(400);
          this.setupError = '';
          this.patchMenu(root);
        },
      });
      root.querySelector('#btn-solo-resume')?.addEventListener('click', () => {
        this.resumeSavedRun();
      });
      root.querySelector('#btn-solo-play')?.addEventListener('click', () => {
        if (this.getSavedActiveRun()) {
          this.confirmingDiscardSaved = true;
          this.patchMenu(root);
          return;
        }
        this.startRun();
      });
      root.querySelector('#btn-solo-cancel-discard')?.addEventListener('click', () => {
        this.confirmingDiscardSaved = false;
        this.patchMenu(root);
      });
      root.querySelector('#btn-solo-confirm-new')?.addEventListener('click', () => {
        this.startRun();
      });
      this.bindLeaderboardReplayButtons(root);
      return;
    }

    // Play view bindings
    this.boundRoot = root;
    this.bindLifecycleListeners();
    const canvas = root.querySelector('#solo-board-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.ensureRenderer(canvas, root);
    }

    root.querySelector('#btn-solo-menu')?.addEventListener('click', () => this.requestExitToMenu(root));
    root.querySelector('#btn-solo-clean-menu')?.addEventListener('click', () => this.requestExitToMenu(root));
    const restartBoard = () => {
      if (!this.session) return;
      this.startRun({ mode: this.session.mode, boardConfig: this.session.boardConfig });
    };
    root.querySelector('#btn-solo-restart')?.addEventListener('click', restartBoard);
    root.querySelector('#btn-solo-clean-restart')?.addEventListener('click', restartBoard);
    root.querySelector('#btn-solo-clean-theme')?.addEventListener('click', () => {
      this.onToggleUiTheme?.();
    });
    root.querySelector('#btn-solo-clean-settings')?.addEventListener('click', () => {
      this.onOpenSettings?.();
    });

    const setInputMode = (nextMode: BoardInputMode) => {
      if (this.inputMode === nextMode) return;
      this.inputMode = nextMode;
      saveInputMode(nextMode);
      root.querySelector('#solo-btn-mode-reveal')?.classList.toggle('is-active', nextMode === 'reveal');
      root.querySelector('#solo-btn-mode-reveal')?.setAttribute('aria-pressed', nextMode === 'reveal' ? 'true' : 'false');
      root.querySelector('#solo-btn-mode-flag')?.classList.toggle('is-active', nextMode === 'flag');
      root.querySelector('#solo-btn-mode-flag')?.setAttribute('aria-pressed', nextMode === 'flag' ? 'true' : 'false');
      const hint = root.querySelector('#solo-board-mode-hint');
      if (hint) hint.textContent = nextMode === 'flag' ? 'Tap: Flag · Hold: Reveal' : 'Tap: Reveal · Hold: Flag';
    };
    root.querySelector('#solo-btn-mode-reveal')?.addEventListener('click', () => setInputMode('reveal'));
    root.querySelector('#solo-btn-mode-flag')?.addEventListener('click', () => setInputMode('flag'));

    const updateZoom = (zoom: number, center = false) => {
      this.renderer?.setZoom(zoom, { center });
      this.boardZoom = this.renderer?.getZoom() ?? Math.max(BOARD_MIN_ZOOM, Math.min(BOARD_MAX_ZOOM, zoom));
      this.syncZoomControls(root);
    };
    root.querySelector('#solo-btn-zoom-out')?.addEventListener('click', () => updateZoom((this.renderer?.getZoom() ?? 1) - 0.25));
    root.querySelector('#solo-btn-zoom-reset')?.addEventListener('click', () => updateZoom(1, true));
    root.querySelector('#solo-btn-zoom-in')?.addEventListener('click', () => updateZoom((this.renderer?.getZoom() ?? 1) + 0.25));
    this.syncZoomControls(root);

    root.querySelectorAll<HTMLElement>('[data-postgame-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.postgamePreset as SoloPresetId | undefined;
        if (!next) return;
        this.preset = next;
        this.persistSelectionPrefs(0);
        this.syncPostGameBar(root);
      });
    });
    root.querySelector('#btn-solo-reopen-result')?.addEventListener('click', () => {
      this.reopenResultCard(root);
    });
    root.querySelector('#btn-solo-start-new-game')?.addEventListener('click', () => {
      this.startRun({ mode: this.session?.mode ?? this.mode });
    });

    if (this.pendingPlayEnterAnim) {
      this.pendingPlayEnterAnim = false;
      const shouldWave = !this.skipOpeningWave;
      this.skipOpeningWave = false;
      if (shouldWave && this.session && !this.session.isAwaitingFirstClick()) {
        const renderData = this.session.getRenderData(this.showMinesAfterEnd, performance.now());
        this.boardAnim.triggerOpeningWave(
          renderData.boardKey ?? this.session.runId,
          renderData.cells,
          renderData.width,
          this.session.board.startCell,
          performance.now(),
        );
      }
      root.querySelector('#solo-board-viewport')?.classList.add('solo-board-enter');
      root.querySelector('#solo-clean-header')?.classList.add('solo-chrome-enter');
      root.querySelector('.board-controls-bar')?.classList.add('solo-pill-enter');
    }

    if (
      this.session &&
      !this.session.isFinished() &&
      (typeof document === 'undefined' || !document.hidden)
    ) {
      this.session.resumeTimer(performance.now());
    }

    this.paintFrame(root);
    if (this.session?.isFinished()) {
      this.handleRunFinished(root);
    }
    this.startLoop(root);
  }
}
