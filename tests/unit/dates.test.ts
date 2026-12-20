import { describe, expect, it } from 'vitest';
import { addDaysIso, dateTabLabel, initialBoardDate, shanghaiHour } from '../../src/lib/dates';

describe('date helpers', () => {
  it('adds calendar days across month and year boundaries', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('reads the hour in Asia/Shanghai', () => {
    expect(shanghaiHour('2026-12-20T13:00:00Z')).toBe(21);
  });

  it('opens on tomorrow after 20:00 Shanghai time', () => {
    expect(initialBoardDate('2026-12-20', '2026-12-20T13:00:00Z')).toBe('2026-12-21');
    expect(initialBoardDate('2026-12-20', '2026-12-20T04:00:00Z')).toBe('2026-12-20');
    expect(initialBoardDate('2026-12-20', '2026-12-20T12:00:00Z')).toBe('2026-12-21');
  });

  it('uses friendly labels for the first three days', () => {
    expect(dateTabLabel('2026-12-20', '2026-12-20')).toBe('今天');
    expect(dateTabLabel('2026-12-21', '2026-12-20')).toBe('明天');
    expect(dateTabLabel('2026-12-22', '2026-12-20')).toBe('后天');
    expect(dateTabLabel('2026-12-24', '2026-12-20')).toBe('12月24日');
  });
});
