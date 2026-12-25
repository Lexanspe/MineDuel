import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { BOARD_PRESETS, SERIES_LENGTHS, type GameMode, type SeriesLength } from '@minesweeper/protocol';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, modeLabel } from './format';
import { isImeComposingKeyEvent } from './inputGuard';

const ROOM_CODE_COPIED_MS = 1600;

function renderCopyCodeButtonContent(copied: boolean): string {
  if (copied) {
    return '<svg class="room-code-copy-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4 6.4 11.6 12.8 4.8" /></svg><span class="room-code-copy-label">Copied</span>';
  }
  return '<svg class="room-code-copy-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" /><path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" /></svg><span class="room-code-copy-label">Copy</span>';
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
  private copyLinkTimer: ReturnType<typeof setTimeout> | null = null;
  private copyCodeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
  ) {}

  destroy(): void {
    this.copyCodeEpoch += 1;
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
  }

  render(snap: ClientSnapshot): string {
    const room = snap.room;
    if (!room) return '';
    const me = room.members.find((m) => m.userId === snap.user?.userId);
    const isHost = Boolean(me?.isHost);
    const shareUrl = `${window.location.origin}${room.sharePath}`;
    const allReady = room.members.length === 2 && room.members.every((m) => m.ready || m.isHost);

    const slotsHtml = [0, 1]
      .map((i) => {
        const m = room.members[i];
        if (!m) {
          return `
            <div class="player-slot">
              <span class="muted">Waiting for opponent to join via link...</span>
              <span class="pill">Open</span>
            </div>
          `;
        }
        return `
          <div class="player-slot">
            <div>
              <strong>${escapeHtml(m.username)}</strong>${m.isGuest ? ' <span class="muted" style="font-size:11px">(Guest)</span>' : ''}
              ${m.isHost ? '<span class="pill is-active" style="margin-left:6px;padding:2px 8px;font-size:11px">Host</span>' : ''}
              <div class="muted mono" style="font-size:12px;margin-top:2px">${m.connected ? 'Online' : 'Offline'}</div>
            </div>
            <span class="pill ${m.ready || m.isHost ? 'online' : ''}">${m.isHost ? 'Host' : m.ready ? 'Ready' : 'Not Ready'}</span>
          </div>
        `;
      })
      .join('');

    const presetButtons = isHost
      ? `<div class="row">${BOARD_PRESETS.map((p) => {
          const isActive =
            room.config.boardConfig.width === p.width &&
            room.config.boardConfig.height === p.height &&
            room.config.boardConfig.mines === p.mines;
          return `<button class="btn btn-sm${isActive ? ' is-active' : ''}" type="button" data-room-preset="${p.id}" aria-pressed="${isActive ? 'true' : 'false'}">${p.label} ${p.width}×${p.height}/${p.mines}</button>`;
        }).join('')}</div>`
      : '';

    return `
      <div class="grid-lobby">
        <div class="card stack">
          <div class="card-title">
            <span class="row" style="gap:6px">
              <span>Private Room</span>
              <span class="room-code-group">
                <span class="room-code-badge mono${this.copiedCode ? ' is-copied' : ''}" id="room-code-value">${escapeHtml(room.roomCode)}</span>
                <button
                  type="button"
                  class="room-code-copy-btn${this.copiedCode ? ' is-copied' : ''}"
                  id="btn-copy-code"
                  aria-label="${this.copiedCode ? 'Room code copied' : 'Copy room code'}"
                  title="${this.copiedCode ? 'Copied' : 'Copy room code'}"
                >${renderCopyCodeButtonContent(this.copiedCode)}</button>
              </span>
            </span>
            <span class="pill">Unranked</span>
          </div>

          <div>
            <div class="muted" style="font-size:12px;margin-bottom:6px">Share this link with your opponent:</div>
            <div class="share-box">
              <input class="input mono${this.copied ? ' is-copied' : ''}" readonly value="${escapeHtml(shareUrl)}" id="share-url-input" />
              <button class="btn btn-primary btn-sm${this.copied ? ' is-copied' : ''}" id="btn-copy-link">${this.copied ? 'Copied ✓' : 'Copy'}</button>
            </div>
          </div>

          <div class="stack">${slotsHtml}</div>

          <div class="row">
            ${
              isHost
                ? `<button class="btn btn-primary" id="btn-room-start" ${allReady ? '' : 'disabled'}>Start Series</button>`
                : `<button class="btn ${me?.ready ? 'btn-danger' : 'btn-success'}" id="btn-room-ready">${me?.ready ? 'Unready' : 'Ready'}</button>`
            }
            <div class="spacer"></div>
            <button class="btn" id="btn-room-leave">Leave Room</button>
          </div>
        </div>

        <div class="card stack">
          <h2 class="card-title"><span>Match Settings</span></h2>
          ${
            isHost
              ? `
                ${presetButtons}
                <div class="field">
                  <label>Mode</label>
                  <select class="select" id="room-mode">
                    <option value="no_guess" ${room.config.mode === 'no_guess' ? 'selected' : ''}>No-Guess (Sudden Death)</option>
                    <option value="classic" ${room.config.mode === 'classic' ? 'selected' : ''}>Classic 50/50 (+5s,+10s,+15s...)</option>
                  </select>
                </div>
                <div class="field">
                  <label>Series Length</label>
                  <select class="select" id="room-bestof">
                    ${SERIES_LENGTHS.map(
                      (bo) =>
                        `<option value="${bo}" ${room.config.bestOf === bo ? 'selected' : ''}>Best of ${bo}</option>`,
                    ).join('')}
                  </select>
                </div>
                <div class="field-row">
                  <div class="field">
                    <label>Width</label>
                    <input class="input mono" type="number" id="room-width" min="5" max="40" value="${room.config.boardConfig.width}" />
                  </div>
                  <div class="field">
                    <label>Height</label>
                    <input class="input mono" type="number" id="room-height" min="5" max="30" value="${room.config.boardConfig.height}" />
                  </div>
                  <div class="field">
                    <label>Mines</label>
                    <input class="input mono" type="number" id="room-mines" min="1" value="${room.config.boardConfig.mines}" />
                  </div>
                </div>
                <button class="btn btn-sm" id="btn-apply-board">Apply Custom Board</button>
                <div class="muted" style="font-size:11.5px">Changing settings resets opponent ready status.</div>
              `
              : `
                <div class="stack" style="font-size:14px">
                  <div><span class="muted">Mode:</span> <strong>${modeLabel(room.config.mode)}</strong></div>
                  <div><span class="muted">Board:</span> <strong class="mono">${room.config.boardConfig.width}×${room.config.boardConfig.height} · ${room.config.boardConfig.mines} mines</strong></div>
                  <div><span class="muted">Series:</span> <strong>Best of ${room.config.bestOf}</strong></div>
                  <div class="muted" style="font-size:12px">Only the host can change room settings.</div>
                </div>
              `
          }
        </div>
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    const room = this.client.getSnapshot().room;
    if (!room) return;

    root.querySelector('#btn-copy-link')?.addEventListener('click', () => {
      const shareUrl = `${window.location.origin}${room.sharePath}`;
      void navigator.clipboard?.writeText(shareUrl);
      this.copied = true;
      const anim = this.isAnimationsEnabled();
      const btn = root.querySelector('#btn-copy-link');
      const input = root.querySelector('#share-url-input');
      if (btn) {
        btn.textContent = 'Copied ✓';
        btn.classList.add('is-copied');
        triggerAnimClass(btn, 'copy-snap', anim);
      }
      if (input) {
        input.classList.add('is-copied');
        triggerAnimClass(input, 'copy-snap', anim);
      }
      if (this.copyLinkTimer) clearTimeout(this.copyLinkTimer);
      this.copyLinkTimer = setTimeout(() => {
        this.copyLinkTimer = null;
        this.copied = false;
        const curBtn = root.querySelector('#btn-copy-link');
        const curInput = root.querySelector('#share-url-input');
        if (curBtn) {
          curBtn.textContent = 'Copy';
          curBtn.classList.remove('is-copied');
        }
        curInput?.classList.remove('is-copied');
      }, 1600);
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

    root.querySelector('#btn-room-leave')?.addEventListener('click', () => {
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

    root.querySelector('#room-mode')?.addEventListener('change', (ev) => {
      this.client.updateRoomConfig({ mode: (ev.target as HTMLSelectElement).value as GameMode });
    });
    root.querySelector('#room-bestof')?.addEventListener('change', (ev) => {
      this.client.updateRoomConfig({ bestOf: Number((ev.target as HTMLSelectElement).value) as SeriesLength });
    });

    root.querySelectorAll('[data-room-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.roomPreset;
        const preset = BOARD_PRESETS.find((p) => p.id === id);
        if (!preset) return;
        this.client.updateRoomConfig({
          boardConfig: { width: preset.width, height: preset.height, mines: preset.mines },
        });
      });
    });

    const applyBoard = () => {
      const w = Number((root.querySelector('#room-width') as HTMLInputElement)?.value);
      const h = Number((root.querySelector('#room-height') as HTMLInputElement)?.value);
      const m = Number((root.querySelector('#room-mines') as HTMLInputElement)?.value);
      this.client.updateRoomConfig({ boardConfig: { width: w, height: h, mines: m } });
    };
    root.querySelector('#btn-apply-board')?.addEventListener('click', applyBoard);
    for (const sel of ['#room-width', '#room-height', '#room-mines']) {
      root.querySelector(sel)?.addEventListener('keydown', (ev) => {
        const keyEv = ev as KeyboardEvent;
        if (isImeComposingKeyEvent(keyEv)) return;
        if (keyEv.key === 'Enter') {
          ev.preventDefault();
          applyBoard();
        }
      });
    }
  }

  private syncCopyCodeUi(root: HTMLElement, copied: boolean, animate: boolean): void {
    const anim = animate && this.isAnimationsEnabled();
    const copyBtn = root.querySelector('#btn-copy-code');
    if (copyBtn) {
      copyBtn.classList.toggle('is-copied', copied);
      copyBtn.innerHTML = renderCopyCodeButtonContent(copied);
      copyBtn.setAttribute('aria-label', copied ? 'Room code copied' : 'Copy room code');
      copyBtn.setAttribute('title', copied ? 'Copied' : 'Copy room code');
      if (anim) triggerAnimClass(copyBtn, 'copy-snap', true);
    }
    const codeBadge = root.querySelector('#room-code-value');
    if (codeBadge) {
      codeBadge.classList.toggle('is-copied', copied);
      if (anim) triggerAnimClass(codeBadge, 'copy-snap', true);
    }
  }
}
