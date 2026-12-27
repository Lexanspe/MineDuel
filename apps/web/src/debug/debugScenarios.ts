import { buildBoardFromMines, type MineBoard } from '@minesweeper/core';
import type { GameMode, PlayerRoundStatus, PublicCellState } from '@minesweeper/protocol';

export type DebugScenarioId =
  | 'danger_90_95'
  | 'direct_jump_85_97'
  | 'lead_swap_ping_pong'
  | 'tie_standoff'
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
    id: 'danger_90_95',
    title: '90% / 95% Danger Alert',
    summary: 'Player A climbs steadily from 85% across 90% -> 95% -> 100% while Player B trails around 50–60%.',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 85, bRevealed: 50, note: 'Player A leads 85% vs 50% — theme leader wrap on A.' },
      { atMs: 800, aRevealed: 87, bRevealed: 52, note: 'Player A advances to 87% (still below 90%).' },
      { atMs: 1600, aRevealed: 89, bRevealed: 54, note: 'Player A at 89% — one safe cell from warning.' },
      { atMs: 2400, aRevealed: 90, bRevealed: 55, note: 'Player A hits 90% — gentle red vignette & 90% cue on B.' },
      { atMs: 3600, aRevealed: 92, bRevealed: 57, note: '90%–94% breathing vignette active on Player B POV.' },
      { atMs: 4600, aRevealed: 94, bRevealed: 58, note: 'Player A at 94% — about to escalate.' },
      { atMs: 5600, aRevealed: 95, bRevealed: 59, note: 'Player A hits 95% — heartbeat vignette & 95% cue on B.' },
      { atMs: 7000, aRevealed: 97, bRevealed: 60, note: '95%+ intensified cadence active on Player B POV.' },
      { atMs: 8200, aRevealed: 99, bRevealed: 60, note: 'Player A one cell from clearing.' },
      { atMs: 9400, aRevealed: 100, bRevealed: 60, aWon: true, note: 'Player A clears 100% — alarm clears into endgame.' },
    ],
  }),
  makeScenario({
    id: 'direct_jump_85_97',
    title: 'Direct Jump (85% -> 97%)',
    summary: 'Player A reveals a 12-cell wave jumping straight from 85% to 97%. Only the 95% audio cue should fire.',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 85, bRevealed: 62, note: 'Player A at 85%, Player B trails at 62%.' },
      { atMs: 1400, aRevealed: 97, bRevealed: 64, note: 'Direct jump 85% -> 97% — only 95% cue plays on B (never 90%).' },
      { atMs: 3200, aRevealed: 98, bRevealed: 68, note: '95%+ heartbeat alert holds on Player B.' },
      { atMs: 4400, aRevealed: 99, bRevealed: 72, note: 'Player A at 99%.' },
      { atMs: 5600, aRevealed: 100, bRevealed: 75, aWon: true, note: 'Player A finishes 100% — alerts clear.' },
    ],
  }),
  makeScenario({
    id: 'lead_swap_ping_pong',
    title: 'Relentless Lead Swap (90%+ Ping-Pong)',
    summary: '7 rapid lead swaps in Both 90+ Sudden Death. Heartbeat & vignette scale smoothly from leaderProgress with zero spam.',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 88, bRevealed: 88, note: 'Tied 88% vs 88% — normal neutral state.' },
      { atMs: 1000, aRevealed: 91, bRevealed: 89, note: 'Swap 1: A leads 91% / B 89% — behind-danger 90% cue on B.' },
      { atMs: 2200, aRevealed: 91, bRevealed: 92, note: 'Swap 2: Both 90+ (91/92) — single both90Drop & heartbeat starts.' },
      { atMs: 3400, aRevealed: 94, bRevealed: 92, note: 'Swap 3: A leads 94% / B 92% — leader wrap swaps, heartbeat climbs smoothly.' },
      { atMs: 4600, aRevealed: 94, bRevealed: 96, note: 'Swap 4: B leads 96% / A 94% — smooth curve past 95% (no spike!).' },
      { atMs: 5800, aRevealed: 97, bRevealed: 96, note: 'Swap 5: A leads 97% / B 96% — tempo accelerates silently.' },
      { atMs: 7000, aRevealed: 97, bRevealed: 99, note: 'Swap 6: B leads 99% / A 97% — peak ~120 BPM tension.' },
      { atMs: 8200, aRevealed: 100, bRevealed: 99, aWon: true, note: 'Swap 7: A steals 100% — heartbeat stops cleanly into endgame.' },
    ],
  }),
  makeScenario({
    id: 'tie_standoff',
    title: '90% / 95% Tie Standoff',
    summary: 'Both players reach 90% and 95% tied. Neither pill shows a leader wrap while Both 90+ Sudden Death scales smoothly.',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 86, bRevealed: 86, note: 'Tied 86% vs 86% — normal state.' },
      { atMs: 1200, aRevealed: 90, bRevealed: 90, note: 'Tied 90% vs 90% — Both 90+ enters (~72 BPM), NO leader wrap.' },
      { atMs: 3400, aRevealed: 95, bRevealed: 95, note: 'Tied 95% vs 95% — smooth climb to ~95 BPM, still NO leader wrap.' },
      { atMs: 5800, aRevealed: 97, bRevealed: 95, note: 'Tie broken! A takes leader wrap at 97% (continuous tension).' },
      { atMs: 7400, aRevealed: 100, bRevealed: 96, aWon: true, note: 'Player A clears 100% — heartbeat stops cleanly.' },
    ],
  }),
  makeScenario({
    id: 'comeback_late_mine',
    title: '97% Comeback / Late Mine',
    summary: 'Classic mode: A stalls with a mine hit at 97% while B surges from 70% to overtake and win 100%.',
    mode: 'classic',
    steps: [
      { atMs: 0, aRevealed: 88, bRevealed: 68, note: 'A leads 88% vs 68% in Classic mode.' },
      { atMs: 1200, aRevealed: 92, bRevealed: 70, note: 'A reaches 92% — 90% warning starts on B.' },
      { atMs: 2500, aRevealed: 97, bRevealed: 72, note: 'A reaches 97% — 95% heartbeat active on B.' },
      { atMs: 4000, aRevealed: 97, bRevealed: 74, aHitMine: true, note: 'A hits a mine (+5s penalty) — explosion scoped to A only.' },
      { atMs: 5300, aRevealed: 97, bRevealed: 86, aHitMine: true, note: 'B surges to 86% while A recovers.' },
      { atMs: 6500, aRevealed: 97, bRevealed: 97, aHitMine: true, note: 'B ties A at 97% — Both 90+ Sudden Death active (no leader wrap).' },
      { atMs: 7600, aRevealed: 97, bRevealed: 99, aHitMine: true, note: 'B overtakes 99% — Both 90+ peak tempo, leader wrap on B.' },
      { atMs: 8800, aRevealed: 97, bRevealed: 100, aHitMine: true, bWon: true, note: 'B completes comeback at 100%!' },
    ],
  }),
  makeScenario({
    id: 'close_finish_cut',
    title: 'Close Finish (Endgame Cut)',
    summary: 'Both players fight past 95% until A abruptly ends the round, fading alerts straight into win/loss FX.',
    mode: 'no_guess',
    steps: [
      { atMs: 0, aRevealed: 92, bRevealed: 90, note: 'Both 90+: A 92% / B 90% — heartbeat loop starts (~81 BPM).' },
      { atMs: 1300, aRevealed: 96, bRevealed: 95, note: 'Climbing smoothly: A 96% / B 95% (~101 BPM).' },
      { atMs: 2800, aRevealed: 98, bRevealed: 97, note: 'Peak tension: A 98% / B 97% (~113 BPM).' },
      { atMs: 4300, aRevealed: 100, bRevealed: 98, aWon: true, note: 'Abrupt finish! Heartbeat, vignette & alarm clear into endgame FX.' },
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
  for (const step of scenario.steps) {
    if (clamped >= step.atMs) {
      activeStep = step;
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
