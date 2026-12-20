import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { listRooms, getRoom } from '../../server/domain/rooms';
import { reserveRoom, cancelReservation, listReservations } from '../../server/domain/reservations';
import { createErrand, cancelErrand, listErrands } from '../../server/domain/errands';
import { tempDir, removeDir } from '../helpers';

let db: Db, dir: string;
const now = new Date('2026-12-20T04:00:00Z');
const ctx = (userId = 'alice') => ({ db, userId, now });
const booking = { room_id: 'r-b1-204', date: '2026-12-21', start: '16:00', end: '18:00', party_size: 4, purpose: '讨论' };
const delivery = { pickup: '图书馆', dropoff: 'A03', item: '材料', reward_yuan: 6.5, deadline: '2026-12-21T17:30' };
beforeEach(() => {
  dir = tempDir(); db = openDb(path.join(dir, 'test.db')); ensureSeed(db, '2026-12-20', now);
  for (const id of ['alice', 'bob']) db.run('INSERT INTO users (id,display_name,created_at) VALUES (?,?,?)', id, id, now.toISOString());
});
afterEach(() => { db.close(); removeDir(dir); });

it('queries the entire continuous interval and reveals only public room/busy data', () => {
  const base = { date: booking.date, start: '15:00', end: '17:00', min_capacity: 4, amenities: ['outlets' as const] };
  const full = listRooms(ctx(), base);
  expect(full.rooms).toEqual([]); expect(full.blocked).toHaveLength(3);
  expect(JSON.stringify(full)).not.toMatch(/user_id|purpose|u-seed/);
  expect(listRooms(ctx(), { ...base, start: '16:00', end: '18:00' }).rooms.map(r => r.id)).toEqual(['r-b1-204', 'r-w1']);
  const room = getRoom(ctx(), { room_id: booking.room_id, date: booking.date });
  expect(room.available_slots.some(s => s.start <= '16:00' && s.end >= '18:00')).toBe(true);
});
it('reserves slots atomically, rejects overlap and allows an adjacent reservation', () => {
  const a = reserveRoom(ctx(), booking);
  expect(a.reservation_id).toMatch(/^RSV-20261220-\d{4,}$/);
  expect(() => reserveRoom(ctx('bob'), { ...booking, start: '17:30', end: '18:30' })).toThrow(/占用/);
  expect(listReservations(ctx('bob'))).toEqual([]);
  reserveRoom(ctx('bob'), { ...booking, start: '18:00', end: '18:30' });
  expect(listReservations(ctx('bob'))).toHaveLength(1);
});
it.each([
  { party_size: 7 }, { date: '2026-12-27' }, { date: '2026-02-30' },
  { start: '07:30' }, { end: '22:30' }, { start: '16:15' }, { end: '16:00' },
  { date: '2026-12-20', start: '10:00', end: '11:00' }, { purpose: '' }, { room_id: 'missing' },
])('rejects invalid bookings: %j', override => {
  expect(() => reserveRoom(ctx(), { ...booking, ...override })).toThrow();
  expect(listReservations(ctx())).toEqual([]);
});
it('cancellation is idempotent, releases slots and isolates owners', () => {
  const a = reserveRoom(ctx(), booking);
  expect(() => cancelReservation(ctx('bob'), { reservation_id: a.reservation_id })).toThrow(/不存在/);
  const b = cancelReservation(ctx(), { reservation_id: a.reservation_id });
  expect(cancelReservation(ctx(), { reservation_id: a.reservation_id })).toEqual(b);
  expect(b.status).toBe('cancelled');
  expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM reservation_slots WHERE reservation_id = (SELECT id FROM reservations WHERE code = ?)', a.reservation_id)?.n).toBe(0);
  expect(reserveRoom(ctx('bob'), booking).status).toBe('active');
});
it('the database primary key rejects overlapping slot inserts independently of domain checks', () => {
  reserveRoom(ctx(), booking);
  const row = db.get<{ id: number }>('SELECT id FROM reservations WHERE user_id = ?', 'alice')!;
  expect(() => db.run('INSERT INTO reservation_slots VALUES (?,?,?,?)', booking.room_id, booking.date, 960, row.id)).toThrow(/UNIQUE/);
});
it('errands validate deadlines and money, persist cents, and isolate/idempotently cancel', () => {
  for (const override of [{ deadline: '2026-02-30T17:30' }, { deadline: '2026-12-20T11:00' }, { deadline: '2026-12-27T17:30' }, { reward_yuan: 6.333 }, { deadline: '' }]) {
    expect(() => createErrand(ctx(), { ...delivery, ...override })).toThrow();
  }
  const a = createErrand(ctx(), delivery);
  expect(db.get('SELECT reward_cents FROM errands WHERE code = ?', a.errand_id)).toEqual({ reward_cents: 650 });
  expect(listErrands(ctx('bob'))).toEqual([]);
  expect(() => cancelErrand(ctx('bob'), { errand_id: a.errand_id })).toThrow(/不存在/);
  const b = cancelErrand(ctx(), { errand_id: a.errand_id });
  expect(cancelErrand(ctx(), { errand_id: a.errand_id })).toEqual(b);
});
it('participates in an outer transaction without committing partial work', () => {
  expect(() => db.tx(() => { reserveRoom(ctx(), booking); createErrand(ctx(), delivery); throw new Error('abort'); })).toThrow('abort');
  expect(listReservations(ctx())).toEqual([]); expect(listErrands(ctx())).toEqual([]);
});
