import type { ClientSnapshot } from '@minesweeper/client-sdk';
import { SOUND_PRESET_OPTIONS, SOUND_PRESETS } from '../audio/presets';
import type { SoundEngine } from '../audio/soundEngine';
import type { GameplaySoundEvent, SoundPresetId, SoundRecipeKey } from '../audio/types';
import { BoardRenderer, type BoardRenderData } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  getDefaultBoardColors,
  normalizeHexColor,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml } from './format';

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
  { key: 'mineHitPenalty', label: 'Mine Hit (Classic)', event: 'mineHit', fatal: false },
  { key: 'mineHitFatal', label: 'Mine Hit (NG)', event: 'mineHit', fatal: true },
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
  readonly onChangeSoundPreset: (preset: SoundPresetId) => void;
  readonly onChangeSoundVolume: (volume: number, commit: boolean) => void;
  readonly onChangeUiTheme?: (theme: UiTheme) => void;
  readonly onChangeBoardColors?: (colors: BoardColors) => void;
  readonly onChangeNumberColorMode?: (mode: NumberColorMode) => void;
  readonly onToggleTouchHover?: () => void;
  readonly onToggleAnimations: () => void;
  readonly onToggleLeftClickChord: () => void;
  readonly onToggleProfileVisibility: () => void;
  readonly onBackToLobby: () => void;
  readonly getBackLabel?: () => string;
  readonly onLogout?: () => void;
  readonly onOpenFeedback?: () => void;
}

export class SettingsViewController {
  private visibilityBusy = false;
  private visibilityError = '';
  private previewRenderer: BoardRenderer | null = null;
  private previewCanvas: HTMLCanvasElement | null = null;

  constructor(private readonly opts: SettingsViewOptions) {}

  destroy(): void {
    this.previewRenderer?.destroy();
    this.previewRenderer = null;
    this.previewCanvas = null;
  }

  private getBoardColors(): BoardColors {
    return this.opts.getBoardColors?.() ?? DEFAULT_BOARD_COLORS;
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

  private getSyncBadge(snap: ClientSnapshot): { text: string; cls: string } {
    if (snap.user && !snap.user.isGuest) {
      return { text: 'Synced to account', cls: 'is-synced' };
    }
    if (snap.user && snap.user.isGuest) {
      return { text: 'Local only (Guest)', cls: '' };
    }
    return { text: 'Local device', cls: '' };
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
    return `<span class="muted mono settings-note">Registered account required</span>`;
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
          <button type="button" class="btn btn-danger btn-sm" id="btn-settings-logout">Logout</button>
        </div>
      `;
    }
    return `<div class="muted settings-toggle-desc">Not signed in — settings are saved locally on this device.</div>`;
  }

  private getThemeDescription(theme: UiTheme): string {
    return theme === 'clean'
      ? 'Seamless no-grid surface with rounded island contours and smooth tactile animations. Saved locally on this device.'
      : 'Classic mechanical tile grid and subtle micro-animations. Saved locally on this device.';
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
    const boardColors = this.getBoardColors();
    const defaultColors = getDefaultBoardColors(uiTheme);
    const effectiveUnrevealed = normalizeHexColor(boardColors.unrevealed) ?? defaultColors.unrevealed;
    const effectiveRevealed = normalizeHexColor(boardColors.revealed) ?? defaultColors.revealed;
    const hasCustomUnrevealed = normalizeHexColor(boardColors.unrevealed) !== null;
    const hasCustomRevealed = normalizeHexColor(boardColors.revealed) !== null;
    const previewDisabled = this.isPreviewDisabled(preset, volume);
    const badge = this.getSyncBadge(snap);

    const presetButtons = SOUND_PRESET_OPTIONS.map(
      (opt) =>
        `<button type="button" class="filter-chip settings-preset-btn${preset === opt.id ? ' is-active' : ''}" data-settings-preset="${opt.id}" aria-pressed="${preset === opt.id ? 'true' : 'false'}">${escapeHtml(opt.label)}</button>`,
    ).join('');

    const previewButtons = SOUND_PREVIEW_ITEMS.map(
      (item) =>
        `<button type="button" class="btn btn-sm sound-preview-btn" data-preview="${item.key}" ${previewDisabled ? 'disabled' : ''}>${escapeHtml(item.label)}</button>`,
    ).join('');

    return `
      <div class="stack" id="settings-root">
        <div class="card profile-header">
          <div class="row" style="gap:10px">
            <button type="button" class="btn btn-sm" id="btn-settings-back-lobby">${escapeHtml(this.opts.getBackLabel?.() ?? '← Lobby')}</button>
            <div>
              <div class="row" style="gap:8px">
                <h1 class="profile-username">Settings</h1>
                <span class="pill mono settings-sync-badge${badge.cls ? ` ${badge.cls}` : ''}" id="settings-sync-badge">${escapeHtml(badge.text)}</span>
              </div>
              <div class="muted" style="font-size:12px;margin-top:2px">In-game audio, board controls, and visual preferences.</div>
            </div>
          </div>
        </div>

        <div class="settings-grid">
          <section class="card stack" aria-labelledby="settings-audio-heading">
            <h2 class="card-title"><span id="settings-audio-heading">Audio</span><span class="mono muted" style="font-size:11px">Gameplay Events Only</span></h2>

            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Sound Preset</div>
              <div class="settings-preset-row" role="group" aria-label="Sound preset">
                ${presetButtons}
              </div>
              <p class="muted settings-preset-desc" id="settings-preset-desc">${escapeHtml(this.getPresetDescription(preset))}</p>
            </div>

            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Volume</div>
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

            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Sound Preview</div>
              <div class="sound-preview-grid" role="group" aria-label="Sound preview triggers">
                ${previewButtons}
              </div>
              <p class="muted settings-preview-hint" id="settings-preview-hint">${previewDisabled ? 'Select an active preset and volume above 0% to audition sounds.' : 'Click any event to preview it at the current volume.'}</p>
            </div>
          </section>

          <section class="card stack" aria-labelledby="settings-visual-heading">
            <h2 class="card-title"><span id="settings-visual-heading">Visual &amp; Gameplay</span></h2>

            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Appearance · Board Style</div>
              <div class="settings-preset-row" role="group" aria-label="Board style">
                <button
                  type="button"
                  class="filter-chip settings-theme-btn${uiTheme === 'classic' ? ' is-active' : ''}"
                  id="btn-settings-theme-classic"
                  data-settings-theme="classic"
                  aria-pressed="${uiTheme === 'classic' ? 'true' : 'false'}"
                >Classic (Default)</button>
                <button
                  type="button"
                  class="filter-chip settings-theme-btn${uiTheme === 'clean' ? ' is-active' : ''}"
                  id="btn-settings-theme-clean"
                  data-settings-theme="clean"
                  aria-pressed="${uiTheme === 'clean' ? 'true' : 'false'}"
                >Clean</button>
              </div>
              <p class="muted settings-preset-desc" id="settings-theme-desc">${escapeHtml(this.getThemeDescription(uiTheme))}</p>
            </div>

            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Board Colors</div>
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
                      <input
                        type="color"
                        class="settings-color-input"
                        id="settings-color-unrevealed"
                        value="${escapeHtml(effectiveUnrevealed)}"
                        aria-label="Unrevealed cell color"
                      />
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
                      <input
                        type="color"
                        class="settings-color-input"
                        id="settings-color-revealed"
                        value="${escapeHtml(effectiveRevealed)}"
                        aria-label="Revealed cell color"
                      />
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
              <p class="muted settings-preset-desc">Number contrast adjusts automatically for light or dark revealed cells. Saved locally on this device.</p>
            </div>

            <div class="profile-filter-group">
              <div class="profile-filter-label mono">Number Colors</div>
              <div class="settings-preset-row" role="group" aria-label="Number colors">
                <button
                  type="button"
                  class="filter-chip settings-number-color-btn${numberColorMode === 'colored' ? ' is-active' : ''}"
                  id="btn-settings-number-colored"
                  data-settings-number-color="colored"
                  aria-pressed="${numberColorMode === 'colored' ? 'true' : 'false'}"
                >Colored</button>
                <button
                  type="button"
                  class="filter-chip settings-number-color-btn${numberColorMode === 'monochrome' ? ' is-active' : ''}"
                  id="btn-settings-number-monochrome"
                  data-settings-number-color="monochrome"
                  aria-pressed="${numberColorMode === 'monochrome' ? 'true' : 'false'}"
                >Monochrome</button>
              </div>
              <p class="muted settings-preset-desc">Color each digit by value or render all numbers in a single high-contrast color.</p>
            </div>

            <div class="settings-toggle-list">
              <div class="settings-toggle-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">Cosmetic Animations</div>
                  <div class="muted settings-toggle-desc">Board reveal pops, flag snaps, shake, and crisp UI transitions.</div>
                </div>
                <button
                  type="button"
                  class="btn btn-sm settings-toggle-btn mono${animOn ? ' is-active' : ''}"
                  id="btn-settings-anim"
                  aria-pressed="${animOn ? 'true' : 'false'}"
                >${animOn ? 'ON' : 'OFF'}</button>
              </div>

              <div class="settings-toggle-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">L-Click Chord</div>
                  <div class="muted settings-toggle-desc">Tap or left-click a satisfied revealed number to chord neighbors.</div>
                </div>
                <button
                  type="button"
                  class="btn btn-sm settings-toggle-btn mono${chordOn ? ' is-active' : ''}"
                  id="btn-settings-chord"
                  aria-pressed="${chordOn ? 'true' : 'false'}"
                >${chordOn ? 'ON' : 'OFF'}</button>
              </div>

              <div class="settings-toggle-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">Touch Hover Highlight <span class="mono muted" style="font-size:10.5px;margin-left:4px">Mobile</span></div>
                  <div class="muted settings-toggle-desc">Highlight pressed cells and chord neighbors on touch screens (automatically cancelled while panning).</div>
                </div>
                <button
                  type="button"
                  class="btn btn-sm settings-toggle-btn mono${touchHoverOn ? ' is-active' : ''}"
                  id="btn-settings-touch-hover"
                  aria-pressed="${touchHoverOn ? 'true' : 'false'}"
                >${touchHoverOn ? 'ON' : 'OFF'}</button>
              </div>

              <div class="settings-toggle-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">Profile Visibility</div>
                  <div class="muted settings-toggle-desc">Control whether other players can view your profile stats and history.</div>
                </div>
                <div id="settings-visibility-slot">
                  ${this.renderVisibilityControl(snap)}
                </div>
              </div>
            </div>
          </section>
        </div>

        <section class="card stack settings-account-card" aria-labelledby="settings-account-heading">
          <h2 class="card-title"><span id="settings-account-heading">Account</span></h2>
          <div id="settings-account-slot">
            ${this.renderAccountSection(snap)}
          </div>
          <div class="settings-feedback-row">
            <div class="settings-toggle-meta">
              <div class="settings-toggle-title">Feedback</div>
              <div class="muted settings-toggle-desc">Spot a bug or have an idea? Send a quick note.</div>
            </div>
            <button type="button" class="btn btn-sm" id="btn-settings-feedback">Send Feedback</button>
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
    const boardColors = this.getBoardColors();
    const defaultColors = getDefaultBoardColors(uiTheme);
    const customUnrevealed = normalizeHexColor(boardColors.unrevealed);
    const customRevealed = normalizeHexColor(boardColors.revealed);
    const effectiveUnrevealed = customUnrevealed ?? defaultColors.unrevealed;
    const effectiveRevealed = customRevealed ?? defaultColors.revealed;
    const previewDisabled = this.isPreviewDisabled(preset, volume);
    const badge = this.getSyncBadge(snap);

    const backBtn = root.querySelector('#btn-settings-back-lobby');
    if (backBtn) backBtn.textContent = this.opts.getBackLabel?.() ?? '← Lobby';

    const badgeEl = root.querySelector('#settings-sync-badge');
    if (badgeEl) {
      badgeEl.textContent = badge.text;
      badgeEl.classList.toggle('is-synced', badge.cls === 'is-synced');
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
    const unrevHex = root.querySelector('#settings-color-unrevealed-hex');
    if (unrevHex) unrevHex.textContent = effectiveUnrevealed;
    const unrevReset = root.querySelector('#btn-settings-reset-unrevealed') as HTMLButtonElement | null;
    if (unrevReset) unrevReset.disabled = customUnrevealed === null;

    const revInput = root.querySelector('#settings-color-revealed') as HTMLInputElement | null;
    if (revInput && (customRevealed === null || typeof document === 'undefined' || document.activeElement !== revInput)) {
      revInput.value = effectiveRevealed;
    }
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

    const animBtn = root.querySelector('#btn-settings-anim');
    if (animBtn) {
      animBtn.textContent = animOn ? 'ON' : 'OFF';
      animBtn.classList.toggle('is-active', animOn);
      animBtn.setAttribute('aria-pressed', animOn ? 'true' : 'false');
    }

    const chordBtn = root.querySelector('#btn-settings-chord');
    if (chordBtn) {
      chordBtn.textContent = chordOn ? 'ON' : 'OFF';
      chordBtn.classList.toggle('is-active', chordOn);
      chordBtn.setAttribute('aria-pressed', chordOn ? 'true' : 'false');
    }

    const touchHoverBtn = root.querySelector('#btn-settings-touch-hover');
    if (touchHoverBtn) {
      touchHoverBtn.textContent = touchHoverOn ? 'ON' : 'OFF';
      touchHoverBtn.classList.toggle('is-active', touchHoverOn);
      touchHoverBtn.setAttribute('aria-pressed', touchHoverOn ? 'true' : 'false');
    }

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

    this.paintPreview(root);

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
