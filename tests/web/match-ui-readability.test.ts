import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ActiveMatchView, ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PlayerRoundStats } from '@minesweeper/protocol';
import { SoundEngine } from '../../apps/web/src/audio/soundEngine';
import { formatLockoutCountdown } from '../../apps/web/src/views/format';
import {
  applySuddenDeathStyleVars,
  buildBoardOutcomeBanner,
  computeSuddenDeathMetrics,
  evaluateMatchProgressState,
  formatHumanOutcomeReason,
  MatchViewController,
  renderSuddenDeathStageFxHtml,
  resolveHudStatusBadge,
  resolveRoundAlertStep,
  SuddenDeathBannerAnimator,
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

  it('evaluates dual progress leader wrap, 50%/70% one-shot cues, and latched >70% Sudden Death', () => {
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
      opponentAlmostDone: false,
      tensionState: 'none',
      suddenDeath: null,
    });

    // At exactly 70% with gap <= 10% -> NOT Sudden Death yet (strictly > 70%).
    expect(
      evaluateMatchProgressState({
        myProgress: 65,
        opponentProgress: 70,
        isLive: true,
        dangerAlertEnabled: true,
      }).dangerLevel,
    ).toBe('none');

    // Above 70% with gap 11% -> NOT Sudden Death.
    expect(
      evaluateMatchProgressState({
        myProgress: 62,
        opponentProgress: 73,
        isLive: true,
        dangerAlertEnabled: true,
      }).dangerLevel,
    ).toBe('none');

    // Above 70% with gap exactly 10% -> enters Sudden Death while keeping leader wrap.
    const sdEntry = evaluateMatchProgressState({
      myProgress: 61,
      opponentProgress: 71,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(sdEntry.leader).toBe('opponent');
    expect(sdEntry.oppLeaderHighlight).toBe(true);
    expect(sdEntry.dangerLevel).toBe('sudden_death');
    expect(sdEntry.opponentAlmostDone).toBe(false);
    expect(sdEntry.tensionState).toBe('sudden_death');
    expect(sdEntry.suddenDeath?.visualPeriodMs).toBe(2800);

    // Self >= 70% while opponent trails by > 10% -> stays normal without Sudden Death.
    expect(
      evaluateMatchProgressState({
        myProgress: 94,
        opponentProgress: 60,
        isLive: true,
        dangerAlertEnabled: true,
      }).dangerLevel,
    ).toBe('none');

    // Once latched, Sudden Death stays ON even if gap widens to 30% while live and alert ON,
    // and opponentAlmostDone triggers strictly when displayed opponent >= 90% AND leading by > 5%.
    const latchedWidened = evaluateMatchProgressState({
      myProgress: 68,
      opponentProgress: 98,
      isLive: true,
      dangerAlertEnabled: true,
      suddenDeathLatched: true,
    });
    expect(latchedWidened.dangerLevel).toBe('sudden_death');
    expect(latchedWidened.opponentAlmostDone).toBe(true);
    expect(latchedWidened.tensionState).toBe('opponent_almost_done');
    expect(latchedWidened.suddenDeath?.visualPeriodMs).toBe(2200);

    // 89.6% displays as 90% -> triggers opponent_almost_done against 76% (14% gap > 5%).
    const rounded90 = evaluateMatchProgressState({
      myProgress: 76,
      opponentProgress: 89.6,
      isLive: true,
      dangerAlertEnabled: true,
      suddenDeathLatched: true,
    });
    expect(rounded90.opponentAlmostDone).toBe(true);
    expect(rounded90.tensionState).toBe('opponent_almost_done');

    // Progress updates within opponent_almost_done keep identical discrete metrics and do not mutate style vars.
    const almost90 = evaluateMatchProgressState({
      myProgress: 76,
      opponentProgress: 90,
      isLive: true,
      dangerAlertEnabled: true,
      suddenDeathLatched: true,
    });
    const almost91 = evaluateMatchProgressState({
      myProgress: 76,
      opponentProgress: 91,
      isLive: true,
      dangerAlertEnabled: true,
      suddenDeathLatched: true,
    });
    const almost99 = evaluateMatchProgressState({
      myProgress: 76,
      opponentProgress: 99,
      isLive: true,
      dangerAlertEnabled: true,
      suddenDeathLatched: true,
    });
    expect(almost90.suddenDeath).toEqual(almost91.suddenDeath);
    expect(almost91.suddenDeath).toEqual(almost99.suddenDeath);

    const styleMap = new Map<string, string>();
    const setPropSpy = vi.fn((k: string, v: string) => styleMap.set(k, v));
    const fakeStyledEl = {
      style: {
        getPropertyValue: (k: string) => styleMap.get(k) ?? '',
        setProperty: setPropSpy,
        removeProperty: (k: string) => {
          styleMap.delete(k);
        },
      },
    } as unknown as Element;
    applySuddenDeathStyleVars(fakeStyledEl, almost90.suddenDeath);
    expect(setPropSpy).toHaveBeenCalledTimes(5);
    setPropSpy.mockClear();
    applySuddenDeathStyleVars(fakeStyledEl, almost91.suddenDeath);
    expect(setPropSpy).not.toHaveBeenCalled();

    // At exactly 5% lead (90 vs 85) -> stays HEAD TO HEAD (strictly > 5%).
    expect(
      evaluateMatchProgressState({
        myProgress: 85,
        opponentProgress: 90,
        isLive: true,
        dangerAlertEnabled: true,
        suddenDeathLatched: true,
      }).opponentAlmostDone,
    ).toBe(false);

    // Self leading >= 90% by > 5% -> NOT opponentAlmostDone for self.
    expect(
      evaluateMatchProgressState({
        myProgress: 96,
        opponentProgress: 88,
        isLive: true,
        dangerAlertEnabled: true,
        suddenDeathLatched: true,
      }).opponentAlmostDone,
    ).toBe(false);

    // Visual BPM/period curve check (72 BPM spread: 114 -> 186; slower visual plateau cadence: 3000ms -> 1900ms).
    const sd70 = computeSuddenDeathMetrics(70);
    const sd90 = computeSuddenDeathMetrics(90);
    const sd99 = computeSuddenDeathMetrics(99);
    expect(sd70.bpm).toBe(114);
    expect(sd70.visualPeriodMs).toBe(3000);
    expect(sd90.bpm).toBe(164);
    expect(sd99.bpm).toBe(186);
    expect(sd99.bpm - sd70.bpm).toBe(72);
    expect(sd99.visualPeriodMs).toBe(1900);
    expect(sd70.vignetteMaxOpacity).toBe(0.42);
    expect(sd99.vignetteMaxOpacity).toBe(0.64);
    expect(sd99.periodMs).toBeLessThan(sd90.periodMs);
    expect(sd90.periodMs).toBeLessThan(sd70.periodMs);
    expect(sd99.vignetteMaxOpacity).toBeGreaterThan(sd70.vignetteMaxOpacity);
    expect(sd99.lineHeightPx).toBeGreaterThan(sd70.lineHeightPx);

    // Danger alert OFF or round ended -> suppresses Sudden Death while preserving leader wrap.
    expect(
      evaluateMatchProgressState({
        myProgress: 75,
        opponentProgress: 80,
        isLive: true,
        dangerAlertEnabled: false,
        suddenDeathLatched: true,
      }),
    ).toEqual({
      leader: 'opponent',
      selfLeaderHighlight: false,
      oppLeaderHighlight: true,
      selfTrailing: true,
      oppTrailing: false,
      dangerLevel: 'none',
      opponentAlmostDone: false,
      tensionState: 'none',
      suddenDeath: null,
    });
    expect(
      evaluateMatchProgressState({
        myProgress: 75,
        opponentProgress: 95,
        isLive: false,
        dangerAlertEnabled: true,
        suddenDeathLatched: true,
      }).opponentAlmostDone,
    ).toBe(false);

    // One-shot 50% / 70% alerts (with pillPulse) and anti-spam per-round capping.
    const state: DangerAlertAudioState = {
      roundKey: null,
      played50Alert: false,
      played70Alert: false,
      playedSuddenDeathEntry: false,
      played90LeadGapAlert: false,
      suddenDeathLatched: false,
    };
    expect(
      resolveRoundAlertStep(state, 'm1:1', {
        myProgress: 30,
        opponentProgress: 50,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toMatchObject({ audioCue: 'warn50', pillPulse: 'warn50', bannerText: null });
    expect(
      resolveRoundAlertStep(state, 'm1:1', {
        myProgress: 32,
        opponentProgress: 58,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toMatchObject({ audioCue: null, pillPulse: null });
    expect(
      resolveRoundAlertStep(state, 'm1:1', {
        myProgress: 40,
        opponentProgress: 70,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toMatchObject({ audioCue: 'warn70', pillPulse: 'warn70' });
    expect(
      resolveRoundAlertStep(state, 'm1:1', {
        myProgress: 42,
        opponentProgress: 85,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toMatchObject({ audioCue: null, pillPulse: null });

    // Direct jump from <50% to >=70% plays ONLY warn70 and marks both flags.
    expect(
      resolveRoundAlertStep(state, 'm1:2', {
        myProgress: 35,
        opponentProgress: 74,
        isLive: true,
        dangerAlertEnabled: true,
      }),
    ).toMatchObject({ audioCue: 'warn70', pillPulse: 'warn70' });
    expect(state.played50Alert).toBe(true);
    expect(state.played70Alert).toBe(true);
    expect(
      resolveRoundAlertStep(state, 'm1:2', {
        myProgress: 35,
        opponentProgress: 52,
        isLive: true,
        dangerAlertEnabled: true,
      }).audioCue,
    ).toBeNull();

    // Sudden Death latches once on entry, emits suddenDeathEntry once, and shows HEAD TO HEAD banner.
    const sdStep1 = resolveRoundAlertStep(state, 'm1:3', {
      myProgress: 68,
      opponentProgress: 73,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(sdStep1.audioCue).toBe('suddenDeathEntry');
    expect(sdStep1.pillPulse).toBeNull();
    expect(sdStep1.bannerText).toBe("YOU'RE HEAD TO HEAD!");
    expect(sdStep1.evaluation.dangerLevel).toBe('sudden_death');
    expect(state.suddenDeathLatched).toBe(true);
    expect(state.played50Alert).toBe(true);
    expect(state.played70Alert).toBe(true);
    expect(state.played90LeadGapAlert).toBe(false);

    // Opponent surges past 90% with >5% lead -> fires warn90LeadGap ONCE and switches banner to ALMOST DONE.
    const sdStep2 = resolveRoundAlertStep(state, 'm1:3', {
      myProgress: 68,
      opponentProgress: 92,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(sdStep2.audioCue).toBe('warn90LeadGap');
    expect(sdStep2.bannerText).toBe('OPPONENT IS ALMOST DONE!');
    expect(state.played90LeadGapAlert).toBe(true);

    // Subsequent ticks above 90% (>5% lead) keep banner without replaying warn90LeadGap.
    const sdStep3 = resolveRoundAlertStep(state, 'm1:3', {
      myProgress: 68,
      opponentProgress: 98,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(sdStep3.audioCue).toBeNull();
    expect(sdStep3.bannerText).toBe('OPPONENT IS ALMOST DONE!');

    // New round resets played90LeadGapAlert cleanly.
    const sdNewRound = resolveRoundAlertStep(state, 'm1:4', {
      myProgress: 40,
      opponentProgress: 40,
      isLive: true,
      dangerAlertEnabled: true,
    });
    expect(sdNewRound.bannerText).toBeNull();
    expect(state.played90LeadGapAlert).toBe(false);
    expect(state.suddenDeathLatched).toBe(false);
  });

  it('renders dual progress pills across Both/Opponent/Self modes, preserves core stats, and themes active match chrome', () => {
    const m = makeMatch({
      phase: 'ACTIVE',
      revealedSafeCount: 80,
      totalSafeCells: 100,
      opponent: {
        userId: 'u2',
        status: 'PLAYING',
        connected: true,
        revealedSafeCount: 85,
        totalSafeCells: 100,
        percentCleared: 85,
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
    expect(bothHtml).toMatch(/class="[^"]*is-sudden-death[^"]*"[^>]*id="match-danger-vignette"/);
    expect(bothHtml).toMatch(/class="[^"]*is-sudden-death[^"]*"[^>]*id="match-clean-header"/);
    expect(bothHtml).toMatch(/class="[^"]*is-trailing[^"]*is-sudden-death[^"]*"[^>]*id="match-clean-self-pill"/);
    expect(bothHtml).toMatch(/class="[^"]*is-leader[^"]*is-sudden-death[^"]*"[^>]*id="btn-match-clean-details"/);
    expect(bothHtml).toMatch(/class="sd-stage-fx is-sudden-death"[^>]*id="match-sd-stage-fx"/);
    expect(bothHtml).toContain('id="match-sd-banner">YOU\'RE HEAD TO HEAD!</div>');

    const oppAlmostMatch = makeMatch({
      phase: 'ACTIVE',
      revealedSafeCount: 84,
      totalSafeCells: 100,
      opponent: {
        ...m.opponent!,
        revealedSafeCount: 92,
        percentCleared: 92,
      },
    });
    const oppAlmostHtml = makeCtrl('both', true).render(makeSnap(oppAlmostMatch));
    expect(oppAlmostHtml).toMatch(/class="[^"]*is-almost-done[^"]*"[^>]*id="match-danger-vignette"/);
    expect(oppAlmostHtml).toMatch(/class="[^"]*is-almost-done[^"]*"[^>]*id="match-clean-header"/);
    expect(oppAlmostHtml).toMatch(/class="[^"]*is-almost-done[^"]*"[^>]*id="btn-match-clean-details"/);
    expect(oppAlmostHtml).toMatch(/class="sd-stage-fx is-sudden-death is-almost-done"[^>]*id="match-sd-stage-fx"/);
    expect(oppAlmostHtml).toContain('id="match-sd-banner">OPPONENT IS ALMOST DONE!</div>');

    const oppOnlyHtml = makeCtrl('opponent', false).render(makeSnap(m));
    expect(oppOnlyHtml).toContain('id="match-clean-score"');
    expect(oppOnlyHtml).toMatch(/id="match-clean-self-pill"[^>]*hidden/);
    expect(oppOnlyHtml).not.toMatch(/id="btn-match-clean-details"[^>]*hidden/);
    expect(oppOnlyHtml).toMatch(/class="[^"]*is-leader[^"]*"[^>]*id="btn-match-clean-details"/);
    expect(oppOnlyHtml).not.toContain('is-sudden-death');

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
    expect(css).toMatch(/\.match-danger-vignette\s*\{[^}]*pointer-events:\s*none;[^}]*transition:\s*opacity\s+420ms\s+ease;/);
    expect(css).toMatch(/\.clean-play-header\.is-match-header::after\s*\{/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.match-danger-vignette\.is-sudden-death::after/);
    expect(css).toMatch(/\.match-danger-vignette\.is-sudden-death::after\s*\{[^}]*var\(--sd-period[^}]*linear\s+infinite/);
    expect(css).toMatch(/\.clean-play-header\.is-match-header\.is-sudden-death::after\s*\{[^}]*var\(--sd-line-height[^}]*linear\s+infinite/);
    expect(css).toMatch(/\.clean-progress-pill\.is-sudden-death\s*\{[^}]*var\(--sd-period[^}]*linear\s+infinite/);
    expect(css).toMatch(/\.clean-progress-pill\.is-almost-done\s*\{[^}]*match-pill-almost-done[^}]*linear\s+infinite/);
    expect(css).toMatch(/\.sd-stage-fx\s*\{[^}]*pointer-events:\s*none;[^}]*z-index:\s*3;/);
    expect(css).toMatch(/\.sd-top-wash\s*\{/);
    expect(css).toMatch(/\.sd-dots\s*\{[^}]*inset:\s*0;/);
    expect(css).toMatch(/\.sd-dot\.edge-top\s*\{/);
    expect(css).toMatch(/\.sd-dot\.edge-bottom\s*\{/);
    expect(css).toMatch(/\.sd-dot\.edge-left\s*\{/);
    expect(css).toMatch(/\.sd-dot\.edge-right\s*\{/);
    expect(css).toMatch(/@keyframes sd-dot-drift\s*\{/);
    expect(css).not.toContain('.sd-ring');
    expect(css).not.toContain('sd-ring-drift');
    const dotSizeMatches = [...css.matchAll(/--dot-size:\s*(\d+)px;/g)].map((match) => Number(match[1]));
    expect(dotSizeMatches.length).toBe(36);
    for (const size of dotSizeMatches) {
      expect(size).toBeGreaterThanOrEqual(3);
      expect(size).toBeLessThanOrEqual(6);
    }
    const dotDistMatches = [...css.matchAll(/--dot-dist:\s*(\d+)px;/g)].map((match) => Number(match[1]));
    expect(dotDistMatches.length).toBe(36);
    for (const dist of dotDistMatches) {
      expect(dist).toBeGreaterThanOrEqual(24);
      expect(dist).toBeLessThanOrEqual(36);
    }
    expect(css).toMatch(/\.sd-dots\s*\{[^}]*--dot-speed-scale:\s*1;/);
    expect(css).toMatch(/\.sd-stage-fx\.is-almost-done\s+\.sd-dots\s*\{[^}]*--dot-speed-scale:\s*0\.6667;/);
    expect(css).toMatch(/\.sd-dot\.is-extra\s*\{\s*display:\s*none;\s*\}/);
    expect(css).toMatch(/\.sd-stage-fx\.is-sudden-death\.is-almost-done\s+\.sd-dot\.is-extra\s*\{\s*display:\s*block;\s*\}/);
    expect(css).toMatch(/\.match-danger-vignette\.is-almost-done::before\s*\{[\s\S]*?rgba\(239,\s*68,\s*68,\s*0\.31\)/);
    expect(css).toMatch(/\.match-danger-vignette\.is-almost-done::after\s*\{[\s\S]*?rgba\(220,\s*38,\s*38,\s*0\.24\)[\s\S]*?rgba\(239,\s*68,\s*68,\s*0\.32\)/);
    expect(css).toMatch(/\.debug-pov-vignette\.is-almost-done::before\s*\{[\s\S]*?rgba\(239,\s*68,\s*68,\s*0\.31\)/);
    expect(css).toMatch(/\.debug-pov-vignette\.is-almost-done::after\s*\{[\s\S]*?rgba\(220,\s*38,\s*38,\s*0\.24\)[\s\S]*?rgba\(239,\s*68,\s*68,\s*0\.31\)/);
    expect(css).not.toContain('sd-banner-pulse');
    expect(css).not.toContain('sd-banner-pulse-urgent');
    expect(css).toMatch(/\.sd-banner\s*\{[^}]*border:\s*none;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;[^}]*text-transform:\s*uppercase;[^}]*animation:\s*none;/);
    expect(css).toMatch(/\.sd-stage-fx\.is-sudden-death\s+\.sd-banner\.is-visible\s*\{[^}]*opacity:\s*0\.5;/);
    expect(css).toMatch(/\.sd-stage-fx\.is-sudden-death\.is-almost-done\s+\.sd-banner\.is-visible\s*\{[^}]*opacity:\s*0\.58;/);
    expect(css).not.toMatch(/\.sd-banner-wrap\s*\{[^}]*animation:/);
    expect(css).toMatch(/\.match-danger-vignette::before\s*\{[\s\S]*?linear-gradient\(to bottom,[\s\S]*?linear-gradient\(to top,[\s\S]*?linear-gradient\(to right,[\s\S]*?linear-gradient\(to left,/);
    expect(css).toMatch(/\.debug-pov-vignette::before\s*\{[\s\S]*?linear-gradient\(to bottom,[\s\S]*?linear-gradient\(to top,[\s\S]*?linear-gradient\(to right,[\s\S]*?linear-gradient\(to left,/);
    expect(css).not.toContain('radial-gradient(circle at 0% 0%');
    expect(css).toMatch(/@keyframes match-vignette-sudden-death\s*\{\s*0%,\s*100%\s*\{[^}]*\}\s*33%,\s*67%\s*\{[^}]*\}\s*\}/);
    expect(css).toMatch(/@keyframes match-alarm-line-sd\s*\{\s*0%,\s*100%\s*\{[^}]*\}\s*33%,\s*67%\s*\{[^}]*\}\s*\}/);
    expect(css).toMatch(/@keyframes match-pill-sudden-death\s*\{\s*0%,\s*100%\s*\{[^}]*\}\s*33%,\s*67%\s*\{[^}]*\}\s*\}/);
    expect(css).toMatch(/@keyframes match-pill-almost-done\s*\{\s*0%,\s*100%\s*\{[^}]*\}\s*33%,\s*67%\s*\{[^}]*\}\s*\}/);
    expect(css).toMatch(/\.clean-progress-pill\.pill-warn-50\s*\{/);
    expect(css).toMatch(/\.clean-progress-pill\.pill-warn-70\s*\{/);
  });

  it('plays SuddenDeathBannerAnimator as a static one-shot fade-in, hold, and fade-out', () => {
    vi.useFakeTimers();
    const prevRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const prevCaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };
    (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = () => {};
    try {
      const classes = new Set<string>();
      const fakeBanner = {
        textContent: '',
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
          contains: (c: string) => classes.has(c),
        },
      } as unknown as Element;

      const animator = new SuddenDeathBannerAnimator();

      // Triggering HEAD TO HEAD fades in and holds steady for 300ms + 2200ms = 2500ms.
      animator.sync(fakeBanner, "YOU'RE HEAD TO HEAD!", true);
      expect(fakeBanner.textContent).toBe("YOU'RE HEAD TO HEAD!");
      expect(classes.has('is-visible')).toBe(true);

      vi.advanceTimersByTime(2499);
      expect(classes.has('is-visible')).toBe(true);

      vi.advanceTimersByTime(1);
      expect(classes.has('is-visible')).toBe(false);

      // Steady subsequent ticks with the same banner do NOT re-trigger it.
      animator.sync(fakeBanner, "YOU'RE HEAD TO HEAD!", true);
      expect(classes.has('is-visible')).toBe(false);

      // Switching to OPPONENT IS ALMOST DONE triggers a fresh one-shot reveal -> hold -> fade-out.
      animator.sync(fakeBanner, 'OPPONENT IS ALMOST DONE!', true);
      expect(fakeBanner.textContent).toBe('OPPONENT IS ALMOST DONE!');
      expect(classes.has('is-visible')).toBe(true);
      vi.advanceTimersByTime(2500);
      expect(classes.has('is-visible')).toBe(false);

      // clear() (rewind / reset) lets HEAD TO HEAD play again cleanly.
      animator.clear(fakeBanner);
      animator.sync(fakeBanner, "YOU'RE HEAD TO HEAD!", true);
      expect(fakeBanner.textContent).toBe("YOU'RE HEAD TO HEAD!");
      expect(classes.has('is-visible')).toBe(true);

      // Passing null hides immediately while preserving text for CSS fade-out.
      animator.sync(fakeBanner, null, true);
      expect(fakeBanner.textContent).toBe("YOU'RE HEAD TO HEAD!");
      expect(classes.has('is-visible')).toBe(false);

      // renderSuddenDeathStageFxHtml never bakes is-visible into initial HTML.
      expect(
        renderSuddenDeathStageFxHtml({
          fxId: 'fx-test',
          bannerId: 'banner-test',
          isSuddenDeath: true,
          isAlmostDone: false,
          bannerText: "YOU'RE HEAD TO HEAD!",
        }),
      ).not.toContain('is-visible');

      // When animations are disabled, hold is 2200ms (no 300ms fade-in offset).
      animator.sync(fakeBanner, 'OPPONENT IS ALMOST DONE!', false);
      expect(classes.has('is-visible')).toBe(true);
      vi.advanceTimersByTime(2200);
      expect(classes.has('is-visible')).toBe(false);

      animator.clear(fakeBanner);

      // Delayed/throttled rAF: holdTimer only starts AFTER rAF shows the banner,
      // and stale rAF callbacks are invalidated if a newer state arrives first.
      const queuedRafs: FrameRequestCallback[] = [];
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: FrameRequestCallback) => {
        queuedRafs.push(cb);
        return queuedRafs.length;
      };
      animator.sync(fakeBanner, "YOU'RE HEAD TO HEAD!", true);
      expect(classes.has('is-visible')).toBe(false);
      // Even if timers advance while rAF is delayed, banner has not shown yet.
      vi.advanceTimersByTime(3000);
      expect(classes.has('is-visible')).toBe(false);
      // State switches to OPPONENT IS ALMOST DONE before old rAF runs.
      animator.sync(fakeBanner, 'OPPONENT IS ALMOST DONE!', true);
      queuedRafs.shift()!(0); // stale rAF from HEAD TO HEAD -> ignored
      expect(classes.has('is-visible')).toBe(false);
      queuedRafs.shift()!(0); // current rAF for ALMOST DONE -> shows & starts holdTimer
      expect(fakeBanner.textContent).toBe('OPPONENT IS ALMOST DONE!');
      expect(classes.has('is-visible')).toBe(true);
      vi.advanceTimersByTime(2500);
      expect(classes.has('is-visible')).toBe(false);

      animator.clear(fakeBanner);
    } finally {
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = prevRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = prevCaf;
      vi.useRealTimers();
    }
  });

  it('formats Classic lockout countdown cleanly and shows LOCKED badge without penalty hint text', () => {
    expect(formatLockoutCountdown(12000)).toBe('12');
    expect(formatLockoutCountdown(9400)).toBe('9');
    expect(formatLockoutCountdown(6000)).toBe('6');
    expect(formatLockoutCountdown(5000)).toBe('5');
    expect(formatLockoutCountdown(4920)).toBe('4.92');
    expect(formatLockoutCountdown(1050)).toBe('1.05');
    expect(formatLockoutCountdown(180)).toBe('0.18');
    expect(formatLockoutCountdown(0)).toBe('0.00');
    expect(formatLockoutCountdown(-50)).toBe('0.00');

    expect(
      resolveHudStatusBadge(
        makeMatch({ mode: 'classic', lockoutEndsAtMs: 8000 }),
        'u1',
        5000,
      ),
    ).toEqual({ text: 'LOCKED', tone: 'loss' });
    expect(
      resolveHudStatusBadge(
        makeMatch({ mode: 'classic', lockoutEndsAtMs: 4000 }),
        'u1',
        5000,
      ),
    ).toEqual({ text: 'LIVE', tone: 'live' });

    const matchHtml = new MatchViewController(
      {
        getSnapshot: () => makeSnap(makeMatch({ mode: 'classic', lockoutEndsAtMs: 8000 })),
        getSelfElapsedMs: () => 2000,
        getServerNowMs: () => 5000,
      } as unknown as GameClient,
      () => {},
      () => {},
      () => false,
    ).render(makeSnap(makeMatch({ mode: 'classic', lockoutEndsAtMs: 8000 })));
    expect(matchHtml).toContain('id="match-lockout-overlay"');
    expect(matchHtml).toContain('id="match-lockout-countdown"');
    expect(matchHtml).not.toContain('Penalty 1/');
    expect(matchHtml).not.toContain('Next:');
    expect(matchHtml).not.toContain('id="match-clean-penalty"');
  });
});
