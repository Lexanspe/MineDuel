import type { SoundEngine } from '../audio/soundEngine';
import { BoardAnimationController, type BoardFinishOutcome } from '../canvas/boardAnimations';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEBUG_SCENARIOS,
  getDebugScenario,
  sampleDebugScenarioFrame,
  shouldPlayDebugAudio,
  type DebugAudioFocus,
  type DebugPovFrame,
  type DebugScenarioDefinition,
  type DebugScenarioId,
} from '../debug/debugScenarios';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_DANGER_ALERT_ENABLED,
  DEFAULT_NUMBER_COLOR_MODE,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, formatTimeMs } from './format';
import { isImeComposingKeyEvent, isTextEntryEventTarget } from './inputGuard';
import {
  applySuddenDeathStyleVars,
  evaluateMatchProgressState,
  renderSuddenDeathStageFxHtml,
  resolveRoundAlertStep,
  resolveSuddenDeathBannerText,
  SuddenDeathBannerAnimator,
  type DangerAlertAudioState,
  type MatchProgressEvaluation,
  type MatchTensionState,
} from './matchView';
import {
  formatReplaySpeed,
  REPLAY_SPEED_STOPS,
  renderReplayPlayButtonContent,
  replaySpeedToSliderIndex,
  sliderIndexToReplaySpeed,
} from './replayView';
import { WinterLabPanelController } from '../winter/winterLabPanel';

const DEBUG_ENDGAME_MAX_MS = 2600;

export class DebugLabViewController {
  private activeTab: 'winter' | 'scenarios' = 'winter';
  private readonly winterLab: WinterLabPanelController;
  private scenarioId: DebugScenarioId = 'warn_50_70';
  private audioFocus: DebugAudioFocus = 'both';
  private offsetMs = 0;
  private playing = false;
  private speed = 1;
  private lastTickMs = 0;
  private rafId: number | null = null;
  private endgameAnimActive = false;
  private endgameRafId: number | null = null;
  private endgameTriggered = false;
  private roundToken = 0;
  private prevRevealed: { A: number; B: number } = { A: 0, B: 0 };
  private prevMineHit: { A: boolean; B: boolean } = { A: false, B: false };
  private readonly dangerAudio: { A: DangerAlertAudioState; B: DangerAlertAudioState } = {
    A: {
      roundKey: null,
      played50Alert: false,
      played70Alert: false,
      playedSuddenDeathEntry: false,
      played90LeadGapAlert: false,
      suddenDeathLatched: false,
    },
    B: {
      roundKey: null,
      played50Alert: false,
      played70Alert: false,
      playedSuddenDeathEntry: false,
      played90LeadGapAlert: false,
      suddenDeathLatched: false,
    },
  };
  private readonly sdBannerAnimators: {
    A: SuddenDeathBannerAnimator;
    B: SuddenDeathBannerAnimator;
  } = {
    A: new SuddenDeathBannerAnimator(),
    B: new SuddenDeathBannerAnimator(),
  };
  private lastTensionState: { A: MatchTensionState | null; B: MatchTensionState | null } = {
    A: null,
    B: null,
  };
  private lastRenderedPlaying: boolean | null = null;
  private lastRenderedSpeed: number | null = null;
  private lastRenderedTimeText = '';
  private lastRenderedScrubberMax = '';
  private lastRenderedScrubberVal = '';
  private renderers: { A: BoardRenderer | null; B: BoardRenderer | null } = { A: null, B: null };
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

  constructor(
    private readonly onBack: () => void,
    private readonly isAnimationsEnabled: () => boolean,
    private readonly sound?: SoundEngine,
    private readonly getUiTheme?: () => UiTheme,
    private readonly getBoardColors?: () => BoardColors,
    private readonly getNumberColorMode?: () => NumberColorMode,
    private readonly isDangerAlertEnabled?: () => boolean,
    private readonly isExternalModalOpen?: () => boolean,
    onToggleUiTheme?: () => void,
  ) {
    this.winterLab = new WinterLabPanelController(
      isAnimationsEnabled,
      sound,
      getUiTheme,
      getBoardColors,
      getNumberColorMode,
      onToggleUiTheme,
    );
  }

  private getActiveScenario(): DebugScenarioDefinition {
    return getDebugScenario(this.scenarioId);
  }

  private getRoundKey(scenario: DebugScenarioDefinition): string {
    return `${scenario.id}:${this.roundToken}`;
  }

  setUiTheme(theme: UiTheme, root: HTMLElement): void {
    this.renderers.A?.setUiTheme(theme);
    this.renderers.B?.setUiTheme(theme);
    this.winterLab.setUiTheme(theme, root);
    this.paintFrame(root, false);
  }

  setBoardColors(colors: BoardColors, root: HTMLElement): void {
    this.renderers.A?.setBoardColors(colors);
    this.renderers.B?.setBoardColors(colors);
    this.winterLab.setBoardColors(colors, root);
    this.paintFrame(root, false);
  }

  setNumberColorMode(mode: NumberColorMode, root: HTMLElement): void {
    this.renderers.A?.setNumberColorMode(mode);
    this.renderers.B?.setNumberColorMode(mode);
    this.winterLab.setNumberColorMode(mode, root);
    this.paintFrame(root, false);
  }

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    this.renderers.A?.setAnimationsEnabled(enabled);
    this.renderers.B?.setAnimationsEnabled(enabled);
    this.winterLab.setAnimationsEnabled(enabled, root);
    this.paintFrame(root, false);
  }

  refreshTheme(root: HTMLElement): void {
    this.renderers.A?.refreshTheme();
    this.renderers.B?.refreshTheme();
    this.winterLab.refreshTheme(root);
    this.paintFrame(root, false);
  }

  private unbindKeydown(): void {
    if (this.keydownHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
  }

  private stopPlaybackRaf(): void {
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private resetAlertAndEndgameState(resetRenderers = true): void {
    if (this.endgameRafId !== null) {
      cancelAnimationFrame(this.endgameRafId);
      this.endgameRafId = null;
    }
    this.endgameAnimActive = false;
    this.endgameTriggered = false;
    this.sdBannerAnimators.A.clear();
    this.sdBannerAnimators.B.clear();
    this.lastTensionState = { A: null, B: null };
    this.roundToken++;
    this.dangerAudio.A = {
      roundKey: null,
      played50Alert: false,
      played70Alert: false,
      playedSuddenDeathEntry: false,
      played90LeadGapAlert: false,
      suddenDeathLatched: false,
    };
    this.dangerAudio.B = {
      roundKey: null,
      played50Alert: false,
      played70Alert: false,
      playedSuddenDeathEntry: false,
      played90LeadGapAlert: false,
      suddenDeathLatched: false,
    };
    const scenario = this.getActiveScenario();
    const frame = sampleDebugScenarioFrame(scenario, this.offsetMs);
    this.prevRevealed = { A: frame.playerA.revealedCount, B: frame.playerB.revealedCount };
    this.prevMineHit = { A: frame.playerA.mineHitNow, B: frame.playerB.mineHitNow };
    if (resetRenderers) {
      this.renderers.A?.resetAnimations();
      this.renderers.B?.resetAnimations();
    }
  }

  destroy(): void {
    this.stopPlaybackRaf();
    this.unbindKeydown();
    if (this.endgameRafId !== null) {
      cancelAnimationFrame(this.endgameRafId);
      this.endgameRafId = null;
    }
    this.endgameAnimActive = false;
    this.endgameTriggered = false;
    this.sdBannerAnimators.A.clear();
    this.sdBannerAnimators.B.clear();
    this.lastTensionState = { A: null, B: null };
    this.lastRenderedPlaying = null;
    this.lastRenderedSpeed = null;
    this.lastRenderedTimeText = '';
    this.lastRenderedScrubberMax = '';
    this.lastRenderedScrubberVal = '';
    this.renderers.A?.destroy();
    this.renderers.B?.destroy();
    this.renderers = { A: null, B: null };
    this.winterLab.destroy();
  }

  private ensureRenderer(side: 'A' | 'B', canvas: HTMLCanvasElement): BoardRenderer {
    const existing = this.renderers[side];
    if (existing) return existing;
    const renderer = new BoardRenderer(canvas, {
      interactive: false,
      maxWidthPx: 420,
      maxHeightPx: 300,
      anim: new BoardAnimationController({ pacing: 'default' }),
      callbacks: {
        isAnimationsEnabled: () => (this.playing || this.endgameAnimActive) && this.isAnimationsEnabled(),
        getUiTheme: () => this.getUiTheme?.() ?? 'classic',
        getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
        getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
      },
    });
    this.renderers[side] = renderer;
    return renderer;
  }

  private syncAudioFocusUi(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>('[data-debug-audio]').forEach((btn) => {
      const active = btn.dataset.debugAudio === this.audioFocus;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const panelA = root.querySelector('#debug-pov-panel-A');
    const panelB = root.querySelector('#debug-pov-panel-B');
    const dimA = this.audioFocus === 'B';
    const dimB = this.audioFocus === 'A';
    panelA?.classList.toggle('is-audio-dimmed', dimA);
    panelB?.classList.toggle('is-audio-dimmed', dimB);
    const tagA = root.querySelector('#debug-pov-audio-tag-A');
    if (tagA) tagA.textContent = dimA ? 'Muted' : 'Audio On';
    const tagB = root.querySelector('#debug-pov-audio-tag-B');
    if (tagB) tagB.textContent = dimB ? 'Muted' : 'Audio On';
  }

  private syncControls(root: HTMLElement): void {
    const scenario = this.getActiveScenario();
    if (this.lastRenderedPlaying !== this.playing) {
      this.lastRenderedPlaying = this.playing;
      const playBtn = root.querySelector('#btn-debug-play');
      if (playBtn) {
        playBtn.classList.toggle('is-playing', this.playing);
        playBtn.innerHTML = renderReplayPlayButtonContent(this.playing);
      }
      root.querySelector('.replay-controls')?.classList.toggle('is-playing', this.playing);
    }
    const maxStr = String(Math.max(1, Math.round(scenario.durationMs)));
    const valStr = String(Math.round(this.offsetMs));
    if (maxStr !== this.lastRenderedScrubberMax || valStr !== this.lastRenderedScrubberVal) {
      const scrubber = root.querySelector('#debug-scrubber') as HTMLInputElement | null;
      if (scrubber) {
        if (maxStr !== this.lastRenderedScrubberMax) scrubber.max = maxStr;
        if (valStr !== this.lastRenderedScrubberVal) scrubber.value = valStr;
      }
      this.lastRenderedScrubberMax = maxStr;
      this.lastRenderedScrubberVal = valStr;
    }
    const timeText = `${formatTimeMs(this.offsetMs, 2)} / ${formatTimeMs(scenario.durationMs, 2)}`;
    if (timeText !== this.lastRenderedTimeText) {
      this.lastRenderedTimeText = timeText;
      const timeEl = root.querySelector('#debug-time');
      if (timeEl) {
        timeEl.textContent = timeText;
      }
    }
    if (this.lastRenderedSpeed !== this.speed) {
      this.lastRenderedSpeed = this.speed;
      const speedSlider = root.querySelector('#debug-speed-slider') as HTMLInputElement | null;
      const speedLabel = formatReplaySpeed(this.speed);
      if (speedSlider) {
        speedSlider.value = String(replaySpeedToSliderIndex(this.speed));
        speedSlider.setAttribute('aria-valuetext', speedLabel);
      }
      const speedVal = root.querySelector('#debug-speed-value');
      if (speedVal) speedVal.textContent = speedLabel;
    }
  }

  private paintPov(
    root: HTMLElement,
    scenario: DebugScenarioDefinition,
    self: DebugPovFrame,
    opp: DebugPovFrame,
    isLive: boolean,
    frameSuddenDeathLatched: boolean,
    winner: 'A' | 'B' | 'draw' | null,
    nowMs: number,
    allowAudio: boolean,
  ): MatchProgressEvaluation {
    const side = self.side;
    const dangerAlertEnabled = this.isDangerAlertEnabled?.() ?? DEFAULT_DANGER_ALERT_ENABLED;
    const oppEliminated = opp.status === 'LOST_MINE' || opp.status === 'FORFEITED';
    const roundKey = this.getRoundKey(scenario);
    const evalParams = {
      myProgress: self.progressPct,
      opponentProgress: opp.progressPct,
      isLive,
      dangerAlertEnabled,
      opponentEliminated: oppEliminated,
    };
    const step = allowAudio
      ? resolveRoundAlertStep(this.dangerAudio[side], roundKey, evalParams)
      : {
          evaluation: evaluateMatchProgressState({
            ...evalParams,
            suddenDeathLatched:
              (this.dangerAudio[side].roundKey === roundKey &&
                this.dangerAudio[side].suddenDeathLatched) ||
              frameSuddenDeathLatched,
          }),
          audioCue: null,
          pillPulse: null,
        };
    const evalState = step.evaluation;
    const isSuddenDeath = evalState.dangerLevel === 'sudden_death';
    const isAlmostDone = evalState.opponentAlmostDone;
    const bannerText = resolveSuddenDeathBannerText(evalState);

    const selfPill = root.querySelector(`#debug-pov-self-pill-${side}`);
    if (selfPill) {
      selfPill.classList.toggle('is-leader', evalState.selfLeaderHighlight);
      selfPill.classList.toggle('is-trailing', evalState.selfTrailing);
    }
    const oppPill = root.querySelector(`#debug-pov-opp-pill-${side}`);
    if (oppPill) {
      oppPill.classList.toggle('is-leader', evalState.oppLeaderHighlight);
      oppPill.classList.toggle('is-trailing', evalState.oppTrailing);
    }
    if (evalState.tensionState !== this.lastTensionState[side]) {
      this.lastTensionState[side] = evalState.tensionState;
      const headerEl = root.querySelector(`#debug-pov-header-${side}`);
      if (headerEl) {
        headerEl.classList.toggle('is-sudden-death', isSuddenDeath);
        headerEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(headerEl, evalState.suddenDeath);
      }
      const vignetteEl = root.querySelector(`#debug-pov-vignette-${side}`);
      if (vignetteEl) {
        vignetteEl.classList.toggle('is-sudden-death', isSuddenDeath);
        vignetteEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(vignetteEl, evalState.suddenDeath);
      }
      const fxEl = root.querySelector(`#debug-pov-sd-fx-${side}`);
      if (fxEl) {
        fxEl.classList.toggle('is-sudden-death', isSuddenDeath);
        fxEl.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(fxEl, evalState.suddenDeath);
      }
      if (selfPill) {
        selfPill.classList.toggle('is-sudden-death', isSuddenDeath);
        applySuddenDeathStyleVars(selfPill, evalState.suddenDeath);
      }
      if (oppPill) {
        oppPill.classList.toggle('is-sudden-death', isSuddenDeath);
        oppPill.classList.toggle('is-almost-done', isAlmostDone);
        applySuddenDeathStyleVars(oppPill, evalState.suddenDeath);
      }
    }
    const bannerEl = root.querySelector(`#debug-pov-sd-banner-${side}`);
    this.sdBannerAnimators[side].sync(bannerEl, bannerText, this.isAnimationsEnabled());

    const selfFill = root.querySelector(`#debug-pov-self-fill-${side}`) as HTMLElement | null;
    if (selfFill) {
      selfFill.style.width = `${self.progressPct}%`;
      selfFill.classList.toggle('lost', self.mineHitNow);
    }
    const oppFill = root.querySelector(`#debug-pov-opp-fill-${side}`) as HTMLElement | null;
    if (oppFill) {
      oppFill.style.width = `${opp.progressPct}%`;
      oppFill.classList.toggle('lost', opp.mineHitNow);
    }
    const selfPct = root.querySelector(`#debug-pov-self-pct-${side}`);
    if (selfPct) selfPct.textContent = `${self.progressPct.toFixed(0)}%`;
    const oppPct = root.querySelector(`#debug-pov-opp-pct-${side}`);
    if (oppPct) oppPct.textContent = `${opp.progressPct.toFixed(0)}%`;
    const minesEl = root.querySelector(`#debug-pov-mines-${side}`);
    if (minesEl) minesEl.textContent = String(self.remainingMines);
    const timeEl = root.querySelector(`#debug-pov-time-${side}`);
    if (timeEl) timeEl.textContent = formatTimeMs(this.offsetMs, 1);

    const outcomeEl = root.querySelector(`#debug-pov-outcome-${side}`) as HTMLElement | null;
    if (outcomeEl) {
      if (isLive || winner === null) {
        outcomeEl.hidden = true;
        outcomeEl.className = 'debug-pov-outcome';
      } else {
        const myWon = winner === side;
        outcomeEl.hidden = false;
        outcomeEl.textContent = winner === 'draw' ? 'DRAW' : myWon ? 'WON' : 'LOST';
        outcomeEl.className = `debug-pov-outcome mono ${winner === 'draw' ? 'tone-draw' : myWon ? 'tone-win' : 'tone-loss'}`;
      }
    }

    const canvas = root.querySelector(`#debug-pov-canvas-${side}`) as HTMLCanvasElement | null;
    if (canvas) {
      const renderer = this.ensureRenderer(side, canvas);
      renderer.render({
        boardKey: `debug:${scenario.id}:${this.roundToken}:${side}`,
        width: scenario.board.width,
        height: scenario.board.height,
        cells: self.cells,
        values: self.values,
        autoFlagMines: self.autoFlagMines,
        minesOverlay: self.minesOverlay,
        nowMs,
      });
    }

    if (allowAudio) {
      const audioAllowed = shouldPlayDebugAudio(this.audioFocus, side);

      if (step.pillPulse && oppPill) {
        triggerAnimClass(
          oppPill,
          step.pillPulse === 'warn70' ? 'pill-warn-70' : 'pill-warn-50',
          this.isAnimationsEnabled(),
        );
      }
      if (step.audioCue && audioAllowed) {
        this.sound?.play(step.audioCue, { force: true });
      }
      if (!this.prevMineHit[side] && self.mineHitNow && audioAllowed) {
        this.sound?.play('mineHit', { fatal: scenario.mode === 'no_guess', force: true });
      } else if (self.revealedCount > this.prevRevealed[side] && audioAllowed && !step.audioCue) {
        const delta = self.revealedCount - this.prevRevealed[side];
        this.sound?.play(delta >= 3 ? 'cascade' : 'reveal');
      }
    }

    this.prevRevealed[side] = self.revealedCount;
    this.prevMineHit[side] = self.mineHitNow;
    return evalState;
  }

  private paintFrame(root: HTMLElement, allowAudio: boolean, nowMs = performance.now()): void {
    const scenario = this.getActiveScenario();
    const frame = sampleDebugScenarioFrame(scenario, this.offsetMs);

    const captionEl = root.querySelector('#debug-event-caption');
    if (captionEl) captionEl.textContent = frame.note;

    this.paintPov(
      root,
      scenario,
      frame.playerA,
      frame.playerB,
      frame.isLive,
      frame.suddenDeathLatched,
      frame.winner,
      nowMs,
      allowAudio,
    );
    this.paintPov(
      root,
      scenario,
      frame.playerB,
      frame.playerA,
      frame.isLive,
      frame.suddenDeathLatched,
      frame.winner,
      nowMs,
      allowAudio,
    );

    this.syncControls(root);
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
      this.paintFrame(root, false, now);
      const anyActive =
        Boolean(this.renderers.A?.hasActiveAnimations(now)) ||
        Boolean(this.renderers.B?.hasActiveAnimations(now));
      if (!anyActive || now - startedAtMs >= DEBUG_ENDGAME_MAX_MS) {
        this.endgameAnimActive = false;
        this.endgameRafId = null;
        this.paintFrame(root, false, now);
        return;
      }
      this.endgameRafId = requestAnimationFrame(step);
    };
    this.endgameRafId = requestAnimationFrame(step);
  }

  private triggerEndgame(root: HTMLElement, nowMs: number): void {
    if (this.endgameTriggered) return;
    this.endgameTriggered = true;
    const scenario = this.getActiveScenario();
    const frame = sampleDebugScenarioFrame(scenario, this.offsetMs);

    if (this.isAnimationsEnabled()) {
      this.endgameAnimActive = true;
      const outcomeA: BoardFinishOutcome =
        frame.winner === 'draw' ? 'draw' : frame.winner === 'A' ? 'win' : 'loss';
      const outcomeB: BoardFinishOutcome =
        frame.winner === 'draw' ? 'draw' : frame.winner === 'B' ? 'win' : 'loss';
      this.renderers.A?.triggerRoundFinish(outcomeA, nowMs);
      this.renderers.B?.triggerRoundFinish(outcomeB, nowMs);
    }

    if (frame.winner === 'A' && shouldPlayDebugAudio(this.audioFocus, 'A')) {
      this.sound?.play('win', { force: true });
    } else if (frame.winner === 'B' && shouldPlayDebugAudio(this.audioFocus, 'B')) {
      this.sound?.play('win', { force: true });
    }

    this.paintFrame(root, false, nowMs);
    if (this.endgameAnimActive) {
      this.startEndgameAnimationLoop(root, nowMs);
    }
  }

  private startPlaybackLoop(root: HTMLElement): void {
    if (this.rafId !== null) return;
    this.lastTickMs = performance.now();
    const step = (now: number) => {
      if (!this.playing) {
        this.rafId = null;
        return;
      }
      const scenario = this.getActiveScenario();
      const dt = (now - this.lastTickMs) * this.speed;
      this.lastTickMs = now;
      this.offsetMs = Math.min(scenario.durationMs, this.offsetMs + dt);
      if (this.offsetMs >= scenario.finishAtMs) {
        this.playing = false;
        this.rafId = null;
        this.triggerEndgame(root, now);
        this.syncControls(root);
        return;
      }
      this.paintFrame(root, true, now);
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  private selectScenario(root: HTMLElement, id: DebugScenarioId): void {
    this.stopPlaybackRaf();
    this.scenarioId = id;
    this.offsetMs = 0;
    this.resetAlertAndEndgameState(true);

    root.querySelectorAll<HTMLButtonElement>('[data-debug-scenario]').forEach((btn) => {
      const active = btn.dataset.debugScenario === id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const scenario = this.getActiveScenario();
    const summaryEl = root.querySelector('#debug-scenario-summary');
    if (summaryEl) summaryEl.textContent = scenario.summary;
    const modePill = root.querySelector('#debug-scenario-mode-pill');
    if (modePill) modePill.textContent = scenario.mode === 'classic' ? 'Classic' : 'No-Guess';

    this.paintFrame(root, false);
  }

  private renderPovPanel(side: 'A' | 'B', scenario: DebugScenarioDefinition): string {
    const oppName = side === 'A' ? 'Player B' : 'Player A';
    const dimmed = (side === 'A' && this.audioFocus === 'B') || (side === 'B' && this.audioFocus === 'A');
    const audioTag = dimmed ? 'Muted' : 'Audio On';
    return `
      <section class="debug-pov-panel${dimmed ? ' is-audio-dimmed' : ''}" id="debug-pov-panel-${side}" aria-label="Player ${side} POV">
        <div class="debug-pov-vignette" id="debug-pov-vignette-${side}" aria-hidden="true"></div>
        <div class="debug-pov-header" id="debug-pov-header-${side}">
          <div class="debug-pov-toprow">
            <div class="debug-pov-ident">
              <strong>Player ${side}</strong>
              <span class="debug-pov-audio-tag mono" id="debug-pov-audio-tag-${side}">${audioTag}</span>
            </div>
            <div class="debug-pov-stats mono">
              <span>Mines <strong id="debug-pov-mines-${side}">${scenario.board.mineCount}</strong></span>
              <span id="debug-pov-time-${side}">0.0s</span>
            </div>
          </div>
          <div class="debug-pov-pills">
            <div class="clean-progress-pill is-self" id="debug-pov-self-pill-${side}">
              <span class="clean-opp-dot is-self tone-live" aria-hidden="true"></span>
              <span class="clean-opp-name">You</span>
              <span class="clean-opp-track" aria-hidden="true"><span class="clean-opp-fill is-self" id="debug-pov-self-fill-${side}" style="width:0%"></span></span>
              <span class="clean-opp-pct mono" id="debug-pov-self-pct-${side}">0%</span>
            </div>
            <div class="clean-progress-pill is-opponent" id="debug-pov-opp-pill-${side}">
              <span class="clean-opp-dot tone-live" aria-hidden="true"></span>
              <span class="clean-opp-name">${escapeHtml(oppName)}</span>
              <span class="clean-opp-track" aria-hidden="true"><span class="clean-opp-fill" id="debug-pov-opp-fill-${side}" style="width:0%"></span></span>
              <span class="clean-opp-pct mono" id="debug-pov-opp-pct-${side}">0%</span>
            </div>
          </div>
        </div>
        <div class="debug-pov-stage">
          <div class="board-stage-frame debug-pov-frame">
            <canvas id="debug-pov-canvas-${side}"></canvas>
          </div>
          ${renderSuddenDeathStageFxHtml({
            fxId: `debug-pov-sd-fx-${side}`,
            bannerId: `debug-pov-sd-banner-${side}`,
            isSuddenDeath: false,
            isAlmostDone: false,
            bannerText: null,
          })}
          <div class="debug-pov-outcome" id="debug-pov-outcome-${side}" hidden></div>
        </div>
      </section>
    `;
  }

  private syncTabUi(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>('[data-debug-tab]')?.forEach((btn) => {
      const active = btn.dataset.debugTab === this.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const winterPanel = root.querySelector('[data-debug-panel="winter"]') as HTMLElement | null;
    const scenarioPanel = root.querySelector('[data-debug-panel="scenarios"]') as HTMLElement | null;
    if (winterPanel) winterPanel.hidden = this.activeTab !== 'winter';
    if (scenarioPanel) scenarioPanel.hidden = this.activeTab !== 'scenarios';
    const modePill = root.querySelector('#debug-scenario-mode-pill') as HTMLElement | null;
    if (modePill) modePill.hidden = this.activeTab !== 'scenarios';
    const localPill = root.querySelector('#debug-local-pill') as HTMLElement | null;
    if (localPill) localPill.hidden = this.activeTab !== 'scenarios';
    this.winterLab.setActive(this.activeTab === 'winter');
  }

  getActiveTab(): 'winter' | 'scenarios' {
    return this.activeTab;
  }

  setActiveTab(tab: 'winter' | 'scenarios'): void {
    this.activeTab = tab;
  }

  render(): string {
    const scenario = this.getActiveScenario();
    const speedLabel = formatReplaySpeed(this.speed);
    const isWinter = this.activeTab === 'winter';

    return `
      <div class="debug-lab-page stack" id="debug-lab-root">
        <div class="debug-lab-topbar">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-sm" id="btn-debug-back">← Back</button>
            <h1 class="debug-lab-title">Debug Lab</h1>
            <div class="seg-control seg-control-compact debug-lab-tabs" role="tablist" aria-label="Debug Lab sections">
              <button type="button" role="tab" class="seg-btn${isWinter ? ' is-active' : ''}" id="tab-debug-winter" data-debug-tab="winter" aria-selected="${isWinter ? 'true' : 'false'}">Winter Theme Lab</button>
              <button type="button" role="tab" class="seg-btn${!isWinter ? ' is-active' : ''}" id="tab-debug-scenarios" data-debug-tab="scenarios" aria-selected="${!isWinter ? 'true' : 'false'}">Scenario Sandbox</button>
            </div>
            <span class="pill is-active" id="debug-local-pill"${isWinter ? ' hidden' : ''}>Local Synthetic</span>
            <span class="pill mono" id="debug-scenario-mode-pill"${isWinter ? ' hidden' : ''}>${scenario.mode === 'classic' ? 'Classic' : 'No-Guess'}</span>
          </div>
        </div>

        <div class="stack" data-debug-panel="winter" role="tabpanel" aria-labelledby="tab-debug-winter"${isWinter ? '' : ' hidden'}>
          ${this.winterLab.render()}
        </div>

        <div class="stack" data-debug-panel="scenarios" role="tabpanel" aria-labelledby="tab-debug-scenarios"${!isWinter ? '' : ' hidden'}>
          <section class="play-card debug-scenarios-card" aria-label="Test scenarios">
            <div class="debug-scenario-list" role="group" aria-label="Select debug scenario">
              ${DEBUG_SCENARIOS.map((s) => {
                const active = s.id === scenario.id;
                return `<button type="button" class="filter-chip debug-scenario-btn${active ? ' is-active' : ''}" data-debug-scenario="${s.id}" aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(s.title)}</button>`;
              }).join('')}
            </div>
            <p class="muted debug-scenario-summary" id="debug-scenario-summary">${escapeHtml(scenario.summary)}</p>
          </section>

          <section class="play-card debug-controls-card" aria-label="Sandbox controls">
            <div class="replay-controls${this.playing ? ' is-playing' : ''}">
              <button type="button" class="btn btn-primary btn-sm replay-play-btn${this.playing ? ' is-playing' : ''}" id="btn-debug-play">${renderReplayPlayButtonContent(this.playing)}</button>
              <button type="button" class="btn btn-sm" id="btn-debug-restart">Restart</button>
              <input type="range" id="debug-scrubber" min="0" max="${Math.max(1, Math.round(scenario.durationMs))}" value="${Math.round(this.offsetMs)}" aria-label="Scenario timeline" />
              <span class="mono" id="debug-time" style="font-size:12.5px">${formatTimeMs(this.offsetMs, 2)} / ${formatTimeMs(scenario.durationMs, 2)}</span>
              <div class="replay-speed-control" role="group" aria-label="Playback speed">
                <label class="replay-speed-label muted" for="debug-speed-slider">Speed</label>
                <input
                  type="range"
                  class="replay-speed-slider"
                  id="debug-speed-slider"
                  min="0"
                  max="${REPLAY_SPEED_STOPS.length - 1}"
                  step="1"
                  value="${replaySpeedToSliderIndex(this.speed)}"
                  aria-label="Playback speed"
                  aria-valuetext="${speedLabel}"
                />
                <span class="mono replay-speed-value" id="debug-speed-value">${speedLabel}</span>
              </div>
            </div>

            <div class="debug-toolbar-row">
              <div class="debug-audio-focus-wrap">
                <span class="settings-group-label" style="margin:0">Audio Focus</span>
                <div class="seg-control seg-control-3 debug-audio-focus-control" role="group" aria-label="Audio focus">
                  <button type="button" class="seg-btn${this.audioFocus === 'A' ? ' is-active' : ''}" data-debug-audio="A" aria-pressed="${this.audioFocus === 'A' ? 'true' : 'false'}">Player A</button>
                  <button type="button" class="seg-btn${this.audioFocus === 'both' ? ' is-active' : ''}" data-debug-audio="both" aria-pressed="${this.audioFocus === 'both' ? 'true' : 'false'}">Both</button>
                  <button type="button" class="seg-btn${this.audioFocus === 'B' ? ' is-active' : ''}" data-debug-audio="B" aria-pressed="${this.audioFocus === 'B' ? 'true' : 'false'}">Player B</button>
                </div>
              </div>
              <div class="debug-event-caption mono muted" id="debug-event-caption"></div>
            </div>
          </section>

          <div class="debug-pov-grid">
            ${this.renderPovPanel('A', scenario)}
            ${this.renderPovPanel('B', scenario)}
          </div>
        </div>
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    this.unbindKeydown();
    this.renderers.A?.destroy();
    this.renderers.B?.destroy();
    this.renderers = { A: null, B: null };
    this.lastTensionState = { A: null, B: null };
    this.lastRenderedPlaying = null;
    this.lastRenderedSpeed = null;
    this.lastRenderedTimeText = '';
    this.lastRenderedScrubberMax = '';
    this.lastRenderedScrubberVal = '';
    this.resetAlertAndEndgameState(false);

    root.querySelector('#btn-debug-back')?.addEventListener('click', () => {
      this.stopPlaybackRaf();
      this.onBack();
    });

    root.querySelectorAll<HTMLButtonElement>('[data-debug-tab]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.debugTab;
        if (next !== 'winter' && next !== 'scenarios') return;
        if (this.activeTab === next) return;
        this.activeTab = next;
        if (next !== 'scenarios') {
          this.stopPlaybackRaf();
          this.syncControls(root);
        } else {
          this.paintFrame(root, false);
        }
        this.syncTabUi(root);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-debug-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.debugScenario as DebugScenarioId | undefined;
        if (!id || id === this.scenarioId) return;
        this.selectScenario(root, id);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-debug-audio]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const focus = btn.dataset.debugAudio as DebugAudioFocus | undefined;
        if (focus !== 'A' && focus !== 'both' && focus !== 'B') return;
        this.audioFocus = focus;
        this.syncAudioFocusUi(root);
      });
    });

    const togglePlay = (triggerBtn: Element | null) => {
      const scenario = this.getActiveScenario();
      if (this.playing) {
        this.stopPlaybackRaf();
      } else {
        if (this.offsetMs >= scenario.finishAtMs) {
          this.offsetMs = 0;
          this.resetAlertAndEndgameState(true);
          this.paintFrame(root, false);
        }
        this.playing = true;
        this.startPlaybackLoop(root);
      }
      this.syncControls(root);
      triggerAnimClass(triggerBtn, 'copy-snap', this.isAnimationsEnabled());
    };

    root.querySelector('#btn-debug-play')?.addEventListener('click', (ev) => {
      togglePlay(ev.currentTarget as Element | null);
    });

    root.querySelector('#btn-debug-restart')?.addEventListener('click', () => {
      this.offsetMs = 0;
      this.resetAlertAndEndgameState(true);
      this.playing = true;
      this.paintFrame(root, false);
      this.startPlaybackLoop(root);
      this.syncControls(root);
    });

    root.querySelector('#debug-scrubber')?.addEventListener('input', (ev) => {
      const nextOffset = Number((ev.target as HTMLInputElement).value);
      this.offsetMs = nextOffset;
      this.resetAlertAndEndgameState(true);
      this.paintFrame(root, false);
    });

    root.querySelector('#debug-speed-slider')?.addEventListener('input', (ev) => {
      this.speed = sliderIndexToReplaySpeed(Number((ev.target as HTMLInputElement).value));
      this.syncControls(root);
    });

    if (typeof window !== 'undefined') {
      this.keydownHandler = (ev: KeyboardEvent) => {
        if (this.activeTab !== 'scenarios') return;
        if (ev.code !== 'Space' && ev.key !== ' ') return;
        if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        if (isTextEntryEventTarget(ev.target) || isImeComposingKeyEvent(ev)) return;
        if (this.isExternalModalOpen?.()) return;
        const target = ev.target as { closest?: (sel: string) => unknown } | null;
        if (target && typeof target.closest === 'function' && target.closest('.modal-backdrop')) {
          return;
        }
        ev.preventDefault();
        togglePlay(root.querySelector('#btn-debug-play'));
      };
      window.addEventListener('keydown', this.keydownHandler);
    }

    this.winterLab.bind(root);
    this.syncTabUi(root);
    this.syncAudioFocusUi(root);
    this.paintFrame(root, false);
  }
}
