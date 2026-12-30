import { describe, expect, it } from 'vitest';
import {
  applyDailyStreakIncrement,
  buildBoardFromMines,
  buildUtcCalendarMonths,
  DAILY_ARCHIVE_MIN_DATE,
  DAILY_BOARD_CONFIG,
  deriveDailySeed,
  formatUtcDateReadable,
  generateDailyBoard,
  getNextUtcResetMs,
  getPreviousUtcDateString,
  getUtcDateString,
  has3x3MineCluster,
  isValidUtcDateString,
  resolveEffectiveDailyStreak,
  solveNoGuess,
} from '@minesweeper/core';

describe('daily core generator & UTC helpers', () => {
  it('formats and validates UTC dates and reset boundaries', () => {
    const ms = Date.UTC(2026, 2, 1, 14, 30, 15, 500); // 2026-03-01T14:30:15.500Z
    expect(getUtcDateString(ms)).toBe('2026-03-01');
    expect(getPreviousUtcDateString('2026-03-01')).toBe('2026-02-28');
    expect(getPreviousUtcDateString('2024-03-01')).toBe('2024-02-29'); // leap year
    expect(getNextUtcResetMs(ms)).toBe(Date.UTC(2026, 2, 2, 0, 0, 0, 0));
    expect(isValidUtcDateString('2026-02-28')).toBe(true);
    expect(isValidUtcDateString('2026-02-29')).toBe(false);
    expect(isValidUtcDateString('2026-13-01')).toBe(false);
    expect(isValidUtcDateString('not-a-date')).toBe(false);
  });

  it('derives deterministic daily seeds and boards per UTC date and salt', () => {
    expect(deriveDailySeed('2026-12-28')).toBe(deriveDailySeed('2026-12-28'));
    expect(deriveDailySeed('2026-12-28')).not.toBe(deriveDailySeed('2026-12-29'));
    expect(deriveDailySeed('2026-12-28', 'salt-a')).not.toBe(deriveDailySeed('2026-12-28', 'salt-b'));

    const a = generateDailyBoard('2026-12-28', 'test-salt');
    const b = generateDailyBoard('2026-12-28', 'test-salt');
    const c = generateDailyBoard('2026-12-29', 'test-salt');

    expect(a.seed).toBe(b.seed);
    expect(a.mines).toEqual(b.mines);
    expect(a.startCell).toEqual(b.startCell);
    expect(a.threeBv).toBe(b.threeBv);
    expect(a.board.width).toBe(DAILY_BOARD_CONFIG.width);
    expect(a.board.height).toBe(DAILY_BOARD_CONFIG.height);
    expect(a.mines.length).toBe(DAILY_BOARD_CONFIG.mines);
    expect(a.mines).not.toEqual(c.mines);
  });

  it('enforces 3x3 safe opening, no 3x3 solid mine cluster, and No-Guess solvability', () => {
    for (const date of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']) {
      const daily = generateDailyBoard(date, 'mineduel-daily-test');
      expect(daily.solvable).toBe(true);
      expect(has3x3MineCluster(daily.board)).toBe(false);

      // Verify 3x3 safe opening around startCell
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = daily.startCell.x + dx;
          const y = daily.startCell.y + dy;
          if (x < 0 || y < 0 || x >= daily.board.width || y >= daily.board.height) continue;
          expect(daily.board.mines[y * daily.board.width + x]).toBe(0);
        }
      }

      const solved = solveNoGuess(daily.board, daily.startCell.x, daily.startCell.y, {
        maxTankVars: 22,
        maxNodesPerComponent: 4096,
      });
      expect(solved.solvable).toBe(true);
    }
  });

  it('detects 3x3 solid mine clusters accurately', () => {
    const clusterMines = [0, 1, 2, 5, 6, 7, 10, 11, 12];
    const clusterBoard = buildBoardFromMines(
      { width: 5, height: 5, mines: 9 },
      'cluster',
      clusterMines,
      { x: 4, y: 4 },
    );
    expect(has3x3MineCluster(clusterBoard)).toBe(true);

    const spreadMines = [0, 1, 2, 5, 7, 10, 11, 12];
    const spreadBoard = buildBoardFromMines(
      { width: 5, height: 5, mines: 8 },
      'spread',
      spreadMines,
      { x: 4, y: 4 },
    );
    expect(has3x3MineCluster(spreadBoard)).toBe(false);
  });

  it('increments, preserves, and resets daily streaks accurately', () => {
    const day1 = applyDailyStreakIncrement(0, 0, null, '2026-12-20');
    expect(day1).toEqual({ current: 1, max: 1, lastDate: '2026-12-20', changed: true });

    const sameDay = applyDailyStreakIncrement(day1.current, day1.max, day1.lastDate, '2026-12-20');
    expect(sameDay.changed).toBe(false);
    expect(sameDay.current).toBe(1);

    const day2 = applyDailyStreakIncrement(day1.current, day1.max, day1.lastDate, '2026-12-21');
    expect(day2).toEqual({ current: 2, max: 2, lastDate: '2026-12-21', changed: true });

    expect(resolveEffectiveDailyStreak(day2.current, day2.lastDate, '2026-12-21')).toBe(2);
    expect(resolveEffectiveDailyStreak(day2.current, day2.lastDate, '2026-12-22')).toBe(2);
    expect(resolveEffectiveDailyStreak(day2.current, day2.lastDate, '2026-12-23')).toBe(0);

    const afterMiss = applyDailyStreakIncrement(day2.current, day2.max, day2.lastDate, '2026-12-23');
    expect(afterMiss).toEqual({ current: 1, max: 2, lastDate: '2026-12-23', changed: true });
  });

  it('builds descending UTC calendar months honoring leap years and minDate bounds', () => {
    const months = buildUtcCalendarMonths('2024-03-10', 3, '2024-01-01');
    expect(months.map((m) => m.key)).toEqual(['2024-03', '2024-02', '2024-01']);
    expect(months[0]?.label).toBe('March 2024');
    expect(months[1]?.label).toBe('February 2024');
    expect(months[1]?.daysInMonth).toBe(29);
    expect(months[1]?.dates[28]).toBe('2024-02-29');
    expect(months[1]?.firstWeekday).toBe(4); // 2024-02-01 is Thursday
    expect(months[2]?.daysInMonth).toBe(31);

    const bounded = buildUtcCalendarMonths('2024-03-10', 12, '2024-02-01');
    expect(bounded.map((m) => m.key)).toEqual(['2024-03', '2024-02']);

    expect(DAILY_ARCHIVE_MIN_DATE).toBe('2024-01-01');
    expect(formatUtcDateReadable('2026-12-30')).toBe('Dec 30, 2026');
    expect(formatUtcDateReadable('not-a-date')).toBe('not-a-date');
  });
});
