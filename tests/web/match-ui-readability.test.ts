import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PlayerRoundStats } from '@minesweeper/protocol';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import {
  buildBoardOutcomeBanner,
  computeSuddenDeathMetrics,
  evaluateMatchProgressState,
  formatHumanOutcomeReason,
  MatchViewController,
  resolveDangerAlertSound,
  resolveHudStatusBadge,
  type DangerAlertAudioState,
} from '../../apps/web/src/views/matchView';
import {
  getSettingsBackLabel,
  SettingsViewController,
} from '../../apps/web/src/views/settingsView';

function makeStats(
  userId: string,
  username: string,
  elapsedMs: number,
  penaltyMs: number,
  finalTimeMs: number | null,
): PlayerRoundStats {
  return {
    userId,
    username,
    status: 'FINISHED',
    completionTimeMs: finalTimeMs,
    elapsedMs,
    penaltyMs,
    finalTimeMs,
    threeBv: 30,
    threeBvPerSec: 1.5,
    efficiency: 92,
    clicks: { left: 10, right: 5, chord: 3, wasted: 1 },
    flagCount: 5,
    mistakeCount: penaltyMs > 0 ? 1 : 0,
    revealedSafeCount: 216,
    totalSafeCells: 216,
  };
}

function makeMatch(overrides: Partial<ActiveMatchView> = {}): ActiveMatchView {
  return {
    matchId: 'm_ui',
    roundNumber: 1,
    bestOf: 3,
    mode: 'no_guess',
    isRanked: true,
    roomCode: null,
    boardConfig: { width: 16, height: 16, mines: 40 },
    startCell: { x: 8, y: 8 },
    phase: 'ACTIVE',
    countdownStartMs: 0,
    playStartMs: 3000,
    scores: { u1: 1, u2: 0 },
    players: [
      { userId: 'u1', username: 'Alice', isGuest: false, elo: 1216, connected: true },
      { userId: 'u2', username: 'Bob', isGuest: false, elo: 1184, connected: true },
    ],
    noGuessFallback: false,
    cells: new Array(256).fill('hidden'),
    values: new Int8Array(256).fill(-1),
    revealedSafeCount: 40,
    totalSafeCells: 216,
    flagCount: 4,
    remainingMinesEstimate: 36,
    mistakeCount: 0,
    penaltyMs: 0,
    status: 'PLAYING',
    finishedAtMs: null,
    finalTimeMs: null,
    clicks: { left: 10, right: 4, chord: 2, wasted: 0 },
    opponent: {
      userId: 'u2',
      percentCleared: 25,
      revealedSafeCount: 54,
      totalSafeCells: 216,
      remainingMinesEstimate: 30,
      flagCount: 10,
      clicks: { left: 12, right: 10, chord: 3, wasted: 1 },
      mistakeCount: 0,
      penaltyMs: 0,
      status: 'PLAYING',
      finishedAtMs: null,
      finalTimeMs: null,
      connected: true,
    },
    chase: null,
    lastRoundEnded: null,
    matchEnded: null,
    ...overrides,
  };
}

function makeRoundEnded(
  winnerUserId: string | null,
  reason: NonNullable<ActiveMatchView['lastRoundEnded']>['reason'] = 'OPPONENT_HIT_MINE',
  seriesComplete = false,
  stats: PlayerRoundStats[] = [],
): NonNullable<ActiveMatchView['lastRoundEnded']> {
  return {
    matchId: 'm_ui',
    roundNumber: 1,
    bestOf: 3,
    mode: 'no_guess',
    isRanked: true,
    winnerUserId,
    reason,
    seed: 'seed_1',
    mines: [0, 1, 2],
    threeBv: 30,
    noGuessFallback: false,
    stats,
    scores: { u1: winnerUserId === 'u1' ? 1 : 0, u2: winnerUserId === 'u2' ? 1 : 0 },
    seriesComplete,
    nextRoundStartsAtMs: null,
    replayId: 'rep_1',
    endedAtMs: 12000,
    serverNowMs: 12000,
  };
}

function makeSnap(match: ActiveMatchView | null): ClientSnapshot {
  return {
    connectionStatus: 'CONNECTED',
    token: 'tok',
    user: {
      userId: 'u1',
      username: 'Alice',
      isGuest: false,
      noGuessElo: 1216,
      classicElo: 1200,
      noGuessWins: 1,
      noGuessLosses: 0,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      isProfilePublic: true,
      createdAtMs: 0,
    },
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    match,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };
}

describe('Match UI readability, Chess.com layout, & Settings back labels', () => {
  it('resolves high-contrast HUD status badges across live and terminal states', () => {
    expect(resolveHudStatusBadge(makeMatch(), 'u1')).toEqual({ text: 'LIVE', tone: 'live' });
    expect(resolveHudStatusBadge(makeMatch({ phase: 'COUNTDOWN' }), 'u1')).toEqual({
      text: 'READY',
      tone: 'neutral',
    });
    expect(resolveHudStatusBadge(makeMatch({ status: 'WON' }), 'u1')).toEqual({
      text: 'WON',
      tone: 'win',
    });
    expect(resolveHudStatusBadge(makeMatch({ status: 'LOST_MINE' }), 'u1')).toEqual({
      text: 'MINE!',
      tone: 'loss',
    });
    expect(resolveHudStatusBadge(makeMatch({ status: 'FORFEITED' }), 'u1')).toEqual({
      text: 'FORFEIT',
      tone: 'loss',
    });
    expect(resolveHudStatusBadge(makeMatch({ status: 'FINISHED' }), 'u1')).toEqual({
      text: 'SOLVED',
      tone: 'win',
    });
    expect(
      resolveHudStatusBadge(makeMatch({ phase: 'INTERMISSION', lastRoundEnded: makeRoundEnded(null, 'DRAW') }), 'u1'),
    ).toEqual({ text: 'DRAW', tone: 'neutral' });
    expect(
      resolveHudStatusBadge(
        makeMatch({ phase: 'INTERMISSION', status: 'ENDED', lastRoundEnded: makeRoundEnded('u2', 'SOLVED_FIRST') }),
        'u1',
      ),
    ).toEqual({ text: 'LOST', tone: 'loss' });
  });

  it('formats concise Chess.com-style outcome reasons for every RoundEndReason', () => {
    expect(formatHumanOutcomeReason(makeRoundEnded('u1', 'OPPONENT_HIT_MINE'), 'u1')).toBe(
      'Opponent hit a mine',
    );
    expect(formatHumanOutcomeReason(makeRoundEnded('u2', 'OPPONENT_HIT_MINE'), 'u1')).toBe(
      'You hit a mine',
    );
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u1', 'SOLVED_FIRST', true, [
          makeStats('u1', 'Alice', 10000, 0, 10000),
          makeStats('u2', 'Bob', 12400, 0, 12400),
        ]),
        'u1',
      ),
    ).toBe('Solved 2.4s faster');
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u2', 'SOLVED_FIRST', true, [
          makeStats('u1', 'Alice', 12400, 0, 12400),
          makeStats('u2', 'Bob', 10000, 0, 10000),
        ]),
        'u1',
      ),
    ).toBe('Opponent solved 2.4s faster');
    // Unfinished loser (completionTimeMs null, frozen finalTimeMs equal to winner)
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u2', 'SOLVED_FIRST', true, [
          { ...makeStats('u1', 'Alice', 10000, 0, 10000), completionTimeMs: null, status: 'ENDED' },
          makeStats('u2', 'Bob', 10000, 0, 10000),
        ]),
        'u1',
      ),
    ).toBe('Opponent solved faster than you');
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u1', 'SOLVED_FIRST', true, [
          makeStats('u1', 'Alice', 10000, 0, 10000),
          { ...makeStats('u2', 'Bob', 10000, 0, 10000), completionTimeMs: null, status: 'ENDED' },
        ]),
        'u1',
      ),
    ).toBe('You solved faster than opponent');
    // Finished within 30ms (rounds to 0.0s)
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u2', 'SOLVED_FIRST', true, [
          makeStats('u1', 'Alice', 10030, 0, 10030),
          makeStats('u2', 'Bob', 10000, 0, 10000),
        ]),
        'u1',
      ),
    ).toBe('Opponent solved faster than you');
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u1', 'SOLVED_FIRST', true, [
          makeStats('u1', 'Alice', 10000, 0, 10000),
          makeStats('u2', 'Bob', 10030, 0, 10030),
        ]),
        'u1',
      ),
    ).toBe('You solved faster than opponent');
    expect(
      formatHumanOutcomeReason(
        makeRoundEnded('u1', 'LOWER_FINAL_TIME', true, [
          makeStats('u1', 'Alice', 15000, 0, 15000),
          makeStats('u2', 'Bob', 12000, 5000, 17000),
        ]),
        'u1',
      ),
    ).toBe('Time penalty decided');
    expect(formatHumanOutcomeReason(makeRoundEnded('u1', 'FORFEIT'), 'u1')).toBe(
      'Opponent forfeited',
    );
    expect(formatHumanOutcomeReason(makeRoundEnded(null, 'DRAW'), 'u1')).toBe('Both players tied');
  });

  it('builds persistent board outcome banners with human-readable reasons', () => {
    expect(buildBoardOutcomeBanner(makeMatch(), 'u1')).toBeNull();
    expect(
      buildBoardOutcomeBanner(
        makeMatch({
          phase: 'INTERMISSION',
          status: 'WON',
          lastRoundEnded: makeRoundEnded('u1', 'OPPONENT_HIT_MINE', false),
        }),
        'u1',
      ),
    ).toEqual({ tone: 'win', tag: 'ROUND WON', detail: 'Opponent hit a mine' });
    expect(
      buildBoardOutcomeBanner(
        makeMatch({
          phase: 'ENDED',
          status: 'WON',
          lastRoundEnded: makeRoundEnded('u1', 'SOLVED_FIRST', true),
        }),
        'u1',
      ),
    ).toEqual({ tone: 'win', tag: 'YOU WON', detail: 'You solved faster than opponent' });
    expect(
      buildBoardOutcomeBanner(
        makeMatch({
          phase: 'ENDED',
          status: 'LOST_MINE',
          lastRoundEnded: makeRoundEnded('u2', 'OPPONENT_HIT_MINE', true),
        }),
        'u1',
      ),
    ).toEqual({ tone: 'loss', tag: 'YOU LOST', detail: 'You hit a mine' });
    expect(
      buildBoardOutcomeBanner(
        makeMatch({
          phase: 'ENDED',
          status: 'ENDED',
          lastRoundEnded: makeRoundEnded(null, 'DRAW', true),
        }),
        'u1',
      ),
    ).toEqual({ tone: 'draw', tag: 'DRAW', detail: 'Both players tied' });
  });

  it('renders Opponent-Top / You-Bottom bars, collapsed Details, confetti layer, and dismissible outcome banner', () => {
    const fakeClient = {
      getSelfElapsedMs: () => 9420,
    } as unknown as GameClient;
    const ctrl = new MatchViewController(fakeClient, () => {}, () => {}, () => true);

    const match = makeMatch({
      phase: 'ENDED',
      status: 'LOST_MINE',
      opponent: {
        ...makeMatch().opponent!,
        status: 'WON',
      },
      lastRoundEnded: makeRoundEnded('u2', 'OPPONENT_HIT_MINE', true),
    });
    const html = ctrl.render(makeSnap(match));

    // Ordering: details drawer -> opponent bar -> board -> self bar -> controls -> result slot
    const drawerIdx = html.indexOf('id="match-progress-drawer"');
    const oppIdx = html.indexOf('id="match-opp-bar"');
    const boardIdx = html.indexOf('id="match-board-viewport"');
    const selfIdx = html.indexOf('id="match-self-bar"');
    const controlsIdx = html.indexOf('class="board-controls-bar"');
    const resultIdx = html.indexOf('id="match-result-slot"');
    expect(drawerIdx).toBeGreaterThan(-1);
    expect(drawerIdx).toBeLessThan(oppIdx);
    expect(oppIdx).toBeLessThan(boardIdx);
    expect(boardIdx).toBeLessThan(selfIdx);
    expect(selfIdx).toBeLessThan(controlsIdx);
    expect(controlsIdx).toBeLessThan(resultIdx);

    // Collapsed details by default & clean match header without dimension pill or L-Click Chord toggle
    expect(html).toContain('class="progress-drawer" id="match-progress-drawer"');
    expect(html).not.toContain('16×16 / 40');
    expect(html).not.toContain('chk-left-chord');
    expect(html).not.toContain('L-Click Chord');
    // Inline Elo shown next to nicknames in Ranked matches
    expect(html).toContain('<span class="player-bar-elo mono">(1216)</span>');
    expect(html).toContain('<span class="player-bar-elo mono">(1184)</span>');
    // Score, badges, confetti, dismissible outcome strip
    expect(html).toContain('id="match-series-score"');
    expect(html).toContain('id="match-confetti-layer"');
    expect(html).toContain('class="status-badge mono tone-loss" id="hud-self-status">MINE!</span>');
    expect(html).toContain('class="mobile-opp-status opp-status-badge mono tone-win" id="mobile-opp-status">WON</span>');
    expect(html).toContain('class="board-outcome-banner is-visible tone-loss" id="board-outcome-banner"');
    expect(html).toContain('YOU LOST');
    expect(html).toContain('You hit a mine');
    expect(html).toContain('id="btn-dismiss-outcome"');
    expect(html).toContain('id="hud-mines-left"');
    expect(html).toContain('id="hud-elapsed"');

    // Unranked matches omit inline Elo completely
    const unrankedHtml = ctrl.render(
      makeSnap(
        makeMatch({
          isRanked: false,
          players: [
            { userId: 'u1', username: 'Alice', isGuest: false, connected: true },
            { userId: 'u2', username: 'Bob', isGuest: false, connected: true },
          ],
        }),
      ),
    );
    expect(unrankedHtml).not.toContain('player-bar-elo');
    expect(unrankedHtml).not.toContain('(1216)');
    expect(unrankedHtml).not.toContain('(1184)');
    expect(unrankedHtml).not.toContain('16×16 / 40');

    // Active match header shows explicit Forfeit button; ended match reverts to Exit chevron.
    expect(unrankedHtml).toContain('class="clean-forfeit-btn" id="btn-match-clean-exit"');
    expect(unrankedHtml).toContain('>Forfeit</span>');
    expect(html).toContain('class="clean-icon-btn" id="btn-match-clean-exit" aria-label="Exit match"');

    // Mines stay hidden while the endgame camera animation is playing, then reveal afterward for inspection.
    const oppHitWinCtrl = new MatchViewController(fakeClient, () => {}, () => {}, () => true);
    const oppHitWinMatch = makeMatch({
      phase: 'ENDED',
      status: 'WON',
      lastRoundEnded: makeRoundEnded('u1', 'OPPONENT_HIT_MINE', true),
    });
    const checkShowMines = (ctrlRef: MatchViewController, matchRef: ActiveMatchView, myId: string) =>
      (
        ctrlRef as unknown as {
          shouldShowMinesOverlay: (m: ActiveMatchView, id: string) => boolean;
        }
      ).shouldShowMinesOverlay(matchRef, myId);
    expect(checkShowMines(oppHitWinCtrl, oppHitWinMatch, 'u1')).toBe(false);

    (oppHitWinCtrl as unknown as { endgameMinesRevealedRoundKey: string | null }).endgameMinesRevealedRoundKey =
      `${oppHitWinMatch.matchId}:${oppHitWinMatch.roundNumber}`;
    expect(checkShowMines(oppHitWinCtrl, oppHitWinMatch, 'u1')).toBe(true);

    // Cleared win keeps mines auto-flagged (never shown as mine icons) even after animation completes.
    const clearedWinMatch = makeMatch({
      phase: 'ENDED',
      status: 'FINISHED',
      lastRoundEnded: makeRoundEnded('u1', 'SOLVED_FIRST', true),
    });
    expect(checkShowMines(oppHitWinCtrl, clearedWinMatch, 'u1')).toBe(false);

    const oppHitBannerHtml = oppHitWinCtrl.render(makeSnap(oppHitWinMatch));
    expect(oppHitBannerHtml).toContain('class="board-outcome-banner is-visible tone-win"');
    expect(oppHitBannerHtml).toContain('Opponent hit a mine');
  });

  it('computes non-destructive Settings back labels for active match, summary, room, and lobby', () => {
    expect(
      getSettingsBackLabel({
        hasActiveMatch: true,
        hasEndedMatch: false,
        hasRoom: true,
        viewingReplay: false,
        viewingSolo: false,
        viewingProfile: false,
      }),
    ).toBe('← Back to Match');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: true,
        hasRoom: false,
        viewingReplay: false,
        viewingSolo: false,
        viewingProfile: false,
      }),
    ).toBe('← Back to Summary');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: true,
        viewingReplay: false,
        viewingSolo: false,
        viewingProfile: false,
      }),
    ).toBe('← Back to Room');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        viewingReplay: true,
        viewingSolo: false,
        viewingProfile: false,
      }),
    ).toBe('← Back to Replay');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        viewingReplay: false,
        viewingSolo: true,
        viewingProfile: false,
      }),
    ).toBe('← Back to Solo');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        viewingReplay: false,
        viewingSolo: false,
        viewingProfile: true,
      }),
    ).toBe('← Back to Profile');
    expect(
      getSettingsBackLabel({
        hasActiveMatch: false,
        hasEndedMatch: false,
        hasRoom: false,
        viewingReplay: false,
        viewingSolo: false,
        viewingProfile: false,
      }),
    ).toBe('← Lobby');

    const ctrl = new SettingsViewController({
      sound: new SoundEngine({ preset: 'mat_tok', volume: 0.55, contextFactory: () => null }),
      isAnimationsEnabled: () => true,
      getLeftClickChord: () => true,
      onChangeSoundPreset: () => {},
      onChangeSoundVolume: () => {},
      onToggleAnimations: () => {},
      onToggleLeftClickChord: () => {},
      onToggleProfileVisibility: () => {},
      onBackToLobby: () => {},
      getBackLabel: () => '← Back to Match',
    });
    expect(ctrl.render(makeSnap(makeMatch()))).toContain('>← Back to Match</button>');
  });

  it('evaluates dual progress leader wrap, 90%/95% danger overrides, and strictly capped per-round audio alerts', () => {
    // Ties (including 0%) highlight neither pill.
    expect(
      evaluateMatchProgressState({
        myProgress: 0,
        opponentProgress: 0,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toEqual({
      leader: 'none',
      selfLeaderHighlight: false,
      oppLeaderHighlight: false,
      selfTrailing: false,
      oppTrailing: false,
      dangerLevel: 'none',
      suddenDeath: null,
    });

    // Both >= 90% enters Sudden Death (both90), keeps leader highlight on whoever leads, and scales smoothly.
    const selfLeadSd = evaluateMatchProgressState({
      myProgress: 96,
      opponentProgress: 95,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(selfLeadSd.leader).toBe('self');
    expect(selfLeadSd.selfLeaderHighlight).toBe(true);
    expect(selfLeadSd.oppLeaderHighlight).toBe(false);
    expect(selfLeadSd.dangerLevel).toBe('both90');
    expect(selfLeadSd.suddenDeath?.leaderProgress).toBe(96);

    const tieSd = evaluateMatchProgressState({
      myProgress: 95,
      opponentProgress: 95,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(tieSd.leader).toBe('none');
    expect(tieSd.selfLeaderHighlight).toBe(false);
    expect(tieSd.oppLeaderHighlight).toBe(false);
    expect(tieSd.dangerLevel).toBe('both90');

    // Continuous BPM & gain curve check: 72 BPM at 90%, ~95 BPM at 95%, ~120 BPM at 99%.
    const sd90 = computeSuddenDeathMetrics(90);
    const sd95 = computeSuddenDeathMetrics(95);
    const sd99 = computeSuddenDeathMetrics(99);
    expect(sd90.bpm).toBe(72);
    expect(sd95.bpm).toBe(95);
    expect(sd99.bpm).toBe(120);
    expect(sd95.periodMs).toBeLessThan(sd90.periodMs);
    expect(sd99.periodMs).toBeLessThan(sd95.periodMs);
    expect(sd99.audioGainScale).toBeGreaterThan(sd95.audioGainScale);
    expect(sd95.audioGainScale).toBeGreaterThan(sd90.audioGainScale);

    // Self >= 90% while opponent < 90% stays completely normal.
    expect(
      evaluateMatchProgressState({
        myProgress: 94,
        opponentProgress: 60,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toEqual({
      leader: 'self',
      selfLeaderHighlight: true,
      oppLeaderHighlight: false,
      selfTrailing: false,
      oppTrailing: true,
      dangerLevel: 'none',
      suddenDeath: null,
    });

    // Opponent ahead below 90% -> normal theme leader wrap on opponent.
    expect(
      evaluateMatchProgressState({
        myProgress: 50,
        opponentProgress: 89.9,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toEqual({
      leader: 'opponent',
      selfLeaderHighlight: false,
      oppLeaderHighlight: true,
      selfTrailing: true,
      oppTrailing: false,
      dangerLevel: 'none',
      suddenDeath: null,
    });

    // Behind at 90%-94% -> semantic danger90 overrides theme leader wrap.
    expect(
      evaluateMatchProgressState({
        myProgress: 70,
        opponentProgress: 90,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toEqual({
      leader: 'opponent',
      selfLeaderHighlight: false,
      oppLeaderHighlight: false,
      selfTrailing: true,
      oppTrailing: false,
      dangerLevel: 'danger90',
      suddenDeath: null,
    });

    // Behind at 95%+ -> intensified danger95 overrides theme leader wrap.
    expect(
      evaluateMatchProgressState({
        myProgress: 70,
        opponentProgress: 95,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toEqual({
      leader: 'opponent',
      selfLeaderHighlight: false,
      oppLeaderHighlight: false,
      selfTrailing: true,
      oppTrailing: false,
      dangerLevel: 'danger95',
      suddenDeath: null,
    });

    // Danger alert OFF -> suppresses danger while preserving normal leader wrap.
    expect(
      evaluateMatchProgressState({
        myProgress: 70,
        opponentProgress: 97,
        isLive: true,
        dangerAlertEnabled: false,
      }),
    ).toEqual({
      leader: 'opponent',
      selfLeaderHighlight: false,
      oppLeaderHighlight: true,
      selfTrailing: true,
      oppTrailing: false,
      dangerLevel: 'none',
      suddenDeath: null,
    });

    // Round ended -> no danger pulse.
    expect(
      evaluateMatchProgressState({
        myProgress: 70,
        opponentProgress: 97,
        isLive: false,
        dangerAlertEnabled: true,
      }),
    ).toEqual({
      leader: 'opponent',
      selfLeaderHighlight: false,
      oppLeaderHighlight: true,
      selfTrailing: true,
      oppTrailing: false,
      dangerLevel: 'none',
      suddenDeath: null,
    });

    // Anti-spam per-round audio capping.
    const state: DangerAlertAudioState = {
      roundKey: null,
      played90Alert: false,
      played95Alert: false,
      playedBoth90Alert: false,
    };
    expect(resolveDangerAlertSound(state, 'm1:1', 'danger90')).toBe('danger90');
    expect(resolveDangerAlertSound(state, 'm1:1', 'none')).toBeNull();
    expect(resolveDangerAlertSound(state, 'm1:1', 'danger90')).toBeNull();
    expect(resolveDangerAlertSound(state, 'm1:1', 'danger95')).toBe('danger95');
    expect(resolveDangerAlertSound(state, 'm1:1', 'danger95')).toBeNull();

    // Direct jump from <90% to >=95% plays only danger95 and marks both flags.
    expect(resolveDangerAlertSound(state, 'm1:2', 'danger95')).toBe('danger95');
    expect(state.played90Alert).toBe(true);
    expect(state.played95Alert).toBe(true);
    expect(resolveDangerAlertSound(state, 'm1:2', 'danger90')).toBeNull();
    expect(resolveDangerAlertSound(state, 'm1:2', 'danger95')).toBeNull();

    // Both 90+ Sudden Death plays both90Drop once and suppresses any separate 95% spike.
    expect(resolveDangerAlertSound(state, 'm1:3', 'both90')).toBe('both90Drop');
    expect(state.playedBoth90Alert).toBe(true);
    expect(state.played90Alert).toBe(true);
    expect(state.played95Alert).toBe(true);
    expect(resolveDangerAlertSound(state, 'm1:3', 'both90')).toBeNull();
    expect(resolveDangerAlertSound(state, 'm1:3', 'danger95')).toBeNull();
  });

  it('renders dual progress pills across Both/Opponent/Self modes, preserves core stats, and themes active match chrome', () => {
    const m = makeMatch({
      phase: 'ACTIVE',
      revealedSafeCount: 50,
      totalSafeCells: 100,
      opponent: {
        userId: 'u2',
        status: 'PLAYING',
        connected: true,
        revealedSafeCount: 95,
        totalSafeCells: 100,
        percentCleared: 95,
        remainingMinesEstimate: 2,
        flagCount: 8,
        clicks: { left: 20, right: 8, chord: 5, wasted: 0 },
        mistakeCount: 0,
        penaltyMs: 0,
        finishedAtMs: null,
        finalTimeMs: null,
      },
    });
    const fakeClient = {
      getSnapshot: () => makeSnap(m),
      getSelfElapsedMs: () => 12340,
      getServerNowMs: () => 5000,
    } as unknown as GameClient;

    const makeCtrl = (displayMode: 'both' | 'opponent' | 'self', alertOn: boolean) =>
      new MatchViewController(
        fakeClient,
        () => {},
        () => {},
        () => true,
        undefined,
        undefined,
        undefined,
        () => 'classic',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        () => displayMode,
        () => alertOn,
      );

    const bothHtml = makeCtrl('both', true).render(makeSnap(m));
    expect(bothHtml).toContain('id="match-clean-mines"');
    expect(bothHtml).toContain('id="match-clean-elapsed"');
    expect(bothHtml).toContain('id="match-clean-score"');
    expect(bothHtml).not.toMatch(/id="match-clean-self-pill"[^>]*hidden/);
    expect(bothHtml).not.toMatch(/id="btn-match-clean-details"[^>]*hidden/);
    expect(bothHtml).toMatch(/class="[^"]*is-danger-95[^"]*"[^>]*id="match-danger-vignette"/);
    expect(bothHtml).toMatch(/class="[^"]*is-danger-95[^"]*"[^>]*id="match-clean-header"/);
    expect(bothHtml).toMatch(/class="[^"]*is-trailing[^"]*"[^>]*id="match-clean-self-pill"/);
    expect(bothHtml).toMatch(/class="[^"]*is-danger-95[^"]*"[^>]*id="btn-match-clean-details"/);
    expect(bothHtml).not.toMatch(/class="[^"]*is-leader[^"]*"[^>]*id="btn-match-clean-details"/);

    const oppOnlyHtml = makeCtrl('opponent', false).render(makeSnap(m));
    expect(oppOnlyHtml).toContain('id="match-clean-score"');
    expect(oppOnlyHtml).toMatch(/id="match-clean-self-pill"[^>]*hidden/);
    expect(oppOnlyHtml).not.toMatch(/id="btn-match-clean-details"[^>]*hidden/);
    expect(oppOnlyHtml).toMatch(/class="[^"]*is-leader[^"]*"[^>]*id="btn-match-clean-details"/);
    expect(oppOnlyHtml).not.toContain('is-danger-95');

    const selfOnlyHtml = makeCtrl('self', true).render(makeSnap(m));
    expect(selfOnlyHtml).toContain('id="match-clean-score"');
    expect(selfOnlyHtml).not.toMatch(/id="match-clean-self-pill"[^>]*hidden/);
    expect(selfOnlyHtml).toMatch(/id="btn-match-clean-details"[^>]*hidden/);

    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/styles.css'), 'utf8');
    expect(css).toMatch(/\.app-shell\.in-match\s*\{[^}]*background:\s*var\(--bg\);/);
    expect(css).toMatch(/\.app-shell\.in-match\s+\.clean-play-header\s*\{[^}]*background:\s*var\(--bg\);/);
    expect(css).toMatch(/\.app-shell\.in-match\s+\.board-stage-frame\s*\{[^}]*background:\s*var\(--bg\);/);
    expect(css).toMatch(/\.app-shell\.in-match\s+\.mode-switch\s*\{[^}]*background:\s*var\(--surface\);/);
    expect(css).toMatch(/\.app-shell\.in-match\s+\.zoom-readout\.is-zoomed\s*\{[^}]*background:\s*var\(--surface\);/);
    expect(css).toMatch(/\.clean-opp-dot\.tone-live\s*\{\s*background:\s*var\(--accent\);\s*\}/);
    expect(css).toMatch(/\.clean-opp-fill\s*\{[^}]*background:\s*var\(--accent\);/);
    expect(css).toMatch(/\.match-danger-vignette\s*\{[^}]*pointer-events:\s*none;[^}]*transition:\s*opacity\s+500ms\s+ease;/);
    expect(css).toMatch(/\.clean-play-header\.is-match-header::after\s*\{/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.match-danger-vignette\.is-danger-95::after/);
    expect(css).toMatch(/\.match-danger-vignette\.is-both-90::after\s*\{[^}]*var\(--sd-period/);
    expect(css).toMatch(/\.clean-play-header\.is-match-header\.is-both-90::after\s*\{[^}]*var\(--sd-line-height/);
    expect(css).toMatch(/\.clean-progress-pill\.is-sudden-death\s*\{[^}]*var\(--sd-period/);
  });
});
