import { buildBoardFromMines, cellIndex, forEachNeighbor, generateClassicBoard, getMineIndices, indexToPoint } from './board';
import { createPrng, deriveSubSeed } from './prng';
import type { CoreBoardConfig, CorePoint, MineBoard } from './types';

export interface SolveOptions {
  readonly deadlineMs?: number;
  readonly maxTankVars?: number;
  readonly maxNodesPerComponent?: number;
  readonly nowMs?: () => number;
}

export interface SolveResult {
  readonly solvable: boolean;
  readonly timedOut: boolean;
  readonly progressSafeCount: number;
  readonly stuckFrontier: number[];
}

export interface GenerateNoGuessOptions {
  readonly startCell?: CorePoint;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
  readonly enableRepair?: boolean;
  readonly maxRepairsPerAttempt?: number;
  readonly maxTankVars?: number;
  readonly maxNodesPerComponent?: number;
  readonly nowMs?: () => number;
}

export interface GenerateNoGuessResult {
  readonly board: MineBoard;
  readonly solvable: boolean;
  readonly fallbackUsed: boolean;
  readonly stopReason: 'SOLVED' | 'TIMEOUT' | 'MAX_ATTEMPTS';
  readonly attempts: number;
  readonly elapsedMs: number;
}

interface Constraint {
  readonly vars: number[];
  readonly rem: number;
}

const UNKNOWN = 0;
const REVEALED = 1;
const KNOWN_MINE = 2;

const defaultNowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

function arrayDifference(a: readonly number[], bSet: Set<number>): number[] {
  const out: number[] = [];
  for (const v of a) {
    if (!bSet.has(v)) out.push(v);
  }
  return out;
}

/**
 * Pure logical Minesweeper solver.
 * Tier 1: Single-constraint deduction.
 * Tier 2: Pairwise overlapping subset/difference deduction.
 * Tier 3: Connected-component Tank backtracking + global minecount DP.
 *
 * Only reads board.adjCounts / board.mines when revealing a cell that has been
 * logically proven SAFE — making false-positive solvability claims impossible.
 */
export function solveNoGuess(
  board: MineBoard,
  startX: number,
  startY: number,
  options: SolveOptions = {},
): SolveResult {
  const nowFn = options.nowMs ?? defaultNowMs;
  const deadlineMs = options.deadlineMs ?? Number.POSITIVE_INFINITY;
  const maxTankVars = options.maxTankVars ?? 22;
  const maxNodesPerComponent = options.maxNodesPerComponent ?? 4096;

  const { width, height, totalCells, totalSafeCells } = board;
  const state = new Uint8Array(totalCells);
  let revealedSafeCount = 0;
  let knownMineCount = 0;
  let timedOut = false;

  const revealSafe = (idx: number): void => {
    if (state[idx] !== UNKNOWN) return;
    if (board.mines[idx] === 1) {
      throw new Error('Solver soundness invariant violated: attempted to reveal a mine');
    }
    const queue: number[] = [idx];
    state[idx] = REVEALED;
    revealedSafeCount++;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      if (board.adjCounts[cur] !== 0) continue;
      const pt = indexToPoint(width, cur);
      forEachNeighbor(width, height, pt.x, pt.y, (_nx, _ny, nIdx) => {
        if (state[nIdx] !== UNKNOWN) return;
        if (board.mines[nIdx] === 1) {
          throw new Error('Solver soundness invariant violated: flood-fill hit a mine');
        }
        state[nIdx] = REVEALED;
        revealedSafeCount++;
        if (board.adjCounts[nIdx] === 0) queue.push(nIdx);
      });
    }
  };

  const startIdx = cellIndex(width, startX, startY);
  if (board.mines[startIdx] === 1) {
    return { solvable: false, timedOut: false, progressSafeCount: 0, stuckFrontier: [] };
  }

  revealSafe(startIdx);

  const buildConstraints = (): { constraints: Constraint[]; frontierUnknownSet: Set<number> } => {
    const dedup = new Set<string>();
    const constraints: Constraint[] = [];
    const frontierUnknownSet = new Set<number>();

    for (let idx = 0; idx < totalCells; idx++) {
      if (state[idx] !== REVEALED) continue;
      const adj = board.adjCounts[idx]!;
      if (adj === 0) continue;
      const pt = indexToPoint(width, idx);
      let rem = adj;
      const vars: number[] = [];
      forEachNeighbor(width, height, pt.x, pt.y, (_nx, _ny, nIdx) => {
        if (state[nIdx] === KNOWN_MINE) {
          rem--;
        } else if (state[nIdx] === UNKNOWN) {
          vars.push(nIdx);
        }
      });
      if (vars.length === 0) continue;
      vars.sort((a, b) => a - b);
      for (const v of vars) frontierUnknownSet.add(v);
      const key = `${vars.join(',')}:${rem}`;
      if (!dedup.has(key)) {
        dedup.add(key);
        constraints.push({ vars, rem });
      }
    }
    return { constraints, frontierUnknownSet };
  };

  const applyDeductions = (safeCells: Iterable<number>, mineCells: Iterable<number>): boolean => {
    let progressed = false;
    for (const idx of mineCells) {
      if (state[idx] === UNKNOWN) {
        state[idx] = KNOWN_MINE;
        knownMineCount++;
        progressed = true;
      }
    }
    for (const idx of safeCells) {
      if (state[idx] === UNKNOWN) {
        revealSafe(idx);
        progressed = true;
      }
    }
    return progressed;
  };

  while (revealedSafeCount < totalSafeCells) {
    if (nowFn() >= deadlineMs) {
      timedOut = true;
      break;
    }

    const { constraints, frontierUnknownSet } = buildConstraints();
    const remainingMines = board.mineCount - knownMineCount;
    const totalUnknown = totalCells - revealedSafeCount - knownMineCount;

    // Trivial global check when there are no frontier constraints.
    if (constraints.length === 0) {
      if (totalUnknown > 0 && remainingMines === 0) {
        for (let i = 0; i < totalCells; i++) {
          if (state[i] === UNKNOWN) revealSafe(i);
        }
        continue;
      }
      if (totalUnknown > 0 && remainingMines === totalUnknown) {
        for (let i = 0; i < totalCells; i++) {
          if (state[i] === UNKNOWN) {
            state[i] = KNOWN_MINE;
            knownMineCount++;
          }
        }
        continue;
      }
      break;
    }

    // Tier 1: Single-constraint deductions.
    const tier1Safe = new Set<number>();
    const tier1Mine = new Set<number>();
    for (const c of constraints) {
      if (c.rem === 0) {
        for (const v of c.vars) tier1Safe.add(v);
      } else if (c.rem === c.vars.length) {
        for (const v of c.vars) tier1Mine.add(v);
      }
    }
    if (applyDeductions(tier1Safe, tier1Mine)) continue;

    // Tier 2: Pairwise overlapping subset/difference deduction.
    const varToConstraints = new Map<number, number[]>();
    for (let ci = 0; ci < constraints.length; ci++) {
      for (const v of constraints[ci]!.vars) {
        let list = varToConstraints.get(v);
        if (!list) {
          list = [];
          varToConstraints.set(v, list);
        }
        list.push(ci);
      }
    }

    const tier2Safe = new Set<number>();
    const tier2Mine = new Set<number>();
    const varSets = constraints.map((c) => new Set(c.vars));
    const checkedPairs = new Set<number>();
    const numC = constraints.length;

    for (let ci = 0; ci < numC; ci++) {
      const cA = constraints[ci]!;
      const setA = varSets[ci]!;
      for (const v of cA.vars) {
        const neighbors = varToConstraints.get(v);
        if (!neighbors) continue;
        for (const cj of neighbors) {
          if (cj <= ci) continue;
          const pairKey = ci * numC + cj;
          if (checkedPairs.has(pairKey)) continue;
          checkedPairs.add(pairKey);

          const cB = constraints[cj]!;
          const setB = varSets[cj]!;
          const aOnly = arrayDifference(cA.vars, setB);
          const bOnly = arrayDifference(cB.vars, setA);
          const diff = cA.rem - cB.rem;

          if (diff === aOnly.length) {
            for (const x of aOnly) tier2Mine.add(x);
            for (const x of bOnly) tier2Safe.add(x);
          } else if (-diff === bOnly.length) {
            for (const x of bOnly) tier2Mine.add(x);
            for (const x of aOnly) tier2Safe.add(x);
          }
        }
      }
    }
    if (applyDeductions(tier2Safe, tier2Mine)) continue;

    // Tier 3: Connected-component Tank backtracking + global minecount DP.
    const frontierUnknowns = Array.from(frontierUnknownSet);
    const nonFrontierCount = totalUnknown - frontierUnknowns.length;

    // Global immediate check on non-frontier cells.
    if (nonFrontierCount > 0 && remainingMines === 0) {
      for (let i = 0; i < totalCells; i++) {
        if (state[i] === UNKNOWN && !frontierUnknownSet.has(i)) revealSafe(i);
      }
      continue;
    }

    // Build connected components of frontier variables via shared constraints.
    const visitedVar = new Set<number>();
    interface ComponentInfo {
      vars: number[];
      constraints: Constraint[];
      minM: number;
      maxM: number;
      maskZeroByCount: Int32Array;
      maskOneByCount: Int32Array;
      feasibleByCount: Uint8Array;
    }

    const components: ComponentInfo[] = [];
    let anyTruncated = false;
    const tier3Safe = new Set<number>();
    const tier3Mine = new Set<number>();

    for (const startVar of frontierUnknowns) {
      if (visitedVar.has(startVar)) continue;
      if (nowFn() >= deadlineMs) {
        timedOut = true;
        break;
      }

      const compVars: number[] = [];
      const compConstraintSet = new Set<number>();
      const queue: number[] = [startVar];
      visitedVar.add(startVar);

      while (queue.length > 0) {
        const v = queue.pop()!;
        compVars.push(v);
        const cIndices = varToConstraints.get(v);
        if (!cIndices) continue;
        for (const ci of cIndices) {
          if (compConstraintSet.has(ci)) continue;
          compConstraintSet.add(ci);
          for (const ov of constraints[ci]!.vars) {
            if (!visitedVar.has(ov)) {
              visitedVar.add(ov);
              queue.push(ov);
            }
          }
        }
      }

      if (compVars.length > maxTankVars) {
        anyTruncated = true;
        continue;
      }

      const localIdx = new Map<number, number>();
      compVars.forEach((cellId, i) => localIdx.set(cellId, i));
      const n = compVars.length;

      const localConstraints = Array.from(compConstraintSet).map((ci) => {
        const c = constraints[ci]!;
        return {
          vars: c.vars.map((v) => localIdx.get(v)!),
          rem: c.rem,
        };
      });

      const varConstraints: number[][] = Array.from({ length: n }, () => []);
      localConstraints.forEach((lc, lci) => {
        for (const lv of lc.vars) varConstraints[lv]!.push(lci);
      });

      const assigned = new Int8Array(n).fill(-1);
      const cMines = new Int32Array(localConstraints.length);
      const cUnk = new Int32Array(localConstraints.map((lc) => lc.vars.length));

      const fullMask = (1 << n) - 1;
      const maskZeroByCount = new Int32Array(n + 1).fill(fullMask);
      const maskOneByCount = new Int32Array(n + 1).fill(fullMask);
      const feasibleByCount = new Uint8Array(n + 1);

      let nodes = 0;
      let aborted = false;
      let totalSolutions = 0;
      const globalMinForComp = Math.max(0, remainingMines - (totalUnknown - n));
      const globalMaxForComp = Math.min(n, remainingMines);

      const pickNextVar = (): number => {
        let best = -1;
        let bestDegree = -1;
        let bestMinSlack = 999;
        for (let i = 0; i < n; i++) {
          if (assigned[i] !== -1) continue;
          let minSlack = 999;
          const lcList = varConstraints[i]!;
          for (const lci of lcList) {
            const u = cUnk[lci]!;
            if (u < minSlack) minSlack = u;
          }
          if (minSlack < bestMinSlack || (minSlack === bestMinSlack && lcList.length > bestDegree)) {
            bestMinSlack = minSlack;
            bestDegree = lcList.length;
            best = i;
          }
        }
        return best;
      };

      const dfs = (minesSoFar: number, unassignedLeft: number): void => {
        if (aborted) return;
        nodes++;
        if (nodes > maxNodesPerComponent) {
          aborted = true;
          return;
        }
        if ((nodes & 255) === 0 && nowFn() >= deadlineMs) {
          aborted = true;
          timedOut = true;
          return;
        }
        if (minesSoFar > globalMaxForComp || minesSoFar + unassignedLeft < globalMinForComp) {
          return;
        }

        const v = pickNextVar();
        if (v === -1) {
          totalSolutions++;
          feasibleByCount[minesSoFar] = 1;
          let bitMask = 0;
          for (let i = 0; i < n; i++) {
            if (assigned[i] === 1) bitMask |= 1 << i;
          }
          maskZeroByCount[minesSoFar] = maskZeroByCount[minesSoFar]! & ~bitMask;
          maskOneByCount[minesSoFar] = maskOneByCount[minesSoFar]! & bitMask;
          return;
        }

        const lcList = varConstraints[v]!;
        for (const val of [0, 1]) {
          let valid = true;
          for (const lci of lcList) {
            const nextMines = cMines[lci]! + val;
            const nextUnk = cUnk[lci]! - 1;
            const req = localConstraints[lci]!.rem;
            if (nextMines > req || nextMines + nextUnk < req) {
              valid = false;
              break;
            }
          }
          if (!valid) continue;

          assigned[v] = val;
          for (const lci of lcList) {
            cMines[lci] = cMines[lci]! + val;
            cUnk[lci] = cUnk[lci]! - 1;
          }
          dfs(minesSoFar + val, unassignedLeft - 1);
          for (const lci of lcList) {
            cMines[lci] = cMines[lci]! - val;
            cUnk[lci] = cUnk[lci]! + 1;
          }
          assigned[v] = -1;
          if (aborted) return;
        }
      };

      dfs(0, n);

      if (timedOut) break;
      if (aborted || totalSolutions === 0) {
        anyTruncated = true;
        continue;
      }

      let minM = n + 1;
      let maxM = -1;
      let localSafeMask = fullMask;
      let localMineMask = fullMask;
      for (let m = 0; m <= n; m++) {
        if (feasibleByCount[m] === 1) {
          if (m < minM) minM = m;
          if (m > maxM) maxM = m;
          localSafeMask &= maskZeroByCount[m]!;
          localMineMask &= maskOneByCount[m]!;
        }
      }

      for (let i = 0; i < n; i++) {
        const bit = 1 << i;
        if ((localSafeMask & bit) !== 0) tier3Safe.add(compVars[i]!);
        if ((localMineMask & bit) !== 0) tier3Mine.add(compVars[i]!);
      }

      components.push({
        vars: compVars,
        constraints: Array.from(compConstraintSet, (ci) => constraints[ci]!),
        minM,
        maxM,
        maskZeroByCount,
        maskOneByCount,
        feasibleByCount,
      });
    }

    if (timedOut) break;

    // If all components solved completely, combine via exact global minecount DP.
    if (!anyTruncated && components.length > 0) {
      const k = components.length;
      const prefix: Uint8Array[] = [];
      let cur = new Uint8Array(remainingMines + 1);
      cur[0] = 1;
      prefix.push(cur);
      for (let i = 0; i < k; i++) {
        const comp = components[i]!;
        const next = new Uint8Array(remainingMines + 1);
        for (let s = 0; s <= remainingMines; s++) {
          if (cur[s] === 0) continue;
          for (let m = comp.minM; m <= comp.maxM && s + m <= remainingMines; m++) {
            if (comp.feasibleByCount[m] === 1) next[s + m] = 1;
          }
        }
        cur = next;
        prefix.push(cur);
      }

      const suffix: Uint8Array[] = new Array(k + 1);
      let sCur = new Uint8Array(remainingMines + 1);
      sCur[0] = 1;
      suffix[k] = sCur;
      for (let i = k - 1; i >= 0; i--) {
        const comp = components[i]!;
        const next = new Uint8Array(remainingMines + 1);
        for (let s = 0; s <= remainingMines; s++) {
          if (sCur[s] === 0) continue;
          for (let m = comp.minM; m <= comp.maxM && s + m <= remainingMines; m++) {
            if (comp.feasibleByCount[m] === 1) next[s + m] = 1;
          }
        }
        sCur = next;
        suffix[i] = sCur;
      }

      // Global non-frontier cell deduction.
      const totalAllReachable = prefix[k]!;
      let minFrontierMines = remainingMines + 1;
      let maxFrontierMines = -1;
      for (let f = 0; f <= remainingMines; f++) {
        if (totalAllReachable[f] === 1 && remainingMines - f <= nonFrontierCount) {
          if (f < minFrontierMines) minFrontierMines = f;
          if (f > maxFrontierMines) maxFrontierMines = f;
        }
      }
      if (nonFrontierCount > 0) {
        if (minFrontierMines === remainingMines) {
          for (let i = 0; i < totalCells; i++) {
            if (state[i] === UNKNOWN && !frontierUnknownSet.has(i)) tier3Safe.add(i);
          }
        } else if (maxFrontierMines + nonFrontierCount === remainingMines) {
          for (let i = 0; i < totalCells; i++) {
            if (state[i] === UNKNOWN && !frontierUnknownSet.has(i)) tier3Mine.add(i);
          }
        }
      }

      // Tighten each component's feasible mine counts using the other components + non-frontier.
      for (let i = 0; i < k; i++) {
        const comp = components[i]!;
        const left = prefix[i]!;
        const right = suffix[i + 1]!;
        const n = comp.vars.length;
        const fullMask = (1 << n) - 1;
        let gSafeMask = fullMask;
        let gMineMask = fullMask;
        let anyFeasible = false;

        for (let m = comp.minM; m <= comp.maxM; m++) {
          if (comp.feasibleByCount[m] === 0) continue;
          let ok = false;
          const remTargetMax = remainingMines - m;
          const remTargetMin = Math.max(0, remTargetMax - nonFrontierCount);
          for (let sL = 0; sL <= remTargetMax; sL++) {
            if (left[sL] === 0) continue;
            const rMin = Math.max(0, remTargetMin - sL);
            const rMax = remTargetMax - sL;
            for (let sR = rMin; sR <= rMax; sR++) {
              if (right[sR] === 1) {
                ok = true;
                break;
              }
            }
            if (ok) break;
          }
          if (ok) {
            anyFeasible = true;
            gSafeMask &= comp.maskZeroByCount[m]!;
            gMineMask &= comp.maskOneByCount[m]!;
          }
        }

        if (anyFeasible) {
          for (let bi = 0; bi < n; bi++) {
            const bit = 1 << bi;
            if ((gSafeMask & bit) !== 0) tier3Safe.add(comp.vars[bi]!);
            if ((gMineMask & bit) !== 0) tier3Mine.add(comp.vars[bi]!);
          }
        }
      }
    }

    if (applyDeductions(tier3Safe, tier3Mine)) continue;

    // Stuck: cannot make further logical progress without guessing.
    break;
  }

  const solvable = revealedSafeCount === totalSafeCells;
  let stuckFrontier: number[] = [];
  if (!solvable) {
    const { frontierUnknownSet } = buildConstraints();
    stuckFrontier = Array.from(frontierUnknownSet);
  }
  return { solvable, timedOut, progressSafeCount: revealedSafeCount, stuckFrontier };
}

function tryRepairBoard(
  board: MineBoard,
  stuckFrontier: readonly number[],
  rngSeed: string,
): MineBoard | null {
  if (stuckFrontier.length === 0) return null;
  const rng = createPrng(rngSeed);
  const { width, height, totalCells, startCell } = board;

  const protectedMask = new Uint8Array(totalCells);
  protectedMask[cellIndex(width, startCell.x, startCell.y)] = 1;
  forEachNeighbor(width, height, startCell.x, startCell.y, (_nx, _ny, nIdx) => {
    protectedMask[nIdx] = 1;
  });

  const frontierSet = new Set(stuckFrontier);
  const frontierMines: number[] = [];
  for (const idx of stuckFrontier) {
    if (board.mines[idx] === 1) frontierMines.push(idx);
  }
  if (frontierMines.length === 0) return null;

  const safeTargets: number[] = [];
  for (let i = 0; i < totalCells; i++) {
    if (board.mines[i] === 0 && protectedMask[i] === 0 && !frontierSet.has(i)) {
      safeTargets.push(i);
    }
  }
  if (safeTargets.length === 0) return null;

  const removeIdx = frontierMines[rng.nextInt(frontierMines.length)]!;
  const addIdx = safeTargets[rng.nextInt(safeTargets.length)]!;
  const nextMines = getMineIndices(board).filter((m) => m !== removeIdx);
  nextMines.push(addIdx);

  return buildBoardFromMines(
    { width, height, mines: nextMines.length },
    board.seed,
    nextMines,
    startCell,
  );
}

/**
 * Generates a board logically verified to be solvable without 50/50 guesses.
 * Strictly enforces both maxAttempts and timeoutMs so large custom boards never
 * block the server event loop indefinitely.
 */
export function generateNoGuessBoard(
  config: CoreBoardConfig,
  seed: string,
  options: GenerateNoGuessOptions = {},
): GenerateNoGuessResult {
  const nowFn = options.nowMs ?? defaultNowMs;
  const maxAttempts = options.maxAttempts ?? 200;
  const timeoutMs = options.timeoutMs ?? 450;
  const enableRepair = options.enableRepair ?? true;
  const maxRepairsPerAttempt = options.maxRepairsPerAttempt ?? 4;

  const startMs = nowFn();
  const deadlineMs = startMs + timeoutMs;

  let lastBoard: MineBoard | null = null;
  let attempts = 0;
  let stopReason: 'SOLVED' | 'TIMEOUT' | 'MAX_ATTEMPTS' = 'MAX_ATTEMPTS';

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (nowFn() >= deadlineMs) {
      stopReason = 'TIMEOUT';
      break;
    }

    attempts++;
    const attemptSeed = deriveSubSeed(seed, attempt);
    let candidate = generateClassicBoard(config, attemptSeed, options.startCell);
    lastBoard = candidate;

    let result = solveNoGuess(candidate, candidate.startCell.x, candidate.startCell.y, {
      deadlineMs,
      maxTankVars: options.maxTankVars,
      maxNodesPerComponent: options.maxNodesPerComponent,
      nowMs: nowFn,
    });

    if (result.solvable) {
      return {
        board: candidate,
        solvable: true,
        fallbackUsed: false,
        stopReason: 'SOLVED',
        attempts,
        elapsedMs: Math.max(0, nowFn() - startMs),
      };
    }

    if (result.timedOut) {
      stopReason = 'TIMEOUT';
      break;
    }

    if (enableRepair && result.stuckFrontier.length > 0 && result.stuckFrontier.length <= 24) {
      for (let r = 0; r < maxRepairsPerAttempt; r++) {
        if (nowFn() >= deadlineMs) {
          stopReason = 'TIMEOUT';
          break;
        }
        const repaired = tryRepairBoard(candidate, result.stuckFrontier, deriveSubSeed(attemptSeed, `r${r}`));
        if (!repaired) break;
        const repairedResult = solveNoGuess(repaired, repaired.startCell.x, repaired.startCell.y, {
          deadlineMs,
          maxTankVars: options.maxTankVars,
          maxNodesPerComponent: options.maxNodesPerComponent,
          nowMs: nowFn,
        });
        if (repairedResult.solvable) {
          return {
            board: repaired,
            solvable: true,
            fallbackUsed: false,
            stopReason: 'SOLVED',
            attempts,
            elapsedMs: Math.max(0, nowFn() - startMs),
          };
        }
        if (repairedResult.timedOut) {
          stopReason = 'TIMEOUT';
          break;
        }
        if (repairedResult.progressSafeCount >= result.progressSafeCount) {
          candidate = repaired;
          result = repairedResult;
          lastBoard = repaired;
        }
      }
      if (stopReason === 'TIMEOUT') break;
    }
  }

  if (!lastBoard) {
    lastBoard = generateClassicBoard(config, deriveSubSeed(seed, 'fallback'), options.startCell);
    stopReason = 'TIMEOUT';
  }

  return {
    board: lastBoard,
    solvable: false,
    fallbackUsed: true,
    stopReason,
    attempts,
    elapsedMs: Math.max(0, nowFn() - startMs),
  };
}
