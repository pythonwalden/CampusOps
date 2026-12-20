import type { Db } from '../db';
import { dateInRange, fmtHHMM, isValidDate, parseHHMM, todayStr, withinOpenHours } from '../clock';
import type { ToolParams } from '../../shared/schemas';
import { DomainError } from './common';

export interface RoomPublic { id: string; name: string; kind: string; capacity: number; amenities: string[]; location: string; note: string }
export interface RoomContext { db: Db; now?: Date }
interface RoomRow extends Record<string, unknown> { id: string; name: string; kind: string; capacity: number; amenities: string; location: string; note: string; open_min: number; close_min: number }
function roomView(r: RoomRow): RoomPublic { return { id: r.id, name: r.name, kind: r.kind, capacity: r.capacity, amenities: JSON.parse(r.amenities) as string[], location: r.location, note: r.note }; }
function interval(startText: string, endText: string, room?: RoomRow): [number, number] {
  const start = parseHHMM(startText), end = parseHHMM(endText);
  if (start === null || end === null || start % 30 || end % 30 || (room && !withinOpenHours(start, end, room.open_min, room.close_min))) throw new DomainError('invalid_time', '日期或预约时间无效');
  return [start, end];
}
export function listRooms(ctx: RoomContext, input: ToolParams['list_rooms']) {
  const today = todayStr(ctx.now); if (!isValidDate(input.date)||!dateInRange(input.date, today)) throw new DomainError('invalid_date', '日期必须在今天起 7 天内');
  const [start, end] = interval(input.start, input.end);
  if (end - start > 240) throw new DomainError('invalid_time', '单次预约不能超过 4 小时');
  const rows = ctx.db.all<RoomRow>('SELECT * FROM rooms WHERE capacity >= ? ORDER BY id', input.min_capacity);
  const suitable = rows.filter(r => (!input.amenities || input.amenities.every(a => (JSON.parse(r.amenities) as string[]).includes(a))) && withinOpenHours(start, end, r.open_min, r.close_min));
  const busy = new Set(ctx.db.all<{ room_id: string }>("SELECT DISTINCT room_id FROM reservations WHERE date = ? AND status = 'active' AND start_min < ? AND end_min > ?", input.date, end, start).map(r => r.room_id));
  return { rooms: suitable.filter(r => !busy.has(r.id)).map(roomView), blocked: suitable.filter(r => busy.has(r.id)).map(roomView) };
}
export function getRoom(ctx: RoomContext, input: ToolParams['get_room']) {
  const today = todayStr(ctx.now); if (!isValidDate(input.date)||!dateInRange(input.date, today)) throw new DomainError('invalid_date', '日期必须在今天起 7 天内');
  const r = ctx.db.get<RoomRow>('SELECT * FROM rooms WHERE id = ?', input.room_id);
  if (!r) throw new DomainError('not_found', '场地不存在', 404);
  const busy = ctx.db.all<{ start_min: number; end_min: number }>("SELECT start_min, end_min FROM reservations WHERE room_id = ? AND date = ? AND status = 'active' ORDER BY start_min", r.id, input.date);
  const available_slots: Array<{ start: string; end: string }> = [];
  let cursor = r.open_min;
  for (const b of busy) { if (b.start_min > cursor) available_slots.push({ start: fmtHHMM(cursor), end: fmtHHMM(b.start_min) }); cursor = Math.max(cursor, b.end_min); }
  if (cursor < r.close_min) available_slots.push({ start: fmtHHMM(cursor), end: fmtHHMM(r.close_min) });
  return { ...roomView(r), open: fmtHHMM(r.open_min), close: fmtHHMM(r.close_min), date: input.date, available_slots };
}
export function validateRoomInterval(date: string, start: string, end: string, room: RoomRow, now: Date): [number, number] {
  if (!isValidDate(date)||!dateInRange(date, todayStr(now))) throw new DomainError('invalid_date', '日期必须在今天起 7 天内');
  return interval(start, end, room);
}
export type { RoomRow };
