import type { ClientSnapshot } from '@minesweeper/client-sdk';
import { SOUND_PRESET_OPTIONS, SOUND_PRESETS } from '../audio/presets';
import type { SoundEngine } from '../audio/soundEngine';
import type { GameplaySoundEvent, SoundPresetId, SoundRecipeKey } from '../audio/types';
import { formatSoloWinCurveSummary } from '../canvas/boardAnimations';
import { BoardRenderer, type BoardRenderData } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_DEBUG_MODE,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_SOLO_WIN_CURVE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  SOLO_WIN_CURVE_MAX_AGGRESSIVENESS,
  SOLO_WIN_CURVE_MAX_PEAK_PCT,
  SOLO_WIN_CURVE_MIN_AGGRESSIVENESS,
  SOLO_WIN_CURVE_MIN_PEAK_PCT,
  getDefaultBoardColors,
  normalizeHexColor,
  normalizeSoloWinCurve,
  type BoardColors,
  type NumberColorMode,
  type SoloWinCurveConfig,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml } from './format';

export type SettingsTab = 'board' | 'audio' | 'account';

const FEEDBACK_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

/**
 * Representative 4×4 board state for the live Settings preview:
 * Row 0: [R:1] [R:2] [ F ] [ F ]
 * Row 1: [R:1] [ F ] [R:3] [ H ]
 * Row 2: [R:1] [R:1] [R:1] [ H ]
 * Row 3: [R:0] [R:0] [ H ] [ H ]
 */
export const SETTINGS_PREVIEW_BOARD: BoardRenderData = {
  boardKey: 'settings-preview-4x4',
  width: 4,
  height: 4,
  cells: [
    'revealed', 'revealed', 'flagged', 'flagged',
    'revealed', 'flagged', 'revealed', 'hidden',
    'revealed', 'revealed', 'revealed', 'hidden',
    'revealed', 'revealed', 'hidden', 'hidden',
  ],
  values: new Int8Array([
    1, 2, -1, -1,
    1, -1, 3, -1,
    1, 1, 1, -1,
    0, 0, -1, -1,
  ]),
};

export interface SoundPreviewItem {
  readonly key: SoundRecipeKey;
  readonly label: string;
  readonly event: GameplaySoundEvent;
  readonly fatal?: boolean;
}

export const SOUND_PREVIEW_ITEMS: readonly SoundPreviewItem[] = [
  { key: 'reveal', label: 'Reveal', event: 'reveal' },
  { key: 'cascade', label: 'Cascade', event: 'cascade' },
  { key: 'flag', label: 'Flag', event: 'flag' },
  { key: 'unflag', label: 'Unflag', event: 'unflag' },
  { key: 'chord', label: 'Chord', event: 'chord' },
  { key: 'mineHitPenalty', label: 'Mine (Classic)', event: 'mineHit', fatal: false },
  { key: 'mineHitFatal', label: 'Mine (NG)', event: 'mineHit', fatal: true },
  { key: 'win', label: 'Win', event: 'win' },
];

export interface SettingsBackContext {
  readonly hasActiveMatch: boolean;
  readonly hasEndedMatch: boolean;
  readonly hasRoom: boolean;
  readonly viewingReplay: boolean;
  readonly viewingSolo: boolean;
  readonly viewingProfile: boolean;
}

export function getSettingsBackLabel(ctx: SettingsBackContext): string {
  if (ctx.hasActiveMatch) return '← Back to Match';
  if (ctx.hasEndedMatch) return '← Back to Summary';
  if (ctx.hasRoom) return '← Back to Room';
  if (ctx.viewingReplay) return '← Back to Replay';
  if (ctx.viewingSolo) return '← Back to Solo';
  if (ctx.viewingProfile) return '← Back to Profile';
  return '← Lobby';
}

export interface SettingsViewOptions {
  readonly sound: SoundEngine;
  readonly isAnimationsEnabled: () => boolean;
  readonly getLeftClickChord: () => boolean;
  readonly getUiTheme?: () => UiTheme;
  readonly getBoardColors?: () => BoardColors;
  readonly getNumberColorMode?: () => NumberColorMode;
  readonly isTouchHoverEnabled?: () => boolean;
  readonly isDebugModeEnabled?: () => boolean;
  readonly getSoloWinCurve?: () => SoloWinCurveConfig;
  readonly onChangeSoundPreset: (preset: SoundPresetId) => void;
  readonly onChangeSoundVolume: (volume: number, commit: boolean) => void;
  readonly onChangeUiTheme?: (theme: UiTheme) => void;
  readonly onChangeBoardColors?: (colors: BoardColors) => void;
  readonly onChangeNumberColorMode?: (mode: NumberColorMode) => void;
  readonly onToggleTouchHover?: () => void;
  readonly onToggleDebugMode?: () => void;
  readonly onChangeSoloWinCurve?: (curve: SoloWinCurveConfig) => void;
  readonly onResetSoloWinCurve?: () => void;
  readonly onToggleAnimations: () => void;
  readonly onToggleLeftClickChord: () => void;
  readonly onToggleProfileVisibility: () => void;
  readonly onBackToLobby: () => void;
  readonly getBackLabel?: () => string;
  readonly onLogout?: () => void;
  readonly onOpenFeedback?: () => void;
}

function renderSwitchButton(id: string, checked: boolean, label: string): string {
  return `<button
    type="button"
    role="switch"
    class="toggle-switch${checked ? ' is-checked' : ''}"
    id="${id}"
    aria-checked="${checked ? 'true' : 'false'}"
    aria-label="${escapeHtml(label)}"
  ><span class="toggle-switch-thumb" aria-hidden="true"></span></button>`;
}

export class SettingsViewController {
  private activeTab: SettingsTab = 'board';
  private visibilityBusy = false;
  private visibilityError = '';
  private previewRenderer: BoardRenderer | null = null;
  private previewCanvas: HTMLCanvasElement | null = null;

  constructor(private readonly opts: SettingsViewOptions) {}

  setActiveTab(tab: SettingsTab): void {
    this.activeTab = tab;
  }

  getActiveTab(): SettingsTab {
    return this.activeTab;
  }

  destroy(): void {
    this.previewRenderer?.destroy();
    this.previewRenderer = null;
    this.previewCanvas = null;
  }

  private getBoardColors(): BoardColors {
    return this.opts.getBoardColors?.() ?? DEFAULT_BOARD_COLORS;
  }

  private isAccountSynced(snap: ClientSnapshot): boolean {
    return Boolean(snap.user && !snap.user.isGuest);
  }

  private getScopeTag(synced: boolean): { text: string; cls: string } {
    return synced ? { text: 'Synced', cls: 'is-synced' } : { text: 'Device', cls: '' };
  }

  private paintPreview(root: HTMLElement): void {
    const canvas = root.querySelector('#settings-board-preview') as HTMLCanvasElement | null;
    if (!canvas || typeof canvas.getContext !== 'function') return;
    const uiTheme: UiTheme = this.opts.getUiTheme?.() ?? 'classic';
    const colors = this.getBoardColors();
    const numberColorMode: NumberColorMode =
      this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE;
    if (this.previewCanvas !== canvas || !this.previewRenderer) {
      this.previewRenderer?.destroy();
      this.previewCanvas = canvas;
      try {
        this.previewRenderer = new BoardRenderer(canvas, {
          interactive: false,
          maxWidthPx: 144,
          maxHeightPx: 144,
          callbacks: {
            isAnimationsEnabled: () => false,
            getUiTheme: () => this.opts.getUiTheme?.() ?? 'classic',
            getBoardColors: () => this.getBoardColors(),
            getNumberColorMode: () => this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
          },
        });
      } catch {
        this.previewRenderer = null;
        this.previewCanvas = null;
        return;
      }
    }
    this.previewRenderer.setUiTheme(uiTheme);
    this.previewRenderer.setBoardColors(colors);
    this.previewRenderer.setNumberColorMode(numberColorMode);
    this.previewRenderer.render(SETTINGS_PREVIEW_BOARD);
  }

  setVisibilityBusy(busy: boolean, error = ''): void {
    this.visibilityBusy = busy;
    this.visibilityError = error;
  }

  private getPresetDescription(preset: SoundPresetId): string {
    if (preset === 'off') {
      return 'All in-game gameplay sounds are muted.';
    }
    return SOUND_PRESETS[preset].description;
  }

  private isPreviewDisabled(preset: SoundPresetId, volume: number): boolean {
    return preset === 'off' || volume <= 0.001;
  }

  triggerPreview(key: SoundRecipeKey): boolean {
    const item = SOUND_PREVIEW_ITEMS.find((entry) => entry.key === key);
    if (!item) return false;
    if (this.isPreviewDisabled(this.opts.sound.getPreset(), this.opts.sound.getVolume())) {
      return false;
    }
    this.opts.sound.unlock();
    return this.opts.sound.play(item.event, {
      ...(item.fatal !== undefined ? { fatal: item.fatal } : {}),
      force: true,
    });
  }

  private renderVisibilityControl(snap: ClientSnapshot): string {
    if (snap.user && !snap.user.isGuest) {
      const isPublic = snap.user.isProfilePublic !== false;
      const errHtml = this.visibilityError
        ? `<div class="muted settings-inline-err">${escapeHtml(this.visibilityError)}</div>`
        : '';
      return `
        <div class="settings-toggle-action">
          <button
            type="button"
            class="btn btn-sm profile-vis-btn${isPublic ? '' : ' is-private'}"
            id="btn-settings-visibility"
            aria-pressed="${isPublic ? 'true' : 'false'}"
            ${this.visibilityBusy ? 'disabled' : ''}
          >${this.visibilityBusy ? 'Saving...' : isPublic ? 'Public' : 'Private'}</button>
          ${errHtml}
        </div>
      `;
    }
    return `<span class="muted settings-note">Registered account required</span>`;
  }

  private renderAccountSection(snap: ClientSnapshot): string {
    if (snap.user) {
      const acctType = snap.user.isGuest ? 'Guest session' : 'Registered account';
      return `
        <div class="settings-account-row">
          <div class="settings-toggle-meta">
            <div class="settings-toggle-title">${escapeHtml(snap.user.username)}</div>
            <div class="muted settings-toggle-desc">${acctType}</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm settings-logout-btn" id="btn-settings-logout">Logout</button>
        </div>
      `;
    }
    return `<div class="muted settings-toggle-desc">Not signed in — settings are saved locally on this device.</div>`;
  }

  private getThemeDescription(theme: UiTheme): string {
    return theme === 'clean'
      ? 'Seamless no-grid surface with rounded island contours and tactile animations.'
      : 'Classic mechanical tile grid with crisp bevel edges.';
  }

  private syncTabUi(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      const active = btn.dataset.settingsTab === this.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    root.querySelectorAll<HTMLElement>('[data-settings-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== this.activeTab;
    });
    if (this.activeTab === 'board') {
      this.paintPreview(root);
    }
  }

  render(snap: ClientSnapshot): string {
    const preset = this.opts.sound.getPreset();
    const volume = this.opts.sound.getVolume();
    const volPct = Math.round(volume * 100);
    const animOn = this.opts.isAnimationsEnabled();
    const chordOn = this.opts.getLeftClickChord();
    const uiTheme: UiTheme = this.opts.getUiTheme?.() ?? 'classic';
    const numberColorMode: NumberColorMode =
      this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE;
    const touchHoverOn = this.opts.isTouchHoverEnabled?.() ?? DEFAULT_TOUCH_HOVER_HIGHLIGHT;
    const debugModeOn = this.opts.isDebugModeEnabled?.() ?? DEFAULT_DEBUG_MODE;
    const soloWinCurve = normalizeSoloWinCurve(this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE);
    const isDefaultCurve =
      soloWinCurve.aggressiveness === DEFAULT_SOLO_WIN_CURVE.aggressiveness &&
      soloWinCurve.peakPositionPct === DEFAULT_SOLO_WIN_CURVE.peakPositionPct;
    const boardColors = this.getBoardColors();
    const defaultColors = getDefaultBoardColors(uiTheme);
    const effectiveUnrevealed = normalizeHexColor(boardColors.unrevealed) ?? defaultColors.unrevealed;
    const effectiveRevealed = normalizeHexColor(boardColors.revealed) ?? defaultColors.revealed;
    const hasCustomUnrevealed = normalizeHexColor(boardColors.unrevealed) !== null;
    const hasCustomRevealed = normalizeHexColor(boardColors.revealed) !== null;
    const previewDisabled = this.isPreviewDisabled(preset, volume);
    const synced = this.isAccountSynced(snap);
    const scope = this.getScopeTag(synced);
    const backLabel = this.opts.getBackLabel?.() ?? '← Lobby';
    const showBackBtn = backLabel !== '← Lobby';

    const presetButtons = SOUND_PRESET_OPTIONS.map(
      (opt) =>
        `<button type="button" class="filter-chip settings-preset-btn${preset === opt.id ? ' is-active' : ''}" data-settings-preset="${opt.id}" aria-pressed="${preset === opt.id ? 'true' : 'false'}">${escapeHtml(opt.label)}</button>`,
    ).join('');

    const previewButtons = SOUND_PREVIEW_ITEMS.map(
      (item) =>
        `<button type="button" class="btn btn-sm sound-preview-btn" data-preview="${item.key}" ${previewDisabled ? 'disabled' : ''}>${escapeHtml(item.label)}</button>`,
    ).join('');

    return `
      <div class="settings-page stack" id="settings-root">
        <div class="settings-header">
          <div class="settings-header-main">
            ${showBackBtn ? `<button type="button" class="btn btn-sm" id="btn-settings-back-lobby">${escapeHtml(backLabel)}</button>` : ''}
            <div>
              <h1 class="settings-title">Settings</h1>
              <div class="muted settings-subtitle">Board appearance, gameplay controls, audio, and account.</div>
            </div>
          </div>
        </div>

        <div class="settings-tabs-sticky">
          <div class="seg-control settings-tabs" role="tablist" aria-label="Settings sections">
            <button type="button" role="tab" class="seg-btn${this.activeTab === 'board' ? ' is-active' : ''}" id="tab-settings-board" data-settings-tab="board" aria-selected="${this.activeTab === 'board' ? 'true' : 'false'}">Board</button>
            <button type="button" role="tab" class="seg-btn${this.activeTab === 'audio' ? ' is-active' : ''}" id="tab-settings-audio" data-settings-tab="audio" aria-selected="${this.activeTab === 'audio' ? 'true' : 'false'}">Audio</button>
            <button type="button" role="tab" class="seg-btn${this.activeTab === 'account' ? ' is-active' : ''}" id="tab-settings-account" data-settings-tab="account" aria-selected="${this.activeTab === 'account' ? 'true' : 'false'}">Account</button>
          </div>
        </div>

        <section class="play-card settings-tab-panel" data-settings-panel="board" role="tabpanel" aria-labelledby="tab-settings-board"${this.activeTab === 'board' ? '' : ' hidden'}>
          <div class="play-card-head">
            <h2 class="play-card-title" id="settings-visual-heading">Board Style &amp; Colors</h2>
            <span class="settings-scope-tag">Device</span>
          </div>

          <div class="settings-group">
            <div class="settings-group-label">Board Style</div>
            <div class="seg-control" role="group" aria-label="Board style">
              <button
                type="button"
                class="seg-btn settings-theme-btn${uiTheme === 'classic' ? ' is-active' : ''}"
                id="btn-settings-theme-classic"
                data-settings-theme="classic"
                aria-pressed="${uiTheme === 'classic' ? 'true' : 'false'}"
              >Classic (Default)</button>
              <button
                type="button"
                class="seg-btn settings-theme-btn${uiTheme === 'clean' ? ' is-active' : ''}"
                id="btn-settings-theme-clean"
                data-settings-theme="clean"
                aria-pressed="${uiTheme === 'clean' ? 'true' : 'false'}"
              >Clean</button>
            </div>
            <p class="muted settings-helper" id="settings-theme-desc">${escapeHtml(this.getThemeDescription(uiTheme))}</p>
          </div>

          <div class="settings-group settings-divider-top">
            <div class="settings-group-label">Board Colors</div>
            <div class="settings-colors-layout">
              <div class="settings-preview-box">
                <canvas id="settings-board-preview" width="144" height="144" aria-label="Live 4x4 board preview"></canvas>
              </div>
              <div class="settings-color-controls">
                <div class="settings-color-row">
                  <div class="settings-color-meta">
                    <label class="settings-color-label" for="settings-color-unrevealed">Unrevealed Cell</label>
                    <span class="mono muted settings-color-hex" id="settings-color-unrevealed-hex">${escapeHtml(effectiveUnrevealed)}</span>
                  </div>
                  <div class="settings-color-actions">
                    <label class="settings-color-swatch" id="swatch-color-unrevealed" style="background-color:${escapeHtml(effectiveUnrevealed)}" title="Pick unrevealed cell color">
                      <input
                        type="color"
                        class="settings-color-input"
                        id="settings-color-unrevealed"
                        value="${escapeHtml(effectiveUnrevealed)}"
                        aria-label="Unrevealed cell color"
                      />
                    </label>
                    <button
                      type="button"
                      class="btn btn-sm"
                      id="btn-settings-reset-unrevealed"
                      ${hasCustomUnrevealed ? '' : 'disabled'}
                    >Reset</button>
                  </div>
                </div>
                <div class="settings-color-row">
                  <div class="settings-color-meta">
                    <label class="settings-color-label" for="settings-color-revealed">Revealed Cell</label>
                    <span class="mono muted settings-color-hex" id="settings-color-revealed-hex">${escapeHtml(effectiveRevealed)}</span>
                  </div>
                  <div class="settings-color-actions">
                    <label class="settings-color-swatch" id="swatch-color-revealed" style="background-color:${escapeHtml(effectiveRevealed)}" title="Pick revealed cell color">
                      <input
                        type="color"
                        class="settings-color-input"
                        id="settings-color-revealed"
                        value="${escapeHtml(effectiveRevealed)}"
                        aria-label="Revealed cell color"
                      />
                    </label>
                    <button
                      type="button"
                      class="btn btn-sm"
                      id="btn-settings-reset-revealed"
                      ${hasCustomRevealed ? '' : 'disabled'}
                    >Reset</button>
                  </div>
                </div>
              </div>
            </div>
            <p class="muted settings-helper">Number contrast adjusts automatically for light or dark revealed cells.</p>
          </div>

          <div class="settings-group settings-divider-top">
            <div class="settings-group-label">Number Colors</div>
            <div class="seg-control" role="group" aria-label="Number colors">
              <button
                type="button"
                class="seg-btn settings-number-color-btn${numberColorMode === 'colored' ? ' is-active' : ''}"
                id="btn-settings-number-colored"
                data-settings-number-color="colored"
                aria-pressed="${numberColorMode === 'colored' ? 'true' : 'false'}"
              >Colored</button>
              <button
                type="button"
                class="seg-btn settings-number-color-btn${numberColorMode === 'monochrome' ? ' is-active' : ''}"
                id="btn-settings-number-monochrome"
                data-settings-number-color="monochrome"
                aria-pressed="${numberColorMode === 'monochrome' ? 'true' : 'false'}"
              >Monochrome</button>
            </div>
          </div>

          <div class="settings-toggle-list settings-divider-top">
            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">Cosmetic Animations <span class="settings-inline-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-anim-scope">${scope.text}</span></div>
                <div class="muted settings-toggle-desc">Board reveal pops, flag snaps, shake, and UI transitions.</div>
              </div>
              ${renderSwitchButton('btn-settings-anim', animOn, 'Cosmetic Animations')}
            </div>

            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">L-Click Chord <span class="settings-inline-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-chord-scope">${scope.text}</span></div>
                <div class="muted settings-toggle-desc">Tap or left-click a satisfied revealed number to chord neighbors.</div>
              </div>
              ${renderSwitchButton('btn-settings-chord', chordOn, 'L-Click Chord')}
            </div>

            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">Touch Hover Highlight <span class="settings-inline-tag">Mobile</span></div>
                <div class="muted settings-toggle-desc">Highlight pressed cells and chord neighbors on touch screens (cancels while panning).</div>
              </div>
              ${renderSwitchButton('btn-settings-touch-hover', touchHoverOn, 'Touch Hover Highlight')}
            </div>

            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">Debug Mode <span class="settings-inline-tag">Device</span></div>
                <div class="muted settings-toggle-desc">Show developer tuning controls for Solo animations.</div>
              </div>
              ${renderSwitchButton('btn-settings-debug-mode', debugModeOn, 'Debug Mode')}
            </div>
          </div>

          <div class="settings-debug-panel" id="settings-debug-panel"${debugModeOn ? '' : ' hidden'}>
            <div class="settings-debug-head">
              <div class="settings-toggle-title">Solo Win Auto-Flag Curve <span class="settings-inline-tag">Debug</span></div>
              <button
                type="button"
                class="btn btn-sm settings-color-reset"
                id="btn-settings-reset-solo-win-curve"
                ${isDefaultCurve ? 'disabled' : ''}
              >Reset to Defaults</button>
            </div>
            <div class="settings-debug-slider-row">
              <div class="settings-debug-slider-head">
                <label class="settings-group-label" for="settings-debug-win-aggressiveness">Aggressiveness</label>
                <span class="mono settings-debug-val" id="settings-debug-win-aggressiveness-val">${soloWinCurve.aggressiveness.toFixed(1)}</span>
              </div>
              <input
                class="settings-volume-slider"
                id="settings-debug-win-aggressiveness"
                type="range"
                min="${SOLO_WIN_CURVE_MIN_AGGRESSIVENESS}"
                max="${SOLO_WIN_CURVE_MAX_AGGRESSIVENESS}"
                step="0.1"
                value="${soloWinCurve.aggressiveness.toFixed(1)}"
                aria-label="Solo win auto-flag curve aggressiveness"
              />
            </div>
            <div class="settings-debug-slider-row">
              <div class="settings-debug-slider-head">
                <label class="settings-group-label" for="settings-debug-win-peak">Peak Position</label>
                <span class="mono settings-debug-val" id="settings-debug-win-peak-val">${soloWinCurve.peakPositionPct}%</span>
              </div>
              <input
                class="settings-volume-slider"
                id="settings-debug-win-peak"
                type="range"
                min="${SOLO_WIN_CURVE_MIN_PEAK_PCT}"
                max="${SOLO_WIN_CURVE_MAX_PEAK_PCT}"
                step="1"
                value="${soloWinCurve.peakPositionPct}"
                aria-label="Solo win auto-flag curve peak position"
              />
            </div>
            <div class="mono muted settings-debug-summary" id="settings-debug-win-curve-summary">${escapeHtml(formatSoloWinCurveSummary(soloWinCurve))}</div>
          </div>
        </section>

        <section class="play-card settings-tab-panel" data-settings-panel="audio" role="tabpanel" aria-labelledby="tab-settings-audio"${this.activeTab === 'audio' ? '' : ' hidden'}>
          <div class="play-card-head">
            <h2 class="play-card-title" id="settings-audio-heading">Audio</h2>
            <span class="settings-scope-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-audio-scope">${scope.text}</span>
          </div>

          <div class="settings-group">
            <div class="settings-group-label">Sound Preset</div>
            <div class="settings-preset-row" role="group" aria-label="Sound preset">
              ${presetButtons}
            </div>
            <p class="muted settings-helper" id="settings-preset-desc">${escapeHtml(this.getPresetDescription(preset))}</p>
          </div>

          <div class="settings-group settings-divider-top">
            <div class="settings-group-label">Volume</div>
            <div class="settings-volume-row">
              <input
                class="settings-volume-slider"
                id="settings-sound-volume"
                type="range"
                min="0"
                max="100"
                step="5"
                value="${volPct}"
                aria-label="Sound volume"
                ${preset === 'off' ? 'disabled' : ''}
              />
              <span class="mono settings-volume-val" id="settings-volume-val">${volPct}%</span>
            </div>
          </div>

          <div class="settings-group settings-divider-top">
            <div class="settings-group-label">Sound Preview</div>
            <div class="sound-preview-grid" role="group" aria-label="Sound preview triggers">
              ${previewButtons}
            </div>
            <p class="muted settings-helper" id="settings-preview-hint">${previewDisabled ? 'Select an active preset and volume above 0% to audition sounds.' : 'Click any event to preview it at the current volume.'}</p>
          </div>
        </section>

        <section class="play-card settings-tab-panel" data-settings-panel="account" role="tabpanel" aria-labelledby="tab-settings-account"${this.activeTab === 'account' ? '' : ' hidden'}>
          <div class="play-card-head">
            <h2 class="play-card-title"><span id="settings-account-heading">Account</span></h2>
            <span class="settings-scope-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-account-scope">${scope.text}</span>
          </div>

          <div id="settings-account-slot" class="settings-group">
            ${this.renderAccountSection(snap)}
          </div>

          <div class="settings-toggle-list settings-divider-top">
            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">Profile Visibility</div>
                <div class="muted settings-toggle-desc">Control whether other players can view your profile stats and history.</div>
              </div>
              <div id="settings-visibility-slot">
                ${this.renderVisibilityControl(snap)}
              </div>
            </div>

            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">Feedback</div>
                <div class="muted settings-toggle-desc">Spot a bug or have an idea? Send a quick note.</div>
              </div>
              <button type="button" class="btn btn-sm settings-feedback-btn" id="btn-settings-feedback">${FEEDBACK_ICON_SVG}<span>Send Feedback</span></button>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  patch(root: HTMLElement, snap: ClientSnapshot): void {
    const preset = this.opts.sound.getPreset();
    const volume = this.opts.sound.getVolume();
    const volPct = Math.round(volume * 100);
    const animOn = this.opts.isAnimationsEnabled();
    const chordOn = this.opts.getLeftClickChord();
    const uiTheme: UiTheme = this.opts.getUiTheme?.() ?? 'classic';
    const numberColorMode: NumberColorMode =
      this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE;
    const touchHoverOn = this.opts.isTouchHoverEnabled?.() ?? DEFAULT_TOUCH_HOVER_HIGHLIGHT;
    const debugModeOn = this.opts.isDebugModeEnabled?.() ?? DEFAULT_DEBUG_MODE;
    const soloWinCurve = normalizeSoloWinCurve(this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE);
    const isDefaultCurve =
      soloWinCurve.aggressiveness === DEFAULT_SOLO_WIN_CURVE.aggressiveness &&
      soloWinCurve.peakPositionPct === DEFAULT_SOLO_WIN_CURVE.peakPositionPct;
    const boardColors = this.getBoardColors();
    const defaultColors = getDefaultBoardColors(uiTheme);
    const customUnrevealed = normalizeHexColor(boardColors.unrevealed);
    const customRevealed = normalizeHexColor(boardColors.revealed);
    const effectiveUnrevealed = customUnrevealed ?? defaultColors.unrevealed;
    const effectiveRevealed = customRevealed ?? defaultColors.revealed;
    const previewDisabled = this.isPreviewDisabled(preset, volume);
    const synced = this.isAccountSynced(snap);
    const scope = this.getScopeTag(synced);

    const backBtn = root.querySelector('#btn-settings-back-lobby');
    if (backBtn) backBtn.textContent = this.opts.getBackLabel?.() ?? '← Lobby';

    for (const sel of [
      '#settings-audio-scope',
      '#settings-account-scope',
      '#settings-anim-scope',
      '#settings-chord-scope',
    ]) {
      const el = root.querySelector(sel);
      if (el) {
        el.textContent = scope.text;
        el.classList.toggle('is-synced', synced);
      }
    }

    root.querySelectorAll<HTMLButtonElement>('[data-settings-preset]').forEach((btn) => {
      const active = btn.dataset.settingsPreset === preset;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const descEl = root.querySelector('#settings-preset-desc');
    if (descEl) descEl.textContent = this.getPresetDescription(preset);

    root.querySelectorAll<HTMLButtonElement>('[data-settings-theme]').forEach((btn) => {
      const active = btn.dataset.settingsTheme === uiTheme;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const themeDescEl = root.querySelector('#settings-theme-desc');
    if (themeDescEl) themeDescEl.textContent = this.getThemeDescription(uiTheme);

    root.querySelectorAll<HTMLButtonElement>('[data-settings-number-color]').forEach((btn) => {
      const active = btn.dataset.settingsNumberColor === numberColorMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const unrevInput = root.querySelector('#settings-color-unrevealed') as HTMLInputElement | null;
    if (unrevInput && (customUnrevealed === null || typeof document === 'undefined' || document.activeElement !== unrevInput)) {
      unrevInput.value = effectiveUnrevealed;
    }
    const unrevSwatch = root.querySelector('#swatch-color-unrevealed') as HTMLElement | null;
    if (unrevSwatch) unrevSwatch.style.backgroundColor = effectiveUnrevealed;
    const unrevHex = root.querySelector('#settings-color-unrevealed-hex');
    if (unrevHex) unrevHex.textContent = effectiveUnrevealed;
    const unrevReset = root.querySelector('#btn-settings-reset-unrevealed') as HTMLButtonElement | null;
    if (unrevReset) unrevReset.disabled = customUnrevealed === null;

    const revInput = root.querySelector('#settings-color-revealed') as HTMLInputElement | null;
    if (revInput && (customRevealed === null || typeof document === 'undefined' || document.activeElement !== revInput)) {
      revInput.value = effectiveRevealed;
    }
    const revSwatch = root.querySelector('#swatch-color-revealed') as HTMLElement | null;
    if (revSwatch) revSwatch.style.backgroundColor = effectiveRevealed;
    const revHex = root.querySelector('#settings-color-revealed-hex');
    if (revHex) revHex.textContent = effectiveRevealed;
    const revReset = root.querySelector('#btn-settings-reset-revealed') as HTMLButtonElement | null;
    if (revReset) revReset.disabled = customRevealed === null;

    this.paintPreview(root);

    const slider = root.querySelector('#settings-sound-volume') as HTMLInputElement | null;
    if (slider) {
      slider.disabled = preset === 'off';
      if (typeof document === 'undefined' || document.activeElement !== slider) {
        slider.value = String(volPct);
      }
    }
    const volVal = root.querySelector('#settings-volume-val');
    if (volVal) volVal.textContent = `${volPct}%`;

    root.querySelectorAll<HTMLButtonElement>('.sound-preview-btn').forEach((btn) => {
      btn.disabled = previewDisabled;
    });
    const previewHint = root.querySelector('#settings-preview-hint');
    if (previewHint) {
      previewHint.textContent = previewDisabled
        ? 'Select an active preset and volume above 0% to audition sounds.'
        : 'Click any event to preview it at the current volume.';
    }

    const patchSwitch = (sel: string, checked: boolean) => {
      const btn = root.querySelector(sel);
      if (!btn) return;
      btn.classList.toggle('is-checked', checked);
      btn.setAttribute('aria-checked', checked ? 'true' : 'false');
    };
    patchSwitch('#btn-settings-anim', animOn);
    patchSwitch('#btn-settings-chord', chordOn);
    patchSwitch('#btn-settings-touch-hover', touchHoverOn);
    patchSwitch('#btn-settings-debug-mode', debugModeOn);

    const debugPanel = root.querySelector('#settings-debug-panel') as HTMLElement | null;
    if (debugPanel) debugPanel.hidden = !debugModeOn;
    const aggSlider = root.querySelector('#settings-debug-win-aggressiveness') as HTMLInputElement | null;
    if (aggSlider && (typeof document === 'undefined' || document.activeElement !== aggSlider)) {
      aggSlider.value = soloWinCurve.aggressiveness.toFixed(1);
    }
    const aggVal = root.querySelector('#settings-debug-win-aggressiveness-val');
    if (aggVal) aggVal.textContent = soloWinCurve.aggressiveness.toFixed(1);
    const peakSlider = root.querySelector('#settings-debug-win-peak') as HTMLInputElement | null;
    if (peakSlider && (typeof document === 'undefined' || document.activeElement !== peakSlider)) {
      peakSlider.value = String(soloWinCurve.peakPositionPct);
    }
    const peakVal = root.querySelector('#settings-debug-win-peak-val');
    if (peakVal) peakVal.textContent = `${soloWinCurve.peakPositionPct}%`;
    const curveSummary = root.querySelector('#settings-debug-win-curve-summary');
    if (curveSummary) curveSummary.textContent = formatSoloWinCurveSummary(soloWinCurve);
    const resetCurveBtn = root.querySelector('#btn-settings-reset-solo-win-curve') as HTMLButtonElement | null;
    if (resetCurveBtn) resetCurveBtn.disabled = isDefaultCurve;

    const visSlot = root.querySelector('#settings-visibility-slot');
    if (visSlot) {
      visSlot.innerHTML = this.renderVisibilityControl(snap);
      visSlot.querySelector('#btn-settings-visibility')?.addEventListener('click', () => {
        this.opts.onToggleProfileVisibility();
      });
    }

    const acctSlot = root.querySelector('#settings-account-slot');
    if (acctSlot) {
      acctSlot.innerHTML = this.renderAccountSection(snap);
      acctSlot.querySelector('#btn-settings-logout')?.addEventListener('click', () => {
        this.opts.onLogout?.();
      });
    }
  }

  bind(root: HTMLElement): void {
    root.querySelector('#btn-settings-back-lobby')?.addEventListener('click', () => {
      this.opts.onBackToLobby();
    });

    root.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsTab as SettingsTab | undefined;
        if (next !== 'board' && next !== 'audio' && next !== 'account') return;
        if (this.activeTab === next) return;
        this.activeTab = next;
        this.syncTabUi(root);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-settings-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsPreset as SoundPresetId | undefined;
        if (!next) return;
        this.opts.onChangeSoundPreset(next);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-settings-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsTheme as UiTheme | undefined;
        if (next !== 'classic' && next !== 'clean') return;
        this.opts.onChangeUiTheme?.(next);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-settings-number-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsNumberColor as NumberColorMode | undefined;
        if (next !== 'colored' && next !== 'monochrome') return;
        this.opts.onChangeNumberColorMode?.(next);
      });
    });

    const emitColorChange = (target: 'unrevealed' | 'revealed', value: string | null) => {
      const current = this.getBoardColors();
      const normalized = value === null ? null : normalizeHexColor(value);
      this.opts.onChangeBoardColors?.({
        unrevealed: target === 'unrevealed' ? normalized : normalizeHexColor(current.unrevealed),
        revealed: target === 'revealed' ? normalized : normalizeHexColor(current.revealed),
      });
    };

    const unrevInput = root.querySelector('#settings-color-unrevealed') as HTMLInputElement | null;
    const onUnrevInput = () => {
      if (!unrevInput) return;
      emitColorChange('unrevealed', unrevInput.value);
    };
    unrevInput?.addEventListener('input', onUnrevInput);
    unrevInput?.addEventListener('change', onUnrevInput);

    const revInput = root.querySelector('#settings-color-revealed') as HTMLInputElement | null;
    const onRevInput = () => {
      if (!revInput) return;
      emitColorChange('revealed', revInput.value);
    };
    revInput?.addEventListener('input', onRevInput);
    revInput?.addEventListener('change', onRevInput);

    root.querySelector('#btn-settings-reset-unrevealed')?.addEventListener('click', () => {
      emitColorChange('unrevealed', null);
    });
    root.querySelector('#btn-settings-reset-revealed')?.addEventListener('click', () => {
      emitColorChange('revealed', null);
    });

    if (this.activeTab === 'board') {
      this.paintPreview(root);
    }

    const slider = root.querySelector('#settings-sound-volume') as HTMLInputElement | null;
    slider?.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, Number(slider.value) || 0));
      const vol = pct / 100;
      const volVal = root.querySelector('#settings-volume-val');
      if (volVal) volVal.textContent = `${pct}%`;
      this.opts.onChangeSoundVolume(vol, false);
    });
    slider?.addEventListener('change', () => {
      const pct = Math.max(0, Math.min(100, Number(slider.value) || 0));
      this.opts.onChangeSoundVolume(pct / 100, true);
    });

    root.querySelectorAll<HTMLButtonElement>('.sound-preview-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.preview as SoundRecipeKey | undefined;
        if (!key) return;
        const played = this.triggerPreview(key);
        if (played) {
          triggerAnimClass(btn, 'copy-snap', this.opts.isAnimationsEnabled());
        }
      });
    });

    root.querySelector('#btn-settings-anim')?.addEventListener('click', () => {
      this.opts.onToggleAnimations();
    });

    root.querySelector('#btn-settings-chord')?.addEventListener('click', () => {
      this.opts.onToggleLeftClickChord();
    });

    root.querySelector('#btn-settings-touch-hover')?.addEventListener('click', () => {
      this.opts.onToggleTouchHover?.();
    });

    root.querySelector('#btn-settings-debug-mode')?.addEventListener('click', () => {
      this.opts.onToggleDebugMode?.();
    });

    const emitCurveChange = () => {
      const aggSlider = root.querySelector('#settings-debug-win-aggressiveness') as HTMLInputElement | null;
      const peakSlider = root.querySelector('#settings-debug-win-peak') as HTMLInputElement | null;
      const current = normalizeSoloWinCurve(this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE);
      const next = normalizeSoloWinCurve({
        aggressiveness: aggSlider ? Number(aggSlider.value) : current.aggressiveness,
        peakPositionPct: peakSlider ? Number(peakSlider.value) : current.peakPositionPct,
      });
      const aggVal = root.querySelector('#settings-debug-win-aggressiveness-val');
      if (aggVal) aggVal.textContent = next.aggressiveness.toFixed(1);
      const peakVal = root.querySelector('#settings-debug-win-peak-val');
      if (peakVal) peakVal.textContent = `${next.peakPositionPct}%`;
      const summaryEl = root.querySelector('#settings-debug-win-curve-summary');
      if (summaryEl) summaryEl.textContent = formatSoloWinCurveSummary(next);
      const resetBtn = root.querySelector('#btn-settings-reset-solo-win-curve') as HTMLButtonElement | null;
      if (resetBtn) {
        resetBtn.disabled =
          next.aggressiveness === DEFAULT_SOLO_WIN_CURVE.aggressiveness &&
          next.peakPositionPct === DEFAULT_SOLO_WIN_CURVE.peakPositionPct;
      }
      this.opts.onChangeSoloWinCurve?.(next);
    };
    const aggSlider = root.querySelector('#settings-debug-win-aggressiveness');
    aggSlider?.addEventListener('input', emitCurveChange);
    aggSlider?.addEventListener('change', emitCurveChange);
    const peakSlider = root.querySelector('#settings-debug-win-peak');
    peakSlider?.addEventListener('input', emitCurveChange);
    peakSlider?.addEventListener('change', emitCurveChange);

    root.querySelector('#btn-settings-reset-solo-win-curve')?.addEventListener('click', () => {
      this.opts.onResetSoloWinCurve?.();
    });

    root.querySelector('#btn-settings-visibility')?.addEventListener('click', () => {
      this.opts.onToggleProfileVisibility();
    });

    root.querySelector('#btn-settings-logout')?.addEventListener('click', () => {
      this.opts.onLogout?.();
    });

    root.querySelector('#btn-settings-feedback')?.addEventListener('click', () => {
      this.opts.onOpenFeedback?.();
    });
  }
}
