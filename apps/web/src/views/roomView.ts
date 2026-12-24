import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import { BOARD_PRESETS, SERIES_LENGTHS, type GameMode, type SeriesLength } from '@minesweeper/protocol';
import { triggerAnimClass } from './animUtils';
import { escapeHtml, modeLabel } from './format';

export class RoomViewController {
  private copied = false;
  private copiedCode = false;
  private copyLinkTimer: ReturnType<typeof setTimeout> | null = null;
  private copyCodeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly client: GameClient,
    private readonly onRerender: () => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
  ) {}

  destroy(): void {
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
              <button type="button" class="room-code-btn mono${this.copiedCode ? ' is-copied' : ''}" id="btn-copy-code" title="Copy room code">${escapeHtml(room.roomCode)}</button>
              <span class="copy-hint mono${this.copiedCode ? ' is-visible' : ''}" id="room-code-copied">${this.copiedCode ? 'Copied' : ''}</span>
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
      void navigator.clipboard?.writeText(room.roomCode);
      this.copiedCode = true;
      const anim = this.isAnimationsEnabled();
      const codeBtn = root.querySelector('#btn-copy-code');
      const hint = root.querySelector('#room-code-copied');
      if (codeBtn) {
        codeBtn.classList.add('is-copied');
        triggerAnimClass(codeBtn, 'copy-snap', anim);
      }
      if (hint) {
        hint.textContent = 'Copied';
        hint.classList.add('is-visible');
        triggerAnimClass(hint, 'copy-snap', anim);
      }
      if (this.copyCodeTimer) clearTimeout(this.copyCodeTimer);
      this.copyCodeTimer = setTimeout(() => {
        this.copyCodeTimer = null;
        this.copiedCode = false;
        root.querySelector('#btn-copy-code')?.classList.remove('is-copied');
        const curHint = root.querySelector('#room-code-copied');
        if (curHint) {
          curHint.classList.remove('is-visible');
          curHint.textContent = '';
        }
      }, 1600);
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
        if ((ev as KeyboardEvent).key === 'Enter') {
          ev.preventDefault();
          applyBoard();
        }
      });
    }
  }
}
