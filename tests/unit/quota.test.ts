import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { getDailyModelQuota, reserveModelCall } from '../../server/llm/quota';
import { DAILY_MODEL_CALL_LIMIT } from '../../shared/constants';
import { removeDir, tempDir } from '../helpers';

let db: Db | undefined;
let dir = '';

afterEach(() => {
  db?.close();
  db = undefined;
  if (dir) removeDir(dir);
  dir = '';
});

describe('global daily model quota', () => {
  it('allows exactly five calls per Asia/Shanghai day and resets at midnight', () => {
    db = openDb(':memory:');
    const midnight = new Date('2026-12-20T16:00:00Z'); // 2026-12-21 00:00 北京时间
    expect(getDailyModelQuota(db, midnight)).toEqual({ date: '2026-12-21', limit: 5, used: 0, remaining: 5 });
    expect(DAILY_MODEL_CALL_LIMIT).toBe(5);

    const results = Array.from({ length: 7 }, () => reserveModelCall(db!, midnight));
    expect(results).toEqual([true, true, true, true, true, false, false]);
    expect(getDailyModelQuota(db, midnight)).toEqual({ date: '2026-12-21', limit: 5, used: 5, remaining: 0 });

    const lastSecond = new Date('2026-12-21T15:59:59Z'); // 北京时间 23:59:59
    expect(reserveModelCall(db, lastSecond)).toBe(false);
    const nextMidnight = new Date('2026-12-21T16:00:00Z'); // 北京时间次日 00:00
    expect(getDailyModelQuota(db, nextMidnight)).toEqual({ date: '2026-12-22', limit: 5, used: 0, remaining: 5 });
    expect(reserveModelCall(db, nextMidnight)).toBe(true);
    expect(getDailyModelQuota(db, nextMidnight)).toMatchObject({ used: 1, remaining: 4 });
  });

  it('persists the count across reopening the database', () => {
    dir = tempDir('campusops-quota-');
    const file = path.join(dir, 'quota.db');
    const now = new Date('2026-12-20T16:00:00Z');
    db = openDb(file);
    expect(Array.from({ length: 5 }, () => reserveModelCall(db!, now))).toEqual([true, true, true, true, true]);
    db.close();
    db = openDb(file);
    expect(getDailyModelQuota(db, now)).toEqual({ date: '2026-12-21', limit: 5, used: 5, remaining: 0 });
    expect(reserveModelCall(db, now)).toBe(false);
  });
});
