import { describe, expect, it } from 'vitest';
import {
  advanceBracketWinner,
  buildStandardSeedOrder,
  computeTournamentStandings,
  generateSingleEliminationBracket,
  getTournamentRoundLabel,
} from '@minesweeper/core';
import type { TournamentParticipant } from '@minesweeper/protocol';

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    userId: `u${i + 1}`,
    username: `Player${i + 1}`,
    isGuest: false,
  }));
}

function makeParticipants(count: number): TournamentParticipant[] {
  return makePlayers(count).map((p, i) => ({
    ...p,
    isHost: i === 0,
    ready: true,
    connected: true,
    seed: i + 1,
    joinedAtMs: i,
  }));
}

describe('tournament bracket engine', () => {
  it('labels rounds properly from Final backward', () => {
    expect(getTournamentRoundLabel(1, 1)).toBe('Final');
    expect(getTournamentRoundLabel(1, 2)).toBe('Semifinal');
    expect(getTournamentRoundLabel(2, 2)).toBe('Final');
    expect(getTournamentRoundLabel(1, 3)).toBe('Quarterfinal');
    expect(getTournamentRoundLabel(2, 3)).toBe('Semifinal');
    expect(getTournamentRoundLabel(3, 3)).toBe('Final');
    expect(getTournamentRoundLabel(1, 4)).toBe('Round of 16');
    expect(getTournamentRoundLabel(2, 4)).toBe('Quarterfinal');
    expect(getTournamentRoundLabel(3, 4)).toBe('Semifinal');
    expect(getTournamentRoundLabel(4, 4)).toBe('Final');
  });

  it('builds standard seeded bracket orders', () => {
    expect(buildStandardSeedOrder(2)).toEqual([1, 2]);
    expect(buildStandardSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(buildStandardSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(buildStandardSeedOrder(16)).toHaveLength(16);
    expect(buildStandardSeedOrder(16).slice(0, 4)).toEqual([1, 16, 8, 9]);
  });

  it('handles bracket sizes and odd-player byes cleanly for 2, 3, 4, 5, 7, 8, 9, 16 players', () => {
    const expected: Record<number, { bracketSize: number; totalRounds: number; byes: number }> = {
      2: { bracketSize: 2, totalRounds: 1, byes: 0 },
      3: { bracketSize: 4, totalRounds: 2, byes: 1 },
      4: { bracketSize: 4, totalRounds: 2, byes: 0 },
      5: { bracketSize: 8, totalRounds: 3, byes: 3 },
      7: { bracketSize: 8, totalRounds: 3, byes: 1 },
      8: { bracketSize: 8, totalRounds: 3, byes: 0 },
      9: { bracketSize: 16, totalRounds: 4, byes: 7 },
      16: { bracketSize: 16, totalRounds: 4, byes: 0 },
    };

    for (const [countStr, spec] of Object.entries(expected)) {
      const count = Number(countStr);
      const bracket = generateSingleEliminationBracket(makePlayers(count));
      expect(bracket.bracketSize).toBe(spec.bracketSize);
      expect(bracket.totalRounds).toBe(spec.totalRounds);
      expect(bracket.matches.filter((m) => m.status === 'BYE')).toHaveLength(spec.byes);

      // Every player appears in Round 1 exactly once.
      const r1 = bracket.matches.filter((m) => m.roundNumber === 1);
      const seen = new Set<string>();
      for (const m of r1) {
        if (m.playerA) seen.add(m.playerA.userId);
        if (m.playerB) seen.add(m.playerB.userId);
      }
      expect(seen.size).toBe(count);

      // Verify top seed receives a bye when count < bracketSize.
      if (spec.byes > 0) {
        const seed1Slot = r1.find((m) => m.playerA?.seed === 1 || m.playerB?.seed === 1)!;
        expect(seed1Slot.status).toBe('BYE');
        expect(seed1Slot.winnerUserId).toBe('u1');
      }
    }
  });

  it('advances winners across rounds and computes accurate standings excluding byes', () => {
    const participants = makeParticipants(3);
    const bracket = generateSingleEliminationBracket(participants);

    // Seed 1 has bye into Final (r2_m1 side A); Seed 2 vs Seed 3 play r1_m2.
    const semi = bracket.matches.find((m) => m.slotId === 'r1_m2')!;
    expect(semi.status).toBe('READY');
    expect(semi.playerA?.userId).toBe('u2');
    expect(semi.playerB?.userId).toBe('u3');

    const afterSemi = advanceBracketWinner(
      bracket.matches,
      'r1_m2',
      'u2',
      { u2: 2, u3: 1 },
      ['rep_semi'],
    );
    expect(afterSemi.tournamentWinnerUserId).toBeNull();
    const finalSlot = afterSemi.matches.find((m) => m.slotId === 'r2_m1')!;
    expect(finalSlot.status).toBe('READY');
    expect(finalSlot.playerA?.userId).toBe('u1');
    expect(finalSlot.playerB?.userId).toBe('u2');

    const afterFinal = advanceBracketWinner(
      afterSemi.matches,
      'r2_m1',
      'u2',
      { u2: 2, u1: 0 },
      ['rep_final'],
    );
    expect(afterFinal.tournamentWinnerUserId).toBe('u2');

    const standings = computeTournamentStandings(
      participants,
      afterFinal.matches,
      bracket.totalRounds,
      afterFinal.tournamentWinnerUserId,
    );
    expect(standings.map((s) => ({ id: s.userId, placement: s.placementLabel, w: s.wins, l: s.losses }))).toEqual([
      { id: 'u2', placement: '1st', w: 2, l: 0 },
      { id: 'u1', placement: '2nd', w: 0, l: 1 },
      { id: 'u3', placement: '3rd–4th', w: 0, l: 1 },
    ]);
  });
});
