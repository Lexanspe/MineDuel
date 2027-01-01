import type { SoundEngine } from '../audio/soundEngine';
import { BoardAnimationController } from '../canvas/boardAnimations';
import { BoardRenderer } from '../canvas/boardRenderer';
import {
  DEFAULT_BOARD_COLORS,
  DEFAULT_NUMBER_COLOR_MODE,
  type BoardColors,
  type NumberColorMode,
  type UiTheme,
} from '../settings/preferences';
import { SoloGameSession } from '../solo/soloEngine';
import { escapeHtml } from '../views/format';
import { copyTextToClipboard } from '../views/roomView';
import { getWinterPalette, WINTER_PALETTES } from './winterPalettes';
import { filterWinterPresets, WINTER_PRESETS } from './winterPresets';
import { winterThemeEngine } from './winterThemeEngine';
import {
  WINTER_ACCENT_OVERLAYS,
  WINTER_BOARD_PATTERNS,
  WINTER_CATEGORIES,
  WINTER_FAIL_ANIMS,
  WINTER_FLAG_ANIMS,
  WINTER_REVEAL_ANIMS,
  WINTER_SFX_PACKS,
  WINTER_SNOW_EFFECTS,
  WINTER_SURFACE_STYLES,
  WINTER_WIN_ANIMS,
  type ResolvedWinterTheme,
  type WinterCategory,
  type WinterCatalogOption,
  type WinterLayerOverrides,
  type WinterPreset,
} from './winterTypes';

type FilterCategory = 'all' | 'favorites' | WinterCategory;

const SHORT_CATEGORY = new Map(WINTER_CATEGORIES.map((c) => [c.id, c.shortLabel]));
const SHORT_SNOW = new Map(WINTER_SNOW_EFFECTS.map((o) => [o.id, o.shortLabel]));
const SHORT_PATTERN = new Map(WINTER_BOARD_PATTERNS.map((o) => [o.id, o.shortLabel]));
const SHORT_SFX = new Map(WINTER_SFX_PACKS.map((o) => [o.id, o.shortLabel]));
const SHORT_ACCENT = new Map(WINTER_ACCENT_OVERLAYS.map((o) => [o.id, o.shortLabel]));

const SANDBOX_CONFIG = Object.freeze({ width: 9, height: 9, mines: 10 });

function renderSelectOptions<T extends string>(
  options: readonly WinterCatalogOption<T>[],
  selected: T,
): string {
  return options
    .map(
      (opt) =>
        `<option value="${escapeHtml(opt.id)}"${opt.id === selected ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`,
    )
    .join('');
}

export class WinterLabPanelController {
  private category: FilterCategory = 'all';
  private searchQuery = '';
  private copyStatus = '';
  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private sandboxSession: SoloGameSession | null = null;
  private sandboxRenderer: BoardRenderer | null = null;
  private sandboxCanvas: HTMLCanvasElement | null = null;
  private sandboxRafId: number | null = null;
  private boundRoot: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly isAnimationsEnabled: () => boolean,
    private readonly sound?: SoundEngine,
    private readonly getUiTheme?: () => UiTheme,
    private readonly getBoardColors?: () => BoardColors,
    private readonly getNumberColorMode?: () => NumberColorMode,
    private readonly onToggleUiTheme?: () => void,
  ) {}

  private ensureSession(): SoloGameSession {
    if (!this.sandboxSession) {
      this.sandboxSession = new SoloGameSession({
        mode: 'no_guess',
        boardConfig: { ...SANDBOX_CONFIG },
        startTimerImmediately: false,
      });
    }
    return this.sandboxSession;
  }

  private resetSandboxBoard(root: HTMLElement | null): void {
    this.sandboxSession = new SoloGameSession({
      mode: 'no_guess',
      boardConfig: { ...SANDBOX_CONFIG },
      startTimerImmediately: false,
    });
    this.sandboxRenderer?.resetAnimations();
    this.paintSandbox(root);
  }

  private getFilteredPresets(): WinterPreset[] {
    const state = winterThemeEngine.getState();
    return filterWinterPresets(WINTER_PRESETS, {
      category: this.category,
      query: this.searchQuery,
      favorites: state.favorites,
    });
  }

  private renderPresetCard(preset: WinterPreset, resolved: ResolvedWinterTheme, favorites: Set<string>): string {
    const p = getWinterPalette(preset.paletteId);
    const isActive = resolved.enabled && resolved.preset.id === preset.id;
    const isFav = favorites.has(preset.id);
    const catLabel = SHORT_CATEGORY.get(preset.category) ?? preset.category;
    const snowLabel = SHORT_SNOW.get(preset.snowEffect) ?? preset.snowEffect;
    const patternLabel = SHORT_PATTERN.get(preset.boardPattern) ?? preset.boardPattern;
    const sfxLabel = SHORT_SFX.get(preset.sfxPack) ?? preset.sfxPack;
    const accentLabel = SHORT_ACCENT.get(preset.accentOverlay) ?? preset.accentOverlay;

    return `
      <div
        class="winter-preset-card${isActive ? ' is-active' : ''}"
        role="button"
        tabindex="0"
        data-winter-preset="${escapeHtml(preset.id)}"
        aria-pressed="${isActive ? 'true' : 'false'}"
        aria-label="Apply ${escapeHtml(preset.name)} preset"
      >
        <div class="winter-preset-card-top">
          <div class="winter-preset-title-wrap">
            <span class="winter-preset-name">${escapeHtml(preset.name)}</span>
            <span class="winter-cat-tag">${escapeHtml(catLabel)}</span>
            ${isActive ? '<span class="winter-active-badge">Active</span>' : ''}
          </div>
          <button
            type="button"
            class="winter-fav-btn${isFav ? ' is-fav' : ''}"
            data-winter-fav="${escapeHtml(preset.id)}"
            aria-label="${isFav ? 'Remove from favorites' : 'Add to favorites'}"
            aria-pressed="${isFav ? 'true' : 'false'}"
            title="${isFav ? 'Unfavorite' : 'Favorite'}"
          >${isFav ? '★' : '☆'}</button>
        </div>
        <div class="winter-swatch-strip" aria-hidden="true">
          <span style="background:${p.bg}" title="Background"></span>
          <span style="background:${p.surface}" title="Surface"></span>
          <span style="background:${p.boardUnrevealed}" title="Tile"></span>
          <span style="background:${p.accent}" title="Accent"></span>
          <span style="background:${p.flagColor}" title="Flag"></span>
        </div>
        <p class="winter-preset-vibe">${escapeHtml(preset.vibe)}</p>
        <div class="winter-preset-meta mono">
          <span class="winter-layer-chip" title="Snow effect">❄ ${escapeHtml(snowLabel)}</span>
          <span class="winter-layer-chip" title="Board pattern">▦ ${escapeHtml(patternLabel)}</span>
          <span class="winter-layer-chip" title="SFX pack">♪ ${escapeHtml(sfxLabel)}</span>
          ${preset.accentOverlay !== 'none' ? `<span class="winter-layer-chip" title="Accent overlay">✦ ${escapeHtml(accentLabel)}</span>` : ''}
        </div>
      </div>
    `;
  }

  private renderPresetGridHtml(): string {
    const state = winterThemeEngine.getState();
    const resolved = winterThemeEngine.getResolved();
    const favSet = new Set(state.favorites);
    const list = this.getFilteredPresets();
    if (list.length === 0) {
      return `<div class="winter-empty-state muted">No presets match this filter. Try clearing the search box or switching categories.</div>`;
    }
    return list.map((preset) => this.renderPresetCard(preset, resolved, favSet)).join('');
  }

  private renderCategoryChipsHtml(): string {
    const favCount = winterThemeEngine.getState().favorites.length;
    const chips: Array<{ id: FilterCategory; label: string; count?: number }> = [
      { id: 'all', label: 'All', count: WINTER_PRESETS.length },
      ...WINTER_CATEGORIES.map((c) => ({
        id: c.id as FilterCategory,
        label: c.shortLabel,
        count: WINTER_PRESETS.filter((p) => p.category === c.id).length,
      })),
      { id: 'favorites', label: 'Favorites', count: favCount },
    ];
    return chips
      .map((chip) => {
        const active = chip.id === this.category;
        return `<button type="button" class="filter-chip winter-cat-chip${active ? ' is-active' : ''}" data-winter-cat="${chip.id}" aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(chip.label)} <span class="mono winter-chip-count">${chip.count}</span></button>`;
      })
      .join('');
  }

  render(): string {
    const state = winterThemeEngine.getState();
    const resolved = winterThemeEngine.getResolved();
    const uiTheme = this.getUiTheme?.() ?? 'classic';
    const soundOff =
      this.sound &&
      typeof this.sound.getPreset === 'function' &&
      typeof this.sound.getVolume === 'function'
        ? this.sound.getPreset() === 'off' || this.sound.getVolume() <= 0.001
        : false;
    const paletteOptions = WINTER_PALETTES.map(
      (p) => `<option value="${escapeHtml(p.id)}"${p.id === resolved.palette.id ? ' selected' : ''}>${escapeHtml(p.name)}${p.isLight ? ' (Light)' : ''}</option>`,
    ).join('');

    return `
      <div class="winter-lab-wrap stack" id="winter-lab-root">
        <div class="play-card winter-quick-bar" role="region" aria-label="Winter theme quick controls">
          <div class="winter-quick-left">
            <button
              type="button"
              role="switch"
              class="toggle-switch${state.enabled ? ' is-checked' : ''}"
              id="btn-winter-enable"
              aria-checked="${state.enabled ? 'true' : 'false'}"
              aria-label="Enable Winter Theme"
            ><span class="toggle-switch-thumb" aria-hidden="true"></span></button>
            <div class="winter-quick-status">
              <strong id="winter-active-name">${escapeHtml(state.enabled ? resolved.preset.name : 'Winter Theme Off')}</strong>
              <span class="mono muted winter-active-sub" id="winter-active-sub">${
                state.enabled
                  ? `${resolved.hasOverrides ? 'Custom Mix · ' : ''}${SHORT_CATEGORY.get(resolved.preset.category) ?? resolved.preset.category}`
                  : 'Default MineDuel theme active'
              }</span>
            </div>
          </div>
          <div class="winter-quick-actions">
            <button type="button" class="btn btn-sm" id="btn-winter-prev" title="Previous preset">← Prev</button>
            <button type="button" class="btn btn-sm" id="btn-winter-next" title="Next preset">Next →</button>
            <button type="button" class="btn btn-sm" id="btn-winter-rand-preset">Random Preset</button>
            <button type="button" class="btn btn-sm" id="btn-winter-rand-mix">Random Mix</button>
            <button type="button" class="btn btn-sm" id="btn-winter-copy-json">${escapeHtml(this.copyStatus || 'Copy JSON')}</button>
            <button type="button" class="btn btn-danger btn-sm" id="btn-winter-reset">Off / Reset Default</button>
          </div>
        </div>

        <div class="winter-workbench-grid">
          <section class="play-card winter-sandbox-card stack" aria-label="Interactive Winter sandbox board">
            <div class="play-card-head">
              <h2 class="play-card-title">Live Sandbox Board</h2>
              <div class="row" style="gap:6px">
                <button type="button" class="btn btn-sm" id="btn-winter-sandbox-style">${uiTheme === 'clean' ? 'Style: Clean' : 'Style: Classic'}</button>
                <button type="button" class="btn btn-sm" id="btn-winter-sandbox-new">New 9×9</button>
              </div>
            </div>
            <div class="winter-sandbox-stage">
              <div class="board-viewport is-live winter-sandbox-viewport" id="winter-sandbox-viewport">
                <canvas id="winter-sandbox-canvas"></canvas>
              </div>
            </div>
            <div class="winter-fx-test-group">
              <div class="settings-group-label" style="margin:0">Trigger Board FX + SFX</div>
              <div class="winter-fx-btn-row">
                <button type="button" class="btn btn-sm" data-winter-fx="reveal">Reveal FX</button>
                <button type="button" class="btn btn-sm" data-winter-fx="chord">Chord FX</button>
                <button type="button" class="btn btn-sm" data-winter-fx="flag">Flag FX</button>
                <button type="button" class="btn btn-sm" data-winter-fx="win">Win FX</button>
                <button type="button" class="btn btn-sm" data-winter-fx="fail">Fail FX</button>
              </div>
            </div>
            <div class="winter-fx-test-group">
              <div class="settings-group-label" style="margin:0">Test Sound <span class="mono muted" id="winter-sfx-pack-label">${escapeHtml(SHORT_SFX.get(resolved.sfxPack) ?? resolved.sfxPack)}</span></div>
              <div class="winter-fx-btn-row">
                <button type="button" class="btn btn-sm" data-winter-sfx-test="reveal">Reveal</button>
                <button type="button" class="btn btn-sm" data-winter-sfx-test="cascade">Cascade</button>
                <button type="button" class="btn btn-sm" data-winter-sfx-test="chord">Chord</button>
                <button type="button" class="btn btn-sm" data-winter-sfx-test="flag">Flag</button>
                <button type="button" class="btn btn-sm" data-winter-sfx-test="win">Win</button>
                <button type="button" class="btn btn-sm" data-winter-sfx-test="fail">Fail</button>
              </div>
              <p class="muted winter-sfx-hint" id="winter-sfx-muted-hint"${soundOff ? '' : ' hidden'}>Master SFX is currently muted in Settings (preset Off or volume 0%). Raise volume in Settings → Audio to audition sounds.</p>
            </div>
          </section>

          <section class="play-card winter-mixer-card stack" aria-label="Mix and match Winter layers">
            <div class="play-card-head">
              <h2 class="play-card-title">Mix &amp; Match Layers</h2>
              <button type="button" class="btn btn-sm" id="btn-winter-clear-overrides"${resolved.hasOverrides ? '' : ' disabled'}>Clear Overrides</button>
            </div>

            <div class="winter-override-grid">
              <label class="winter-select-field">
                <span>Palette (${WINTER_PALETTES.length})</span>
                <select class="winter-select" data-winter-override="paletteId">${paletteOptions}</select>
              </label>
              <label class="winter-select-field">
                <span>Surface Style</span>
                <select class="winter-select" data-winter-override="surfaceStyle">${renderSelectOptions(WINTER_SURFACE_STYLES, resolved.surfaceStyle)}</select>
              </label>
              <label class="winter-select-field">
                <span>Board Pattern</span>
                <select class="winter-select" data-winter-override="boardPattern">${renderSelectOptions(WINTER_BOARD_PATTERNS, resolved.boardPattern)}</select>
              </label>
              <label class="winter-select-field">
                <span>Snow / Ambient</span>
                <select class="winter-select" data-winter-override="snowEffect">${renderSelectOptions(WINTER_SNOW_EFFECTS, resolved.snowEffect)}</select>
              </label>
              <label class="winter-select-field">
                <span>Reveal Anim</span>
                <select class="winter-select" data-winter-override="revealAnim">${renderSelectOptions(WINTER_REVEAL_ANIMS, resolved.revealAnim)}</select>
              </label>
              <label class="winter-select-field">
                <span>Flag Anim</span>
                <select class="winter-select" data-winter-override="flagAnim">${renderSelectOptions(WINTER_FLAG_ANIMS, resolved.flagAnim)}</select>
              </label>
              <label class="winter-select-field">
                <span>Win Anim</span>
                <select class="winter-select" data-winter-override="winAnim">${renderSelectOptions(WINTER_WIN_ANIMS, resolved.winAnim)}</select>
              </label>
              <label class="winter-select-field">
                <span>Fail Anim</span>
                <select class="winter-select" data-winter-override="failAnim">${renderSelectOptions(WINTER_FAIL_ANIMS, resolved.failAnim)}</select>
              </label>
              <label class="winter-select-field">
                <span>Winter SFX Pack</span>
                <select class="winter-select" data-winter-override="sfxPack">${renderSelectOptions(WINTER_SFX_PACKS, resolved.sfxPack)}</select>
              </label>
              <label class="winter-select-field">
                <span>Accent Overlay</span>
                <select class="winter-select" data-winter-override="accentOverlay">${renderSelectOptions(WINTER_ACCENT_OVERLAYS, resolved.accentOverlay)}</select>
              </label>
            </div>

            <div class="winter-switch-row">
              <span>Board Hover Glow</span>
              <button
                type="button"
                role="switch"
                class="toggle-switch${resolved.hoverGlow ? ' is-checked' : ''}"
                id="btn-winter-hover-glow"
                aria-checked="${resolved.hoverGlow ? 'true' : 'false'}"
                aria-label="Board hover glow"
              ><span class="toggle-switch-thumb" aria-hidden="true"></span></button>
            </div>

            <div class="winter-sliders-block">
              <div class="winter-slider-row">
                <label for="winter-slider-density">Snow Density</label>
                <input type="range" id="winter-slider-density" data-winter-intensity="snowDensity" min="0" max="1.5" step="0.05" value="${resolved.intensity.snowDensity.toFixed(2)}" />
                <span class="mono" data-winter-intensity-val="snowDensity">${Math.round(resolved.intensity.snowDensity * 100)}%</span>
              </div>
              <div class="winter-slider-row">
                <label for="winter-slider-speed">Snow Speed</label>
                <input type="range" id="winter-slider-speed" data-winter-intensity="snowSpeed" min="0.25" max="2.0" step="0.05" value="${resolved.intensity.snowSpeed.toFixed(2)}" />
                <span class="mono" data-winter-intensity-val="snowSpeed">${resolved.intensity.snowSpeed.toFixed(2)}×</span>
              </div>
              <div class="winter-slider-row">
                <label for="winter-slider-glow">Blur / Glow</label>
                <input type="range" id="winter-slider-glow" data-winter-intensity="glowStrength" min="0" max="1.5" step="0.05" value="${resolved.intensity.glowStrength.toFixed(2)}" />
                <span class="mono" data-winter-intensity-val="glowStrength">${Math.round(resolved.intensity.glowStrength * 100)}%</span>
              </div>
              <div class="winter-slider-row">
                <label for="winter-slider-sfx">SFX Volume Mod</label>
                <input type="range" id="winter-slider-sfx" data-winter-intensity="sfxVolumeScale" min="0.2" max="1.5" step="0.05" value="${resolved.intensity.sfxVolumeScale.toFixed(2)}" />
                <span class="mono" data-winter-intensity-val="sfxVolumeScale">${Math.round(resolved.intensity.sfxVolumeScale * 100)}%</span>
              </div>
              <div class="winter-slider-row">
                <label for="winter-slider-snap">Anim Snappiness</label>
                <input type="range" id="winter-slider-snap" data-winter-intensity="animSnappiness" min="0.5" max="2.0" step="0.05" value="${resolved.intensity.animSnappiness.toFixed(2)}" />
                <span class="mono" data-winter-intensity-val="animSnappiness">${resolved.intensity.animSnappiness.toFixed(2)}×</span>
              </div>
              <div class="winter-switch-row">
                <span>Reduced Motion / Low Perf</span>
                <button
                  type="button"
                  role="switch"
                  class="toggle-switch${resolved.intensity.reducedMotion ? ' is-checked' : ''}"
                  id="btn-winter-reduced-motion"
                  aria-checked="${resolved.intensity.reducedMotion ? 'true' : 'false'}"
                  aria-label="Reduced motion and low performance mode"
                ><span class="toggle-switch-thumb" aria-hidden="true"></span></button>
              </div>
            </div>
          </section>
        </div>

        <section class="play-card winter-catalog-card stack" aria-label="Winter preset browser">
          <div class="winter-catalog-head">
            <div class="winter-cat-chips" id="winter-cat-chips" role="group" aria-label="Filter Winter presets by category">
              ${this.renderCategoryChipsHtml()}
            </div>
            <input
              type="search"
              class="winter-search-input"
              id="winter-search-input"
              placeholder="Search ${WINTER_PRESETS.length} presets (name, vibe, snow, SFX)..."
              value="${escapeHtml(this.searchQuery)}"
              aria-label="Search Winter presets"
            />
          </div>
          <div class="winter-preset-count mono muted" id="winter-preset-count">Showing ${this.getFilteredPresets().length} of ${WINTER_PRESETS.length} presets — click any card to apply live across the entire app</div>
          <div class="winter-preset-grid" id="winter-preset-grid">
            ${this.renderPresetGridHtml()}
          </div>
        </section>
      </div>
    `;
  }

  private ensureSandboxRenderer(canvas: HTMLCanvasElement, root: HTMLElement): BoardRenderer | null {
    if (this.sandboxRenderer && this.sandboxCanvas === canvas) return this.sandboxRenderer;
    this.sandboxRenderer?.destroy();
    this.sandboxCanvas = canvas;
    try {
      this.sandboxRenderer = new BoardRenderer(canvas, {
        interactive: true,
        maxWidthPx: 320,
        maxHeightPx: 320,
        anim: new BoardAnimationController({ pacing: 'default' }),
        callbacks: {
          onReveal: (x, y) => {
            const session = this.ensureSession();
            this.sound?.unlock();
            const out = session.reveal(x, y);
            if (out.changed) {
              if (out.event) this.sound?.play(out.event, { fatal: out.fatalMineHit });
              if (out.won) {
                this.sound?.play('win');
                this.sandboxRenderer?.triggerRoundFinish('win', performance.now());
              }
              this.paintSandbox(root);
              this.startSandboxLoop(root);
            }
          },
          onFlag: (x, y) => {
            const session = this.ensureSession();
            this.sound?.unlock();
            const out = session.toggleFlag(x, y);
            if (out.changed) {
              if (out.event) this.sound?.play(out.event);
              this.paintSandbox(root);
              this.startSandboxLoop(root);
            }
          },
          onChord: (x, y) => {
            const session = this.ensureSession();
            this.sound?.unlock();
            const out = session.chord(x, y);
            if (out.changed) {
              if (out.event) this.sound?.play(out.event, { fatal: out.fatalMineHit });
              if (out.won) {
                this.sound?.play('win');
                this.sandboxRenderer?.triggerRoundFinish('win', performance.now());
              }
              this.paintSandbox(root);
              this.startSandboxLoop(root);
            }
          },
          isInputEnabled: () => true,
          isAnimationsEnabled: () => this.isAnimationsEnabled(),
          getUiTheme: () => this.getUiTheme?.() ?? 'classic',
          getBoardColors: () => this.getBoardColors?.() ?? DEFAULT_BOARD_COLORS,
          getNumberColorMode: () => this.getNumberColorMode?.() ?? DEFAULT_NUMBER_COLOR_MODE,
        },
      });
      return this.sandboxRenderer;
    } catch {
      this.sandboxRenderer = null;
      this.sandboxCanvas = null;
      return null;
    }
  }

  private paintSandbox(root: HTMLElement | null): void {
    if (!root) return;
    const canvas = root.querySelector('#winter-sandbox-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    const renderer = this.ensureSandboxRenderer(canvas, root);
    if (!renderer) return;
    const session = this.ensureSession();
    const snap = session.getSnapshot();
    renderer.render(session.getRenderData(snap.status !== 'PLAYING', performance.now()));
  }

  private startSandboxLoop(root: HTMLElement | null): void {
    if (this.sandboxRafId !== null || typeof requestAnimationFrame !== 'function' || !root) return;
    const tick = () => {
      if (!this.sandboxRenderer || !this.boundRoot) {
        this.sandboxRafId = null;
        return;
      }
      this.paintSandbox(this.boundRoot);
      const stillAnimating = Boolean(this.sandboxRenderer.hasActiveAnimations(performance.now()));
      const needsAmbientPulse =
        winterThemeEngine.isEnabled() &&
        !winterThemeEngine.getResolved().intensity.reducedMotion &&
        (winterThemeEngine.getResolved().boardPattern === 'aurora_border_pulse' ||
          winterThemeEngine.getResolved().boardPattern === 'micro_sparkle_hover');
      if (!stillAnimating && !needsAmbientPulse) {
        this.sandboxRafId = null;
        return;
      }
      this.sandboxRafId = requestAnimationFrame(tick);
    };
    this.sandboxRafId = requestAnimationFrame(tick);
  }

  private stopSandboxLoop(): void {
    if (this.sandboxRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.sandboxRafId);
    }
    this.sandboxRafId = null;
  }

  setUiTheme(theme: UiTheme, root: HTMLElement): void {
    this.sandboxRenderer?.setUiTheme(theme);
    const btn = root.querySelector('#btn-winter-sandbox-style');
    if (btn) btn.textContent = theme === 'clean' ? 'Style: Clean' : 'Style: Classic';
    this.paintSandbox(root);
  }

  setBoardColors(colors: BoardColors, root: HTMLElement): void {
    this.sandboxRenderer?.setBoardColors(colors);
    this.paintSandbox(root);
  }

  setNumberColorMode(mode: NumberColorMode, root: HTMLElement): void {
    this.sandboxRenderer?.setNumberColorMode(mode);
    this.paintSandbox(root);
  }

  setAnimationsEnabled(enabled: boolean, root: HTMLElement): void {
    this.sandboxRenderer?.setAnimationsEnabled(enabled);
    this.paintSandbox(root);
  }

  refreshTheme(root: HTMLElement): void {
    this.sandboxRenderer?.refreshTheme();
    this.syncState(root);
  }

  private bindPresetGrid(container: Element): void {
    container.querySelectorAll<HTMLElement>('[data-winter-fav]')?.forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.dataset.winterFav;
        if (id) winterThemeEngine.toggleFavorite(id);
      });
    });
    container.querySelectorAll<HTMLElement>('[data-winter-preset]')?.forEach((card) => {
      const apply = () => {
        const id = card.dataset.winterPreset;
        if (id) winterThemeEngine.selectPreset(id);
      };
      card.addEventListener('click', apply);
      card.addEventListener('keydown', (ev) => {
        const key = (ev as KeyboardEvent).key;
        if (key === 'Enter' || key === ' ') {
          ev.preventDefault();
          apply();
        }
      });
    });
  }

  private bindCategoryChips(container: Element, root: HTMLElement): void {
    container.querySelectorAll<HTMLButtonElement>('[data-winter-cat]')?.forEach((chip) => {
      chip.addEventListener('click', () => {
        const next = chip.dataset.winterCat as FilterCategory | undefined;
        if (!next || next === this.category) return;
        this.category = next;
        this.refreshPresetList(root);
        this.syncCategoryChips(root);
      });
    });
  }

  private syncCategoryChips(root: HTMLElement): void {
    const chipsWrap = root.querySelector('#winter-cat-chips');
    if (chipsWrap) {
      chipsWrap.innerHTML = this.renderCategoryChipsHtml();
      this.bindCategoryChips(chipsWrap, root);
    }
  }

  private refreshPresetList(root: HTMLElement): void {
    const grid = root.querySelector('#winter-preset-grid');
    if (grid) {
      grid.innerHTML = this.renderPresetGridHtml();
      this.bindPresetGrid(grid);
    }
    const countEl = root.querySelector('#winter-preset-count');
    if (countEl) {
      countEl.textContent = `Showing ${this.getFilteredPresets().length} of ${WINTER_PRESETS.length} presets — click any card to apply live across the entire app`;
    }
  }

  syncState(root: HTMLElement): void {
    const state = winterThemeEngine.getState();
    const resolved = winterThemeEngine.getResolved();

    const enableBtn = root.querySelector('#btn-winter-enable');
    if (enableBtn) {
      enableBtn.classList.toggle('is-checked', state.enabled);
      enableBtn.setAttribute('aria-checked', state.enabled ? 'true' : 'false');
    }
    const nameEl = root.querySelector('#winter-active-name');
    if (nameEl) {
      nameEl.textContent = state.enabled ? resolved.preset.name : 'Winter Theme Off';
    }
    const subEl = root.querySelector('#winter-active-sub');
    if (subEl) {
      subEl.textContent = state.enabled
        ? `${resolved.hasOverrides ? 'Custom Mix · ' : ''}${SHORT_CATEGORY.get(resolved.preset.category) ?? resolved.preset.category}`
        : 'Default MineDuel theme active';
    }
    const clearBtn = root.querySelector('#btn-winter-clear-overrides') as HTMLButtonElement | null;
    if (clearBtn) clearBtn.disabled = !resolved.hasOverrides;

    const sfxLabel = root.querySelector('#winter-sfx-pack-label');
    if (sfxLabel) sfxLabel.textContent = SHORT_SFX.get(resolved.sfxPack) ?? resolved.sfxPack;

    const mutedHint = root.querySelector('#winter-sfx-muted-hint') as HTMLElement | null;
    if (mutedHint) {
      mutedHint.hidden = !(
        this.sound &&
        typeof this.sound.getPreset === 'function' &&
        typeof this.sound.getVolume === 'function' &&
        (this.sound.getPreset() === 'off' || this.sound.getVolume() <= 0.001)
      );
    }

    const hoverBtn = root.querySelector('#btn-winter-hover-glow');
    if (hoverBtn) {
      hoverBtn.classList.toggle('is-checked', resolved.hoverGlow);
      hoverBtn.setAttribute('aria-checked', resolved.hoverGlow ? 'true' : 'false');
    }
    const rmBtn = root.querySelector('#btn-winter-reduced-motion');
    if (rmBtn) {
      rmBtn.classList.toggle('is-checked', resolved.intensity.reducedMotion);
      rmBtn.setAttribute('aria-checked', resolved.intensity.reducedMotion ? 'true' : 'false');
    }

    const selectValues: Record<string, string> = {
      paletteId: resolved.palette.id,
      surfaceStyle: resolved.surfaceStyle,
      boardPattern: resolved.boardPattern,
      snowEffect: resolved.snowEffect,
      revealAnim: resolved.revealAnim,
      flagAnim: resolved.flagAnim,
      winAnim: resolved.winAnim,
      failAnim: resolved.failAnim,
      sfxPack: resolved.sfxPack,
      accentOverlay: resolved.accentOverlay,
    };
    root.querySelectorAll<HTMLSelectElement>('[data-winter-override]')?.forEach((sel) => {
      const key = sel.dataset.winterOverride;
      if (key && selectValues[key] !== undefined && sel.value !== selectValues[key]) {
        sel.value = selectValues[key]!;
      }
    });

    const formatIntensity = (key: string, val: number): string =>
      key === 'snowSpeed' || key === 'animSnappiness'
        ? `${val.toFixed(2)}×`
        : `${Math.round(val * 100)}%`;

    root.querySelectorAll<HTMLInputElement>('[data-winter-intensity]')?.forEach((input) => {
      const key = input.dataset.winterIntensity as keyof typeof resolved.intensity | undefined;
      if (!key) return;
      const val = Number(resolved.intensity[key]);
      if (typeof document === 'undefined' || document.activeElement !== input) {
        input.value = val.toFixed(2);
      }
      const valEl = root.querySelector(`[data-winter-intensity-val="${key}"]`);
      if (valEl) valEl.textContent = formatIntensity(key, val);
    });

    this.syncCategoryChips(root);
    this.refreshPresetList(root);
    this.paintSandbox(root);
    if (
      state.enabled &&
      !resolved.intensity.reducedMotion &&
      (resolved.boardPattern === 'aurora_border_pulse' ||
        resolved.boardPattern === 'micro_sparkle_hover')
    ) {
      this.startSandboxLoop(root);
    }
  }

  bind(root: HTMLElement): void {
    this.boundRoot = root;
    this.unsubscribe?.();
    this.unsubscribe = winterThemeEngine.subscribe(() => {
      if (this.boundRoot) {
        this.syncState(this.boundRoot);
      }
    });

    root.querySelector('#btn-winter-enable')?.addEventListener('click', () => {
      winterThemeEngine.setEnabled(!winterThemeEngine.isEnabled());
    });
    root.querySelector('#btn-winter-reset')?.addEventListener('click', () => {
      winterThemeEngine.resetToDefault();
    });
    root.querySelector('#btn-winter-prev')?.addEventListener('click', () => {
      winterThemeEngine.stepPreset(-1, this.getFilteredPresets().map((p) => p.id));
    });
    root.querySelector('#btn-winter-next')?.addEventListener('click', () => {
      winterThemeEngine.stepPreset(1, this.getFilteredPresets().map((p) => p.id));
    });
    root.querySelector('#btn-winter-rand-preset')?.addEventListener('click', () => {
      winterThemeEngine.randomizePreset();
    });
    root.querySelector('#btn-winter-rand-mix')?.addEventListener('click', () => {
      winterThemeEngine.randomizeMix();
    });
    root.querySelector('#btn-winter-clear-overrides')?.addEventListener('click', () => {
      winterThemeEngine.clearOverrides();
    });
    root.querySelector('#btn-winter-copy-json')?.addEventListener('click', () => {
      void copyTextToClipboard(winterThemeEngine.exportConfigJson()).then((ok) => {
        this.copyStatus = ok ? 'Copied!' : 'Copy failed';
        const btn = root.querySelector('#btn-winter-copy-json');
        if (btn) btn.textContent = this.copyStatus;
        if (this.copyTimer !== null) clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => {
          this.copyTimer = null;
          this.copyStatus = '';
          const curBtn = this.boundRoot?.querySelector('#btn-winter-copy-json');
          if (curBtn) curBtn.textContent = 'Copy JSON';
        }, 2200);
      });
    });

    root.querySelector('#btn-winter-sandbox-new')?.addEventListener('click', () => {
      this.resetSandboxBoard(root);
    });
    root.querySelector('#btn-winter-sandbox-style')?.addEventListener('click', () => {
      this.onToggleUiTheme?.();
    });

    root.querySelectorAll<HTMLButtonElement>('[data-winter-fx]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const fx = btn.dataset.winterFx as 'reveal' | 'chord' | 'flag' | 'win' | 'fail' | undefined;
        if (!fx) return;
        this.sound?.unlock();
        if (fx === 'fail') {
          this.sound?.play('mineHit', { fatal: true, force: true });
        } else {
          this.sound?.play(fx, { force: true });
        }
        if (!winterThemeEngine.isEnabled()) {
          winterThemeEngine.setEnabled(true);
        }
        this.sandboxRenderer?.triggerWinterTestEffect(fx);
        this.startSandboxLoop(root);
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-winter-sfx-test]')?.forEach((btn) => {
      btn.addEventListener('click', () => {
        const ev = btn.dataset.winterSfxTest;
        if (!ev) return;
        this.sound?.unlock();
        if (ev === 'fail') {
          this.sound?.play('mineHit', { fatal: true, force: true });
        } else if (
          ev === 'reveal' ||
          ev === 'cascade' ||
          ev === 'chord' ||
          ev === 'flag' ||
          ev === 'win'
        ) {
          this.sound?.play(ev, { force: true });
        }
      });
    });

    root.querySelectorAll<HTMLSelectElement>('[data-winter-override]')?.forEach((sel) => {
      sel.addEventListener('change', () => {
        const key = sel.dataset.winterOverride as keyof WinterLayerOverrides | undefined;
        if (!key) return;
        winterThemeEngine.setOverride(key, sel.value as WinterLayerOverrides[typeof key]);
      });
    });

    root.querySelector('#btn-winter-hover-glow')?.addEventListener('click', () => {
      const next = !winterThemeEngine.getResolved().hoverGlow;
      winterThemeEngine.setOverride('hoverGlow', next);
    });
    root.querySelector('#btn-winter-reduced-motion')?.addEventListener('click', () => {
      const next = !winterThemeEngine.getResolved().intensity.reducedMotion;
      winterThemeEngine.setIntensity({ reducedMotion: next });
    });

    root.querySelectorAll<HTMLInputElement>('[data-winter-intensity]')?.forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.winterIntensity as
          | 'snowDensity'
          | 'snowSpeed'
          | 'glowStrength'
          | 'sfxVolumeScale'
          | 'animSnappiness'
          | undefined;
        if (!key) return;
        const val = Number(input.value);
        if (!Number.isFinite(val)) return;
        winterThemeEngine.setIntensity({ [key]: val });
      });
    });

    const chipsWrap = root.querySelector('#winter-cat-chips');
    if (chipsWrap) {
      this.bindCategoryChips(chipsWrap, root);
    }
    const grid = root.querySelector('#winter-preset-grid');
    if (grid) {
      this.bindPresetGrid(grid);
    }
    root.querySelector('#winter-search-input')?.addEventListener('input', (ev) => {
      this.searchQuery = (ev.target as HTMLInputElement).value ?? '';
      this.refreshPresetList(root);
    });

    this.paintSandbox(root);
    if (
      winterThemeEngine.isEnabled() &&
      !winterThemeEngine.getResolved().intensity.reducedMotion &&
      (winterThemeEngine.getResolved().boardPattern === 'aurora_border_pulse' ||
        winterThemeEngine.getResolved().boardPattern === 'micro_sparkle_hover')
    ) {
      this.startSandboxLoop(root);
    }
  }

  destroy(): void {
    this.stopSandboxLoop();
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.sandboxRenderer?.destroy();
    this.sandboxRenderer = null;
    this.sandboxCanvas = null;
    this.boundRoot = null;
  }
}
