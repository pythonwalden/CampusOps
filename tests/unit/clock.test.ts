import { describe, expect, it } from 'vitest';
import {
  addDays,
  ceilToStep,
  dateInRange,
  dayDiff,
  fmtHHMM,
  horizonEnd,
  isOnStep,
  isValidDate,
  nowMinutes,
  parseHHMM,
  parseLocalDateTime,
  shanghaiEpochMs,
  todayStr,
  weekdayCn,
  weekdayIndex,
} from '../../server/clock';

describe('clock: Asia/Shanghai 的“今天”', () => {
  it('UTC 16:00 之后在上海已经算第二天', () => {
    expect(todayStr(new Date('2026-12-20T15:59:00Z'))).toBe('2026-12-20'); // 上海 23:59
    expect(todayStr(new Date('2026-12-20T16:00:00Z'))).toBe('2026-12-21'); // 上海 00:00
    expect(todayStr(new Date('2026-12-20T02:30:00Z'))).toBe('2026-12-20'); // 上海 10:30
  });

  it('nowMinutes 取上海当地分钟', () => {
    expect(nowMinutes(new Date('2026-12-20T16:30:00Z'))).toBe(30);
    expect(nowMinutes(new Date('2026-12-20T07:05:59Z'))).toBe(15 * 60 + 5);
  });
});

describe('clock: 日期运算', () => {
  it('addDays 跨月、跨年、闰年都正确', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('dayDiff 与 weekday', () => {
    expect(dayDiff('2026-12-20', '2026-12-21')).toBe(1);
    expect(dayDiff('2026-12-21', '2026-12-20')).toBe(-1);
    expect(weekdayIndex('2026-12-21')).toBe(1);
    expect(weekdayIndex('2026-12-20')).toBe(7);
    expect(weekdayCn('2026-12-20')).toBe('周日');
  });

  it('isValidDate 拒绝不存在的日历日', () => {
    expect(isValidDate('2026-12-20')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2027-02-29')).toBe(false);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('20261220')).toBe(false);
  });

  it('可约范围是今天起 7 天（含今天）', () => {
    const today = '2026-12-20';
    expect(horizonEnd(today)).toBe('2026-12-26');
    expect(dateInRange(today, today)).toBe(true);
    expect(dateInRange('2026-12-26', today)).toBe(true);
    expect(dateInRange('2026-12-27', today)).toBe(false);
    expect(dateInRange('2026-12-19', today)).toBe(false);
  });
});

describe('clock: 时间解析', () => {
  it('parseHHMM 是严格的 HH:MM', () => {
    expect(parseHHMM('15:30')).toBe(930);
    expect(parseHHMM('00:00')).toBe(0);
    expect(parseHHMM('24:00')).toBeNull();
    expect(parseHHMM('9:00')).toBeNull();
    expect(parseHHMM('15:60')).toBeNull();
    expect(parseHHMM('15:3')).toBeNull();
  });

  it('fmtHHMM / 步进 / 取整', () => {
    expect(fmtHHMM(930)).toBe('15:30');
    expect(fmtHHMM(0)).toBe('00:00');
    expect(isOnStep(930)).toBe(true);
    expect(isOnStep(945)).toBe(false);
    expect(ceilToStep(9 * 60 + 5)).toBe(9 * 60 + 30); // 09:05 → 09:30
    expect(ceilToStep(9 * 60)).toBe(9 * 60); // 正好在步进点上则不动
    expect(ceilToStep(9 * 60 + 30)).toBe(9 * 60 + 30);
    expect(ceilToStep(6 * 60)).toBe(8 * 60); // 早于开门
    expect(ceilToStep(23 * 60)).toBe(22 * 60); // 晚于关门
  });

  it('parseLocalDateTime 带真实日历校验', () => {
    expect(parseLocalDateTime('2026-12-21T17:30')).toEqual({
      date: '2026-12-21',
      minutes: 17 * 60 + 30,
      epochMs: shanghaiEpochMs('2026-12-21', 17 * 60 + 30),
    });
    expect(parseLocalDateTime('2026-02-30T10:00')).toBeNull();
    expect(parseLocalDateTime('2026-12-21 17:30')).toBeNull();
    expect(parseLocalDateTime('2026-12-21T24:00')).toBeNull();
  });

  it('shanghaiEpochMs：上海 09:30 == UTC 01:30', () => {
    expect(shanghaiEpochMs('2026-12-21', 570)).toBe(Date.UTC(2026, 11, 21, 1, 30));
  });
});
