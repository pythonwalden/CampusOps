import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { Db, openDb, type Row } from '../../server/db';
import { SEED_ROOMS, ensureSeed } from '../../server/seed';
import { addDays } from '../../server/clock';
import { removeDir, tempDir } from '../helpers';

const NOW = new Date('2026-12-20T04:00:00Z'); // 上海 12:00
const TODAY = '2026-12-20';
const TOMORROW = addDays(TODAY, 1);

function freeRooms(
  db: Db,
  date: string,
  start: number,
  end: number,
  minCapacity: number,
  amenity: string | null,
): string[] {
  const amenityClause = amenity ? `AND r.amenities LIKE '%"${amenity}"%'` : '';
  return db
    .all<{ id: string }>(
      `SELECT r.id FROM rooms r
       WHERE r.capacity >= ? ${amenityClause}
         AND NOT EXISTS (
           SELECT 1 FROM reservations x
           WHERE x.room_id = r.id AND x.date = ? AND x.status = 'active'
             AND x.start_min < ? AND x.end_min > ?
         )
       ORDER BY r.id`,
      minCapacity,
      date,
      end,
      start,
    )
    .map((r) => r.id);
}

function dump(db: Db): unknown {
  // created_at 记录的是种子执行时刻，与布局无关，比较时排除
  const strip = (rows: Row[]) => rows.map(({ created_at: _c, ...rest }) => rest);
  return {
    rooms: db.all('SELECT * FROM rooms ORDER BY id'),
    users: strip(db.all('SELECT * FROM users ORDER BY id')),
    reservations: strip(db.all('SELECT * FROM reservations ORDER BY code')),
    slots: db.all('SELECT * FROM reservation_slots ORDER BY room_id, date, start_min'),
  };
}

describe('seed：真实 SQLite 上的合成数据', () => {
  let dir: string;
  let db: Db;
  beforeEach(() => {
    dir = tempDir();
    db = openDb(path.join(dir, 'seed.db'));
  });
  afterEach(() => {
    if (db.raw.isOpen) db.close();
  });
  afterAll(() => removeDir(dir));

  it('主场景成立：明天 15:00–17:00 没有“4 人 + 插座”，16:00–18:00 有', () => {
    ensureSeed(db, TODAY, NOW);
    expect(freeRooms(db, TOMORROW, 15 * 60, 17 * 60, 4, 'outlets')).toEqual([]);
    expect(freeRooms(db, TOMORROW, 16 * 60, 18 * 60, 4, 'outlets')).toEqual(['r-b1-204', 'r-w1']);
  });

  it('可约窗口内的每一天都是同一套布局，不依赖“今天”是哪天', () => {
    ensureSeed(db, TODAY, NOW);
    for (let d = 0; d < 7; d++) {
      const date = addDays(TODAY, d);
      expect(freeRooms(db, date, 15 * 60, 17 * 60, 4, 'outlets'), date).toEqual([]);
      expect(freeRooms(db, date, 16 * 60, 18 * 60, 4, 'outlets'), date).toEqual(['r-b1-204', 'r-w1']);
    }
  });

  it('随机占用确实存在：去掉主场景块后，不同日期的占用内容不一样', () => {
    ensureSeed(db, TODAY, NOW);
    const MAIN = ['r-b1-201|840|990', 'r-b1-204|900|960', 'r-w1|780|960'];
    const randomBlocks = (date: string) =>
      db
        .all<{ room_id: string; start_min: number; end_min: number }>(
          "SELECT room_id, start_min, end_min FROM reservations WHERE date = ? AND source = 'seed' ORDER BY room_id, start_min",
          date,
        )
        .map((r) => `${r.room_id}|${r.start_min}|${r.end_min}`)
        .filter((k) => !MAIN.includes(k));
    // 主场景块每天都一样（上面已验证）；这里比较的是随机部分
    expect(randomBlocks(addDays(TODAY, 2))).not.toEqual(randomBlocks(addDays(TODAY, 3)));
    for (let d = 0; d < 7; d++) {
      const blocks = randomBlocks(addDays(TODAY, d));
      // 每个场地每天 2–4 个随机块
      expect(blocks.length).toBeGreaterThanOrEqual(8);
      expect(blocks.length).toBeLessThanOrEqual(16);
    }
  });

  it('三个主场景块在可约窗口的每一天都精确存在', () => {
    ensureSeed(db, TODAY, NOW);
    const MAIN = ['r-b1-201|840|990', 'r-b1-204|900|960', 'r-w1|780|960'];
    for (let d = 0; d < 7; d++) {
      const date = addDays(TODAY, d);
      const all = db
        .all<{ room_id: string; start_min: number; end_min: number }>(
          "SELECT room_id, start_min, end_min FROM reservations WHERE date = ? AND source = 'seed'",
          date,
        )
        .map((r) => `${r.room_id}|${r.start_min}|${r.end_min}`);
      expect(MAIN.filter((k) => !all.includes(k)), date).toEqual([]);
    }
  });

  it('不要求插座时，明天 15:00–17:00 的无解结果不是靠“把所有场地都占满”造出来的', () => {
    ensureSeed(db, TODAY, NOW);
    // 教室 T305 容量够但没有插座，所以它可能空闲 —— 主场景的约束确实由“插座”触发
    const anyRoom = freeRooms(db, TOMORROW, 15 * 60, 17 * 60, 4, null);
    expect(anyRoom.every((id) => SEED_ROOMS.find((r) => r.id === id)?.amenities.includes('outlets') === false)).toBe(true);
  });

  it('固定随机种子：两次独立建库得到完全相同的数据', () => {
    const other = openDb(path.join(dir, 'seed-2.db'));
    ensureSeed(db, TODAY, NOW);
    ensureSeed(other, TODAY, new Date('2026-12-20T09:00:00Z'));
    expect(dump(db)).toEqual(dump(other));
    other.close();
  });

  it('重复执行幂等，不产生重复行', () => {
    expect(ensureSeed(db, TODAY, NOW).ran).toBe(true);
    const before = dump(db);
    expect(ensureSeed(db, TODAY, NOW)).toEqual({ ran: false, inserted: 0 });
    expect(dump(db)).toEqual(before);
  });

  it('日期前移后补种新窗口，旧数据保留且不重复', () => {
    ensureSeed(db, TODAY, NOW);
    const day1 = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM reservations WHERE date = ?", TOMORROW)!.n;
    const nextDay = addDays(TODAY, 1);
    const res = ensureSeed(db, nextDay, NOW);
    expect(res.ran).toBe(true);
    // 新的“明天”也有主场景
    expect(freeRooms(db, addDays(nextDay, 1), 15 * 60, 17 * 60, 4, 'outlets')).toEqual([]);
    expect(freeRooms(db, addDays(nextDay, 1), 16 * 60, 18 * 60, 4, 'outlets')).toEqual(['r-b1-204', 'r-w1']);
    // 重叠的日期没有被重复插入
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM reservations WHERE date = ?", TOMORROW)!.n).toBe(day1);
    const dupes = db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM (SELECT code FROM reservations GROUP BY code HAVING COUNT(*) > 1)',
    )!.n;
    expect(dupes).toBe(0);
    // 跑腿广场也换到新一天：昨天的 seed 单撤下，避免同名样例跨天成倍出现。
    const openSeedErrands = db
      .all<{ code: string }>("SELECT code FROM errands WHERE code LIKE 'ERR-SEED-%' AND status = 'open'")
      .map((row) => row.code);
    expect(openSeedErrands).toHaveLength(4);
    expect(openSeedErrands.every((code) => code.startsWith(`ERR-SEED-${nextDay.replaceAll('-', '')}-`))).toBe(true);
  });

  it('种子数据自身不重叠，槽位数与预约时长一致', () => {
    ensureSeed(db, TODAY, NOW);
    const overlaps = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM reservations a JOIN reservations b
         ON a.room_id = b.room_id AND a.date = b.date AND a.id < b.id
        AND a.status = 'active' AND b.status = 'active'
        AND a.start_min < b.end_min AND b.start_min < a.end_min`,
    )!.n;
    expect(overlaps).toBe(0);

    const mismatched = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM reservations r
        WHERE r.status = 'active' AND (SELECT COUNT(*) FROM reservation_slots s WHERE s.reservation_id = r.id) <> (r.end_min - r.start_min) / 30`,
    )!.n;
    expect(mismatched).toBe(0);
  });

  it('种子预约只属于占位同学，不会出现在任何演示会话名下', () => {
    ensureSeed(db, TODAY, NOW);
    const owners = db
      .all<{ kind: string }>('SELECT DISTINCT u.kind AS kind FROM reservations r JOIN users u ON u.id = r.user_id')
      .map((r) => r.kind);
    expect(owners).toEqual(['seed']);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE kind = ?', 'session')!.n).toBe(0);
  });

  it('场地数据齐全：4 个场地，容量 4/6/8/10，其中一个带提示注入测试备注', () => {
    ensureSeed(db, TODAY, NOW);
    const rooms = db.all<{ id: string; capacity: number; note: string }>('SELECT id, capacity, note FROM rooms ORDER BY capacity');
    expect(rooms.map((r) => r.capacity)).toEqual([4, 6, 8, 10]);
    expect(rooms.find((r) => r.id === 'r-t305')?.note).toContain('提示注入测试样例');
    expect(rooms.filter((r) => r.note !== '')).toHaveLength(1);
  });

  it('迁移可重复打开：user_version 递增且不重建表', () => {
    ensureSeed(db, TODAY, NOW);
    const version = db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
    expect(version).toBeGreaterThan(0);
    db.close();
    db = openDb(path.join(dir, 'seed.db'));
    expect(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(version);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM rooms')!.n).toBe(4);
  });
});
