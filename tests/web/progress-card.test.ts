import { describe, expect, it } from 'vitest';
import type { ActiveMatchView } from '@minesweeper/client-sdk';
import { buildProgressPanelPair, formatMinesLeft, renderProgressCard } from '../../apps/web/src/views/progressCard';

function extractFields(html: string): string[] {
  const matches = html.matchAll(/data-field="([^"]+)"/g);
  return Array.from(matches, (m) => m[1]!);
}

function makeMatch(overrides: Partial<ActiveMatchView> = {}): ActiveMatchView {
  return {
    matchId: 'm_test',
    roundNumber: 1,
    bestOf: 1,
    mode: 'no_guess',
    isRanked: true,
    roomCode: null,
    boardConfig: { width: 16, height: 16, mines: 40 },
    startCell: { x: 8, y: 8 },
    phase: 'ACTIVE',
    countdownStartMs: 0,
    playStartMs: 3000,
    scores: { u1: 0, u2: 0 },
    players: [
      { userId: 'u1', username: 'Alice', isGuest: true, elo: 1216, connected: true },
      { userId: 'u2', username: 'Bob', isGuest: true, elo: 1184, connected: true },
    ],
    noGuessFallback: false,
    cells: new Array(256).fill('hidden'),
    values: new Int8Array(256).fill(-1),
    revealedSafeCount: 49,
    totalSafeCells: 216,
    flagCount: 7,
    remainingMinesEstimate: 33,
    mistakeCount: 0,
    penaltyMs: 0,
    status: 'PLAYING',
    finishedAtMs: null,
    finalTimeMs: null,
    clicks: { left: 10, right: 7, chord: 3, wasted: 1 },
    opponent: {
      userId: 'u2',
      percentCleared: 18.5,
      revealedSafeCount: 40,
      totalSafeCells: 216,
      remainingMinesEstimate: 35,
      flagCount: 5,
      clicks: { left: 8, right: 5, chord: 2, wasted: 0 },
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

describe('Unified player progress cards', () => {
  it('renders identical field structure for Your Progress and Opponent Progress in active No-Guess mode', () => {
    const match = makeMatch();
    const pair = buildProgressPanelPair(match, 'u1', true);
    const selfHtml = renderProgressCard(pair.self);
    const oppHtml = renderProgressCard(pair.opponent);

    const selfFields = extractFields(selfHtml);
    const oppFields = extractFields(oppHtml);
    expect(selfFields).toEqual(oppFields);
    expect(selfFields).toEqual([
      'title',
      'status-badge',
      'username',
      'elo',
      'progress-fill',
      'pct-cleared',
      'mines-left',
      'safe-count',
      'flag-count',
      'clicks',
    ]);

    expect(selfHtml).toContain('Your Progress');
    expect(selfHtml).toContain('Alice');
    expect(selfHtml).toContain('1216 Elo');
    expect(selfHtml).toContain('22.7%');
    expect(selfHtml).toContain('33 mines left');
    expect(selfHtml).toContain('49/216 safe');
    expect(selfHtml).toContain('Flags: 7');
    expect(selfHtml).toContain('Clicks — L:10 R:7 Ch:3 W:1');
    expect(selfHtml).toContain('LIVE');

    expect(oppHtml).toContain('Opponent Progress');
    expect(oppHtml).toContain('Bob');
    expect(oppHtml).toContain('1184 Elo');
    expect(oppHtml).toContain('18.5%');
    expect(oppHtml).toContain('35 mines left');
    expect(oppHtml).toContain('40/216 safe');
    expect(oppHtml).toContain('Flags: 5');
    expect(oppHtml).toContain('Clicks — L:8 R:5 Ch:2 W:0');
    expect(oppHtml).toContain('LIVE');

    expect(selfHtml).not.toContain('Live board hidden');
    expect(oppHtml).not.toContain('Live board hidden');
  });

  it('renders terminal WON and LOST MINE badges identically after No-Guess sudden death', () => {
    const base = makeMatch();
    const match = makeMatch({
      phase: 'ENDED',
      status: 'WON',
      opponent: {
        ...base.opponent!,
        status: 'LOST_MINE',
      },
    });
    const pair = buildProgressPanelPair(match, 'u1', true);
    const selfHtml = renderProgressCard(pair.self);
    const oppHtml = renderProgressCard(pair.opponent);

    expect(extractFields(selfHtml)).toEqual(extractFields(oppHtml));
    expect(selfHtml).toContain('WON');
    expect(oppHtml).toContain('LOST MINE');
  });

  it('renders identical classic-meta row on both panels in Classic mode', () => {
    const base = makeMatch();
    const match = makeMatch({
      mode: 'classic',
      mistakeCount: 2,
      penaltyMs: 15000,
      opponent: {
        ...base.opponent!,
        mistakeCount: 1,
        penaltyMs: 5000,
      },
    });
    const pair = buildProgressPanelPair(match, 'u1', true);
    const selfHtml = renderProgressCard(pair.self);
    const oppHtml = renderProgressCard(pair.opponent);

    expect(extractFields(selfHtml)).toEqual(extractFields(oppHtml));
    expect(extractFields(selfHtml)).toContain('classic-meta');
    expect(selfHtml).toContain('Mistakes: 2');
    expect(selfHtml).not.toContain('Penalty:');
    expect(oppHtml).toContain('Mistakes: 1');

    const lockedMatch = makeMatch({
      mode: 'classic',
      mistakeCount: 1,
      lockoutEndsAtMs: 5000,
      opponent: {
        ...base.opponent!,
        mistakeCount: 2,
        lockoutEndsAtMs: 8000,
      },
    });
    const lockedPair = buildProgressPanelPair(lockedMatch, 'u1', true, 3000);
    const lockedSelfHtml = renderProgressCard(lockedPair.self);
    const lockedOppHtml = renderProgressCard(lockedPair.opponent);
    expect(lockedSelfHtml).toContain('LOCKED');
    expect(lockedSelfHtml).toContain('Mistakes: 1 · Locked');
    expect(lockedOppHtml).toContain('LOCKED');
    expect(lockedOppHtml).toContain('Mistakes: 2 · Locked');
  });

  it('uses singular/plural label for remaining mines', () => {
    expect(formatMinesLeft(1)).toBe('1 mine left');
    expect(formatMinesLeft(0)).toBe('0 mines left');
    expect(formatMinesLeft(33)).toBe('33 mines left');

    const base = makeMatch();
    const match = makeMatch({
      remainingMinesEstimate: 1,
      opponent: {
        ...base.opponent!,
        remainingMinesEstimate: 0,
      },
    });
    const pair = buildProgressPanelPair(match, 'u1', true);
    const selfHtml = renderProgressCard(pair.self);
    const oppHtml = renderProgressCard(pair.opponent);
    expect(selfHtml).toContain('1 mine left');
    expect(selfHtml).not.toContain('1 mines left');
    expect(oppHtml).toContain('0 mines left');
  });

  it('omits Elo completely from both panels in Unranked matches', () => {
    const match = makeMatch({
      isRanked: false,
      players: [
        { userId: 'u1', username: 'Alice', isGuest: true, connected: true },
        { userId: 'u2', username: 'Bob', isGuest: false, connected: true },
      ],
    });
    const pair = buildProgressPanelPair(match, 'u1', true);
    const selfHtml = renderProgressCard(pair.self);
    const oppHtml = renderProgressCard(pair.opponent);

    expect(extractFields(selfHtml)).toEqual(extractFields(oppHtml));
    expect(extractFields(selfHtml)).not.toContain('elo');
    expect(selfHtml).not.toContain('Elo');
    expect(oppHtml).not.toContain('Elo');
  });
});
