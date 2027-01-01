import type {
  TournamentMatchPlayer,
  TournamentMatchSlot,
  TournamentParticipant,
  TournamentStanding,
} from '@minesweeper/protocol';

export interface BracketSeedPlayerInput {
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
}

export interface GeneratedBracket {
  readonly bracketSize: number;
  readonly totalRounds: number;
  readonly seededPlayers: readonly TournamentMatchPlayer[];
  readonly matches: readonly TournamentMatchSlot[];
}

export function getTournamentRoundLabel(roundNumber: number, totalRounds: number): string {
  const remaining = totalRounds - roundNumber + 1;
  if (remaining === 1) return 'Final';
  if (remaining === 2) return 'Semifinal';
  if (remaining === 3) return 'Quarterfinal';
  if (remaining === 4) return 'Round of 16';
  return `Round ${roundNumber}`;
}

export function nextPowerOfTwo(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

/**
 * Generates standard tournament seeding order so top seeds get first-round byes
 * and highest seeds only meet in later rounds (e.g. 8 => [1,8,4,5,2,7,3,6]).
 */
export function buildStandardSeedOrder(bracketSize: number): number[] {
  let order = [1, 2];
  while (order.length < bracketSize) {
    const nextSize = order.length * 2;
    const expanded: number[] = [];
    for (const seed of order) {
      expanded.push(seed, nextSize + 1 - seed);
    }
    order = expanded;
  }
  return order;
}

export function generateSingleEliminationBracket(
  players: readonly BracketSeedPlayerInput[],
): GeneratedBracket {
  if (players.length < 2 || players.length > 16) {
    throw new Error(`Tournament requires between 2 and 16 players (received ${players.length})`);
  }

  const bracketSize = Math.min(16, Math.max(2, nextPowerOfTwo(players.length)));
  const totalRounds = Math.log2(bracketSize);
  const seededPlayers: TournamentMatchPlayer[] = players.map((p, idx) => ({
    userId: p.userId,
    username: p.username,
    isGuest: p.isGuest,
    seed: idx + 1,
  }));
  const bySeed = new Map<number, TournamentMatchPlayer>();
  for (const sp of seededPlayers) {
    bySeed.set(sp.seed, sp);
  }

  const slots: TournamentMatchSlot[] = [];
  for (let round = 1; round <= totalRounds; round++) {
    const count = bracketSize / Math.pow(2, round);
    const roundLabel = getTournamentRoundLabel(round, totalRounds);
    for (let i = 0; i < count; i++) {
      const nextSlotId =
        round < totalRounds ? `r${round + 1}_m${Math.floor(i / 2) + 1}` : null;
      const nextSlotSide: 'A' | 'B' | null =
        round < totalRounds ? (i % 2 === 0 ? 'A' : 'B') : null;
      slots.push({
        slotId: `r${round}_m${i + 1}`,
        roundNumber: round,
        roundLabel,
        matchIndex: i,
        playerA: null,
        playerB: null,
        status: 'PENDING',
        readyUserIds: [],
        matchId: null,
        scores: {},
        winnerUserId: null,
        replayIds: [],
        nextSlotId,
        nextSlotSide,
      });
    }
  }

  const byId = new Map<string, TournamentMatchSlot>();
  for (const slot of slots) {
    byId.set(slot.slotId, slot);
  }

  // Place Round 1 players using standard seed order.
  const seedOrder = buildStandardSeedOrder(bracketSize);
  const round1Count = bracketSize / 2;
  for (let i = 0; i < round1Count; i++) {
    const slotId = `r1_m${i + 1}`;
    const slot = byId.get(slotId)!;
    const seedA = seedOrder[i * 2]!;
    const seedB = seedOrder[i * 2 + 1]!;
    const playerA = bySeed.get(seedA) ?? null;
    const playerB = bySeed.get(seedB) ?? null;

    if (playerA && !playerB) {
      byId.set(slotId, {
        ...slot,
        playerA,
        playerB: null,
        status: 'BYE',
        winnerUserId: playerA.userId,
        note: 'Bye',
      });
      if (slot.nextSlotId && slot.nextSlotSide) {
        const nextSlot = byId.get(slot.nextSlotId)!;
        byId.set(
          slot.nextSlotId,
          slot.nextSlotSide === 'A'
            ? { ...nextSlot, playerA }
            : { ...nextSlot, playerB: playerA },
        );
      }
    } else if (!playerA && playerB) {
      byId.set(slotId, {
        ...slot,
        playerA: null,
        playerB,
        status: 'BYE',
        winnerUserId: playerB.userId,
        note: 'Bye',
      });
      if (slot.nextSlotId && slot.nextSlotSide) {
        const nextSlot = byId.get(slot.nextSlotId)!;
        byId.set(
          slot.nextSlotId,
          slot.nextSlotSide === 'A'
            ? { ...nextSlot, playerA: playerB }
            : { ...nextSlot, playerB },
        );
      }
    } else {
      byId.set(slotId, {
        ...slot,
        playerA,
        playerB,
      });
    }
  }

  // Mark any slot with both players present and not yet finished/bye as READY.
  const finalized = slots.map((orig) => {
    const cur = byId.get(orig.slotId)!;
    if (cur.status === 'PENDING' && cur.playerA && cur.playerB) {
      return { ...cur, status: 'READY' as const };
    }
    return cur;
  });

  return {
    bracketSize,
    totalRounds,
    seededPlayers,
    matches: finalized,
  };
}

export interface AdvanceBracketResult {
  readonly matches: readonly TournamentMatchSlot[];
  readonly tournamentWinnerUserId: string | null;
}

export function advanceBracketWinner(
  matches: readonly TournamentMatchSlot[],
  slotId: string,
  winnerUserId: string,
  scores: Readonly<Record<string, number>>,
  replayIds: readonly string[],
  note?: string,
): AdvanceBracketResult {
  const target = matches.find((m) => m.slotId === slotId);
  if (!target) {
    throw new Error(`Tournament slot not found: ${slotId}`);
  }
  const winnerPlayer =
    target.playerA?.userId === winnerUserId
      ? target.playerA
      : target.playerB?.userId === winnerUserId
        ? target.playerB
        : null;
  if (!winnerPlayer) {
    throw new Error(`Winner ${winnerUserId} is not a participant in slot ${slotId}`);
  }

  const nextMatches = matches.map((slot) => {
    if (slot.slotId === slotId) {
      return {
        ...slot,
        status: 'FINISHED' as const,
        readyUserIds: [],
        scores: { ...scores },
        winnerUserId,
        replayIds: [...replayIds],
        ...(note !== undefined ? { note } : slot.note ? { note: slot.note } : {}),
      };
    }
    if (target.nextSlotId && slot.slotId === target.nextSlotId) {
      const updated: TournamentMatchSlot =
        target.nextSlotSide === 'A'
          ? { ...slot, playerA: winnerPlayer }
          : { ...slot, playerB: winnerPlayer };
      if (updated.status === 'PENDING' && updated.playerA && updated.playerB) {
        return { ...updated, status: 'READY' as const };
      }
      return updated;
    }
    return slot;
  });

  return {
    matches: nextMatches,
    tournamentWinnerUserId: target.nextSlotId === null ? winnerUserId : null,
  };
}

function placementLabelFor(placement: number, bracketSize: number): string {
  if (placement === 1) return '1st';
  if (placement === 2) return '2nd';
  if (placement === 3) return bracketSize >= 4 ? '3rd–4th' : '3rd';
  if (placement === 5) return '5th–8th';
  if (placement === 9) return '9th–16th';
  return `${placement}th`;
}

export function computeTournamentStandings(
  participants: readonly TournamentParticipant[],
  matches: readonly TournamentMatchSlot[],
  totalRounds: number,
  winnerUserId: string | null,
): TournamentStanding[] {
  if (participants.length === 0 || totalRounds <= 0) return [];

  const wins = new Map<string, number>();
  const losses = new Map<string, number>();
  const elimRound = new Map<string, number>();

  for (const p of participants) {
    wins.set(p.userId, 0);
    losses.set(p.userId, 0);
  }

  for (const m of matches) {
    if (m.status !== 'FINISHED' || !m.winnerUserId) continue;
    wins.set(m.winnerUserId, (wins.get(m.winnerUserId) ?? 0) + 1);
    const loser =
      m.playerA?.userId === m.winnerUserId
        ? m.playerB
        : m.playerB?.userId === m.winnerUserId
          ? m.playerA
          : null;
    if (loser) {
      losses.set(loser.userId, (losses.get(loser.userId) ?? 0) + 1);
      elimRound.set(loser.userId, m.roundNumber);
    }
  }

  const bracketSize = Math.pow(2, totalRounds);
  const rows: TournamentStanding[] = participants.map((p) => {
    let placement = bracketSize;
    if (winnerUserId && p.userId === winnerUserId) {
      placement = 1;
    } else {
      const roundLost = elimRound.get(p.userId);
      if (roundLost !== undefined) {
        const remaining = totalRounds - roundLost + 1;
        if (remaining === 1) placement = 2;
        else if (remaining === 2) placement = 3;
        else if (remaining === 3) placement = 5;
        else placement = 9;
      }
    }
    return {
      placement,
      placementLabel: placementLabelFor(placement, bracketSize),
      userId: p.userId,
      username: p.username,
      isGuest: p.isGuest,
      wins: wins.get(p.userId) ?? 0,
      losses: losses.get(p.userId) ?? 0,
    };
  });

  rows.sort((a, b) => {
    if (a.placement !== b.placement) return a.placement - b.placement;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return a.username.localeCompare(b.username);
  });

  return rows;
}
