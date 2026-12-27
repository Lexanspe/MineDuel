import { buildBoardFromMines, type MineBoard } from '@minesweeper/core';
import type { GameMode, PlayerRoundStatus, PublicCellState } from '@minesweeper/protocol';

export type DebugScenarioId =
  | 'warn_50_70'
  | 'direct_jump_45_74'
  | 'sudden_death_trigger'
  | 'sudden_death_latch'
  | 'comeback_late_mine'
  | 'close_finish_cut';

export type DebugAudioFocus = 'A' | 'both' | 'B';

export interface DebugTimelineStep {
  readonly atMs: number;
  readonly aRevealed: number;
  readonly bRevealed: number;
  readonly aHitMine?: boolean;
  readonly bHitMine?: boolean;
  readonly aWon?: boolean;
  readonly bWon?: boolean;
  readonly note: string;
}

export interface DebugScenarioDefinition {
  readonly id: DebugScenarioId;
  readonly title: string;
  readonly summary: string;
  readonly mode: GameMode;
  readonly durationMs: number;
  readonly finishAtMs: number;
  readonly board: MineBoard;
  readonly mineIndices: readonly number[];
  readonly safeOrder: readonly number[];
  readonly steps: readonly DebugTimelineStep[];
}

export interface DebugPovFrame {
  readonly side: 'A' | 'B';
  readonly name: string;
  readonly cells: PublicCellState[];
  readonly values: Int8Array;
  readonly progressPct: number;
  readonly revealedCount: number;
  readonly remainingMines: number;
  readonly status: PlayerRoundStatus;
  readonly mineHitNow: boolean;
  readonly autoFlagMines?: readonly number[];
  readonly minesOverlay?: readonly number[];
}

export interface DebugScenarioFrame {
  readonly offsetMs: number;
  readonly durationMs: number;
  readonly isLive: boolean;
  readonly suddenDeathLatched: boolean;
  readonly winner: 'A' | 'B' | 'draw' | null;
  readonly note: string;
  readonly playerA: DebugPovFrame;
  readonly playerB: DebugPovFrame;
}

// Deterministic 12x10 board with 20 mines -> exactly 100 safe cells (1 cell = 1%).
const DEBUG_BOARD_WIDTH = 12;
const DEBUG_BOARD_HEIGHT = 10;
const DEBUG_START_CELL = { x: 5, y: 4 } as const;
const DEBUG_MINE_INDICES: readonly number[] = Object.freeze([
  1, 6, 10,
  15, 21,
  24, 30, 35,
  38, 44,
  49, 57,
  63, 71,
  72, 78,
  87, 92,
  103, 117,
]);

function buildDebugBoard(seed: string): { board: MineBoard; safeOrder: number[] } {
  const board = buildBoardFromMines(
    { width: DEBUG_BOARD_WIDTH, height: DEBUG_BOARD_HEIGHT, mines: DEBUG_MINE_INDICES.length },
    seed,
    DEBUG_MINE_INDICES,
    DEBUG_START_CELL,
  );
  // Order all 100 safe cells outward from startCell by distance so progress expands naturally.
  const safeOrder: number[] = [];
  for (let idx = 0; idx < board.totalCells; idx++) {
    if (board.mines[idx] === 0) safeOrder.push(idx);
  }
  safeOrder.sort((ia, ib) => {
    const ax = ia % board.width;
    const ay = Math.floor(ia / board.width);
    const bx = ib % board.width;
    const by = Math.floor(ib / board.width);
    const da = Math.hypot(ax - DEBUG_START_CELL.x, ay - DEBUG_START_CELL.y);
    const db = Math.hypot(bx - DEBUG_START_CELL.x, by - DEBUG_START_CELL.y);
    return da !== db ? da - db : ia - ib;
  });
  return { board, safeOrder };
}

function makeScenario(cfg: {
  id: DebugScenarioId;
  title: string;
  summary: string;
  mode: GameMode;
  steps: readonly DebugTimelineStep[];
}): DebugScenarioDefinition {
  const { board, safeOrder } = buildDebugBoard(`debug:${cfg.id}`);
  const finishAtMs = cfg.steps[cfg.steps.length - 1]?.atMs ?? 0;
  return {
    id: cfg.id,
    title: cfg.title,
    summary: cfg.summary,
    mode: cfg.mode,
    durationMs: finishAtMs,
    finishAtMs,
    board,
    mineIndices: DEBUG_MINE_INDICES,
    safeOrder,
    steps: cfg.steps,
  };
}

export const DEBUG_SCENARIOS: readonly DebugScenarioDefinition[] = Object.freeze([
  makeScenario({
    id: 'warn_50_70',
    title: '50% / 70% Warning Cues',
    summary: 'Player A climbs 42% -> 50% -> 70% -> 85% while Player B trails at 30%–45% (gap stays > 10%, so no Sudden Death).',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 42, bRevealed: 30, note: 'Player A leads 42% vs 30% — theme leader wrap on A.' },
      { atMs: 1200, aRevealed: 50, bRevealed: 34, note: 'Player A hits 50% — one-shot warn50 cue & brief pill pulse on B.' },
      { atMs: 2800, aRevealed: 62, bRevealed: 37, note: 'Gap stays > 10% — no lingering vignette on Player B.' },
      { atMs: 4200, aRevealed: 70, bRevealed: 40, note: 'Player A hits 70% — heavier one-shot warn70 cue & pill pulse on B.' },
      { atMs: 5800, aRevealed: 85, bRevealed: 45, note: 'Player A surges to 85% while gap stays > 10% (no Sudden Death).' },
      { atMs: 7400, aRevealed: 100, bRevealed: 45, aWon: true, note: 'Player A clears 100% — endgame transition.' },
    ],
  }),
  makeScenario({
    id: 'direct_jump_45_74',
    title: 'Direct Jump (45% -> 74%)',
    summary: 'Player A jumps straight from 45% to 74% while Player B is at 35%. Only the 70% cue should fire.',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 45, bRevealed: 35, note: 'Player A at 45%, Player B trails at 35%.' },
      { atMs: 1400, aRevealed: 74, bRevealed: 35, note: 'Direct jump 45% -> 74% — only warn70 plays on B (warn50 skipped).' },
      { atMs: 3200, aRevealed: 82, bRevealed: 42, note: 'Gap remains > 10% — no Sudden Death, no duplicate warning.' },
      { atMs: 4800, aRevealed: 100, bRevealed: 52, aWon: true, note: 'Player A finishes 100% — clean endgame.' },
    ],
  }),
  makeScenario({
    id: 'sudden_death_trigger',
    title: 'Sudden Death Trigger (70%+, <=10% Gap)',
    summary: "Crosses 70% within a 10% gap (73/66) — shows YOU'RE HEAD TO HEAD! with a one-shot entry stinger across lead swaps.",
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 66, bRevealed: 60, note: 'Close race below 70% (66% vs 60%) — warn50 on B, normal chrome.' },
      { atMs: 1100, aRevealed: 73, bRevealed: 66, note: "Crosses 70% within 7% gap (73/66) — YOU'RE HEAD TO HEAD! & one-shot entry stinger." },
      { atMs: 2400, aRevealed: 75, bRevealed: 72, note: "75% vs 72% — YOU'RE HEAD TO HEAD! active on both POVs." },
      { atMs: 3600, aRevealed: 76, bRevealed: 79, note: 'Lead swap: B leads 79% / A 76% — leader wrap swaps, SD continues.' },
      { atMs: 4800, aRevealed: 84, bRevealed: 81, note: 'Lead swap: A leads 84% / B 81% — edge glow & pulse speed climb smoothly.' },
      { atMs: 6000, aRevealed: 89, bRevealed: 92, note: 'B leads 92% vs 89% (3% gap <= 5%) — stays YOU\'RE HEAD TO HEAD!' },
      { atMs: 7200, aRevealed: 95, bRevealed: 94, note: '95% vs 94% (1% gap <= 5%) — peak linear pulse tension.' },
      { atMs: 8400, aRevealed: 100, bRevealed: 96, aWon: true, note: 'A clears 100% — Sudden Death clears cleanly into endgame.' },
    ],
  }),
  makeScenario({
    id: 'sudden_death_latch',
    title: 'Sudden Death Latch (Gap Widens to 30%)',
    summary: "Latches Sudden Death at 73% vs 68% (5% gap); once A crosses 90% leading by >5%, B switches to OPPONENT IS ALMOST DONE! + one-shot cue.",
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 68, bRevealed: 64, note: 'Close below 70% (68% vs 64%) — Sudden Death not yet latched.' },
      { atMs: 1200, aRevealed: 73, bRevealed: 68, note: "73% vs 68% (5% gap) — Sudden Death latches ON (YOU'RE HEAD TO HEAD!)." },
      { atMs: 2800, aRevealed: 82, bRevealed: 68, note: 'Gap widens to 14% — Sudden Death stays latched ON (still below 90%).' },
      { atMs: 4400, aRevealed: 90, bRevealed: 68, note: 'A hits 90% (22% gap > 5%) — OPPONENT IS ALMOST DONE! & warn90LeadGap on B only.' },
      { atMs: 6000, aRevealed: 98, bRevealed: 68, note: 'A surges to 98% (30% gap) — B holds heightened red threat, A stays HEAD TO HEAD.' },
      { atMs: 7600, aRevealed: 100, bRevealed: 68, aWon: true, note: 'A clears 100% — latch & banners clear on round end.' },
    ],
  }),
  makeScenario({
    id: 'comeback_late_mine',
    title: '70%+ Comeback / Late Mine',
    summary: 'Classic mode: Sudden Death latches at 78% vs 69%, A hits a penalty mine, and B overtakes past 90% (>5% lead) to trigger OPPONENT IS ALMOST DONE! on A.',
    mode: 'classic',
    steps: [
      { atMs: 0, aRevealed: 68, bRevealed: 62, note: 'Classic mode: A leads 68% vs 62%.' },
      { atMs: 1200, aRevealed: 78, bRevealed: 69, note: "78% vs 69% (9% gap) — Sudden Death latches ON (YOU'RE HEAD TO HEAD!)." },
      { atMs: 2800, aRevealed: 78, bRevealed: 69, aHitMine: true, note: 'A hits a mine (+5s penalty) — explosion scoped to A, SD stays ON.' },
      { atMs: 4200, aRevealed: 78, bRevealed: 76, aHitMine: true, note: 'B closes the gap to 76% while A recovers.' },
      { atMs: 5600, aRevealed: 78, bRevealed: 91, aHitMine: true, note: 'B overtakes to 91% (13% lead > 5%) — OPPONENT IS ALMOST DONE! & warn90LeadGap on A.' },
      { atMs: 7000, aRevealed: 78, bRevealed: 100, aHitMine: true, bWon: true, note: 'B completes comeback at 100% — Sudden Death clears.' },
    ],
  }),
  makeScenario({
    id: 'close_finish_cut',
    title: 'Close Finish (Endgame Cut)',
    summary: "Sudden Death active past 90% within a 5% gap (YOU'RE HEAD TO HEAD!) until A ends the round cleanly into endgame FX.",
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 92, bRevealed: 90, note: "Sudden Death active at 92% vs 90% (2% gap) — YOU'RE HEAD TO HEAD! on both POVs." },
      { atMs: 1300, aRevealed: 96, bRevealed: 95, note: 'Climbing smoothly: A 96% / B 95% (1% gap).' },
      { atMs: 2800, aRevealed: 98, bRevealed: 97, note: 'Peak Sudden Death tension: A 98% / B 97%.' },
      { atMs: 4300, aRevealed: 100, bRevealed: 98, aWon: true, note: 'Abrupt finish! Vignette, banner, rings & alarm clear into endgame FX.' },
    ],
  }),
]);

export function getDebugScenario(id: string): DebugScenarioDefinition {
  return DEBUG_SCENARIOS.find((s) => s.id === id) ?? DEBUG_SCENARIOS[0]!;
}

export function shouldPlayDebugAudio(focus: DebugAudioFocus, side: 'A' | 'B'): boolean {
  return focus === 'both' || focus === side;
}

function buildPovFrame(
  scenario: DebugScenarioDefinition,
  side: 'A' | 'B',
  revealedCount: number,
  mineHitNow: boolean,
  wonNow: boolean,
  isLive: boolean,
  otherWon: boolean,
): DebugPovFrame {
  const { board, safeOrder, mineIndices } = scenario;
  const total = board.totalCells;
  const clampedRevealed = Math.max(0, Math.min(safeOrder.length, revealedCount));
  const cells = new Array<PublicCellState>(total).fill('hidden');
  const values = new Int8Array(total).fill(-1);

  for (let i = 0; i < clampedRevealed; i++) {
    const idx = safeOrder[i]!;
    cells[idx] = 'revealed';
    values[idx] = board.adjCounts[idx]!;
  }

  const detonatedMineIdx = mineIndices[Math.min(mineIndices.length - 1, 7)]!;
  if (mineHitNow) {
    cells[detonatedMineIdx] = 'mine_hit';
  }

  let status: PlayerRoundStatus = 'PLAYING';
  let autoFlagMines: readonly number[] | undefined;
  let minesOverlay: readonly number[] | undefined;

  if (!isLive) {
    if (wonNow) {
      status = 'FINISHED';
      autoFlagMines = mineIndices;
    } else if (mineHitNow && scenario.mode === 'no_guess') {
      status = 'LOST_MINE';
      minesOverlay = mineIndices;
    } else if (otherWon) {
      status = 'ENDED';
      minesOverlay = mineIndices;
    } else {
      status = 'ENDED';
    }
  }

  const remainingMines = wonNow
    ? 0
    : Math.max(0, Math.round(board.mineCount * (1 - clampedRevealed / Math.max(1, board.totalSafeCells))));

  return {
    side,
    name: side === 'A' ? 'Player A' : 'Player B',
    cells,
    values,
    progressPct: Number(((clampedRevealed / Math.max(1, board.totalSafeCells)) * 100).toFixed(1)),
    revealedCount: clampedRevealed,
    remainingMines,
    status,
    mineHitNow,
    autoFlagMines,
    minesOverlay,
  };
}

export function sampleDebugScenarioFrame(
  scenario: DebugScenarioDefinition,
  offsetMs: number,
): DebugScenarioFrame {
  const clamped = Math.max(0, Math.min(scenario.durationMs, offsetMs));
  let activeStep = scenario.steps[0]!;
  let suddenDeathLatched = false;
  for (const step of scenario.steps) {
    if (clamped >= step.atMs) {
      activeStep = step;
      const stepLive = step.atMs < scenario.finishAtMs && !step.aWon && !step.bWon;
      if (stepLive) {
        const aPct = (step.aRevealed / Math.max(1, scenario.board.totalSafeCells)) * 100;
        const bPct = (step.bRevealed / Math.max(1, scenario.board.totalSafeCells)) * 100;
        if (Math.max(aPct, bPct) > 70 && Math.abs(aPct - bPct) <= 10) {
          suddenDeathLatched = true;
        }
      }
    } else {
      break;
    }
  }

  const isLive = clamped < scenario.finishAtMs && !activeStep.aWon && !activeStep.bWon;
  const winner: 'A' | 'B' | 'draw' | null = isLive
    ? null
    : activeStep.aWon && activeStep.bWon
      ? 'draw'
      : activeStep.aWon
        ? 'A'
        : activeStep.bWon
          ? 'B'
          : 'draw';

  return {
    offsetMs: clamped,
    durationMs: scenario.durationMs,
    isLive,
    suddenDeathLatched: isLive && suddenDeathLatched,
    winner,
    note: activeStep.note,
    playerA: buildPovFrame(
      scenario,
      'A',
      activeStep.aRevealed,
      Boolean(activeStep.aHitMine),
      Boolean(activeStep.aWon),
      isLive,
      Boolean(activeStep.bWon),
    ),
    playerB: buildPovFrame(
      scenario,
      'B',
      activeStep.bRevealed,
      Boolean(activeStep.bHitMine),
      Boolean(activeStep.bWon),
      isLive,
      Boolean(activeStep.aWon),
    ),
  };
}
