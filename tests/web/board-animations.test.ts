import { describe, expect, it } from 'vitest';
import type { ClientSnapshot, GameClient } from '@minesweeper/client-sdk';
import type { PublicCellState } from '@minesweeper/protocol';
import {
  BoardAnimationController,
  CHASE_URGENCY_MS,
  FLOOD_FILL_MIN_CELLS,
  WIN_AUTO_FLAG_TOTAL_MS,
  computeChaseDrainRatio,
  createConfettiSpecs,
  easeInOutCubic,
  evalSoloCurve,
  evalSoloCurveVelocity,
  evalSoloWinCurve,
  formatSoloWinCurveSummary,
  getChaseUrgency,
  inverseSoloCurve,
  inverseSoloWinCurve,
  sampleEloTick,
  sampleMineSweepCell,
} from '../../apps/web/src/canvas/boardAnimations';
import { AuthBarController } from '../../apps/web/src/views/authBar';
import { formatQueueClock } from '../../apps/web/src/views/format';

describe('BoardAnimationController cosmetic micro-animations', () => {
  it('does not trigger animations on initial sync or boardKey change', () => {
    const ctrl = new BoardAnimationController();
    const cells: PublicCellState[] = ['hidden', 'hidden', 'revealed', 'hidden'];

    ctrl.syncBoard('m1:r1', cells, 1000);
    expect(ctrl.hasActive(1000)).toBe(false);
    expect(ctrl.getCellAnim(2, 1000)).toBeNull();

    // Switching boardKey resets baseline cleanly without spurious animations.
    const nextBoard: PublicCellState[] = ['revealed', 'flagged', 'mine_hit', 'revealed'];
    ctrl.syncBoard('m1:r2', nextBoard, 1100);
    expect(ctrl.hasActive(1100)).toBe(false);
    expect(ctrl.getBoardEffect(1100)).toEqual({ shakeX: 0, shakeY: 0, flashAlpha: 0 });
  });

  it('animates cell reveals (~100ms) and expires cleanly', () => {
    const ctrl = new BoardAnimationController();
    ctrl.syncBoard('m1:r1', ['hidden', 'hidden', 'hidden'], 1000);
    ctrl.syncBoard('m1:r1', ['revealed', 'revealed', 'hidden'], 1010);

    expect(ctrl.hasActive(1010)).toBe(true);
    const a0 = ctrl.getCellAnim(0, 1010);
    const a1 = ctrl.getCellAnim(1, 1060);
    expect(a0?.type).toBe('reveal');
    expect(a0?.raw).toBe(0);
    expect(a1?.type).toBe('reveal');
    expect(a1!.progress).toBeGreaterThan(0.5);
    expect(ctrl.getCellAnim(2, 1010)).toBeNull();

    // Expired after 100ms
    expect(ctrl.getCellAnim(0, 1110)).toBeNull();
    expect(ctrl.getCellAnim(1, 1110)).toBeNull();
    expect(ctrl.hasActive(1110)).toBe(false);
  });

  it('animates flag place and flag remove independently', () => {
    const ctrl = new BoardAnimationController();
    ctrl.syncBoard('m1:r1', ['hidden', 'flagged'], 100);
    ctrl.syncBoard('m1:r1', ['flagged', 'hidden'], 200);

    expect(ctrl.getCellAnim(0, 220)?.type).toBe('flag_place');
    expect(ctrl.getCellAnim(1, 220)?.type).toBe('flag_remove');

    // Flag remove finishes at 90ms (290ms); flag place finishes at 110ms (310ms).
    expect(ctrl.getCellAnim(1, 295)).toBeNull();
    expect(ctrl.getCellAnim(0, 295)?.type).toBe('flag_place');
    expect(ctrl.getCellAnim(0, 315)).toBeNull();
    expect(ctrl.hasActive(315)).toBe(false);
  });

  it('triggers cell animation, micro-shake, and red flash on mine hit and decays to zero', () => {
    const ctrl = new BoardAnimationController();
    ctrl.syncBoard('m1:r1', ['hidden', 'hidden'], 500);
    ctrl.syncBoard('m1:r1', ['mine_hit', 'hidden'], 600);

    expect(ctrl.getCellAnim(0, 620)?.type).toBe('mine_hit');
    const blastEarly = ctrl.getMineBlast(640);
    expect(blastEarly?.cellIndex).toBe(0);
    expect(blastEarly!.progress).toBeGreaterThan(0);
    expect(blastEarly!.raw).toBeLessThan(1);
    const fxEarly = ctrl.getBoardEffect(620);
    expect(fxEarly.flashAlpha).toBeGreaterThan(0);
    expect(Math.abs(fxEarly.shakeX) + Math.abs(fxEarly.shakeY)).toBeGreaterThan(0);
    expect(Math.abs(fxEarly.shakeX)).toBeLessThanOrEqual(3.5);
    expect(Math.abs(fxEarly.shakeY)).toBeLessThanOrEqual(2.2);

    // Shake stops at 180ms (780ms), flash stops at 220ms (820ms), cell anim stops at 260ms (860ms), blast stops at 340ms (940ms).
    const fxMid = ctrl.getBoardEffect(790);
    expect(fxMid.shakeX).toBe(0);
    expect(fxMid.shakeY).toBe(0);
    expect(fxMid.flashAlpha).toBeGreaterThan(0);

    expect(ctrl.getBoardEffect(830)).toEqual({ shakeX: 0, shakeY: 0, flashAlpha: 0 });
    expect(ctrl.getMineBlast(870)).not.toBeNull();
    expect(ctrl.getMineBlast(940)).toBeNull();
    expect(ctrl.hasActive(945)).toBe(false);
  });

  it('suppresses and immediately clears all animations when disabled', () => {
    const ctrl = new BoardAnimationController();
    ctrl.syncBoard('m1:r1', ['hidden', 'hidden'], 100);
    ctrl.syncBoard('m1:r1', ['mine_hit', 'flagged'], 200);
    expect(ctrl.hasActive(210)).toBe(true);

    ctrl.setEnabled(false);
    expect(ctrl.hasActive(210)).toBe(false);
    expect(ctrl.getCellAnim(0, 210)).toBeNull();
    expect(ctrl.getMineBlast(210)).toBeNull();
    expect(ctrl.getBoardEffect(210)).toEqual({ shakeX: 0, shakeY: 0, flashAlpha: 0 });

    // Further transitions while disabled do not queue animations.
    ctrl.syncBoard('m1:r1', ['mine_hit', 'revealed'], 300);
    expect(ctrl.hasActive(310)).toBe(false);
  });

  it('tracks countdown start snap for 140ms and suppresses it when disabled', () => {
    const ctrl = new BoardAnimationController();
    ctrl.triggerStartSnap(1000);
    expect(ctrl.hasActive(1000)).toBe(true);
    expect(ctrl.getStartSnapProgress(1000)).toBe(0);
    expect(ctrl.getStartSnapProgress(1070)!).toBeGreaterThan(0.5);
    expect(ctrl.getStartSnapProgress(1140)).toBeNull();
    expect(ctrl.hasActive(1140)).toBe(false);

    ctrl.setEnabled(false);
    ctrl.triggerStartSnap(2000);
    expect(ctrl.getStartSnapProgress(2010)).toBeNull();
    expect(ctrl.hasActive(2010)).toBe(false);
  });

  it('formats queue wait clock as MM:SS', () => {
    expect(formatQueueClock(0)).toBe('00:00');
    expect(formatQueueClock(1000)).toBe('00:01');
    expect(formatQueueClock(59999)).toBe('00:59');
    expect(formatQueueClock(65000)).toBe('01:05');
  });

  it('tracks round-finish frame pulse and mine sweep delay for win, loss, and draw', () => {
    const ctrl = new BoardAnimationController();
    ctrl.triggerRoundFinish('win', 1000);
    expect(ctrl.hasActive(1000)).toBe(true);
    const winStart = ctrl.getRoundFinish(1065);
    expect(winStart?.outcome).toBe('win');
    expect(winStart!.frameAlpha).toBeGreaterThan(0.8);
    expect(winStart!.mineSweepProgress).toBeGreaterThan(0);
    expect(ctrl.getRoundFinish(1400)).toBeNull();
    expect(ctrl.hasActive(1400)).toBe(false);

    // Loss delays the mine overlay sweep by 110ms so hit flash/shake leads cleanly.
    ctrl.triggerRoundFinish('loss', 2000);
    const lossEarly = ctrl.getRoundFinish(2050);
    expect(lossEarly?.outcome).toBe('loss');
    expect(lossEarly!.frameAlpha).toBeGreaterThan(0.5);
    expect(lossEarly!.mineSweepProgress).toBe(0);
    const lossMid = ctrl.getRoundFinish(2220);
    expect(lossMid!.mineSweepProgress).toBeGreaterThan(0);
    expect(lossMid!.mineSweepProgress).toBeLessThan(1);
    expect(ctrl.getRoundFinish(2500)).toBeNull();

    // Draw also completes and clears.
    ctrl.triggerRoundFinish('draw', 3000);
    expect(ctrl.getRoundFinish(3040)?.outcome).toBe('draw');
    expect(ctrl.getRoundFinish(3400)).toBeNull();

    // Disabling animations suppresses and immediately clears round finish feedback.
    ctrl.triggerRoundFinish('win', 4000);
    ctrl.setEnabled(false);
    expect(ctrl.getRoundFinish(4020)).toBeNull();
    expect(ctrl.hasActive(4020)).toBe(false);
  });

  it('sweeps post-round mine overlay monotonically across the board diagonal', () => {
    expect(sampleMineSweepCell(0, 0, 0, 8, 8)).toBe(0);
    expect(sampleMineSweepCell(1, 7, 7, 8, 8)).toBe(1);

    const a = sampleMineSweepCell(0.45, 0, 0, 8, 8);
    const b = sampleMineSweepCell(0.45, 4, 4, 8, 8);
    const c = sampleMineSweepCell(0.45, 7, 7, 8, 8);
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThanOrEqual(c);
  });

  it('interpolates Elo count-up and count-down cleanly within bounds', () => {
    expect(sampleEloTick(1200, 1216, 0, 380)).toBe(1200);
    expect(sampleEloTick(1200, 1216, 190, 380)).toBeGreaterThan(1200);
    expect(sampleEloTick(1200, 1216, 190, 380)).toBeLessThanOrEqual(1216);
    expect(sampleEloTick(1200, 1216, 380, 380)).toBe(1216);

    expect(sampleEloTick(1200, 1184, 0, 380)).toBe(1200);
    expect(sampleEloTick(1200, 1184, 150, 380)).toBeLessThan(1200);
    expect(sampleEloTick(1200, 1184, 150, 380)).toBeGreaterThanOrEqual(1184);
    expect(sampleEloTick(1200, 1184, 500, 380)).toBe(1184);
  });

  it('keeps the top bar decluttered without Elo badges, ANIM toggle, or Logout', () => {
    const authBar = new AuthBarController(
      {} as GameClient,
      () => {},
      () => {},
      () => true,
      () => {},
    );
    const snap: ClientSnapshot = {
      connectionStatus: 'CONNECTED',
      token: 'tok',
      user: {
        userId: 'u1',
        username: 'Alice',
        isGuest: false,
        noGuessElo: 1234,
        classicElo: 1188,
        noGuessWins: 1,
        noGuessLosses: 0,
        noGuessDraws: 0,
        classicWins: 0,
        classicLosses: 1,
        classicDraws: 0,
        createdAtMs: 0,
      },
      queueMode: null,
      queueRanked: null,
      queueJoinedAtMs: null,
      queueSize: 0,
      queueEstimatedWaitMs: null,
      room: null,
      match: null,
      lastError: null,
      serverClockOffsetMs: 0,
      onlineCount: null,
    };
    const html = authBar.render(snap);
    expect(html).not.toContain('id="topbar-elo-ng"');
    expect(html).not.toContain('id="topbar-elo-cl"');
    expect(html).not.toContain('id="btn-toggle-anim"');
    expect(html).not.toContain('id="btn-logout"');
    expect(html).toContain('id="btn-open-profile"');
    expect(html).toContain('MineDuel');
    expect(html).not.toContain('id="topbar-conn-status"');
    expect(html).not.toContain('1v1 Minesweeper');
  });

  it('computes clamped chase drain ratios and low-time urgency cues', () => {
    expect(computeChaseDrainRatio(10000, 10000)).toBe(1);
    expect(computeChaseDrainRatio(15000, 10000)).toBe(1);
    expect(computeChaseDrainRatio(2500, 10000)).toBeCloseTo(0.25, 5);
    expect(computeChaseDrainRatio(0, 10000)).toBe(0);
    expect(computeChaseDrainRatio(-500, 10000)).toBe(0);
    expect(computeChaseDrainRatio(1000, 0)).toBe(0);

    expect(CHASE_URGENCY_MS).toBe(5000);
    expect(getChaseUrgency(5001, true)).toEqual({ isUrgent: false, tickSecond: 6 });
    expect(getChaseUrgency(5000, true)).toEqual({ isUrgent: true, tickSecond: 5 });
    expect(getChaseUrgency(2100, true)).toEqual({ isUrgent: true, tickSecond: 3 });
    expect(getChaseUrgency(100, true)).toEqual({ isUrgent: true, tickSecond: 1 });
    expect(getChaseUrgency(0, true)).toEqual({ isUrgent: false, tickSecond: 0 });
    expect(getChaseUrgency(2500, false)).toEqual({ isUrgent: false, tickSecond: 3 });
  });

  it('generates deterministic flat-palette confetti burst specs lasting 1.0–1.55s', () => {
    const a = createConfettiSpecs(28);
    const b = createConfettiSpecs(28);
    expect(a).toHaveLength(28);
    expect(a).toEqual(b);

    const allowedColors = new Set(['#81b64c', '#93c55f', '#5c9ce6', '#d6a64f', '#f0f0ed']);
    for (const p of a) {
      expect(allowedColors.has(p.color)).toBe(true);
      expect(p.xPct).toBeGreaterThanOrEqual(0);
      expect(p.xPct).toBeLessThanOrEqual(100);
      expect(p.durationMs).toBeGreaterThanOrEqual(1050);
      expect(p.durationMs).toBeLessThanOrEqual(1400);
      expect(p.delayMs + p.durationMs).toBeLessThanOrEqual(1550);
    }
  });

  it('uses smooth tactile Clean durations and fast capped wave stagger when style is clean', () => {
    const ctrl = new BoardAnimationController();
    ctrl.setStyle('clean');
    expect(ctrl.getStyle()).toBe('clean');

    // Single reveal, flag place, flag remove, and locked-flag transitions share 180ms duration.
    ctrl.syncBoard('c1', ['hidden', 'hidden', 'hidden', 'hidden'], 1000, 4);
    ctrl.syncBoard('c1', ['revealed', 'hidden', 'hidden', 'hidden'], 1010, 4);
    expect(ctrl.getCellAnim(0, 1180)?.type).toBe('reveal');
    expect(ctrl.getCellAnim(0, 1180)?.waiting).toBeUndefined();
    expect(ctrl.getCellAnim(0, 1191)).toBeNull();

    ctrl.syncBoard('c1', ['revealed', 'flagged', 'hidden', 'hidden'], 1200, 4);
    expect(ctrl.getCellAnim(1, 1370)?.type).toBe('flag_place');
    expect(ctrl.getCellAnim(1, 1381)).toBeNull();

    ctrl.syncBoard('c1', ['revealed', 'hidden', 'hidden', 'hidden'], 1400, 4);
    expect(ctrl.getCellAnim(1, 1570)?.type).toBe('flag_remove');
    expect(ctrl.getCellAnim(1, 1581)).toBeNull();

    // Converting mine_hit (or hidden) -> locked_flag triggers flag_place smoothly (180ms).
    ctrl.syncBoard('c_lock', ['mine_hit', 'hidden', 'hidden', 'hidden'], 1600, 4);
    ctrl.syncBoard('c_lock', ['locked_flag', 'locked_flag', 'hidden', 'hidden'], 1610, 4);
    expect(ctrl.getCellAnim(0, 1780)?.type).toBe('flag_place');
    expect(ctrl.getCellAnim(0, 1791)).toBeNull();
    expect(ctrl.getCellAnim(1, 1780)?.type).toBe('flag_place');
    expect(ctrl.getCellAnim(1, 1791)).toBeNull();

    // Rapid mid-fade flag toggle reversal preserves current alpha with zero jump to 0 or 1.
    ctrl.syncBoard('c_rev', ['hidden', 'hidden', 'hidden', 'hidden'], 1000, 4);
    ctrl.syncBoard('c_rev', ['flagged', 'hidden', 'hidden', 'hidden'], 1000, 4);
    const a1 = ctrl.getCellAnim(0, 1050)?.alpha;
    expect(a1).toBeDefined();
    expect(a1!).toBeGreaterThan(0);
    expect(a1!).toBeLessThan(1);

    ctrl.syncBoard('c_rev', ['hidden', 'hidden', 'hidden', 'hidden'], 1050, 4);
    const revRemoveStart = ctrl.getCellAnim(0, 1050);
    expect(revRemoveStart?.type).toBe('flag_remove');
    expect(revRemoveStart?.alpha).toBeCloseTo(a1!, 4);

    const a2 = ctrl.getCellAnim(0, 1080)?.alpha;
    expect(a2).toBeDefined();
    expect(a2!).toBeGreaterThan(0);
    expect(a2!).toBeLessThan(a1!);

    ctrl.syncBoard('c_rev', ['flagged', 'hidden', 'hidden', 'hidden'], 1080, 4);
    const revPlaceStart = ctrl.getCellAnim(0, 1080);
    expect(revPlaceStart?.type).toBe('flag_place');
    expect(revPlaceStart?.alpha).toBeCloseTo(a2!, 4);
    expect(ctrl.getCellAnim(0, 1110)!.alpha!).toBeGreaterThan(a2!);

    // Multi-cell flood-fill wave (>= 4 cells) radiates softly outward with easeInOutQuad, capped <= 400ms.
    const rowHidden = new Array<PublicCellState>(10).fill('hidden');
    const rowRevealed = new Array<PublicCellState>(10).fill('revealed');
    ctrl.syncBoard('c_wave', rowHidden, 2000, 10);
    ctrl.syncBoard('c_wave', rowRevealed, 2010, 10);

    // Center cell starts immediately; outer edge waits briefly (capped <= 180ms).
    expect(ctrl.getCellAnim(4, 2015)?.waiting).toBeUndefined();
    expect(ctrl.getCellAnim(0, 2015)?.waiting).toBe(true);
    // Past max delay (180ms), outer cell is actively animating.
    expect(ctrl.getCellAnim(0, 2120)?.waiting).toBeUndefined();
    expect(ctrl.getCellAnim(0, 2120)?.type).toBe('reveal');
    // Entire wave settles cleanly by 400ms (180ms delay + 220ms duration).
    expect(ctrl.hasActive(2420)).toBe(false);

    // Disabling animations clears and suppresses Clean animations too.
    ctrl.syncBoard('c_wave', rowHidden, 2500, 10);
    ctrl.syncBoard('c_wave', rowRevealed, 2510, 10);
    ctrl.setEnabled(false);
    expect(ctrl.hasActive(2515)).toBe(false);
    expect(ctrl.getCellAnim(0, 2515)).toBeNull();
  });

  it('animates mid-game flood-fill reveals softly in both Classic and Clean while keeping single clicks fast', () => {
    expect(FLOOD_FILL_MIN_CELLS).toBe(4);
    for (const style of ['classic', 'clean'] as const) {
      const ctrl = new BoardAnimationController();
      ctrl.setStyle(style);

      const total = 100;
      const hidden = new Array<PublicCellState>(total).fill('hidden');
      const afterOpening = hidden.slice();
      afterOpening[0] = 'revealed';
      afterOpening[1] = 'revealed';

      // Initial baseline + first manual wave completes so next multi-cell reveal is mid-game.
      ctrl.syncBoard(`ff_${style}`, hidden, 1000, 10);
      ctrl.setNextRevealOrigin({ x: 0, y: 0 });
      ctrl.syncBoard(`ff_${style}`, afterOpening, 1010, 10);

      // Single mid-game reveal stays snappy (100ms Classic / 180ms Clean).
      const afterSingle = afterOpening.slice();
      afterSingle[2] = 'revealed';
      ctrl.setNextRevealOrigin({ x: 2, y: 0 });
      ctrl.syncBoard(`ff_${style}`, afterSingle, 2000, 10);
      const singleEndMs = style === 'classic' ? 100 : 180;
      expect(ctrl.getCellAnim(2, 2000 + singleEndMs - 10)?.type).toBe('reveal');
      expect(ctrl.getCellAnim(2, 2000 + singleEndMs + 5)).toBeNull();

      // Mid-game flood-fill (9 cells) from clicked origin (5, 5) ripples outward softly <= 400ms.
      const afterFlood = afterSingle.slice();
      for (let y = 4; y <= 6; y++) {
        for (let x = 4; x <= 6; x++) {
          afterFlood[y * 10 + x] = 'revealed';
        }
      }
      ctrl.setNextRevealOrigin({ x: 5, y: 5 });
      ctrl.syncBoard(`ff_${style}`, afterFlood, 3000, 10);

      const centerEarly = ctrl.getCellAnim(55, 3010);
      const cornerEarly = ctrl.getCellAnim(44, 3010);
      expect(centerEarly?.type).toBe('reveal');
      expect(centerEarly?.waiting).toBeUndefined();
      expect(cornerEarly?.waiting).toBe(true);

      // Soft easeInOutQuad check at 25% raw progress: 2 * 0.25^2 = 0.125 (gentler than easeOutCubic 0.578).
      const centerQuarter = ctrl.getCellAnim(55, 3055);
      expect(centerQuarter?.progress).toBeCloseTo(0.125, 3);

      // Entire flood-fill settles within 400ms.
      expect(ctrl.hasActive(3410)).toBe(false);
    }
  });

  it('animates opening and first-tap radial reveal waves outward from the origin in both themes', () => {
    const ctrl = new BoardAnimationController();
    ctrl.setStyle('classic');

    // Opening wave radiates outward from center cell (2,0) with lead delay.
    const openingCells: PublicCellState[] = ['revealed', 'revealed', 'revealed', 'revealed', 'revealed'];
    ctrl.triggerOpeningWave('open_1', openingCells, 5, { x: 2, y: 0 }, 1000, 50);
    expect(ctrl.getCellAnim(2, 1055)?.waiting).toBeUndefined();
    expect(ctrl.getCellAnim(0, 1055)?.waiting).toBe(true);
    expect(ctrl.hasActive(1400)).toBe(false);

    // First manual multi-cell reveal radiates from tapped cell (0,0) even in classic mode.
    const hidden = new Array<PublicCellState>(5).fill('hidden');
    const revealed = new Array<PublicCellState>(5).fill('revealed');
    ctrl.syncBoard('m_first', hidden, 2000, 5);
    ctrl.setNextRevealOrigin({ x: 0, y: 0 });
    ctrl.syncBoard('m_first', revealed, 2010, 5);
    expect(ctrl.getCellAnim(0, 2015)?.waiting).toBeUndefined();
    expect(ctrl.getCellAnim(4, 2015)?.waiting).toBe(true);
    expect(ctrl.getCellAnim(4, 2090)?.waiting).toBeUndefined();
    expect(ctrl.hasActive(2400)).toBe(false);

    // Disabled animations suppress opening wave completely.
    ctrl.setEnabled(false);
    ctrl.triggerOpeningWave('open_2', openingCells, 5, { x: 2, y: 0 }, 3000, 50);
    expect(ctrl.hasActive(3060)).toBe(false);
  });

  it('stretches win and fatal loss animations to ~1.5–2s strictly for solo pacing without changing multiplayer defaults', () => {
    const solo = new BoardAnimationController({ pacing: 'solo' });
    const mp = new BoardAnimationController();

    // Solo win: staggered auto-flag wave + finish frame lasts ~1.75s (still active at 1.4s, done by 1.8s).
    const beforeWin: PublicCellState[] = [
      'hidden', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
      'hidden', 'hidden', 'hidden',
    ];
    const afterWin: PublicCellState[] = [
      'flagged', 'revealed', 'revealed',
      'revealed', 'flagged', 'revealed',
      'revealed', 'revealed', 'flagged',
    ];
    solo.syncBoard('solo_win', beforeWin, 1000, 3);
    solo.syncBoard('solo_win', afterWin, 1010, 3);
    solo.triggerRoundFinish('win', 1010);

    // Top-left flag starts immediately while bottom-right flag waits for diagonal wave.
    expect(solo.getCellAnim(0, 1050)?.waiting).toBeUndefined();
    expect(solo.getCellAnim(8, 1050)?.waiting).toBe(true);
    expect(solo.getRoundFinish(2400)?.outcome).toBe('win');
    expect(solo.hasActive(2400)).toBe(true);
    expect(solo.hasActive(2800)).toBe(false);

    // Solo fatal loss: mine blast, shake, flash, and mine sweep stretch to ~1.83s total.
    solo.syncBoard('solo_loss', ['hidden', 'hidden', 'hidden', 'hidden'], 3000, 2);
    solo.syncBoard('solo_loss', ['mine_hit', 'hidden', 'hidden', 'hidden'], 3010, 2);
    solo.triggerRoundFinish('loss', 3010);

    expect(solo.getMineBlast(3900)).not.toBeNull();
    expect(solo.getBoardEffect(3500).flashAlpha).toBeGreaterThan(0);
    expect(solo.getRoundFinish(3300)?.mineSweepProgress).toBe(0);
    expect(solo.getRoundFinish(4500)?.mineSweepProgress).toBeGreaterThan(0.5);
    expect(solo.hasActive(4700)).toBe(true);
    expect(solo.hasActive(4900)).toBe(false);

    // Solo non-fatal mid-game mine hit (Classic penalty, no triggerRoundFinish) stays fast.
    solo.syncBoard('solo_classic', ['hidden', 'hidden'], 6000, 2);
    solo.syncBoard('solo_classic', ['mine_hit', 'hidden'], 6010, 2);
    expect(solo.hasActive(6360)).toBe(false);

    // Multiplayer (default pacing) keeps fast loss/explosion timing (~340–450ms) untouched.
    mp.syncBoard('mp_loss', ['hidden', 'hidden'], 7000, 2);
    mp.syncBoard('mp_loss', ['mine_hit', 'hidden'], 7010, 2);
    mp.triggerRoundFinish('loss', 7010);
    expect(mp.hasActive(7500)).toBe(false);

    // Multiplayer win ALSO staggers auto-flags smoothly over ~1.0–1.5s (even when triggerRoundFinish precedes syncBoard).
    const mpBefore = new Array<PublicCellState>(16).fill('hidden');
    const mpAfter: PublicCellState[] = mpBefore.map((_, idx) => (idx % 3 === 0 ? 'flagged' : 'revealed'));
    mp.syncBoard('mp_win', mpBefore, 8000, 4);
    mp.triggerRoundFinish('win', 8010);
    mp.syncBoard('mp_win', mpAfter, 8010, 4);
    expect(mp.getCellAnim(0, 8040)?.waiting).toBeUndefined();
    expect(mp.getCellAnim(15, 8040)?.waiting).toBe(true);
    expect(mp.hasActive(8010 + WIN_AUTO_FLAG_TOTAL_MS - 150)).toBe(true);
    expect(mp.hasActive(8010 + WIN_AUTO_FLAG_TOTAL_MS + 100)).toBe(false);
  });

  it('keeps cell animations waiting instead of deleting them when sampled with an earlier timestamp', () => {
    const ctrl = new BoardAnimationController({ pacing: 'solo' });
    const before = new Array<PublicCellState>(9).fill('hidden');
    const after: PublicCellState[] = before.map((_, idx) => (idx % 2 === 0 ? 'flagged' : 'revealed'));
    ctrl.syncBoard('neg_elapsed', before, 1000, 3);
    ctrl.triggerRoundFinish('win', 1010);
    ctrl.syncBoard('neg_elapsed', after, 1010, 3);

    // Sampling with a slightly stale timestamp (1005 < 1010) must not delete the animation.
    expect(ctrl.getCellAnim(0, 1005)).toEqual({
      type: 'flag_place',
      raw: 0,
      progress: 0,
      waiting: true,
    });
    expect(ctrl.getCellAnim(8, 1005)).toEqual({
      type: 'flag_place',
      raw: 0,
      progress: 0,
      waiting: true,
    });

    // Subsequent frames still play the full staggered wave cleanly.
    expect(ctrl.getCellAnim(0, 1040)?.waiting).toBeUndefined();
    expect(ctrl.getCellAnim(8, 1040)?.waiting).toBe(true);
    expect(ctrl.getCellAnim(8, 1010 + WIN_AUTO_FLAG_TOTAL_MS - 50)?.type).toBe('flag_place');
  });

  it('applies solo win stagger and solo loss durations when triggerRoundFinish precedes syncBoard', () => {
    const solo = new BoardAnimationController({ pacing: 'solo' });

    // Solo win: triggerRoundFinish('win', t0) before syncBoard(..., t1).
    const beforeWin = new Array<PublicCellState>(9).fill('hidden');
    const afterWin: PublicCellState[] = [
      'flagged', 'revealed', 'revealed',
      'revealed', 'flagged', 'revealed',
      'revealed', 'revealed', 'flagged',
    ];
    solo.syncBoard('solo_win_pre', beforeWin, 1000, 3);
    solo.triggerRoundFinish('win', 1005);
    solo.syncBoard('solo_win_pre', afterWin, 1010, 3);

    // Auto-flags receive staggered delays spanning ~WIN_AUTO_FLAG_TOTAL_MS (1300ms).
    expect(solo.getCellAnim(0, 1040)?.waiting).toBeUndefined();
    expect(solo.getCellAnim(8, 1040)?.waiting).toBe(true);
    expect(solo.getCellAnim(8, 1010 + WIN_AUTO_FLAG_TOTAL_MS - 50)?.type).toBe('flag_place');
    expect(solo.getCellAnim(8, 1010 + WIN_AUTO_FLAG_TOTAL_MS + 10)).toBeNull();

    // Newly revealed cells receive extended SOLO_WIN_REVEAL_DURATION_MS (420ms).
    expect(solo.getCellAnim(1, 1380)?.type).toBe('reveal');

    // Solo loss: triggerRoundFinish('loss', t0) before syncBoard(..., t1).
    const beforeLoss: PublicCellState[] = ['hidden', 'hidden', 'hidden', 'hidden'];
    const afterLoss: PublicCellState[] = ['mine_hit', 'hidden', 'hidden', 'hidden'];
    solo.syncBoard('solo_loss_pre', beforeLoss, 3000, 2);
    solo.triggerRoundFinish('loss', 3005);
    solo.syncBoard('solo_loss_pre', afterLoss, 3010, 2);

    // mine_hit lasts 950ms and mineBlast lasts 1150ms (far past default 260ms / 340ms).
    expect(solo.getCellAnim(0, 3900)?.type).toBe('mine_hit');
    expect(solo.getCellAnim(0, 3965)).toBeNull();
    expect(solo.getMineBlast(4100)).not.toBeNull();
    expect(solo.getMineBlast(4165)).toBeNull();
  });

  it('keeps Solo Opening Reveal on fixed defaults independently of camera debug curves and exports shared curve math', () => {
    const openingCurve = { aggressiveness: 3.4, peakPositionPct: 30, durationMs: 800 };
    const solo = new BoardAnimationController({ pacing: 'solo' });
    const mp = new BoardAnimationController();
    const cells = new Array<PublicCellState>(100).fill('revealed');

    solo.triggerOpeningWave('solo_open', cells, 10, { x: 0, y: 0 }, 1000, 0);
    mp.triggerOpeningWave('mp_open', cells, 10, { x: 0, y: 0 }, 1000, 0);

    // Origin cell: MP stays 220ms; Solo stays on fixed 460ms easeInOutCubic opening cascade.
    expect(mp.getCellAnim(0, 1215)?.type).toBe('reveal');
    expect(mp.getCellAnim(0, 1225)).toBeNull();
    const soloEarly = solo.getCellAnim(0, 1000 + 120);
    expect(soloEarly?.type).toBe('reveal');
    expect(soloEarly!.progress).toBeCloseTo(easeInOutCubic(soloEarly!.raw), 4);
    expect(solo.getCellAnim(0, 1455)?.type).toBe('reveal');
    expect(solo.getCellAnim(0, 1465)).toBeNull();

    // Far corner (9, 9): MP finishes by 140+220=360ms; Solo caps delay at 520ms -> ends at 980ms.
    expect(mp.getCellAnim(99, 1370)).toBeNull();
    expect(solo.getCellAnim(99, 1500)?.waiting).toBe(true);
    expect(solo.getCellAnim(99, 1970)?.type).toBe('reveal');
    expect(solo.getCellAnim(99, 1985)).toBeNull();

    // Shared camera curve math: velocity peaks precisely at peakPositionPct.
    expect(evalSoloCurveVelocity(0.3, openingCurve)).toBeCloseTo(1, 5);
    expect(evalSoloCurveVelocity(0.1, openingCurve)).toBeLessThan(0.5);
    expect(evalSoloCurveVelocity(0.8, openingCurve)).toBeLessThan(0.5);
    expect(evalSoloCurve(inverseSoloCurve(0.4, openingCurve), openingCurve)).toBeCloseTo(0.4, 5);
  });

  it('uses softened ~30/60/30 fixed default curve on Solo win auto-flags and supports configurable camera curve math', () => {
    const defaultCurve = { aggressiveness: 2.2, peakPositionPct: 50, durationMs: 1300 };
    expect(inverseSoloWinCurve(0, defaultCurve)).toBe(0);
    expect(inverseSoloWinCurve(0.5, defaultCurve)).toBeCloseTo(0.5, 5);
    expect(inverseSoloWinCurve(1, defaultCurve)).toBe(1);
    expect(evalSoloWinCurve(inverseSoloWinCurve(0.25, defaultCurve), defaultCurve)).toBeCloseTo(0.25, 5);
    expect(evalSoloWinCurve(inverseSoloWinCurve(0.75, defaultCurve), defaultCurve)).toBeCloseTo(0.75, 5);

    // Softer ~30/60/30 curve (k=2.2): gentler early ramp than harsh expo (at t=0.35, >0.15 instead of <0.1).
    expect(evalSoloWinCurve(0.35, defaultCurve)).toBeGreaterThan(0.15);
    expect(evalSoloWinCurve(0.65, defaultCurve)).toBeLessThan(0.85);
    expect(formatSoloWinCurveSummary(defaultCurve)).toContain('k=2.2');
    expect(formatSoloWinCurveSummary(defaultCurve)).toContain('peak 50%');
    expect(formatSoloWinCurveSummary(defaultCurve)).toContain('1300ms');

    const n = 21;
    const before = new Array<PublicCellState>(n).fill('hidden');
    const after = new Array<PublicCellState>(n).fill('flagged');

    const solo = new BoardAnimationController({ pacing: 'solo' });
    solo.syncBoard('s_curve', before, 1000, n);
    solo.triggerRoundFinish('win', 1000);
    solo.syncBoard('s_curve', after, 1000, n);

    const soloMap = (solo as unknown as { cellAnims: Map<number, { delayMs?: number; easing?: string }> }).cellAnims;
    const d0 = soloMap.get(0)?.delayMs ?? 0;
    const d1 = soloMap.get(1)?.delayMs ?? 0;
    const dMidA = soloMap.get(10)?.delayMs ?? 0;
    const dMidB = soloMap.get(11)?.delayMs ?? 0;
    const dPrevLast = soloMap.get(19)?.delayMs ?? 0;
    const dLast = soloMap.get(20)?.delayMs ?? 0;

    // Balanced bell-shaped velocity curve: middle gap is strictly tighter than start & end gaps.
    expect(dMidB - dMidA).toBeLessThan(d1 - d0);
    expect(dMidB - dMidA).toBeLessThan(dLast - dPrevLast);
    expect(Math.abs((d1 - d0) - (dLast - dPrevLast))).toBeLessThanOrEqual(2);
    expect(soloMap.get(0)?.easing).toBe('soloWin');

    // Individual Solo win auto-flag stays on fixed WIN_AUTO_FLAG_TOTAL_MS with DEFAULT_SOLO_WIN_CURVE.
    const earlySample = solo.getCellAnim(0, 1000 + d0 + 100);
    expect(earlySample?.waiting).toBeUndefined();
    expect(earlySample!.progress).toBeCloseTo(evalSoloWinCurve(earlySample!.raw, defaultCurve), 4);
    expect(solo.getCellAnim(20, 1000 + WIN_AUTO_FLAG_TOTAL_MS - 50)?.type).toBe('flag_place');
    expect(solo.getCellAnim(20, 1000 + WIN_AUTO_FLAG_TOTAL_MS + 10)).toBeNull();

    // Camera curve math: shifting peakPositionPct shifts where velocity peaks cleanly.
    const earlyPeak = { aggressiveness: 3.5, peakPositionPct: 20, durationMs: 1300 };
    expect(evalSoloCurveVelocity(0.2, earlyPeak)).toBeCloseTo(1, 5);
    expect(evalSoloCurveVelocity(0.8, earlyPeak)).toBeLessThan(0.2);

    const latePeak = { aggressiveness: 3.5, peakPositionPct: 80, durationMs: 1300 };
    expect(evalSoloCurveVelocity(0.8, latePeak)).toBeCloseTo(1, 5);
    expect(evalSoloCurveVelocity(0.2, latePeak)).toBeLessThan(0.2);

    // Multiplayer remains linear stagger with easeOutCubic.
    const mp = new BoardAnimationController();
    mp.syncBoard('m_curve', before, 1000, n);
    mp.triggerRoundFinish('win', 1000);
    mp.syncBoard('m_curve', after, 1000, n);
    const mpMap = (mp as unknown as { cellAnims: Map<number, { delayMs?: number; easing?: string }> }).cellAnims;
    const m0 = mpMap.get(0)?.delayMs ?? 0;
    const m1 = mpMap.get(1)?.delayMs ?? 0;
    const mMidA = mpMap.get(10)?.delayMs ?? 0;
    const mMidB = mpMap.get(11)?.delayMs ?? 0;
    expect(Math.abs((mMidB - mMidA) - (m1 - m0))).toBeLessThanOrEqual(2);
    expect(mpMap.get(0)?.easing).toBe('out');
  });
});
