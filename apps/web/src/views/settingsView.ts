import type { ClientSnapshot } from '@minesweeper/client-sdk';
import { SOUND_PRESET_OPTIONS, SOUND_PRESETS } from '../audio/presets';
import type { SoundEngine } from '../audio/soundEngine';
import type { GameplaySoundEvent, SoundPresetId, SoundRecipeKey } from '../audio/types';
import {
  evalSoloCurve,
  evalSoloCurveVelocity,
  formatSoloCurveSummary,
} from '../canvas/boardAnimations';
import { BoardRenderer, type BoardRenderData } from '../canvas/boardRenderer';
import type { InstalledAndroidAppInfo } from '../offline/appUpdate';
import {
  BOARD_COLOR_PRESETS,
  DEFAULT_BOARD_COLORS,
  DEFAULT_COLORS_SYNCED,
  DEFAULT_DANGER_ALERT_ENABLED,
  DEFAULT_DEBUG_MODE,
  DEFAULT_MATCH_PROGRESS_DISPLAY,
  DEFAULT_MATCH_WIPE_SPEED,
  DEFAULT_NUMBER_COLOR_MODE,
  DEFAULT_SITE_COLOR_PRESET,
  DEFAULT_SOLO_OPENING_CURVE,
  DEFAULT_SOLO_WIN_CURVE,
  DEFAULT_TOUCH_HOVER_HIGHLIGHT,
  MATCH_WIPE_MAX_SPEED,
  MATCH_WIPE_MIN_SPEED,
  SOLO_CURVE_MAX_DURATION_MS,
  SOLO_CURVE_MIN_DURATION_MS,
  SOLO_WIN_CURVE_MAX_AGGRESSIVENESS,
  SOLO_WIN_CURVE_MAX_PEAK_PCT,
  SOLO_WIN_CURVE_MIN_AGGRESSIVENESS,
  SOLO_WIN_CURVE_MIN_PEAK_PCT,
  addCustomColorPreset,
  deleteCustomColorPreset,
  getActiveSlotColorPair,
  loadCustomColorPresets,
  normalizeHexColor,
  normalizeMatchWipeSpeed,
  normalizeSoloOpeningCurve,
  normalizeSoloWinCurve,
  resolveActiveColorPresetId,
  type BoardColors,
  type CustomColorPreset,
  type CustomColorPresetSlot,
  type MatchProgressDisplay,
  type NumberColorMode,
  type SoloAnimationCurveConfig,
  type SoloWinCurveConfig,
  type UiTheme,
} from '../settings/preferences';
import { triggerAnimClass } from './animUtils';
import { escapeHtml } from './format';
import { computeWipeTimings } from './matchWipeTransition';
import { WinterAutoPlayBoardController } from '../winter/winterAutoPlayBoard';
import { getWinterPalette } from '../winter/winterPalettes';
import { WINTER_PRESETS } from '../winter/winterPresets';
import { getEffectiveDefaultBoardColors, winterThemeEngine } from '../winter/winterThemeEngine';
import { WINTER_CATEGORIES } from '../winter/winterTypes';

const WINTER_SHORT_CATEGORY = new Map(WINTER_CATEGORIES.map((c) => [c.id, c.shortLabel]));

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
  readonly viewingDaily?: boolean;
  readonly viewingTournament?: boolean;
  readonly viewingProfile: boolean;
  readonly viewingDebugLab?: boolean;
}

export function getSettingsBackLabel(ctx: SettingsBackContext): string {
  if (ctx.hasActiveMatch) return '← Back to Match';
  if (ctx.hasEndedMatch) return '← Back to Summary';
  if (ctx.hasRoom) return '← Back to Room';
  if (ctx.viewingReplay) return '← Back to Replay';
  if (ctx.viewingTournament) return '← Back to Tournament';
  if (ctx.viewingDaily) return '← Back to Daily';
  if (ctx.viewingSolo) return '← Back to Solo';
  if (ctx.viewingDebugLab) return '← Back to Debug Lab';
  if (ctx.viewingProfile) return '← Back to Profile';
  return '← Lobby';
}

const DEBUG_CAMERA_COLS = 8;
const DEBUG_CAMERA_ROWS = 5;
const DEBUG_CAMERA_BOARD_W = 112;
const DEBUG_CAMERA_BOARD_H = 70;
const DEBUG_CAMERA_DEFAULT_VP_W = 168;
const DEBUG_CAMERA_DEFAULT_VP_H = 86;
const DEBUG_CAMERA_TARGET_COL = 5;
const DEBUG_CAMERA_TARGET_ROW = 1;
const DEBUG_CAMERA_TARGET_IDX = DEBUG_CAMERA_TARGET_ROW * DEBUG_CAMERA_COLS + DEBUG_CAMERA_TARGET_COL;
const DEBUG_CAMERA_TARGET_X = 1 + DEBUG_CAMERA_TARGET_COL * 14 + 6;
const DEBUG_CAMERA_TARGET_Y = 1 + DEBUG_CAMERA_TARGET_ROW * 14 + 6;
const DEBUG_CAMERA_ZOOM_OUT = 1.0;
const DEBUG_CAMERA_ZOOM_IN = 2.6;
const DEBUG_CAMERA_REVEALED_INDICES = new Set([
  4, 5, 6,
  11, 12, 14,
  18, 19, 20, 21, 22,
  26, 27, 28,
]);

function renderDebugCameraBoardHtml(): string {
  return Array.from({ length: DEBUG_CAMERA_COLS * DEBUG_CAMERA_ROWS }, (_, i) => {
    const cls =
      i === DEBUG_CAMERA_TARGET_IDX
        ? 'debug-camera-cell is-target'
        : DEBUG_CAMERA_REVEALED_INDICES.has(i)
          ? 'debug-camera-cell is-revealed'
          : 'debug-camera-cell';
    return `<div class="${cls}"></div>`;
  }).join('');
}

function cameraPreviewTransform(
  vpW: number,
  vpH: number,
  zoom: number,
  boardX: number,
  boardY: number,
): string {
  const panX = vpW / 2 - boardX * zoom;
  const panY = vpH / 2 - boardY * zoom;
  return `translate(${panX.toFixed(2)}px, ${panY.toFixed(2)}px) scale(${zoom.toFixed(4)})`;
}

function curvesEqual(a: SoloAnimationCurveConfig, b: SoloAnimationCurveConfig): boolean {
  return (
    a.aggressiveness === b.aggressiveness &&
    a.peakPositionPct === b.peakPositionPct &&
    a.durationMs === b.durationMs
  );
}

/**
 * Pure, flat SVG speed-graph (bell-shaped velocity curve + cumulative progress curve)
 * reflecting the exact shared Solo animation curve math.
 */
export function renderDebugCurveSvg(curve: SoloAnimationCurveConfig, cursorT?: number): string {
  const W = 220;
  const H = 68;
  const padX = 8;
  const padTop = 8;
  const padBottom = 8;
  const plotW = W - padX * 2;
  const plotH = H - padTop - padBottom;
  const samples = 44;

  const velPts: string[] = [];
  const progPts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = padX + t * plotW;
    const velY = padTop + plotH - evalSoloCurveVelocity(t, curve) * plotH;
    const progY = padTop + plotH - evalSoloCurve(t, curve) * plotH;
    velPts.push(`${x.toFixed(1)},${velY.toFixed(1)}`);
    progPts.push(`${x.toFixed(1)},${progY.toFixed(1)}`);
  }

  const areaPath = `M ${padX},${padTop + plotH} L ${velPts.join(' L ')} L ${padX + plotW},${padTop + plotH} Z`;
  const peakX = padX + (Math.max(0, Math.min(100, curve.peakPositionPct)) / 100) * plotW;
  const playhead =
    cursorT !== undefined && Number.isFinite(cursorT)
      ? `<line x1="${(padX + Math.max(0, Math.min(1, cursorT)) * plotW).toFixed(1)}" y1="${padTop}" x2="${(padX + Math.max(0, Math.min(1, cursorT)) * plotW).toFixed(1)}" y2="${padTop + plotH}" stroke="#f0f0ed" stroke-width="1.5" />`
      : '';

  return `<svg class="settings-debug-graph" viewBox="0 0 ${W} ${H}" role="img" aria-label="Velocity curve (green) and progress curve (muted)">
    <line x1="${padX}" y1="${padTop + plotH}" x2="${padX + plotW}" y2="${padTop + plotH}" stroke="#3e3c38" stroke-width="1" />
    <line x1="${peakX.toFixed(1)}" y1="${padTop}" x2="${peakX.toFixed(1)}" y2="${padTop + plotH}" stroke="#4a4741" stroke-width="1" stroke-dasharray="2 2" />
    <path d="${areaPath}" fill="rgba(129, 182, 76, 0.16)" />
    <polyline points="${progPts.join(' ')}" fill="none" stroke="rgba(240, 240, 237, 0.45)" stroke-width="1.25" />
    <polyline points="${velPts.join(' ')}" fill="none" stroke="#81b64c" stroke-width="1.8" />
    ${playhead}
  </svg>`;
}

export interface SettingsViewOptions {
  readonly sound: SoundEngine;
  readonly isAnimationsEnabled: () => boolean;
  readonly getLeftClickChord: () => boolean;
  readonly getUiTheme?: () => UiTheme;
  readonly getBoardColors?: () => BoardColors;
  readonly getSiteColorPreset?: () => string;
  readonly getBoardColorPreset?: () => string | null;
  readonly isColorsSynced?: () => boolean;
  readonly getNumberColorMode?: () => NumberColorMode;
  readonly isTouchHoverEnabled?: () => boolean;
  readonly getMatchProgressDisplay?: () => MatchProgressDisplay;
  readonly isDangerAlertEnabled?: () => boolean;
  readonly isDebugModeEnabled?: () => boolean;
  readonly isOffline?: () => boolean;
  readonly hasPendingSettingsSync?: () => boolean;
  readonly getInstalledAppInfo?: () => InstalledAndroidAppInfo | null;
  readonly getAppUpdateState?: () => {
    readonly checking: boolean;
    readonly statusText: string;
    readonly updateAvailable: boolean;
    readonly latestVersionName: string | null;
  };
  readonly onCheckForAppUpdate?: () => void;
  readonly onOpenAppUpdate?: () => void;
  readonly getSoloWinCurve?: () => SoloWinCurveConfig;
  readonly getSoloOpeningCurve?: () => SoloAnimationCurveConfig;
  readonly getMatchWipeSpeed?: () => number;
  readonly onChangeSoundPreset: (preset: SoundPresetId) => void;
  readonly onChangeSoundVolume: (volume: number, commit: boolean) => void;
  readonly onChangeUiTheme?: (theme: UiTheme) => void;
  readonly onChangeBoardColors?: (colors: BoardColors) => void;
  readonly onEditBoardColors?: (colors: { readonly unrevealed: string; readonly revealed: string }) => void;
  readonly onEditSiteColors?: (colors: { readonly unrevealed: string; readonly revealed: string }) => void;
  readonly onChangeBoardColorPreset?: (presetId: string) => void;
  readonly onChangeUnifiedColorPreset?: (presetId: string) => void;
  readonly onToggleColorsSynced?: () => void;
  readonly onChangeSiteColorPreset?: (presetId: string) => void;
  readonly getCustomColorPresets?: () => readonly CustomColorPreset[];
  readonly onCreateCustomColorPreset?: (
    slot: CustomColorPresetSlot,
    colors: { readonly unrevealed: string; readonly revealed: string },
    label?: string,
  ) => void;
  readonly onDeleteCustomColorPreset?: (id: string) => void;
  readonly onChangeNumberColorMode?: (mode: NumberColorMode) => void;
  readonly getActiveWinterPresetId?: () => string | null;
  readonly onSelectWinterPreset?: (presetId: string | null) => void;
  readonly onToggleTouchHover?: () => void;
  readonly onChangeMatchProgressDisplay?: (mode: MatchProgressDisplay) => void;
  readonly onToggleDangerAlert?: () => void;
  readonly onToggleDebugMode?: () => void;
  readonly onChangeSoloWinCurve?: (curve: SoloWinCurveConfig) => void;
  readonly onResetSoloWinCurve?: () => void;
  readonly onChangeSoloOpeningCurve?: (curve: SoloAnimationCurveConfig) => void;
  readonly onResetSoloOpeningCurve?: () => void;
  readonly onChangeMatchWipeSpeed?: (speed: number) => void;
  readonly onResetMatchWipeSpeed?: () => void;
  readonly onPreviewMatchWipe?: () => void;
  readonly onToggleAnimations: () => void;
  readonly onToggleLeftClickChord: () => void;
  readonly onToggleProfileVisibility: () => void;
  readonly onChangeDailyDefaultPublic?: (isPublic: boolean) => void;
  readonly onBulkUpdateDailyVisibility?: (isPublic: boolean) => void;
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
  private dailyDefaultBusy = false;
  private dailyBulkBusy: 'public' | 'private' | null = null;
  private dailyVisibilityFeedback = '';
  private dailyVisibilityFeedbackKind: 'ok' | 'error' | '' = '';
  private dailyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private boundRoot: HTMLElement | null = null;
  private previewRenderer: BoardRenderer | null = null;
  private previewCanvas: HTMLCanvasElement | null = null;
  private winterPreviewBoard: WinterAutoPlayBoardController | null = null;
  private winterPreviewCanvas: HTMLCanvasElement | null = null;
  private winPreviewRafId: number | null = null;
  private openingPreviewRafId: number | null = null;

  constructor(private readonly opts: SettingsViewOptions) {}

  setActiveTab(tab: SettingsTab): void {
    this.activeTab = tab;
  }

  getActiveTab(): SettingsTab {
    return this.activeTab;
  }

  private clearDailyFeedbackTimer(): void {
    if (this.dailyFeedbackTimer !== null) {
      clearTimeout(this.dailyFeedbackTimer);
      this.dailyFeedbackTimer = null;
    }
  }

  private cancelDebugPreviews(): void {
    if (this.winPreviewRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.winPreviewRafId);
    }
    this.winPreviewRafId = null;
    if (this.openingPreviewRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.openingPreviewRafId);
    }
    this.openingPreviewRafId = null;
  }

  destroy(): void {
    this.cancelDebugPreviews();
    this.clearDailyFeedbackTimer();
    this.boundRoot = null;
    this.previewRenderer?.destroy();
    this.previewRenderer = null;
    this.previewCanvas = null;
    this.winterPreviewBoard?.destroy();
    this.winterPreviewBoard = null;
    this.winterPreviewCanvas = null;
  }

  private getCustomColorPresets(): readonly CustomColorPreset[] {
    return this.opts.getCustomColorPresets ? this.opts.getCustomColorPresets() : loadCustomColorPresets();
  }

  private renderColorPresetButtons(
    slot: CustomColorPresetSlot,
    activeId: string | null,
    defaultColors: { readonly unrevealed: string; readonly revealed: string },
    customPresets: readonly CustomColorPreset[],
  ): string {
    const dataAttr =
      slot === 'unified'
        ? 'data-color-preset'
        : slot === 'site'
          ? 'data-site-color-preset'
          : 'data-board-color-preset';
    const builtInHtml = BOARD_COLOR_PRESETS.map((preset) => {
      const pUnrev = preset.unrevealed ?? defaultColors.unrevealed;
      const pRev = preset.revealed ?? defaultColors.revealed;
      const isActive = activeId === preset.id;
      return `<button type="button" class="color-preset-btn${isActive ? ' is-active' : ''}" ${dataAttr}="${preset.id}" aria-pressed="${isActive ? 'true' : 'false'}"><span class="color-preset-chip" aria-hidden="true"><span data-chip-half="unrevealed" style="background-color:${escapeHtml(pUnrev)}"></span><span data-chip-half="revealed" style="background-color:${escapeHtml(pRev)}"></span></span><span>${escapeHtml(preset.label)}</span></button>`;
    }).join('');
    const customHtml = customPresets
      .filter((preset) => preset.slot === slot)
      .map((preset) => {
        const isActive = activeId === preset.id;
        return `<div class="color-preset-custom-wrap"><button type="button" class="color-preset-btn${isActive ? ' is-active' : ''}" ${dataAttr}="${escapeHtml(preset.id)}" aria-pressed="${isActive ? 'true' : 'false'}"><span class="color-preset-chip" aria-hidden="true"><span data-chip-half="unrevealed" style="background-color:${escapeHtml(preset.unrevealed)}"></span><span data-chip-half="revealed" style="background-color:${escapeHtml(preset.revealed)}"></span></span><span>${escapeHtml(preset.label)}</span></button><button type="button" class="color-preset-del" data-delete-color-preset="${escapeHtml(preset.id)}" aria-label="Delete ${escapeHtml(preset.label)}" title="Delete preset">×</button></div>`;
      })
      .join('');
    return `${builtInHtml}${customHtml}`;
  }

  private bindColorPresetLists(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>('[data-color-preset]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.colorPreset;
        if (!presetId) return;
        const builtIn = BOARD_COLOR_PRESETS.find((p) => p.id === presetId);
        const custom = builtIn
          ? null
          : this.getCustomColorPresets().find((p) => p.id === presetId && p.slot === 'unified') ?? null;
        const preset = builtIn ?? custom;
        if (!preset) return;
        if (this.opts.onChangeUnifiedColorPreset) {
          this.opts.onChangeUnifiedColorPreset(preset.id);
        } else {
          this.opts.onChangeBoardColors?.({
            unrevealed: preset.unrevealed,
            revealed: preset.revealed,
          });
        }
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-site-color-preset]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.siteColorPreset;
        if (!presetId) return;
        const isBuiltIn = BOARD_COLOR_PRESETS.some((p) => p.id === presetId);
        const isCustom = this.getCustomColorPresets().some(
          (p) => p.id === presetId && (p.slot === 'site' || p.slot === 'unified'),
        );
        if (!isBuiltIn && !isCustom) return;
        this.opts.onChangeSiteColorPreset?.(presetId);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-board-color-preset]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.boardColorPreset;
        if (!presetId) return;
        const builtIn = BOARD_COLOR_PRESETS.find((p) => p.id === presetId);
        const custom = builtIn
          ? null
          : this.getCustomColorPresets().find((p) => p.id === presetId && p.slot === 'board') ?? null;
        const preset = builtIn ?? custom;
        if (!preset) return;
        if (this.opts.onChangeBoardColorPreset) {
          this.opts.onChangeBoardColorPreset(preset.id);
        } else {
          this.opts.onChangeBoardColors?.({
            unrevealed: preset.unrevealed,
            revealed: preset.revealed,
          });
        }
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-delete-color-preset]')?.forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.dataset.deleteColorPreset;
        if (!id) return;
        if (this.opts.onDeleteCustomColorPreset) {
          this.opts.onDeleteCustomColorPreset(id);
        } else {
          deleteCustomColorPreset(id);
        }
      });
    });
  }

  private getActiveWinterPresetId(): string | null {
    if (this.opts.getActiveWinterPresetId) {
      return this.opts.getActiveWinterPresetId();
    }
    return winterThemeEngine.isInitialized() && winterThemeEngine.isEnabled()
      ? winterThemeEngine.getState().presetId
      : null;
  }

  private selectWinterPreset(presetId: string | null): void {
    if (this.opts.onSelectWinterPreset) {
      this.opts.onSelectWinterPreset(presetId);
    } else if (presetId) {
      winterThemeEngine.selectPreset(presetId);
    } else {
      winterThemeEngine.setEnabled(false);
    }
  }

  private mountWinterPreview(root: HTMLElement): void {
    const canvas = root.querySelector('#settings-winter-preview-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    if (this.winterPreviewCanvas !== canvas || !this.winterPreviewBoard) {
      this.winterPreviewBoard?.destroy();
      this.winterPreviewCanvas = canvas;
      this.winterPreviewBoard = new WinterAutoPlayBoardController({
        interactive: false,
        maxWidthPx: 252,
        maxHeightPx: 252,
        isAnimationsEnabled: () => this.opts.isAnimationsEnabled(),
        getUiTheme: () => this.opts.getUiTheme?.() ?? 'classic',
        getBoardColors: () => this.getBoardColors(),
        getNumberColorMode: () => this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
      });
    }
    this.winterPreviewBoard.setPaused(this.activeTab !== 'board');
    this.winterPreviewBoard.attach(canvas);
  }

  private renderWinterSection(): string {
    const activeId = this.getActiveWinterPresetId();
    const offActive = activeId === null;
    const presetItems = WINTER_PRESETS.map((preset) => {
      const p = getWinterPalette(preset.paletteId);
      const isActive = activeId === preset.id;
      const catLabel = WINTER_SHORT_CATEGORY.get(preset.category) ?? preset.category;
      return `
                <button
                  type="button"
                  class="settings-winter-item${isActive ? ' is-active' : ''}"
                  data-settings-winter-preset="${escapeHtml(preset.id)}"
                  aria-pressed="${isActive ? 'true' : 'false'}"
                >
                  <span class="settings-winter-swatch" aria-hidden="true">
                    <span style="background:${p.bg}"></span>
                    <span style="background:${p.boardUnrevealed}"></span>
                    <span style="background:${p.accent}"></span>
                  </span>
                  <span class="settings-winter-meta">
                    <span class="settings-winter-name">${escapeHtml(preset.name)}</span>
                    <span class="settings-winter-cat mono muted">${escapeHtml(catLabel)}</span>
                  </span>
                  <span class="settings-winter-check" aria-hidden="true">${isActive ? '✓' : ''}</span>
                </button>`;
    }).join('');

    return `
          <section class="play-card settings-section" id="settings-section-winter" data-settings-section="winter">
            <div class="play-card-head">
              <h2 class="play-card-title" id="settings-winter-heading">Winter Theme</h2>
              <span class="settings-scope-tag">Device</span>
            </div>
            <p class="muted settings-helper">Adds snow, board patterns, animations, and winter SFX. Uses the Winter Theme palette when Color Preset is set to Default.</p>
            <div class="settings-winter-layout">
              <div class="settings-winter-list" role="group" aria-label="Winter theme presets">
                <button
                  type="button"
                  class="settings-winter-item is-off${offActive ? ' is-active' : ''}"
                  id="btn-settings-winter-off"
                  data-settings-winter-preset="off"
                  aria-pressed="${offActive ? 'true' : 'false'}"
                >
                  <span class="settings-winter-swatch is-off" aria-hidden="true">
                    <span style="background:#262522"></span>
                    <span style="background:#363430"></span>
                    <span style="background:#81b64c"></span>
                  </span>
                  <span class="settings-winter-meta">
                    <span class="settings-winter-name">Off / None</span>
                    <span class="settings-winter-cat mono muted">Standard MineDuel look</span>
                  </span>
                  <span class="settings-winter-check" aria-hidden="true">${offActive ? '✓' : ''}</span>
                </button>
                ${presetItems}
              </div>
              <div class="settings-winter-preview-col">
                <div class="settings-winter-preview-stage" aria-hidden="true">
                  <canvas id="settings-winter-preview-canvas" aria-label="Auto-playing Winter theme board preview"></canvas>
                </div>
              </div>
            </div>
          </section>`;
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

  private scheduleDailyFeedbackClear(): void {
    this.clearDailyFeedbackTimer();
    this.dailyFeedbackTimer = setTimeout(() => {
      this.dailyFeedbackTimer = null;
      this.dailyVisibilityFeedback = '';
      this.dailyVisibilityFeedbackKind = '';
      const el = this.boundRoot?.querySelector('#settings-daily-visibility-feedback') as HTMLElement | null;
      if (el) {
        el.textContent = '';
        el.className = 'settings-daily-feedback';
      }
    }, 4000);
  }

  setDailyDefaultBusy(busy: boolean, error = '', feedback = ''): void {
    this.dailyDefaultBusy = busy;
    if (error) {
      this.clearDailyFeedbackTimer();
      this.dailyVisibilityFeedback = error;
      this.dailyVisibilityFeedbackKind = 'error';
    } else if (feedback) {
      this.dailyVisibilityFeedback = feedback;
      this.dailyVisibilityFeedbackKind = 'ok';
      this.scheduleDailyFeedbackClear();
    } else if (busy && this.dailyVisibilityFeedbackKind === 'error') {
      this.clearDailyFeedbackTimer();
      this.dailyVisibilityFeedback = '';
      this.dailyVisibilityFeedbackKind = '';
    } else if (!busy && !this.dailyBulkBusy && !feedback && !error) {
      this.clearDailyFeedbackTimer();
      this.dailyVisibilityFeedback = '';
      this.dailyVisibilityFeedbackKind = '';
    }
  }

  setDailyBulkState(
    busy: 'public' | 'private' | null,
    feedback = '',
    kind: 'ok' | 'error' | '' = '',
  ): void {
    this.dailyBulkBusy = busy;
    this.clearDailyFeedbackTimer();
    this.dailyVisibilityFeedback = feedback;
    this.dailyVisibilityFeedbackKind = feedback ? kind : '';
    if (feedback && kind === 'ok') {
      this.scheduleDailyFeedbackClear();
    }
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
    const offline = Boolean(this.opts.isOffline?.());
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
            ${this.visibilityBusy || offline ? 'disabled' : ''}
            ${offline ? 'title="Offline — connect to update visibility"' : ''}
          >${this.visibilityBusy ? 'Saving...' : isPublic ? 'Public' : 'Private'}</button>
          ${errHtml}
        </div>
      `;
    }
    return `<span class="muted settings-note">Registered account required</span>`;
  }

  private renderDailyVisibilitySection(snap: ClientSnapshot): string {
    const offline = Boolean(this.opts.isOffline?.());
    const busy = this.dailyDefaultBusy || this.dailyBulkBusy !== null;
    if (!snap.user) {
      return `
        <div class="settings-toggle-row">
          <div class="settings-toggle-meta">
            <div class="settings-toggle-title">Daily Play Visibility</div>
            <div class="muted settings-toggle-desc">Choose default visibility for future Daily plays. Private plays are hidden from leaderboards and share links.</div>
          </div>
          <span class="muted settings-note">Sign in or play as guest to manage</span>
        </div>
      `;
    }
    const isDefaultPublic = snap.user.dailyDefaultPublic !== false;
    const disabledAttr = busy || offline ? ' disabled' : '';
    const offlineTitle = offline ? ' title="Offline — connect to update Daily visibility"' : '';
    const feedbackClass = this.dailyVisibilityFeedbackKind
      ? ` is-${this.dailyVisibilityFeedbackKind}`
      : '';
    return `
      <div class="settings-daily-vis-block">
        <div class="settings-daily-vis-head">
          <div class="settings-toggle-meta">
            <div class="settings-toggle-title">Daily Play Visibility</div>
            <div class="muted settings-toggle-desc">Default visibility for future Daily plays. Private plays are hidden from the leaderboard and share links.</div>
          </div>
          <div class="seg-control seg-control-compact" role="group" aria-label="Default Daily play visibility">
            <button
              type="button"
              class="seg-btn${isDefaultPublic ? ' is-active' : ''}"
              id="btn-settings-daily-default-public"
              data-settings-daily-default="public"
              aria-pressed="${isDefaultPublic ? 'true' : 'false'}"${disabledAttr}${offlineTitle}
            >Public</button>
            <button
              type="button"
              class="seg-btn${!isDefaultPublic ? ' is-active' : ''}"
              id="btn-settings-daily-default-private"
              data-settings-daily-default="private"
              aria-pressed="${!isDefaultPublic ? 'true' : 'false'}"${disabledAttr}${offlineTitle}
            >Private</button>
          </div>
        </div>
        <div class="settings-daily-bulk-row">
          <button
            type="button"
            class="btn btn-sm"
            id="btn-settings-daily-all-public"${disabledAttr}${offlineTitle}
          >${this.dailyBulkBusy === 'public' ? 'Updating...' : 'Set All to Public'}</button>
          <button
            type="button"
            class="btn btn-sm"
            id="btn-settings-daily-all-private"${disabledAttr}${offlineTitle}
          >${this.dailyBulkBusy === 'private' ? 'Updating...' : 'Set All to Private'}</button>
        </div>
        <div class="settings-daily-feedback${feedbackClass}" id="settings-daily-visibility-feedback" role="status" aria-live="polite">${escapeHtml(this.dailyVisibilityFeedback)}</div>
      </div>
    `;
  }

  private bindDailyVisibilitySlot(container: Element): void {
    container.querySelectorAll<HTMLButtonElement>('[data-settings-daily-default]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsDailyDefault;
        if (next !== 'public' && next !== 'private') return;
        this.opts.onChangeDailyDefaultPublic?.(next === 'public');
      });
    });
    container.querySelector('#btn-settings-daily-all-public')?.addEventListener('click', () => {
      this.opts.onBulkUpdateDailyVisibility?.(true);
    });
    container.querySelector('#btn-settings-daily-all-private')?.addEventListener('click', () => {
      this.opts.onBulkUpdateDailyVisibility?.(false);
    });
  }

  private renderAccountSection(snap: ClientSnapshot): string {
    const offline = Boolean(this.opts.isOffline?.());
    const pendingSync = Boolean(this.opts.hasPendingSettingsSync?.());
    const offlineNote = offline
      ? `<div class="settings-offline-note">${pendingSync ? 'Offline — local changes pending sync.' : 'Offline — settings are saved locally and will sync when online.'}</div>`
      : '';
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
        ${offlineNote}
      `;
    }
    return `<div class="muted settings-toggle-desc">Not signed in — settings are saved locally on this device.</div>${offlineNote}`;
  }

  private renderAppUpdateDesc(installed: InstalledAndroidAppInfo): string {
    const state = this.opts.getAppUpdateState?.();
    const base = `Installed v${installed.versionName} (build ${installed.versionCode})`;
    if (state?.checking) return `${base} · Checking...`;
    if (state?.statusText) return `${base} · ${state.statusText}`;
    if (state?.updateAvailable && state.latestVersionName) {
      return `${base} · Update available (v${state.latestVersionName})`;
    }
    return base;
  }

  private renderAppUpdateActions(): string {
    const state = this.opts.getAppUpdateState?.();
    const offline = Boolean(this.opts.isOffline?.());
    const checking = Boolean(state?.checking);
    const checkBtn = `<button type="button" class="btn btn-sm" id="btn-settings-check-update"${checking || offline ? ' disabled' : ''}${offline ? ' title="Offline — connect to check for updates"' : ''}>${checking ? 'Checking...' : 'Check for updates'}</button>`;
    const installBtn = state?.updateAvailable
      ? `<button type="button" class="btn btn-primary btn-sm" id="btn-settings-install-update">Update</button>`
      : '';
    return `${checkBtn}${installBtn}`;
  }

  private renderAppUpdateRow(): string {
    const installed = this.opts.getInstalledAppInfo?.() ?? null;
    if (!installed) return '';
    return `
            <div class="settings-toggle-row" id="settings-app-update-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">App Updates</div>
                <div class="muted settings-toggle-desc" id="settings-app-update-desc">${escapeHtml(this.renderAppUpdateDesc(installed))}</div>
              </div>
              <div class="settings-app-update-actions" id="settings-app-update-actions">
                ${this.renderAppUpdateActions()}
              </div>
            </div>`;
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
      this.mountWinterPreview(root);
    } else {
      this.winterPreviewBoard?.setPaused(true);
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
    const matchProgressDisplay =
      this.opts.getMatchProgressDisplay?.() ?? DEFAULT_MATCH_PROGRESS_DISPLAY;
    const dangerAlertOn = this.opts.isDangerAlertEnabled?.() ?? DEFAULT_DANGER_ALERT_ENABLED;
    const debugModeOn = this.opts.isDebugModeEnabled?.() ?? DEFAULT_DEBUG_MODE;
    const soloWinCurve = normalizeSoloWinCurve(this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE);
    const soloOpeningCurve = normalizeSoloOpeningCurve(
      this.opts.getSoloOpeningCurve?.() ?? DEFAULT_SOLO_OPENING_CURVE,
    );
    const isDefaultWinCurve = curvesEqual(soloWinCurve, DEFAULT_SOLO_WIN_CURVE);
    const isDefaultOpeningCurve = curvesEqual(soloOpeningCurve, DEFAULT_SOLO_OPENING_CURVE);
    const wipeSpeed = normalizeMatchWipeSpeed(
      this.opts.getMatchWipeSpeed?.() ?? DEFAULT_MATCH_WIPE_SPEED,
    );
    const isDefaultWipeSpeed = Math.abs(wipeSpeed - DEFAULT_MATCH_WIPE_SPEED) < 0.001;
    const wipeTimings = computeWipeTimings(wipeSpeed);
    const isAllDefaultCurves = isDefaultWinCurve && isDefaultOpeningCurve && isDefaultWipeSpeed;
    const boardColors = this.getBoardColors();
    const activeWinterId = this.getActiveWinterPresetId();
    const effectiveDefaultColors = getEffectiveDefaultBoardColors(uiTheme, activeWinterId);
    const colorsSynced = this.opts.isColorsSynced?.() ?? DEFAULT_COLORS_SYNCED;
    const sitePresetId = this.opts.getSiteColorPreset?.() ?? DEFAULT_SITE_COLOR_PRESET;
    const boardColorPreset = this.opts.getBoardColorPreset?.() ?? null;
    const customPresets = this.getCustomColorPresets();
    const boardPresetId = resolveActiveColorPresetId('board', {
      colorsSynced,
      siteColorPreset: sitePresetId,
      boardColorPreset,
      boardColors,
      customPresets,
    });
    const siteActiveId = resolveActiveColorPresetId('site', {
      colorsSynced,
      siteColorPreset: sitePresetId,
      boardColorPreset,
      boardColors,
      customPresets,
    });
    const unifiedPresetId = resolveActiveColorPresetId('unified', {
      colorsSynced,
      siteColorPreset: sitePresetId,
      boardColorPreset,
      boardColors,
      customPresets,
    });
    const effectiveSiteColors = getActiveSlotColorPair('site', {
      siteColorPreset: sitePresetId,
      boardColors,
      customPresets,
      effectiveDefaults: effectiveDefaultColors,
    });
    const effectiveUnrevealed =
      normalizeHexColor(boardColors.unrevealed) ?? effectiveDefaultColors.unrevealed;
    const effectiveRevealed =
      normalizeHexColor(boardColors.revealed) ?? effectiveDefaultColors.revealed;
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
              <div class="muted settings-subtitle">Appearance, gameplay controls, audio, and account.</div>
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

        <div class="settings-tab-panel settings-board-sections stack" data-settings-panel="board" role="tabpanel" aria-labelledby="tab-settings-board"${this.activeTab === 'board' ? '' : ' hidden'}>
          <section class="play-card settings-section" id="settings-section-appearance" data-settings-section="appearance">
            <div class="play-card-head">
              <h2 class="play-card-title" id="settings-visual-heading">Appearance</h2>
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
              <div class="settings-group-head">
                <div class="settings-group-label">Color Preset</div>
                <button type="button" class="btn btn-sm settings-create-preset-btn" id="btn-create-preset-unified" data-create-color-preset="unified">Create New</button>
              </div>
              <div class="settings-color-presets" id="settings-color-presets" role="group" aria-label="Color presets">
                ${this.renderColorPresetButtons('unified', unifiedPresetId, effectiveDefaultColors, customPresets)}
              </div>

              <div class="settings-toggle-row settings-sync-colors-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">Keep Site UI &amp; Board Colors Synced</div>
                  <div class="muted settings-toggle-desc">Turn off to choose Site UI and Board UI presets independently.</div>
                </div>
                ${renderSwitchButton('btn-settings-colors-synced', colorsSynced, 'Keep Site UI & Board Colors Synced')}
              </div>

              <div class="settings-split-colors-wrap${colorsSynced ? '' : ' is-open'}" id="settings-split-colors" aria-hidden="${colorsSynced ? 'true' : 'false'}">
                <div class="settings-split-colors-inner">
                  <div class="settings-split-group">
                    <div class="settings-group-head">
                      <div class="settings-group-label">Site UI Color</div>
                      <button type="button" class="btn btn-sm settings-create-preset-btn" id="btn-create-preset-site" data-create-color-preset="site">Create New</button>
                    </div>
                    <div class="settings-color-presets" id="settings-site-color-presets" role="group" aria-label="Site UI color presets">
                      ${this.renderColorPresetButtons('site', siteActiveId, effectiveDefaultColors, customPresets)}
                    </div>
                    <div class="settings-site-color-controls" id="settings-site-color-controls">
                      <div class="settings-site-color-row">
                        <div class="settings-color-meta">
                          <label class="settings-color-label" for="settings-site-color-primary">Site Primary</label>
                          <span class="mono muted settings-color-hex" id="settings-site-color-primary-hex">${escapeHtml(effectiveSiteColors.unrevealed)}</span>
                        </div>
                        <label class="settings-color-swatch" id="swatch-site-color-primary" style="background-color:${escapeHtml(effectiveSiteColors.unrevealed)}" title="Pick site primary color">
                          <input
                            type="color"
                            class="settings-color-input"
                            id="settings-site-color-primary"
                            value="${escapeHtml(effectiveSiteColors.unrevealed)}"
                            aria-label="Site primary color"
                          />
                        </label>
                      </div>
                      <div class="settings-site-color-row">
                        <div class="settings-color-meta">
                          <label class="settings-color-label" for="settings-site-color-bg">Site Background</label>
                          <span class="mono muted settings-color-hex" id="settings-site-color-bg-hex">${escapeHtml(effectiveSiteColors.revealed)}</span>
                        </div>
                        <label class="settings-color-swatch" id="swatch-site-color-bg" style="background-color:${escapeHtml(effectiveSiteColors.revealed)}" title="Pick site background color">
                          <input
                            type="color"
                            class="settings-color-input"
                            id="settings-site-color-bg"
                            value="${escapeHtml(effectiveSiteColors.revealed)}"
                            aria-label="Site background color"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                  <div class="settings-split-group">
                    <div class="settings-group-head">
                      <div class="settings-group-label">Board UI Color</div>
                      <button type="button" class="btn btn-sm settings-create-preset-btn" id="btn-create-preset-board" data-create-color-preset="board">Create New</button>
                    </div>
                    <div class="settings-color-presets" id="settings-board-color-presets" role="group" aria-label="Board UI color presets">
                      ${this.renderColorPresetButtons('board', boardPresetId, effectiveDefaultColors, customPresets)}
                    </div>
                  </div>
                </div>
              </div>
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
          </section>

          ${this.renderWinterSection()}

          <section class="play-card settings-section" id="settings-section-gameplay" data-settings-section="gameplay">
            <div class="play-card-head">
              <h2 class="play-card-title" id="settings-gameplay-heading">Gameplay / Controls</h2>
            </div>

            <div class="settings-group">
              <div class="settings-group-label">Progress Bar <span class="settings-inline-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-progress-scope">${scope.text}</span></div>
              <div class="seg-control seg-control-3" role="group" aria-label="Match progress display">
                <button
                  type="button"
                  class="seg-btn${matchProgressDisplay === 'both' ? ' is-active' : ''}"
                  id="btn-settings-progress-both"
                  data-settings-progress-display="both"
                  aria-pressed="${matchProgressDisplay === 'both' ? 'true' : 'false'}"
                >Both</button>
                <button
                  type="button"
                  class="seg-btn${matchProgressDisplay === 'opponent' ? ' is-active' : ''}"
                  id="btn-settings-progress-opponent"
                  data-settings-progress-display="opponent"
                  aria-pressed="${matchProgressDisplay === 'opponent' ? 'true' : 'false'}"
                >Opponent Only</button>
                <button
                  type="button"
                  class="seg-btn${matchProgressDisplay === 'self' ? ' is-active' : ''}"
                  id="btn-settings-progress-self"
                  data-settings-progress-display="self"
                  aria-pressed="${matchProgressDisplay === 'self' ? 'true' : 'false'}"
                >Self Only</button>
              </div>
              <p class="muted settings-helper">Choose which live progress pills appear in the match top bar.</p>
            </div>

            <div class="settings-toggle-list settings-divider-top">
              <div class="settings-toggle-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">50% / 70% Alerts &amp; Sudden Death <span class="settings-inline-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-danger-alert-scope">${scope.text}</span></div>
                  <div class="muted settings-toggle-desc">One-shot cues when trailing past 50% / 70%, plus Sudden Death tension when close above 70%.</div>
                </div>
                ${renderSwitchButton('btn-settings-danger-alert', dangerAlertOn, '50% / 70% Alerts & Sudden Death')}
              </div>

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
                  <div class="settings-toggle-title">Touch Hover Highlight <span class="settings-inline-tag">Device</span></div>
                  <div class="muted settings-toggle-desc">Highlight pressed cells and chord neighbors on touch screens (cancels while panning).</div>
                </div>
                ${renderSwitchButton('btn-settings-touch-hover', touchHoverOn, 'Touch Hover Highlight')}
              </div>
            </div>
          </section>

          <section class="play-card settings-section settings-debug-card" id="settings-section-debug" data-settings-section="debug">
            <div class="play-card-head">
              <h2 class="play-card-title" id="settings-debug-heading">Debug</h2>
              <span class="settings-scope-tag">Device</span>
            </div>

            <div class="settings-toggle-list">
              <div class="settings-toggle-row">
                <div class="settings-toggle-meta">
                  <div class="settings-toggle-title">Debug Mode</div>
                  <div class="muted settings-toggle-desc">Enable developer tools and diagnostics, including Solo camera curve tuning.</div>
                </div>
                ${renderSwitchButton('btn-settings-debug-mode', debugModeOn, 'Debug Mode')}
              </div>
            </div>

            <div class="settings-debug-panel" id="settings-debug-panel"${debugModeOn ? '' : ' hidden'}>
              <div class="settings-debug-head">
                <div class="settings-toggle-title">Solo Camera Curve Lab <span class="settings-inline-tag">Debug</span></div>
                <button
                  type="button"
                  class="btn btn-sm settings-color-reset"
                  id="btn-settings-reset-debug-all"
                  ${isAllDefaultCurves ? 'disabled' : ''}
                >Reset All Defaults</button>
              </div>

              <div class="settings-debug-section" data-debug-section="opening">
                <div class="settings-debug-head">
                  <div class="settings-group-label">Solo Opening Camera Zoom/Pan</div>
                  <div class="settings-debug-section-actions">
                    <button type="button" class="btn btn-primary btn-sm" id="btn-debug-preview-opening">Preview</button>
                    <button
                      type="button"
                      class="btn btn-sm settings-color-reset"
                      id="btn-settings-reset-solo-opening-curve"
                      ${isDefaultOpeningCurve ? 'disabled' : ''}
                    >Reset</button>
                  </div>
                </div>
                <div class="settings-debug-preview-row">
                  <div id="debug-opening-curve-svg">${renderDebugCurveSvg(soloOpeningCurve)}</div>
                  <div class="debug-camera-viewport" id="debug-opening-camera-stage" aria-label="Solo opening camera zoom and pan preview">
                    <div class="debug-camera-board" id="debug-opening-camera-board" style="transform:${cameraPreviewTransform(DEBUG_CAMERA_DEFAULT_VP_W, DEBUG_CAMERA_DEFAULT_VP_H, DEBUG_CAMERA_ZOOM_OUT, DEBUG_CAMERA_BOARD_W / 2, DEBUG_CAMERA_BOARD_H / 2)}">
                      ${renderDebugCameraBoardHtml()}
                    </div>
                    <span class="mono debug-camera-zoom-badge" id="debug-opening-camera-zoom">100%</span>
                  </div>
                </div>
                <div class="settings-debug-slider-row">
                  <div class="settings-debug-slider-head">
                    <label class="settings-group-label" for="settings-debug-opening-aggressiveness">Aggressiveness</label>
                    <span class="mono settings-debug-val" id="settings-debug-opening-aggressiveness-val">${soloOpeningCurve.aggressiveness.toFixed(1)}</span>
                  </div>
                  <input
                    class="settings-volume-slider"
                    id="settings-debug-opening-aggressiveness"
                    type="range"
                    min="${SOLO_WIN_CURVE_MIN_AGGRESSIVENESS}"
                    max="${SOLO_WIN_CURVE_MAX_AGGRESSIVENESS}"
                    step="0.1"
                    value="${soloOpeningCurve.aggressiveness.toFixed(1)}"
                    aria-label="Solo opening camera curve aggressiveness"
                  />
                </div>
                <div class="settings-debug-slider-row">
                  <div class="settings-debug-slider-head">
                    <label class="settings-group-label" for="settings-debug-opening-peak">Peak Position</label>
                    <span class="mono settings-debug-val" id="settings-debug-opening-peak-val">${soloOpeningCurve.peakPositionPct}%</span>
                  </div>
                  <input
                    class="settings-volume-slider"
                    id="settings-debug-opening-peak"
                    type="range"
                    min="${SOLO_WIN_CURVE_MIN_PEAK_PCT}"
                    max="${SOLO_WIN_CURVE_MAX_PEAK_PCT}"
                    step="1"
                    value="${soloOpeningCurve.peakPositionPct}"
                    aria-label="Solo opening camera curve peak position"
                  />
                </div>
                <div class="settings-debug-slider-row">
                  <div class="settings-debug-slider-head">
                    <label class="settings-group-label" for="settings-debug-opening-duration">Duration</label>
                    <span class="mono settings-debug-val" id="settings-debug-opening-duration-val">${soloOpeningCurve.durationMs}ms</span>
                  </div>
                  <input
                    class="settings-volume-slider"
                    id="settings-debug-opening-duration"
                    type="range"
                    min="${SOLO_CURVE_MIN_DURATION_MS}"
                    max="${SOLO_CURVE_MAX_DURATION_MS}"
                    step="50"
                    value="${soloOpeningCurve.durationMs}"
                    aria-label="Solo opening camera duration"
                  />
                </div>
                <div class="mono muted settings-debug-summary" id="settings-debug-opening-curve-summary">${escapeHtml(formatSoloCurveSummary(soloOpeningCurve))}</div>
              </div>

              <div class="settings-debug-section" data-debug-section="win">
                <div class="settings-debug-head">
                  <div class="settings-group-label">Solo Endgame / Win Camera Motion</div>
                  <div class="settings-debug-section-actions">
                    <button type="button" class="btn btn-primary btn-sm" id="btn-debug-preview-win">Preview</button>
                    <button
                      type="button"
                      class="btn btn-sm settings-color-reset"
                      id="btn-settings-reset-solo-win-curve"
                      ${isDefaultWinCurve ? 'disabled' : ''}
                    >Reset</button>
                  </div>
                </div>
                <div class="settings-debug-preview-row">
                  <div id="debug-win-curve-svg">${renderDebugCurveSvg(soloWinCurve)}</div>
                  <div class="debug-camera-viewport" id="debug-win-camera-stage" aria-label="Solo endgame win camera zoom and pan preview">
                    <div class="debug-camera-board" id="debug-win-camera-board" style="transform:${cameraPreviewTransform(DEBUG_CAMERA_DEFAULT_VP_W, DEBUG_CAMERA_DEFAULT_VP_H, DEBUG_CAMERA_ZOOM_IN, DEBUG_CAMERA_TARGET_X, DEBUG_CAMERA_TARGET_Y)}">
                      ${renderDebugCameraBoardHtml()}
                    </div>
                    <span class="mono debug-camera-zoom-badge" id="debug-win-camera-zoom">260%</span>
                  </div>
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
                    aria-label="Solo endgame win camera curve aggressiveness"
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
                    aria-label="Solo endgame win camera curve peak position"
                  />
                </div>
                <div class="settings-debug-slider-row">
                  <div class="settings-debug-slider-head">
                    <label class="settings-group-label" for="settings-debug-win-duration">Duration</label>
                    <span class="mono settings-debug-val" id="settings-debug-win-duration-val">${soloWinCurve.durationMs}ms</span>
                  </div>
                  <input
                    class="settings-volume-slider"
                    id="settings-debug-win-duration"
                    type="range"
                    min="${SOLO_CURVE_MIN_DURATION_MS}"
                    max="${SOLO_CURVE_MAX_DURATION_MS}"
                    step="50"
                    value="${soloWinCurve.durationMs}"
                    aria-label="Solo endgame win camera duration"
                  />
                </div>
                <div class="mono muted settings-debug-summary" id="settings-debug-win-curve-summary">${escapeHtml(formatSoloCurveSummary(soloWinCurve))}</div>
              </div>

              <div class="settings-debug-section" data-debug-section="wipe">
                <div class="settings-debug-head">
                  <div class="settings-group-label">Match Wipe Transition</div>
                  <div class="settings-debug-section-actions">
                    <button type="button" class="btn btn-primary btn-sm" id="btn-debug-preview-wipe">Preview</button>
                    <button
                      type="button"
                      class="btn btn-sm settings-color-reset"
                      id="btn-settings-reset-wipe-speed"
                      ${isDefaultWipeSpeed ? 'disabled' : ''}
                    >Reset</button>
                  </div>
                </div>
                <div class="settings-debug-slider-row">
                  <div class="settings-debug-slider-head">
                    <label class="settings-group-label" for="settings-debug-wipe-speed">Speed Multiplier</label>
                    <span class="mono settings-debug-val" id="settings-debug-wipe-speed-val">${wipeSpeed.toFixed(2)}x</span>
                  </div>
                  <input
                    class="settings-volume-slider"
                    id="settings-debug-wipe-speed"
                    type="range"
                    min="${MATCH_WIPE_MIN_SPEED}"
                    max="${MATCH_WIPE_MAX_SPEED}"
                    step="0.05"
                    value="${wipeSpeed.toFixed(2)}"
                    aria-label="Match wipe transition speed multiplier"
                  />
                </div>
                <div class="mono muted settings-debug-summary" id="settings-debug-wipe-summary">Enter ${wipeTimings.enterMs}ms · Hold ${wipeTimings.holdMs}ms · Exit ${wipeTimings.exitMs}ms (Total ${wipeTimings.enterMs + wipeTimings.holdMs + wipeTimings.exitMs}ms)</div>
              </div>
            </div>
          </section>
        </div>

        <section class="play-card settings-tab-panel" data-settings-panel="audio" role="tabpanel" aria-labelledby="tab-settings-audio"${this.activeTab === 'audio' ? '' : ' hidden'}>
          <div class="play-card-head">
            <h2 class="play-card-title" id="settings-audio-heading">Audio</h2>
          </div>

          <div class="settings-group">
            <div class="settings-group-label">Sound Preset <span class="settings-inline-tag${scope.cls ? ` ${scope.cls}` : ''}" id="settings-audio-scope">${scope.text}</span></div>
            <div class="settings-preset-row" role="group" aria-label="Sound preset">
              ${presetButtons}
            </div>
            <p class="muted settings-helper" id="settings-preset-desc">${escapeHtml(this.getPresetDescription(preset))}</p>
          </div>

          <div class="settings-group settings-divider-top">
            <div class="settings-group-label">Volume <span class="settings-inline-tag" id="settings-volume-scope">Device</span></div>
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

            <div id="settings-daily-visibility-slot">
              ${this.renderDailyVisibilitySection(snap)}
            </div>

            <div class="settings-toggle-row">
              <div class="settings-toggle-meta">
                <div class="settings-toggle-title">Feedback</div>
                <div class="muted settings-toggle-desc">Spot a bug or have an idea? Send a quick note.</div>
              </div>
              <button type="button" class="btn btn-sm settings-feedback-btn" id="btn-settings-feedback"${this.opts.isOffline?.() ? ' disabled title="Offline — connect to send feedback"' : ''}>${FEEDBACK_ICON_SVG}<span>Send Feedback</span></button>
            </div>
            ${this.renderAppUpdateRow()}
          </div>
        </section>
      </div>
    `;
  }

  patch(root: HTMLElement, snap: ClientSnapshot): void {
    this.boundRoot = root;
    const preset = this.opts.sound.getPreset();
    const volume = this.opts.sound.getVolume();
    const volPct = Math.round(volume * 100);
    const animOn = this.opts.isAnimationsEnabled();
    const chordOn = this.opts.getLeftClickChord();
    const uiTheme: UiTheme = this.opts.getUiTheme?.() ?? 'classic';
    const numberColorMode: NumberColorMode =
      this.opts.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE;
    const touchHoverOn = this.opts.isTouchHoverEnabled?.() ?? DEFAULT_TOUCH_HOVER_HIGHLIGHT;
    const matchProgressDisplay =
      this.opts.getMatchProgressDisplay?.() ?? DEFAULT_MATCH_PROGRESS_DISPLAY;
    const dangerAlertOn = this.opts.isDangerAlertEnabled?.() ?? DEFAULT_DANGER_ALERT_ENABLED;
    const debugModeOn = this.opts.isDebugModeEnabled?.() ?? DEFAULT_DEBUG_MODE;
    const soloWinCurve = normalizeSoloWinCurve(this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE);
    const soloOpeningCurve = normalizeSoloOpeningCurve(
      this.opts.getSoloOpeningCurve?.() ?? DEFAULT_SOLO_OPENING_CURVE,
    );
    const isDefaultWinCurve = curvesEqual(soloWinCurve, DEFAULT_SOLO_WIN_CURVE);
    const isDefaultOpeningCurve = curvesEqual(soloOpeningCurve, DEFAULT_SOLO_OPENING_CURVE);
    const wipeSpeed = normalizeMatchWipeSpeed(
      this.opts.getMatchWipeSpeed?.() ?? DEFAULT_MATCH_WIPE_SPEED,
    );
    const isDefaultWipeSpeed = Math.abs(wipeSpeed - DEFAULT_MATCH_WIPE_SPEED) < 0.001;
    const wipeTimings = computeWipeTimings(wipeSpeed);
    const isAllDefaultCurves = isDefaultWinCurve && isDefaultOpeningCurve && isDefaultWipeSpeed;
    const boardColors = this.getBoardColors();
    const activeWinterId = this.getActiveWinterPresetId();
    const effectiveDefaultColors = getEffectiveDefaultBoardColors(uiTheme, activeWinterId);
    const customUnrevealed = normalizeHexColor(boardColors.unrevealed);
    const customRevealed = normalizeHexColor(boardColors.revealed);
    const effectiveUnrevealed = customUnrevealed ?? effectiveDefaultColors.unrevealed;
    const effectiveRevealed = customRevealed ?? effectiveDefaultColors.revealed;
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
      '#settings-progress-scope',
      '#settings-danger-alert-scope',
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

    const colorsSynced = this.opts.isColorsSynced?.() ?? DEFAULT_COLORS_SYNCED;
    const sitePresetId = this.opts.getSiteColorPreset?.() ?? DEFAULT_SITE_COLOR_PRESET;
    const boardColorPreset = this.opts.getBoardColorPreset?.() ?? null;
    const customPresets = this.getCustomColorPresets();
    const activeBoardId = resolveActiveColorPresetId('board', {
      colorsSynced,
      siteColorPreset: sitePresetId,
      boardColorPreset,
      boardColors,
      customPresets,
    });
    const siteActiveId = resolveActiveColorPresetId('site', {
      colorsSynced,
      siteColorPreset: sitePresetId,
      boardColorPreset,
      boardColors,
      customPresets,
    });
    const unifiedActiveId = resolveActiveColorPresetId('unified', {
      colorsSynced,
      siteColorPreset: sitePresetId,
      boardColorPreset,
      boardColors,
      customPresets,
    });
    const effectiveSiteColors = getActiveSlotColorPair('site', {
      siteColorPreset: sitePresetId,
      boardColors,
      customPresets,
      effectiveDefaults: effectiveDefaultColors,
    });

    const unifiedWrap = root.querySelector('#settings-color-presets');
    if (unifiedWrap) {
      unifiedWrap.innerHTML = this.renderColorPresetButtons('unified', unifiedActiveId, effectiveDefaultColors, customPresets);
      this.bindColorPresetLists(unifiedWrap as unknown as HTMLElement);
    }
    const siteWrap = root.querySelector('#settings-site-color-presets');
    if (siteWrap) {
      siteWrap.innerHTML = this.renderColorPresetButtons('site', siteActiveId, effectiveDefaultColors, customPresets);
      this.bindColorPresetLists(siteWrap as unknown as HTMLElement);
    }
    const boardWrap = root.querySelector('#settings-board-color-presets');
    if (boardWrap) {
      boardWrap.innerHTML = this.renderColorPresetButtons('board', activeBoardId, effectiveDefaultColors, customPresets);
      this.bindColorPresetLists(boardWrap as unknown as HTMLElement);
    }

    const sitePrimaryInput = root.querySelector('#settings-site-color-primary') as HTMLInputElement | null;
    if (sitePrimaryInput && (typeof document === 'undefined' || document.activeElement !== sitePrimaryInput)) {
      sitePrimaryInput.value = effectiveSiteColors.unrevealed;
    }
    const sitePrimarySwatch = root.querySelector('#swatch-site-color-primary') as HTMLElement | null;
    if (sitePrimarySwatch) sitePrimarySwatch.style.backgroundColor = effectiveSiteColors.unrevealed;
    const sitePrimaryHex = root.querySelector('#settings-site-color-primary-hex');
    if (sitePrimaryHex) sitePrimaryHex.textContent = effectiveSiteColors.unrevealed;

    const siteBgInput = root.querySelector('#settings-site-color-bg') as HTMLInputElement | null;
    if (siteBgInput && (typeof document === 'undefined' || document.activeElement !== siteBgInput)) {
      siteBgInput.value = effectiveSiteColors.revealed;
    }
    const siteBgSwatch = root.querySelector('#swatch-site-color-bg') as HTMLElement | null;
    if (siteBgSwatch) siteBgSwatch.style.backgroundColor = effectiveSiteColors.revealed;
    const siteBgHex = root.querySelector('#settings-site-color-bg-hex');
    if (siteBgHex) siteBgHex.textContent = effectiveSiteColors.revealed;

    const syncedSwitch = root.querySelector('#btn-settings-colors-synced');
    if (syncedSwitch) {
      syncedSwitch.classList.toggle('is-checked', colorsSynced);
      syncedSwitch.setAttribute('aria-checked', colorsSynced ? 'true' : 'false');
    }
    const splitWrap = root.querySelector('#settings-split-colors');
    if (splitWrap) {
      splitWrap.classList.toggle('is-open', !colorsSynced);
      splitWrap.setAttribute('aria-hidden', colorsSynced ? 'true' : 'false');
    }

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

    root.querySelectorAll<HTMLButtonElement>('[data-settings-winter-preset]')?.forEach((btn) => {
      const id = btn.dataset.settingsWinterPreset;
      const isActive = id === 'off' ? activeWinterId === null : id === activeWinterId;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      const checkEl = btn.querySelector('.settings-winter-check');
      if (checkEl) checkEl.textContent = isActive ? '✓' : '';
    });
    if (this.winterPreviewBoard) {
      this.winterPreviewBoard.setUiTheme(uiTheme);
      this.winterPreviewBoard.setBoardColors(boardColors);
      this.winterPreviewBoard.setNumberColorMode(numberColorMode);
      this.winterPreviewBoard.setAnimationsEnabled(animOn);
      this.winterPreviewBoard.refreshTheme();
    }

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
    root.querySelectorAll<HTMLButtonElement>('[data-settings-progress-display]').forEach((btn) => {
      const active = btn.dataset.settingsProgressDisplay === matchProgressDisplay;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    patchSwitch('#btn-settings-anim', animOn);
    patchSwitch('#btn-settings-chord', chordOn);
    patchSwitch('#btn-settings-touch-hover', touchHoverOn);
    patchSwitch('#btn-settings-danger-alert', dangerAlertOn);
    patchSwitch('#btn-settings-debug-mode', debugModeOn);

    if (!debugModeOn) {
      this.cancelDebugPreviews();
    }
    const debugPanel = root.querySelector('#settings-debug-panel') as HTMLElement | null;
    if (debugPanel) debugPanel.hidden = !debugModeOn;
    const resetAllBtn = root.querySelector('#btn-settings-reset-debug-all') as HTMLButtonElement | null;
    if (resetAllBtn) resetAllBtn.disabled = isAllDefaultCurves;

    const wipeSlider = root.querySelector('#settings-debug-wipe-speed') as HTMLInputElement | null;
    if (wipeSlider && (typeof document === 'undefined' || document.activeElement !== wipeSlider)) {
      wipeSlider.value = wipeSpeed.toFixed(2);
    }
    const wipeVal = root.querySelector('#settings-debug-wipe-speed-val');
    if (wipeVal) wipeVal.textContent = `${wipeSpeed.toFixed(2)}x`;
    const wipeSummary = root.querySelector('#settings-debug-wipe-summary');
    if (wipeSummary) {
      wipeSummary.textContent = `Enter ${wipeTimings.enterMs}ms · Hold ${wipeTimings.holdMs}ms · Exit ${wipeTimings.exitMs}ms (Total ${wipeTimings.enterMs + wipeTimings.holdMs + wipeTimings.exitMs}ms)`;
    }
    const wipeResetBtn = root.querySelector('#btn-settings-reset-wipe-speed') as HTMLButtonElement | null;
    if (wipeResetBtn) wipeResetBtn.disabled = isDefaultWipeSpeed;

    const patchCurveSection = (prefix: 'win' | 'opening', curve: SoloAnimationCurveConfig, isDefault: boolean) => {
      const aggSlider = root.querySelector(`#settings-debug-${prefix}-aggressiveness`) as HTMLInputElement | null;
      if (aggSlider && (typeof document === 'undefined' || document.activeElement !== aggSlider)) {
        aggSlider.value = curve.aggressiveness.toFixed(1);
      }
      const aggVal = root.querySelector(`#settings-debug-${prefix}-aggressiveness-val`);
      if (aggVal) aggVal.textContent = curve.aggressiveness.toFixed(1);
      const peakSlider = root.querySelector(`#settings-debug-${prefix}-peak`) as HTMLInputElement | null;
      if (peakSlider && (typeof document === 'undefined' || document.activeElement !== peakSlider)) {
        peakSlider.value = String(curve.peakPositionPct);
      }
      const peakVal = root.querySelector(`#settings-debug-${prefix}-peak-val`);
      if (peakVal) peakVal.textContent = `${curve.peakPositionPct}%`;
      const durSlider = root.querySelector(`#settings-debug-${prefix}-duration`) as HTMLInputElement | null;
      if (durSlider && (typeof document === 'undefined' || document.activeElement !== durSlider)) {
        durSlider.value = String(curve.durationMs);
      }
      const durVal = root.querySelector(`#settings-debug-${prefix}-duration-val`);
      if (durVal) durVal.textContent = `${curve.durationMs}ms`;
      const summaryEl = root.querySelector(`#settings-debug-${prefix}-curve-summary`);
      if (summaryEl) summaryEl.textContent = formatSoloCurveSummary(curve);
      const svgSlot = root.querySelector(`#debug-${prefix}-curve-svg`);
      if (svgSlot) svgSlot.innerHTML = renderDebugCurveSvg(curve);
      const resetBtn = root.querySelector(`#btn-settings-reset-solo-${prefix}-curve`) as HTMLButtonElement | null;
      if (resetBtn) resetBtn.disabled = isDefault;
    };
    patchCurveSection('win', soloWinCurve, isDefaultWinCurve);
    patchCurveSection('opening', soloOpeningCurve, isDefaultOpeningCurve);
    this.syncCameraPreviewRestPoses(root);

    const visSlot = root.querySelector('#settings-visibility-slot');
    if (visSlot) {
      visSlot.innerHTML = this.renderVisibilityControl(snap);
      visSlot.querySelector('#btn-settings-visibility')?.addEventListener('click', () => {
        this.opts.onToggleProfileVisibility();
      });
    }

    const dailyVisSlot = root.querySelector('#settings-daily-visibility-slot');
    if (dailyVisSlot) {
      dailyVisSlot.innerHTML = this.renderDailyVisibilitySection(snap);
      this.bindDailyVisibilitySlot(dailyVisSlot);
    }

    const feedbackBtn = root.querySelector('#btn-settings-feedback') as HTMLButtonElement | null;
    if (feedbackBtn) {
      const offline = Boolean(this.opts.isOffline?.());
      feedbackBtn.disabled = offline;
      if (offline) {
        feedbackBtn.setAttribute('title', 'Offline — connect to send feedback');
      } else {
        feedbackBtn.removeAttribute('title');
      }
    }

    const installed = this.opts.getInstalledAppInfo?.() ?? null;
    if (installed) {
      const updateDesc = root.querySelector('#settings-app-update-desc');
      if (updateDesc) updateDesc.textContent = this.renderAppUpdateDesc(installed);
      const updateActions = root.querySelector('#settings-app-update-actions');
      if (updateActions) {
        updateActions.innerHTML = this.renderAppUpdateActions();
        updateActions.querySelector('#btn-settings-check-update')?.addEventListener('click', () => {
          this.opts.onCheckForAppUpdate?.();
        });
        updateActions.querySelector('#btn-settings-install-update')?.addEventListener('click', () => {
          this.opts.onOpenAppUpdate?.();
        });
      }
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
    this.boundRoot = root;
    const dailyVisSlot = root.querySelector('#settings-daily-visibility-slot');
    if (dailyVisSlot) {
      this.bindDailyVisibilitySlot(dailyVisSlot);
    }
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

    this.bindColorPresetLists(root);

    root.querySelector('#btn-settings-colors-synced')?.addEventListener('click', () => {
      this.opts.onToggleColorsSynced?.();
    });

    const getEffectiveDefaults = () =>
      getEffectiveDefaultBoardColors(
        this.opts.getUiTheme?.() ?? 'classic',
        this.getActiveWinterPresetId(),
      );

    root.querySelectorAll<HTMLButtonElement>('[data-create-color-preset]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = btn.dataset.createColorPreset as CustomColorPresetSlot | undefined;
        if (slot !== 'unified' && slot !== 'site' && slot !== 'board') return;
        const cloned = getActiveSlotColorPair(slot, {
          siteColorPreset: this.opts.getSiteColorPreset?.() ?? DEFAULT_SITE_COLOR_PRESET,
          boardColors: this.getBoardColors(),
          customPresets: this.getCustomColorPresets(),
          effectiveDefaults: getEffectiveDefaults(),
        });
        if (this.opts.onCreateCustomColorPreset) {
          this.opts.onCreateCustomColorPreset(slot, cloned);
        } else {
          addCustomColorPreset(slot, cloned);
        }
      });
    });

    const emitSiteColorEdit = (target: 'primary' | 'bg', value: string) => {
      const normalized = normalizeHexColor(value);
      if (!normalized) return;
      const current = getActiveSlotColorPair('site', {
        siteColorPreset: this.opts.getSiteColorPreset?.() ?? DEFAULT_SITE_COLOR_PRESET,
        boardColors: this.getBoardColors(),
        customPresets: this.getCustomColorPresets(),
        effectiveDefaults: getEffectiveDefaults(),
      });
      this.opts.onEditSiteColors?.({
        unrevealed: target === 'primary' ? normalized : current.unrevealed,
        revealed: target === 'bg' ? normalized : current.revealed,
      });
    };

    const sitePrimaryInput = root.querySelector('#settings-site-color-primary') as HTMLInputElement | null;
    const onSitePrimaryInput = () => {
      if (!sitePrimaryInput) return;
      emitSiteColorEdit('primary', sitePrimaryInput.value);
    };
    sitePrimaryInput?.addEventListener('input', onSitePrimaryInput);
    sitePrimaryInput?.addEventListener('change', onSitePrimaryInput);

    const siteBgInput = root.querySelector('#settings-site-color-bg') as HTMLInputElement | null;
    const onSiteBgInput = () => {
      if (!siteBgInput) return;
      emitSiteColorEdit('bg', siteBgInput.value);
    };
    siteBgInput?.addEventListener('input', onSiteBgInput);
    siteBgInput?.addEventListener('change', onSiteBgInput);

    const emitColorEdit = (target: 'unrevealed' | 'revealed', value: string) => {
      const normalized = normalizeHexColor(value);
      if (!normalized) return;
      const current = getActiveSlotColorPair('board', {
        siteColorPreset: this.opts.getSiteColorPreset?.() ?? DEFAULT_SITE_COLOR_PRESET,
        boardColors: this.getBoardColors(),
        customPresets: this.getCustomColorPresets(),
        effectiveDefaults: getEffectiveDefaults(),
      });
      const edited = {
        unrevealed: target === 'unrevealed' ? normalized : current.unrevealed,
        revealed: target === 'revealed' ? normalized : current.revealed,
      };
      if (this.opts.onEditBoardColors) {
        this.opts.onEditBoardColors(edited);
      } else {
        this.opts.onChangeBoardColors?.(edited);
      }
    };

    const emitColorReset = (target: 'unrevealed' | 'revealed') => {
      const current = this.getBoardColors();
      this.opts.onChangeBoardColors?.({
        unrevealed: target === 'unrevealed' ? null : normalizeHexColor(current.unrevealed),
        revealed: target === 'revealed' ? null : normalizeHexColor(current.revealed),
      });
    };

    const unrevInput = root.querySelector('#settings-color-unrevealed') as HTMLInputElement | null;
    const onUnrevInput = () => {
      if (!unrevInput) return;
      emitColorEdit('unrevealed', unrevInput.value);
    };
    unrevInput?.addEventListener('input', onUnrevInput);
    unrevInput?.addEventListener('change', onUnrevInput);

    const revInput = root.querySelector('#settings-color-revealed') as HTMLInputElement | null;
    const onRevInput = () => {
      if (!revInput) return;
      emitColorEdit('revealed', revInput.value);
    };
    revInput?.addEventListener('input', onRevInput);
    revInput?.addEventListener('change', onRevInput);

    root.querySelector('#btn-settings-reset-unrevealed')?.addEventListener('click', () => {
      emitColorReset('unrevealed');
    });
    root.querySelector('#btn-settings-reset-revealed')?.addEventListener('click', () => {
      emitColorReset('revealed');
    });

    root.querySelectorAll<HTMLButtonElement>('[data-settings-winter-preset]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsWinterPreset;
        if (!next) return;
        this.selectWinterPreset(next === 'off' ? null : next);
      });
    });

    if (this.activeTab === 'board') {
      this.paintPreview(root);
    }
    this.mountWinterPreview(root);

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

    root.querySelectorAll<HTMLButtonElement>('[data-settings-progress-display]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.settingsProgressDisplay as MatchProgressDisplay | undefined;
        if (next !== 'both' && next !== 'opponent' && next !== 'self') return;
        this.opts.onChangeMatchProgressDisplay?.(next);
      });
    });

    root.querySelector('#btn-settings-danger-alert')?.addEventListener('click', () => {
      this.opts.onToggleDangerAlert?.();
    });

    root.querySelector('#btn-settings-debug-mode')?.addEventListener('click', () => {
      this.opts.onToggleDebugMode?.();
    });

    const bindCurveSection = (
      prefix: 'win' | 'opening',
      defaults: SoloAnimationCurveConfig,
      getCurrent: () => SoloAnimationCurveConfig,
      normalize: (raw: Partial<SoloAnimationCurveConfig>) => SoloAnimationCurveConfig,
      onChange: ((curve: SoloAnimationCurveConfig) => void) | undefined,
      onReset: (() => void) | undefined,
    ) => {
      const emit = () => {
        const aggSlider = root.querySelector(`#settings-debug-${prefix}-aggressiveness`) as HTMLInputElement | null;
        const peakSlider = root.querySelector(`#settings-debug-${prefix}-peak`) as HTMLInputElement | null;
        const durSlider = root.querySelector(`#settings-debug-${prefix}-duration`) as HTMLInputElement | null;
        const current = normalize(getCurrent());
        const next = normalize({
          aggressiveness: aggSlider ? Number(aggSlider.value) : current.aggressiveness,
          peakPositionPct: peakSlider ? Number(peakSlider.value) : current.peakPositionPct,
          durationMs: durSlider ? Number(durSlider.value) : current.durationMs,
        });
        const aggVal = root.querySelector(`#settings-debug-${prefix}-aggressiveness-val`);
        if (aggVal) aggVal.textContent = next.aggressiveness.toFixed(1);
        const peakVal = root.querySelector(`#settings-debug-${prefix}-peak-val`);
        if (peakVal) peakVal.textContent = `${next.peakPositionPct}%`;
        const durVal = root.querySelector(`#settings-debug-${prefix}-duration-val`);
        if (durVal) durVal.textContent = `${next.durationMs}ms`;
        const summaryEl = root.querySelector(`#settings-debug-${prefix}-curve-summary`);
        if (summaryEl) summaryEl.textContent = formatSoloCurveSummary(next);
        const isDefault = curvesEqual(next, defaults);
        const svgSlot = root.querySelector(`#debug-${prefix}-curve-svg`);
        if (svgSlot) svgSlot.innerHTML = renderDebugCurveSvg(next);
        const resetBtn = root.querySelector(`#btn-settings-reset-solo-${prefix}-curve`) as HTMLButtonElement | null;
        if (resetBtn) resetBtn.disabled = isDefault;
        onChange?.(next);
      };
      for (const suffix of ['aggressiveness', 'peak', 'duration']) {
        const el = root.querySelector(`#settings-debug-${prefix}-${suffix}`);
        el?.addEventListener('input', emit);
        el?.addEventListener('change', emit);
      }
      root.querySelector(`#btn-settings-reset-solo-${prefix}-curve`)?.addEventListener('click', () => {
        onReset?.();
      });
    };

    bindCurveSection(
      'win',
      DEFAULT_SOLO_WIN_CURVE,
      () => this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE,
      normalizeSoloWinCurve,
      this.opts.onChangeSoloWinCurve,
      this.opts.onResetSoloWinCurve,
    );
    bindCurveSection(
      'opening',
      DEFAULT_SOLO_OPENING_CURVE,
      () => this.opts.getSoloOpeningCurve?.() ?? DEFAULT_SOLO_OPENING_CURVE,
      normalizeSoloOpeningCurve,
      this.opts.onChangeSoloOpeningCurve,
      this.opts.onResetSoloOpeningCurve,
    );

    const emitWipeSpeed = () => {
      const slider = root.querySelector('#settings-debug-wipe-speed') as HTMLInputElement | null;
      const next = normalizeMatchWipeSpeed(
        slider ? Number(slider.value) : (this.opts.getMatchWipeSpeed?.() ?? DEFAULT_MATCH_WIPE_SPEED),
      );
      const valEl = root.querySelector('#settings-debug-wipe-speed-val');
      if (valEl) valEl.textContent = `${next.toFixed(2)}x`;
      const t = computeWipeTimings(next);
      const summaryEl = root.querySelector('#settings-debug-wipe-summary');
      if (summaryEl) {
        summaryEl.textContent = `Enter ${t.enterMs}ms · Hold ${t.holdMs}ms · Exit ${t.exitMs}ms (Total ${t.enterMs + t.holdMs + t.exitMs}ms)`;
      }
      const resetBtn = root.querySelector('#btn-settings-reset-wipe-speed') as HTMLButtonElement | null;
      if (resetBtn) resetBtn.disabled = Math.abs(next - DEFAULT_MATCH_WIPE_SPEED) < 0.001;
      this.opts.onChangeMatchWipeSpeed?.(next);
    };
    const wipeSliderEl = root.querySelector('#settings-debug-wipe-speed');
    wipeSliderEl?.addEventListener('input', emitWipeSpeed);
    wipeSliderEl?.addEventListener('change', emitWipeSpeed);
    root.querySelector('#btn-settings-reset-wipe-speed')?.addEventListener('click', () => {
      this.opts.onResetMatchWipeSpeed?.();
    });
    root.querySelector('#btn-debug-preview-wipe')?.addEventListener('click', () => {
      this.opts.onPreviewMatchWipe?.();
    });

    root.querySelector('#btn-settings-reset-debug-all')?.addEventListener('click', () => {
      this.opts.onResetSoloWinCurve?.();
      this.opts.onResetSoloOpeningCurve?.();
      this.opts.onResetMatchWipeSpeed?.();
    });

    root.querySelector('#btn-debug-preview-win')?.addEventListener('click', () => {
      this.runCameraPreview(root, 'win');
    });
    root.querySelector('#btn-debug-preview-opening')?.addEventListener('click', () => {
      this.runCameraPreview(root, 'opening');
    });
    this.syncCameraPreviewRestPoses(root);

    root.querySelector('#btn-settings-visibility')?.addEventListener('click', () => {
      this.opts.onToggleProfileVisibility();
    });

    root.querySelector('#btn-settings-logout')?.addEventListener('click', () => {
      this.opts.onLogout?.();
    });

    root.querySelector('#btn-settings-feedback')?.addEventListener('click', () => {
      this.opts.onOpenFeedback?.();
    });

    root.querySelector('#btn-settings-check-update')?.addEventListener('click', () => {
      this.opts.onCheckForAppUpdate?.();
    });
    root.querySelector('#btn-settings-install-update')?.addEventListener('click', () => {
      this.opts.onOpenAppUpdate?.();
    });
  }

  private applyCameraPreviewPose(
    stage: HTMLElement,
    board: HTMLElement,
    badge: HTMLElement | null,
    zoom: number,
    boardX: number,
    boardY: number,
  ): void {
    const vpW = stage.clientWidth || DEBUG_CAMERA_DEFAULT_VP_W;
    const vpH = stage.clientHeight || DEBUG_CAMERA_DEFAULT_VP_H;
    board.style.transform = cameraPreviewTransform(vpW, vpH, zoom, boardX, boardY);
    if (badge) {
      badge.textContent = `${Math.round(zoom * 100)}%`;
    }
  }

  private syncCameraPreviewRestPoses(root: HTMLElement): void {
    if (this.openingPreviewRafId === null) {
      const stage = root.querySelector('#debug-opening-camera-stage') as HTMLElement | null;
      const board = root.querySelector('#debug-opening-camera-board') as HTMLElement | null;
      const badge = root.querySelector('#debug-opening-camera-zoom') as HTMLElement | null;
      if (stage && board) {
        this.applyCameraPreviewPose(
          stage,
          board,
          badge,
          DEBUG_CAMERA_ZOOM_OUT,
          DEBUG_CAMERA_BOARD_W / 2,
          DEBUG_CAMERA_BOARD_H / 2,
        );
      }
    }
    if (this.winPreviewRafId === null) {
      const stage = root.querySelector('#debug-win-camera-stage') as HTMLElement | null;
      const board = root.querySelector('#debug-win-camera-board') as HTMLElement | null;
      const badge = root.querySelector('#debug-win-camera-zoom') as HTMLElement | null;
      if (stage && board) {
        this.applyCameraPreviewPose(
          stage,
          board,
          badge,
          DEBUG_CAMERA_ZOOM_IN,
          DEBUG_CAMERA_TARGET_X,
          DEBUG_CAMERA_TARGET_Y,
        );
      }
    }
  }

  private runCameraPreview(root: HTMLElement, kind: 'opening' | 'win'): void {
    const existingRaf = kind === 'opening' ? this.openingPreviewRafId : this.winPreviewRafId;
    if (existingRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(existingRaf);
    }
    if (kind === 'opening') this.openingPreviewRafId = null;
    else this.winPreviewRafId = null;

    const stage = root.querySelector(`#debug-${kind}-camera-stage`) as HTMLElement | null;
    const board = root.querySelector(`#debug-${kind}-camera-board`) as HTMLElement | null;
    const badge = root.querySelector(`#debug-${kind}-camera-zoom`) as HTMLElement | null;
    const svgSlot = root.querySelector(`#debug-${kind}-curve-svg`);
    if (!stage || !board || typeof requestAnimationFrame !== 'function') return;

    const curve =
      kind === 'opening'
        ? normalizeSoloOpeningCurve(this.opts.getSoloOpeningCurve?.() ?? DEFAULT_SOLO_OPENING_CURVE)
        : normalizeSoloWinCurve(this.opts.getSoloWinCurve?.() ?? DEFAULT_SOLO_WIN_CURVE);

    const startZoom = kind === 'opening' ? DEBUG_CAMERA_ZOOM_OUT : DEBUG_CAMERA_ZOOM_IN;
    const targetZoom = kind === 'opening' ? DEBUG_CAMERA_ZOOM_IN : DEBUG_CAMERA_ZOOM_OUT;
    const startBoardX = kind === 'opening' ? DEBUG_CAMERA_BOARD_W / 2 : DEBUG_CAMERA_TARGET_X;
    const startBoardY = kind === 'opening' ? DEBUG_CAMERA_BOARD_H / 2 : DEBUG_CAMERA_TARGET_Y;
    const targetBoardX = kind === 'opening' ? DEBUG_CAMERA_TARGET_X : DEBUG_CAMERA_BOARD_W / 2;
    const targetBoardY = kind === 'opening' ? DEBUG_CAMERA_TARGET_Y : DEBUG_CAMERA_BOARD_H / 2;
    const zoomRatio = targetZoom / startZoom;

    this.applyCameraPreviewPose(stage, board, badge, startZoom, startBoardX, startBoardY);

    const startMs = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - startMs) / curve.durationMs));
      const eased = evalSoloCurve(t, curve);
      const curZoom = startZoom * Math.pow(zoomRatio, eased);
      const curBoardX = startBoardX + (targetBoardX - startBoardX) * eased;
      const curBoardY = startBoardY + (targetBoardY - startBoardY) * eased;
      this.applyCameraPreviewPose(stage, board, badge, curZoom, curBoardX, curBoardY);
      if (svgSlot) svgSlot.innerHTML = renderDebugCurveSvg(curve, t < 1 ? t : undefined);
      if (t >= 1) {
        if (kind === 'opening') this.openingPreviewRafId = null;
        else this.winPreviewRafId = null;
        return;
      }
      const rafId = requestAnimationFrame(step);
      if (kind === 'opening') this.openingPreviewRafId = rafId;
      else this.winPreviewRafId = rafId;
    };
    const rafId = requestAnimationFrame(step);
    if (kind === 'opening') this.openingPreviewRafId = rafId;
    else this.winPreviewRafId = rafId;
  }
}
