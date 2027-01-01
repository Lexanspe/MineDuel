import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  BOARD_PRESETS,
  CUSTOM_BOARD_LIMITS,
  SERIES_LENGTHS,
  getMineCountBounds,
  validateCustomBoardConfig,
  type GameMode,
  type SeriesLength,
} from '@minesweeper/protocol';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, modeLabel } from './format';
import { isImeComposingKeyEvent } from './inputGuard';
import { bindWheelNumberInputs } from './wheelNumberInput';

const ROOM_CODE_COPIED_MS = 1600;
const ROOM_ICON_BACK =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';

function renderCopyButtonContent(label: string, copied: boolean): string {
  if (copied) {
    return '<svg class="room-code-copy-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4 6.4 11.6 12.8 4.8" /></svg><span class="room-code-copy-label">Copied!</span>';
  }
  return `<svg class="room-code-copy-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" /><path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" /></svg><span class="room-code-copy-label">${escapeHtml(label)}</span>`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy for non-HTTPS LAN / ZeroTier contexts.
    }
  }
  if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
    return false;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

export class RoomViewController {
  private copied = false;
  private copiedCode = false;
  private copyCodeEpoch = 0;
  private copyLinkEpoch = 0;
  private copyLinkTimer: ReturnType<typeof setTimeout> | null = null;
  private copyCodeTimer: ReturnType<typeof setTimeout> | null = null;
  private customModeOpen = false;
  private draftRoomCode: string | null = null;
  private draftW = 16;
  private draftH = 16;
  private draftM = 40;
  private boardError = '';
  private disposeWheelInputs: (() => void) | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
    private readonly onLeaveRoom?: () => void,
    private readonly onBack?: () => void,
    private readonly onConvertToTournament?: () => void,
  ) {}

  setCustomModeOpen(open: boolean): void {
    this.customModeOpen = open;
  }

  destroy(): void {
    this.disposeWheelInputs?.();
    this.disposeWheelInputs = null;
    this.copyCodeEpoch += 1;
    this.copyLinkEpoch += 1;
    if (this.copyLinkTimer) {
      clearTimeout(this.copyLinkTimer);
      this.copyLinkTimer = null;
    }
    if (this.copyCodeTimer) {
      clearTimeout(this.copyCodeTimer);
      this.copyCodeTimer = null;
    }
    this.copied = false;
    this.copiedCode = false;
    this.customModeOpen = false;
    this.draftRoomCode = null;
    this.boardError = '';
  }

  render(snap: ClientSnapshot): string {
    const room = snap.room;
    if (!room) return '';
    const me = room.members.find((m) => m.userId === snap.user?.userId);
    const isHost = Boolean(me?.isHost);
    const allReady = room.members.length === 2 && room.members.every((m) => m.ready || m.isHost);
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    const matchedPreset = BOARD_PRESETS.find(
      (p) =>
        room.config.boardConfig.width === p.width &&
        room.config.boardConfig.height === p.height &&
        room.config.boardConfig.mines === p.mines,
    );
    const isCustomSelected = this.customModeOpen || !matchedPreset;

    if (this.draftRoomCode !== room.roomCode || !isCustomSelected) {
      this.draftRoomCode = room.roomCode;
      this.draftW = room.config.boardConfig.width;
      this.draftH = room.config.boardConfig.height;
      this.draftM = room.config.boardConfig.mines;
      this.boardError = '';
    }
    const mineBounds = getMineCountBounds(this.draftW, this.draftH, room.config.mode);

    const isCustomDirty =
      this.draftW !== room.config.boardConfig.width ||
      this.draftH !== room.config.boardConfig.height ||
      this.draftM !== room.config.boardConfig.mines;

    const slotsHtml = [0, 1]
      .map((i) => {
        const m = room.members[i];
        if (!m) {
          return `
            <div class="room-player-row is-open">
              <span class="muted">Waiting for opponent...</span>
              <span class="room-status-tag is-open">Open</span>
            </div>
          `;
        }
        const statusCls = !m.connected
          ? 'is-offline'
          : m.isHost
            ? 'is-host'
            : m.ready
              ? 'is-ready'
              : 'is-not-ready';
        const statusLabel = !m.connected
          ? 'Offline'
          : m.isHost
            ? 'Host'
            : m.ready
              ? 'Ready'
              : 'Not Ready';
        const showLeftHostBadge = m.isHost && !m.connected;
        const canKick = isHost && !m.isHost && room.status === 'LOBBY';
        return `
          <div class="room-player-row">
            <div class="room-player-meta">
              <strong class="room-player-name">${escapeHtml(m.username)}</strong>${m.isGuest ? '<span class="room-player-guest">(Guest)</span>' : ''}${showLeftHostBadge ? '<span class="room-host-badge">Host</span>' : ''}
            </div>
            <div class="room-player-actions">
              <span class="room-status-tag ${statusCls}">${statusLabel}</span>
              ${canKick ? `<button type="button" class="btn btn-sm room-kick-btn" data-room-kick="${escapeHtml(m.userId)}" aria-label="Kick ${escapeHtml(m.username)} from room">Kick</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    const presetButtons = isHost
      ? `<div class="room-preset-grid" role="group" aria-label="Board preset">
          ${BOARD_PRESETS.map((p) => {
            const active = !this.customModeOpen && matchedPreset?.id === p.id;
            return `<button class="room-preset-btn${active ? ' is-active' : ''}" type="button" data-room-preset="${p.id}" aria-pressed="${active ? 'true' : 'false'}"><span class="room-preset-label">${p.label}</span><span class="room-preset-dim mono">${p.width}×${p.height}/${p.mines}</span></button>`;
          }).join('')}
          <button class="room-preset-btn${isCustomSelected ? ' is-active' : ''}" type="button" data-room-preset="custom" aria-pressed="${isCustomSelected ? 'true' : 'false'}"><span class="room-preset-label">Custom</span><span class="room-preset-dim mono">${isCustomSelected ? `${this.draftW}×${this.draftH}/${this.draftM}` : 'W×H/M'}</span></button>
        </div>`
      : '';

    return `
      <div class="room-page">
        <div class="submenu-top-bar">
          <button type="button" class="submenu-back-btn" id="btn-room-back" aria-label="Back to previous menu" title="Back">
            ${ROOM_ICON_BACK}<span>Back</span>
          </button>
        </div>
        <section class="play-card room-card">
          <div class="play-card-head">
            <div class="room-title-group">
              <h1 class="play-card-title">Private Room</h1>
              <span class="room-code-display mono${this.copiedCode ? ' is-copied' : ''}" id="room-code-value">${escapeHtml(room.roomCode)}</span>
            </div>
            <span class="room-tier-badge">UNRANKED</span>
          </div>

          <div class="room-invite-actions">
            <button
              type="button"
              class="btn btn-sm room-invite-btn${this.copiedCode ? ' is-copied' : ''}"
              id="btn-copy-code"
              aria-label="${this.copiedCode ? 'Room code copied' : 'Copy room code'}"
              title="${this.copiedCode ? 'Copied!' : 'Copy room code'}"
            >${renderCopyButtonContent('Copy Code', this.copiedCode)}</button>
            <button
              type="button"
              class="btn btn-sm room-invite-btn${this.copied ? ' is-copied' : ''}"
              id="btn-copy-link"
              aria-label="${this.copied ? 'Invite link copied' : 'Copy invite link'}"
              title="${this.copied ? 'Copied!' : 'Copy invite link'}"
            >${renderCopyButtonContent('Copy Invite Link', this.copied)}</button>
            ${
              canShare
                ? `<button type="button" class="btn btn-sm room-invite-btn" id="btn-share-room" aria-label="Share room invite">Share</button>`
                : ''
            }
          </div>

          <div class="room-player-list">${slotsHtml}</div>

          ${
            isHost && (room.bannedUsers?.length ?? 0) > 0
              ? `
                <div class="room-banned-section" id="room-banned-section">
                  <div class="room-banned-head">
                    <span class="room-banned-title">Banned (${room.bannedUsers!.length})</span>
                  </div>
                  <div class="room-banned-list">
                    ${room.bannedUsers!
                      .map(
                        (b) => `
                          <div class="room-banned-row">
                            <span class="room-banned-name">${escapeHtml(b.username)}</span>
                            <button type="button" class="btn btn-sm room-unban-btn" data-room-unban="${escapeHtml(b.userId)}" aria-label="Unban ${escapeHtml(b.username)}">Unban</button>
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
                ? `<button class="btn btn-primary" id="btn-room-start" ${allReady ? '' : 'disabled'}>Start Series</button>`
                : `<button class="btn ${me?.ready ? 'btn-danger' : 'btn-success'}" id="btn-room-ready">${me?.ready ? 'Unready' : 'Ready'}</button>`
            }
            <button class="btn room-leave-btn" id="btn-room-leave">Leave Room</button>
          </div>
        </section>

        <section class="play-card room-card">
          <div class="play-card-head">
            <h2 class="play-card-title">Match Settings</h2>
          </div>
          ${
            isHost
              ? `
                ${
                  room.status === 'LOBBY'
                    ? `
                      <div class="room-format-section">
                        <div class="field">
                          <label>Format</label>
                          <div class="seg-control" role="group" aria-label="Room format">
                            <button type="button" class="seg-btn is-active" id="btn-room-format-1v1" aria-pressed="true">1v1 (Max 2)</button>
                            <button type="button" class="seg-btn" id="btn-room-format-tournament" aria-pressed="false">Tournament (4–16)</button>
                          </div>
                        </div>
                        <p class="muted room-settings-note" style="margin:4px 0 0">Switch to Tournament mode for a 4–16 player single-elimination bracket.</p>
                      </div>
                    `
                    : ''
                }
                ${presetButtons}
                <div class="room-select-row">
                  <div class="field">
                    <label for="room-mode">Mode</label>
                    <select class="select" id="room-mode">
                      <option value="no_guess" ${room.config.mode === 'no_guess' ? 'selected' : ''}>No-Guess</option>
                      <option value="classic" ${room.config.mode === 'classic' ? 'selected' : ''}>Classic (50/50)</option>
                    </select>
                  </div>
                  <div class="field">
                    <label for="room-bestof">Series Length</label>
                    <select class="select" id="room-bestof">
                      ${SERIES_LENGTHS.map(
                        (bo) =>
                          `<option value="${bo}" ${room.config.bestOf === bo ? 'selected' : ''}>Best of ${bo}</option>`,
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
                            <label for="room-width">Width (${CUSTOM_BOARD_LIMITS.minWidth}–${CUSTOM_BOARD_LIMITS.maxWidth})</label>
                            <input class="input mono" type="number" id="room-width" min="${CUSTOM_BOARD_LIMITS.minWidth}" max="${CUSTOM_BOARD_LIMITS.maxWidth}" value="${this.draftW}" />
                          </div>
                          <div class="field">
                            <label for="room-height">Height (${CUSTOM_BOARD_LIMITS.minHeight}–${CUSTOM_BOARD_LIMITS.maxHeight})</label>
                            <input class="input mono" type="number" id="room-height" min="${CUSTOM_BOARD_LIMITS.minHeight}" max="${CUSTOM_BOARD_LIMITS.maxHeight}" value="${this.draftH}" />
                          </div>
                          <div class="field">
                            <label for="room-mines" id="room-mines-label">Mines (${mineBounds.minMines}–${mineBounds.maxMines})</label>
                            <input class="input mono" type="number" id="room-mines" min="${mineBounds.minMines}" max="${mineBounds.maxMines}" value="${this.draftM}" />
                          </div>
                        </div>
                        <div class="toast-error${this.boardError ? '' : ' is-hidden'}" id="room-board-error" style="margin-bottom:0"${this.boardError ? '' : ' hidden'}>${escapeHtml(this.boardError)}</div>
                        <button class="btn btn-sm room-apply-btn" type="button" id="btn-apply-board"${isCustomDirty ? '' : ' disabled'}>Apply Custom Board</button>
                      </div>
                    `
                    : ''
                }
                <p class="muted room-settings-note">Changing settings resets opponent ready status.</p>
              `
              : `
                <div class="room-guest-summary">
                  <div class="room-summary-row"><span class="muted">Mode</span><strong>${modeLabel(room.config.mode)}</strong></div>
                  <div class="room-summary-row"><span class="muted">Board</span><strong class="mono">${room.config.boardConfig.width}×${room.config.boardConfig.height} · ${room.config.boardConfig.mines} mines</strong></div>
                  <div class="room-summary-row"><span class="muted">Series</span><strong>Best of ${room.config.bestOf}</strong></div>
                  <p class="muted room-settings-note">Only the host can change room settings.</p>
                </div>
              `
          }
        </section>
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    this.disposeWheelInputs?.();
    this.disposeWheelInputs = null;
    const room = this.client.getSnapshot().room;
    if (!room) return;

    root.querySelector('#btn-room-back')?.addEventListener('click', () => {
      this.onBack?.();
    });

    root.querySelector('#btn-room-format-tournament')?.addEventListener('click', () => {
      this.onConvertToTournament?.();
    });

    root.querySelector('#btn-copy-link')?.addEventListener('click', () => {
      const shareUrl = `${window.location.origin}${room.sharePath}`;
      const epoch = ++this.copyLinkEpoch;
      void copyTextToClipboard(shareUrl).then((ok) => {
        if (!ok || epoch !== this.copyLinkEpoch) return;
        this.copied = true;
        this.syncCopyLinkUi(root, true, true);
        if (this.copyLinkTimer) clearTimeout(this.copyLinkTimer);
        this.copyLinkTimer = setTimeout(() => {
          this.copyLinkTimer = null;
          this.copied = false;
          this.syncCopyLinkUi(root, false, false);
        }, ROOM_CODE_COPIED_MS);
      });
    });

    root.querySelector('#btn-copy-code')?.addEventListener('click', () => {
      const epoch = ++this.copyCodeEpoch;
      void copyTextToClipboard(room.roomCode).then((ok) => {
        if (!ok || epoch !== this.copyCodeEpoch) return;
        this.copiedCode = true;
        this.syncCopyCodeUi(root, true, true);
        if (this.copyCodeTimer) clearTimeout(this.copyCodeTimer);
        this.copyCodeTimer = setTimeout(() => {
          this.copyCodeTimer = null;
          this.copiedCode = false;
          this.syncCopyCodeUi(root, false, false);
        }, ROOM_CODE_COPIED_MS);
      });
    });

    root.querySelector('#btn-share-room')?.addEventListener('click', () => {
      const shareUrl = `${window.location.origin}${room.sharePath}`;
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        void navigator
          .share({
            title: 'MineDuel Private Room',
            text: `Join my MineDuel room (${room.roomCode})`,
            url: shareUrl,
          })
          .catch(() => {});
      }
    });

    root.querySelector('#btn-room-leave')?.addEventListener('click', () => {
      if (this.onLeaveRoom) {
        this.onLeaveRoom();
        return;
      }
      this.client.leaveRoom();
      window.history.replaceState({}, '', '/');
    });

    root.querySelector('#btn-room-start')?.addEventListener('click', () => {
      this.client.startRoomMatch();
    });

    root.querySelector('#btn-room-ready')?.addEventListener('click', () => {
      const me = this.client.getSnapshot().room?.members.find((m) => m.userId === this.client.getSnapshot().user?.userId);
      this.client.setRoomReady(!me?.ready);
    });

    root.querySelectorAll<HTMLButtonElement>('[data-room-kick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUserId = btn.dataset.roomKick;
        if (targetUserId) {
          this.client.kickRoomPlayer(targetUserId);
        }
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-room-unban]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUserId = btn.dataset.roomUnban;
        if (targetUserId) {
          this.client.unbanRoomPlayer(targetUserId);
        }
      });
    });

    root.querySelector('#room-mode')?.addEventListener('change', (ev) => {
      this.boardError = '';
      this.client.updateRoomConfig({ mode: (ev.target as HTMLSelectElement).value as GameMode });
    });
    root.querySelector('#room-bestof')?.addEventListener('change', (ev) => {
      this.client.updateRoomConfig({ bestOf: Number((ev.target as HTMLSelectElement).value) as SeriesLength });
    });

    root.querySelectorAll('[data-room-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.roomPreset;
        if (id === 'custom') {
          this.customModeOpen = true;
          this.draftRoomCode = room.roomCode;
          this.draftW = room.config.boardConfig.width;
          this.draftH = room.config.boardConfig.height;
          this.draftM = room.config.boardConfig.mines;
          this.boardError = '';
          this.onRerender();
          return;
        }
        const preset = BOARD_PRESETS.find((p) => p.id === id);
        if (!preset) return;
        this.customModeOpen = false;
        this.boardError = '';
        this.client.updateRoomConfig({
          boardConfig: { width: preset.width, height: preset.height, mines: preset.mines },
        });
      });
    });

    const syncApplyDirty = () => {
      const curRoom = this.client.getSnapshot().room;
      const btn = root.querySelector('#btn-apply-board') as HTMLButtonElement | null;
      if (!curRoom || !btn) return;
      const dirty =
        this.draftW !== curRoom.config.boardConfig.width ||
        this.draftH !== curRoom.config.boardConfig.height ||
        this.draftM !== curRoom.config.boardConfig.mines;
      btn.disabled = !dirty;
    };

    const syncBoardError = () => {
      const errEl = root.querySelector('#room-board-error') as HTMLElement | null;
      if (errEl) {
        errEl.textContent = this.boardError;
        errEl.hidden = !this.boardError;
        errEl.classList.toggle('is-hidden', !this.boardError);
      }
    };

    const syncMineBoundsUi = () => {
      const curRoom = this.client.getSnapshot().room;
      if (!curRoom) return;
      const bounds = getMineCountBounds(this.draftW, this.draftH, curRoom.config.mode);
      const minesLabel = root.querySelector('#room-mines-label');
      if (minesLabel) minesLabel.textContent = `Mines (${bounds.minMines}–${bounds.maxMines})`;
      const minesInput = root.querySelector('#room-mines') as HTMLInputElement | null;
      if (minesInput) {
        minesInput.min = String(bounds.minMines);
        minesInput.max = String(bounds.maxMines);
      }
    };

    const applyBoard = () => {
      const curRoom = this.client.getSnapshot().room;
      if (!curRoom) return;
      const w = Number((root.querySelector('#room-width') as HTMLInputElement)?.value);
      const h = Number((root.querySelector('#room-height') as HTMLInputElement)?.value);
      const m = Number((root.querySelector('#room-mines') as HTMLInputElement)?.value);
      this.draftW = w;
      this.draftH = h;
      this.draftM = m;
      const res = validateCustomBoardConfig({ width: w, height: h, mines: m }, curRoom.config.mode);
      if (!res.ok) {
        this.boardError = res.message;
        syncBoardError();
        return;
      }
      this.boardError = '';
      syncBoardError();
      this.client.updateRoomConfig({ boardConfig: res.value });
    };
    root.querySelector('#btn-apply-board')?.addEventListener('click', applyBoard);
    for (const [sel, key] of [
      ['#room-width', 'w'],
      ['#room-height', 'h'],
      ['#room-mines', 'm'],
    ] as const) {
      root.querySelector(sel)?.addEventListener('input', (ev) => {
        const val = Number((ev.target as HTMLInputElement).value);
        if (key === 'w') this.draftW = val;
        else if (key === 'h') this.draftH = val;
        else this.draftM = val;
        this.boardError = '';
        syncBoardError();
        if (key === 'w' || key === 'h') syncMineBoundsUi();
        syncApplyDirty();
      });
      root.querySelector(sel)?.addEventListener('keydown', (ev) => {
        const keyEv = ev as KeyboardEvent;
        if (isImeComposingKeyEvent(keyEv)) return;
        if (keyEv.key === 'Enter') {
          ev.preventDefault();
          applyBoard();
        }
      });
    }

    this.disposeWheelInputs = bindWheelNumberInputs({
      widthInput: root.querySelector('#room-width') as HTMLInputElement | null,
      heightInput: root.querySelector('#room-height') as HTMLInputElement | null,
      minesInput: root.querySelector('#room-mines') as HTMLInputElement | null,
      getValues: () => ({
        width: this.draftW,
        height: this.draftH,
        mines: this.draftM,
        mode: this.client.getSnapshot().room?.config.mode ?? room.config.mode,
      }),
      onChange: (next) => {
        this.draftW = next.width;
        this.draftH = next.height;
        this.draftM = next.mines;
        this.boardError = '';
        syncBoardError();
        syncMineBoundsUi();
        syncApplyDirty();
      },
    });
  }

  private syncCopyLinkUi(root: HTMLElement, copied: boolean, animate: boolean): void {
    const anim = animate && this.isAnimationsEnabled();
    const linkBtn = root.querySelector('#btn-copy-link');
    if (linkBtn) {
      linkBtn.classList.toggle('is-copied', copied);
      linkBtn.innerHTML = renderCopyButtonContent('Copy Invite Link', copied);
      linkBtn.setAttribute('aria-label', copied ? 'Invite link copied' : 'Copy invite link');
      linkBtn.setAttribute('title', copied ? 'Copied!' : 'Copy invite link');
      if (anim) triggerAnimClass(linkBtn, 'copy-snap', true);
    }
  }

  private syncCopyCodeUi(root: HTMLElement, copied: boolean, animate: boolean): void {
    const anim = animate && this.isAnimationsEnabled();
    const copyBtn = root.querySelector('#btn-copy-code');
    if (copyBtn) {
      copyBtn.classList.toggle('is-copied', copied);
      copyBtn.innerHTML = renderCopyButtonContent('Copy Code', copied);
      copyBtn.setAttribute('aria-label', copied ? 'Room code copied' : 'Copy room code');
      copyBtn.setAttribute('title', copied ? 'Copied!' : 'Copy room code');
      if (anim) triggerAnimClass(copyBtn, 'copy-snap', true);
    }
    const codeBadge = root.querySelector('#room-code-value');
    if (codeBadge) {
      codeBadge.classList.toggle('is-copied', copied);
      if (anim) triggerAnimClass(codeBadge, 'copy-snap', true);
    }
  }
}
