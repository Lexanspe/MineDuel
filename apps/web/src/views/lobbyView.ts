import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import {
  RANKED_BOARD_CONFIG,
  type GameMode,
  type LeaderboardEntry,
  type MatchSummaryRecord,
} from '@minesweeper/protocol';
import { escapeHtml, formatQueueClock, modeLabel } from './format';
import { isImeComposingKeyEvent } from './inputGuard';

export class LobbyViewController {
  private joinCode = '';

  private lbMode: GameMode = 'no_guess';
  private leaderboard: LeaderboardEntry[] = [];
  private recentMatches: MatchSummaryRecord[] = [];
  private loadedForUserId: string | null | undefined = undefined;
  private refreshVersion = 0;
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private settleLeaderboard = false;

  constructor(
    private readonly client: GameClient,
    private readonly onOpenReplay: (replayId: string, seriesReplayIds?: readonly string[]) => void,
    private readonly onRerender: () => void,
    private readonly onOpenAuth: (mode: 'login' | 'register') => void,
    private readonly isAnimationsEnabled: () => boolean = () => true,
    private readonly onOpenProfile?: (username: string) => void,
    private readonly onOpenSolo?: () => void,
  ) {}

  async refreshData(): Promise<void> {
    const reqVersion = ++this.refreshVersion;
    const reqUserId = this.client.getSnapshot().user?.userId ?? null;
    try {
      const [lb, rec] = await Promise.all([
        this.client.fetchLeaderboard(this.lbMode),
        this.client.fetchRecentMatches(12),
      ]);
      if (reqVersion !== this.refreshVersion) return;
      this.leaderboard = [...lb.entries];
      this.recentMatches = [...rec.matches];
      this.loadedForUserId = reqUserId;
    } catch {
      // ignore offline load failure
    } finally {
      if (reqVersion === this.refreshVersion) {
        this.onRerender();
      }
    }
  }

  ensureLoaded(userId: string | null): void {
    if (this.loadedForUserId !== userId) {
      this.recentMatches = [];
      this.loadedForUserId = userId;
      void this.refreshData();
    }
  }

  getRenderKey(snap: ClientSnapshot): string {
    return [
      snap.user?.userId ?? '',
      snap.user?.isGuest ? '1' : '0',
      snap.user?.noGuessElo ?? '',
      snap.user?.classicElo ?? '',
      snap.queueMode ?? '',
      snap.queueRanked === null ? '' : snap.queueRanked ? '1' : '0',
      snap.connectionStatus,
      this.lbMode,
      this.loadedForUserId ?? '',
      this.leaderboard.map((e) => `${e.userId}:${e.elo}`).join(','),
      this.recentMatches.length,
      this.recentMatches[0]?.matchId ?? '',
    ].join('|');
  }

  patchQueueDock(root: HTMLElement, snap: ClientSnapshot): void {
    const shell = root.querySelector('#queue-dock-shell');
    if (shell) {
      shell.classList.toggle('is-open', snap.queueMode !== null);
    }
    const modeEl = root.querySelector('#queue-dock-mode');
    if (modeEl && snap.queueMode) {
      const tier = snap.queueRanked === false ? 'Unranked' : 'Ranked';
      modeEl.textContent = `${tier} ${modeLabel(snap.queueMode)}`;
    }
    const elapsedEl = root.querySelector('#queue-elapsed');
    if (elapsedEl) {
      const elapsed =
        snap.queueMode && snap.queueJoinedAtMs
          ? Math.max(0, this.client.getServerNowMs() - snap.queueJoinedAtMs)
          : 0;
      elapsedEl.textContent = formatQueueClock(elapsed);
    }

    const canQueueAny = Boolean(snap.user && snap.connectionStatus === 'CONNECTED');
    const isGuest = Boolean(snap.user?.isGuest);
    const canQueueRanked = canQueueAny && !isGuest;

    const ngUnranked = snap.queueMode === 'no_guess' && snap.queueRanked === false;
    const ngRanked = snap.queueMode === 'no_guess' && snap.queueRanked !== false;
    const clUnranked = snap.queueMode === 'classic' && snap.queueRanked === false;
    const clRanked = snap.queueMode === 'classic' && snap.queueRanked !== false;

    const ngUnrankedBtn = root.querySelector('#btn-queue-unranked-ng') as HTMLButtonElement | null;
    if (ngUnrankedBtn) {
      ngUnrankedBtn.textContent = ngUnranked ? 'Cancel Unranked' : 'Queue Unranked';
      ngUnrankedBtn.disabled = !ngUnranked && !canQueueAny;
      ngUnrankedBtn.classList.toggle('is-queued', ngUnranked);
    }
    const ngRankedBtn = root.querySelector('#btn-queue-ranked-ng') as HTMLButtonElement | null;
    if (ngRankedBtn) {
      ngRankedBtn.textContent = ngRanked ? 'Cancel Ranked' : isGuest ? 'Ranked (Locked)' : 'Queue Ranked';
      ngRankedBtn.disabled = !ngRanked && !canQueueRanked;
      ngRankedBtn.classList.toggle('is-queued', ngRanked);
      ngRankedBtn.classList.toggle('is-locked', isGuest);
    }
    const clUnrankedBtn = root.querySelector('#btn-queue-unranked-classic') as HTMLButtonElement | null;
    if (clUnrankedBtn) {
      clUnrankedBtn.textContent = clUnranked ? 'Cancel Unranked' : 'Queue Unranked';
      clUnrankedBtn.disabled = !clUnranked && !canQueueAny;
      clUnrankedBtn.classList.toggle('is-queued', clUnranked);
    }
    const clRankedBtn = root.querySelector('#btn-queue-ranked-classic') as HTMLButtonElement | null;
    if (clRankedBtn) {
      clRankedBtn.textContent = clRanked ? 'Cancel Ranked' : isGuest ? 'Ranked (Locked)' : 'Queue Ranked';
      clRankedBtn.disabled = !clRanked && !canQueueRanked;
      clRankedBtn.classList.toggle('is-queued', clRanked);
      clRankedBtn.classList.toggle('is-locked', isGuest);
    }

    root.querySelector('#mode-card-ng')?.classList.toggle('is-queued', ngUnranked || ngRanked);
    root.querySelector('#mode-card-classic')?.classList.toggle('is-queued', clUnranked || clRanked);

    this.syncQueueTicker(snap, root);
  }

  syncQueueTicker(snap: ClientSnapshot, root: HTMLElement): void {
    if (snap.queueMode && !this.queueTimer) {
      this.queueTimer = setInterval(() => {
        const el = root.querySelector('#queue-elapsed');
        const cur = this.client.getSnapshot();
        if (el && cur.queueJoinedAtMs) {
          el.textContent = formatQueueClock(Math.max(0, this.client.getServerNowMs() - cur.queueJoinedAtMs));
        }
      }, 250);
    } else if (!snap.queueMode && this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
  }

  destroy(): void {
    if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
  }

  render(snap: ClientSnapshot): string {
    const hero = !snap.user
      ? `
        <section class="hero">
          <div>
            <h1>1v1 Minesweeper</h1>
            <p>
              Server-authoritative boards, synchronized starts, separate <strong>No-Guess</strong> and
              <strong>Classic (50/50)</strong> Elo queues, custom Bo1/Bo3/Bo5 rooms, and move-by-move replays.
            </p>
          </div>
          <div class="row">
            <button class="btn btn-primary" id="btn-hero-guest">Play as Guest</button>
            <button class="btn" id="btn-hero-register">Create Account</button>
          </div>
        </section>
      `
      : '';

    const disabledAttr = !snap.user || snap.connectionStatus !== 'CONNECTED' ? 'disabled' : '';
    const isGuest = Boolean(snap.user?.isGuest);
    const rankedDisabledAttr = !snap.user || isGuest || snap.connectionStatus !== 'CONNECTED' ? 'disabled' : '';
    const showRegisteredElo = Boolean(snap.user && !snap.user.isGuest);
    const queueElapsed =
      snap.queueMode && snap.queueJoinedAtMs
        ? formatQueueClock(Math.max(0, this.client.getServerNowMs() - snap.queueJoinedAtMs))
        : '00:00';

    const ngUnranked = snap.queueMode === 'no_guess' && snap.queueRanked === false;
    const ngRanked = snap.queueMode === 'no_guess' && snap.queueRanked !== false;
    const clUnranked = snap.queueMode === 'classic' && snap.queueRanked === false;
    const clRanked = snap.queueMode === 'classic' && snap.queueRanked !== false;
    const dockModeLabel = snap.queueMode
      ? `${snap.queueRanked === false ? 'Unranked' : 'Ranked'} ${modeLabel(snap.queueMode)}`
      : 'Matchmaking Queue';

    const queueBanner = `
      <div class="queue-dock-shell ${snap.queueMode ? 'is-open' : ''}" id="queue-dock-shell" aria-live="polite">
        <div class="queue-dock-inner">
          <div class="queue-dock">
            <div class="queue-dock-meta">
              <span class="queue-dock-tag">QUEUEING</span>
              <strong id="queue-dock-mode">${dockModeLabel}</strong>
              <span class="muted mono" style="font-size:12px">Fixed ${RANKED_BOARD_CONFIG.width}×${RANKED_BOARD_CONFIG.height} / ${RANKED_BOARD_CONFIG.mines} mines</span>
              <span class="mono" id="queue-elapsed" style="color:var(--accent);font-weight:700">${queueElapsed}</span>
            </div>
            <button class="btn btn-danger btn-sm" id="btn-leave-queue">Cancel Queue</button>
            <div class="queue-scan-track" aria-hidden="true">
              <div class="queue-scan-bar"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const lbRows =
      this.leaderboard.length === 0
        ? `<tr><td colspan="4" class="muted">No registered players ranked yet.</td></tr>`
        : this.leaderboard
            .slice(0, 12)
            .map(
              (e) => `
              <tr>
                <td class="mono muted">#${e.rank}</td>
                <td><button type="button" class="player-link" data-profile-username="${escapeHtml(e.username)}">${escapeHtml(e.username)}</button></td>
                <td class="mono"><strong>${e.elo}</strong></td>
                <td class="mono muted">${e.wins}-${e.losses}-${e.draws}</td>
              </tr>
            `,
            )
            .join('');

    const matchEmptyText = snap.user
      ? 'No matches played yet.'
      : 'Sign in to view your recent matches.';
    const matchRows =
      this.recentMatches.length === 0
        ? `<tr><td colspan="4" class="muted">${matchEmptyText}</td></tr>`
        : this.recentMatches
            .slice(0, 8)
            .map((m) => {
              const p0Entry = m.players[0];
              const p1Entry = m.players[1];
              const p0 = p0Entry?.username ?? '?';
              const p1 = p1Entry?.username ?? '?';
              const p0Guest = p0Entry?.isGuest ?? p0.startsWith('Guest-');
              const p1Guest = p1Entry?.isGuest ?? p1.startsWith('Guest-');
              const p0Html =
                p0Entry && !p0Guest
                  ? `<button type="button" class="player-link" data-profile-username="${escapeHtml(p0)}">${escapeHtml(p0)}</button>`
                  : escapeHtml(p0);
              const p1Html =
                p1Entry && !p1Guest
                  ? `<button type="button" class="player-link" data-profile-username="${escapeHtml(p1)}">${escapeHtml(p1)}</button>`
                  : escapeHtml(p1);
              const s0 = p0Entry ? (m.finalScores[p0Entry.userId] ?? 0) : 0;
              const s1 = p1Entry ? (m.finalScores[p1Entry.userId] ?? 0) : 0;
              const seriesIds = m.replayIds.filter(Boolean);
              const seriesTag =
                m.bestOf > 1
                  ? `<span class="muted mono" style="font-size:10.5px;margin-left:4px">BO${m.bestOf}</span>`
                  : '';
              const replayBtn = seriesIds[0]
                ? `<button class="btn btn-sm" data-replay-id="${escapeHtml(seriesIds[0])}" data-replay-ids="${escapeHtml(seriesIds.join(','))}">${seriesIds.length > 1 ? `Replays (${seriesIds.length})` : 'Replay'}</button>`
                : '';
              return `
                <tr>
                  <td>
                    <span class="pill ${m.mode === 'no_guess' ? 'ng' : 'classic'}" style="padding:2px 8px;font-size:11px">
                      ${m.mode === 'no_guess' ? 'NG' : 'CL'}
                    </span>
                    ${m.isRanked ? '' : '<span class="muted" style="font-size:11px;margin-left:4px">Unranked</span>'}${seriesTag}
                  </td>
                  <td>${p0Html} <span class="mono muted">${s0}:${s1}</span> ${p1Html}</td>
                  <td class="mono muted">${m.boardConfig.width}×${m.boardConfig.height}/${m.boardConfig.mines}</td>
                  <td style="text-align:right">${replayBtn}</td>
                </tr>
              `;
            })
            .join('');

    return `
      ${hero}
      ${queueBanner}
      <div class="grid-lobby">
        <div class="stack">
          <div class="card">
            <h2 class="card-title">
              <span>Matchmaking</span>
              <span class="muted mono" style="font-size:12px">Fixed ${RANKED_BOARD_CONFIG.width}×${RANKED_BOARD_CONFIG.height} · ${RANKED_BOARD_CONFIG.mines} mines</span>
            </h2>
            <div class="grid-2">
              <div class="mode-card${ngUnranked || ngRanked ? ' is-queued' : ''}" id="mode-card-ng">
                <div class="row" style="justify-content:space-between">
                  <strong>No-Guess</strong>
                  ${showRegisteredElo && typeof snap.user?.noGuessElo === 'number' ? `<span class="mono" style="color:var(--text);font-weight:700">${snap.user.noGuessElo} Elo</span>` : ''}
                </div>
                <p class="mode-desc">Logically solvable board. Any mine hit or bad chord ends the round immediately.</p>
                <div class="mode-actions">
                  <button class="btn btn-mode${ngUnranked ? ' is-queued' : ''}" id="btn-queue-unranked-ng" ${ngUnranked ? '' : disabledAttr}>
                    ${ngUnranked ? 'Cancel Unranked' : 'Queue Unranked'}
                  </button>
                  <button class="btn btn-primary${ngRanked ? ' is-queued' : ''}${isGuest ? ' is-locked' : ''}" id="btn-queue-ranked-ng" ${ngRanked ? '' : rankedDisabledAttr} ${isGuest ? 'title="Create a free account to play Ranked"' : ''}>
                    ${ngRanked ? 'Cancel Ranked' : isGuest ? 'Ranked (Locked)' : 'Queue Ranked'}
                  </button>
                </div>
              </div>
              <div class="mode-card${clUnranked || clRanked ? ' is-queued' : ''}" id="mode-card-classic">
                <div class="row" style="justify-content:space-between">
                  <strong>Classic (50/50)</strong>
                  ${showRegisteredElo && typeof snap.user?.classicElo === 'number' ? `<span class="mono" style="color:var(--text);font-weight:700">${snap.user.classicElo} Elo</span>` : ''}
                </div>
                <p class="mode-desc">Random board. Mines add +5s, +10s, +15s... penalty. Lowest final time wins.</p>
                <div class="mode-actions">
                  <button class="btn btn-mode${clUnranked ? ' is-queued' : ''}" id="btn-queue-unranked-classic" ${clUnranked ? '' : disabledAttr}>
                    ${clUnranked ? 'Cancel Unranked' : 'Queue Unranked'}
                  </button>
                  <button class="btn btn-primary${clRanked ? ' is-queued' : ''}${isGuest ? ' is-locked' : ''}" id="btn-queue-ranked-classic" ${clRanked ? '' : rankedDisabledAttr} ${isGuest ? 'title="Create a free account to play Ranked"' : ''}>
                    ${clRanked ? 'Cancel Ranked' : isGuest ? 'Ranked (Locked)' : 'Queue Ranked'}
                  </button>
                </div>
              </div>
            </div>
            ${
              isGuest
                ? `
                  <div class="guest-ranked-note">
                    <span class="muted">Ranked matchmaking and Elo require a registered account. Unranked uses hidden skill matching.</span>
                    <button class="btn btn-sm" type="button" id="btn-upgrade-register">Create Account</button>
                  </div>
                `
                : `<div class="muted mode-footnote">Unranked pairs by hidden rating with zero Elo change. Ranked is for registered accounts.</div>`
            }
          </div>

          <div class="card">
            <h2 class="card-title">
              <span>Custom / Private Room</span>
              <span class="muted" style="font-size:12px">Unranked · Shareable link</span>
            </h2>
            <div class="private-room-bar">
              <button class="btn btn-primary" id="btn-create-room" ${disabledAttr}>Create</button>
              <div class="private-room-join">
                <input class="input mono" type="text" id="join-room-code" placeholder="ROOM CODE" maxlength="10" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" value="${escapeHtml(this.joinCode)}" />
                <button class="btn" id="btn-join-room" ${disabledAttr}>Join</button>
              </div>
            </div>
          </div>
        </div>

        <div class="stack">
          <div class="card">
            <h2 class="card-title">
              <span>Leaderboard</span>
              <div class="row">
                <div class="tabs">
                  <button class="tab-btn ${this.lbMode === 'no_guess' ? 'active' : ''}" id="tab-lb-ng">No-Guess</button>
                  <button class="tab-btn ${this.lbMode === 'classic' ? 'active' : ''}" id="tab-lb-classic">Classic</button>
                </div>
                <button class="btn btn-sm" id="btn-refresh-data">↻</button>
              </div>
            </h2>
            <div class="table-scroll">
              <table class="table">
                <thead>
                  <tr><th>#</th><th>Player</th><th>Elo</th><th>W-L-D</th></tr>
                </thead>
                <tbody${this.settleLeaderboard && this.isAnimationsEnabled() ? ' class="table-settle"' : ''}>${lbRows}</tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h2 class="card-title"><span>Your Recent Matches</span></h2>
            <div class="table-scroll">
              <table class="table">
                <thead>
                  <tr><th>Mode</th><th>Players</th><th>Board</th><th></th></tr>
                </thead>
                <tbody>${matchRows}</tbody>
              </table>
            </div>
          </div>

          <div class="card solo-entry-card" id="card-open-solo" role="button" tabindex="0">
            <div class="solo-entry-head">
              <div>
                <div class="solo-entry-title">Singleplayer</div>
                <div class="muted solo-entry-desc">Offline No-Guess &amp; Classic practice with personal bests and seed replays.</div>
              </div>
              <span class="pill mono" style="font-size:10.5px">Local</span>
            </div>
            <button class="btn btn-sm" type="button" id="btn-open-solo">Open Singleplayer</button>
          </div>
        </div>
      </div>
    `;
  }

  bind(root: HTMLElement): void {
    root.querySelector('#btn-hero-guest')?.addEventListener('click', () => {
      void this.client.loginAsGuest();
    });
    root.querySelector('#btn-hero-register')?.addEventListener('click', () => {
      this.onOpenAuth('register');
    });
    root.querySelector('#btn-upgrade-register')?.addEventListener('click', () => {
      this.onOpenAuth('register');
    });

    root.querySelector('#btn-queue-unranked-ng')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      if (snap.queueMode === 'no_guess' && snap.queueRanked === false) {
        this.client.leaveQueue();
      } else {
        this.client.joinQueue('no_guess', false);
      }
    });
    root.querySelector('#btn-queue-ranked-ng')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      if (snap.queueMode === 'no_guess' && snap.queueRanked !== false) {
        this.client.leaveQueue();
      } else {
        this.client.joinQueue('no_guess', true);
      }
    });
    root.querySelector('#btn-queue-unranked-classic')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      if (snap.queueMode === 'classic' && snap.queueRanked === false) {
        this.client.leaveQueue();
      } else {
        this.client.joinQueue('classic', false);
      }
    });
    root.querySelector('#btn-queue-ranked-classic')?.addEventListener('click', () => {
      const snap = this.client.getSnapshot();
      if (snap.queueMode === 'classic' && snap.queueRanked !== false) {
        this.client.leaveQueue();
      } else {
        this.client.joinQueue('classic', true);
      }
    });
    root.querySelector('#btn-leave-queue')?.addEventListener('click', () => {
      this.client.leaveQueue();
    });

    root.querySelector('#join-room-code')?.addEventListener('input', (ev) => {
      this.joinCode = (ev.target as HTMLInputElement).value.toUpperCase();
    });
    root.querySelector('#join-room-code')?.addEventListener('keydown', (ev) => {
      const keyEv = ev as KeyboardEvent;
      if (isImeComposingKeyEvent(keyEv)) return;
      if (keyEv.key === 'Enter' && this.joinCode.trim()) {
        ev.preventDefault();
        this.client.joinRoom(this.joinCode.trim());
      }
    });

    root.querySelector('#btn-create-room')?.addEventListener('click', () => {
      this.client.createRoom({
        mode: 'no_guess',
        boardConfig: { ...RANKED_BOARD_CONFIG },
        bestOf: 3,
      });
    });

    root.querySelector('#btn-join-room')?.addEventListener('click', () => {
      if (this.joinCode.trim()) {
        this.client.joinRoom(this.joinCode.trim());
      }
    });

    root.querySelector('#tab-lb-ng')?.addEventListener('click', () => {
      this.lbMode = 'no_guess';
      this.settleLeaderboard = true;
      void this.refreshData().finally(() => {
        this.settleLeaderboard = false;
      });
    });
    root.querySelector('#tab-lb-classic')?.addEventListener('click', () => {
      this.lbMode = 'classic';
      this.settleLeaderboard = true;
      void this.refreshData().finally(() => {
        this.settleLeaderboard = false;
      });
    });
    root.querySelector('#btn-refresh-data')?.addEventListener('click', () => {
      this.settleLeaderboard = true;
      void this.refreshData().finally(() => {
        this.settleLeaderboard = false;
      });
    });

    root.querySelectorAll('[data-replay-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const id = el.dataset.replayId;
        const idsRaw = el.dataset.replayIds;
        const seriesIds = idsRaw ? idsRaw.split(',').filter(Boolean) : undefined;
        if (id) this.onOpenReplay(id, seriesIds);
      });
    });

    root.querySelectorAll<HTMLElement>('[data-profile-username]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const username = btn.dataset.profileUsername;
        if (username) this.onOpenProfile?.(username);
      });
    });

    const openSolo = () => this.onOpenSolo?.();
    root.querySelector('#btn-open-solo')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openSolo();
    });
    const soloCard = root.querySelector('#card-open-solo');
    soloCard?.addEventListener('click', openSolo);
    soloCard?.addEventListener('keydown', (ev) => {
      const keyEv = ev as KeyboardEvent;
      if (isImeComposingKeyEvent(keyEv)) return;
      const k = keyEv.key;
      if (k === 'Enter' || k === ' ') {
        ev.preventDefault();
        openSolo();
      }
    });
  }
}
