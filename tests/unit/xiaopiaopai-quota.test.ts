import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { getDailyModelQuota, reserveModelCall } from '../../server/llm/quota';
import { getXiaopiaopaiQuota, reserveXiaopiaopaiQuestion } from '../../server/xiaopiaopai/quota';
import { XIAOPAIPAI_DAILY_QUESTION_LIMIT } from '../../shared/constants';
import { removeDir, tempDir } from '../helpers';

let db: Db | undefined;
let dir = '';

afterEach(() => {
  db?.close();
  db = undefined;
  if (dir) removeDir(dir);
  dir = '';
});

describe('Xiaopiaopai global daily question quota', () => {
  it('allows exactly ten questions per Asia/Shanghai day and resets at midnight', () => {
    db = openDb(':memory:');
    const midnight = new Date('2026-12-20T16:00:00Z'); // 2026-12-21 00:00 北京时间
    expect(getXiaopiaopaiQuota(db, midnight)).toEqual({ date: '2026-12-21', limit: 10, used: 0, remaining: 10 });
    expect(XIAOPAIPAI_DAILY_QUESTION_LIMIT).toBe(10);

    const results = Array.from({ length: 12 }, () => reserveXiaopiaopaiQuestion(db!, midnight));
    expect(results).toEqual([true, true, true, true, true, true, true, true, true, true, false, false]);
    expect(getXiaopiaopaiQuota(db, midnight)).toEqual({ date: '2026-12-21', limit: 10, used: 10, remaining: 0 });

    const lastSecond = new Date('2026-12-21T15:59:59Z');
    expect(reserveXiaopiaopaiQuestion(db, lastSecond)).toBe(false);
    const nextMidnight = new Date('2026-12-21T16:00:00Z');
    expect(getXiaopiaopaiQuota(db, nextMidnight)).toEqual({ date: '2026-12-22', limit: 10, used: 0, remaining: 10 });
    expect(reserveXiaopiaopaiQuestion(db, nextMidnight)).toBe(true);
    expect(getXiaopiaopaiQuota(db, nextMidnight)).toMatchObject({ used: 1, remaining: 9 });
  });

  it('persists the count across reopening the database', () => {
    dir = tempDir('campusops-xiaopiaopai-quota-');
    const file = path.join(dir, 'xiaopiaopai.db');
    const now = new Date('2026-12-20T16:00:00Z');
    db = openDb(file);
    expect(Array.from({ length: 10 }, () => reserveXiaopiaopaiQuestion(db!, now)).every(Boolean)).toBe(true);
    db.close();
    db = openDb(file);
    expect(getXiaopiaopaiQuota(db, now)).toEqual({ date: '2026-12-21', limit: 10, used: 10, remaining: 0 });
    expect(reserveXiaopiaopaiQuestion(db, now)).toBe(false);
  });

  it('keeps the CampusOps five-call model bucket completely separate', () => {
    db = openDb(':memory:');
    const now = new Date('2026-12-20T16:00:00Z');
    expect(Array.from({ length: 10 }, () => reserveXiaopiaopaiQuestion(db!, now)).every(Boolean)).toBe(true);
    expect(getXiaopiaopaiQuota(db, now).remaining).toBe(0);
    expect(getDailyModelQuota(db, now)).toEqual({ date: '2026-12-21', limit: 5, used: 0, remaining: 5 });
    expect(reserveModelCall(db, now)).toBe(true);
    expect(getDailyModelQuota(db, now).used).toBe(1);
    expect(getXiaopiaopaiQuota(db, now).used).toBe(10);
  });
});
