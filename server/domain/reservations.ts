import type { Db } from '../db';
import type { ToolParams } from '../../shared/schemas';
import { fmtHHMM, todayStr } from '../clock';
import { DomainError, inTransaction, nextCode, parseId } from './common';
import { validateRoomInterval, type RoomRow } from './rooms';

export interface DomainContext { db: Db; userId: string; now?: Date; runSeq?: number }
export interface ReservationRecord { reservation_id: string; room_id: string; room_name: string; location: string; date: string; start: string; end: string; party_size: number; purpose: string; contact_phone: string; note: string; status: 'active'|'cancelled'; created_at: string; cancelled_at: string|null; run_seq: number|null }
function view(r: Record<string, unknown>): ReservationRecord { return { reservation_id: String(r.code), room_id: String(r.room_id), room_name: String(r.room_name), location: String(r.location), date: String(r.date), start: fmtHHMM(Number(r.start_min)), end: fmtHHMM(Number(r.end_min)), party_size: Number(r.party_size), purpose: String(r.purpose), contact_phone: String(r.contact_phone ?? ''), note: String(r.note ?? ''), status: r.status as 'active'|'cancelled', created_at: String(r.created_at), cancelled_at: r.cancelled_at as string|null, run_seq: r.run_seq as number|null }; }
function select(db: Db, userId: string, code: string) { return db.get('SELECT x.*, r.name AS room_name, r.location FROM reservations x JOIN rooms r ON r.id=x.room_id WHERE x.user_id=? AND x.code=?', userId, code); }
export function reserveRoom(ctx: DomainContext, input: ToolParams['reserve_room']): ReservationRecord {
  const now = ctx.now ?? new Date();
  return inTransaction(ctx.db, () => {
    if (!input.purpose.trim()) throw new DomainError('invalid_input', '用途必填');
    const room = ctx.db.get<RoomRow>('SELECT * FROM rooms WHERE id=?', input.room_id);
    if (!room) throw new DomainError('not_found', '场地不存在', 404);
    if (input.party_size > room.capacity) throw new DomainError('capacity_exceeded', '人数超过场地容量', 409);
    const [start, end] = validateRoomInterval(input.date, input.start, input.end, room, now);
    if (end - start > 240) throw new DomainError('invalid_time', '单次预约不能超过 4 小时');
    if (input.date === todayStr(now) && start <= Math.floor((now.getTime() + 8 * 3600000) / 60000) % 1440) throw new DomainError('invalid_time', '不能预约已经开始的时段');
    if (ctx.db.get("SELECT 1 FROM reservations WHERE room_id=? AND date=? AND status='active' AND start_min < ? AND end_min > ?", input.room_id, input.date, end, start)) throw new DomainError('slot_conflict', '该时段已被占用', 409);
    const at = now.toISOString(), code = nextCode(ctx.db, 'RSV', todayStr(now));
    const id = ctx.db.run("INSERT INTO reservations (code,user_id,room_id,date,start_min,end_min,party_size,purpose,contact_phone,note,status,source,run_seq,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,'active','agent',?,?)", code, ctx.userId, input.room_id, input.date, start, end, input.party_size, input.purpose, input.contact_phone ?? '', input.note ?? '', ctx.runSeq ?? null, at).lastInsertRowid;
    for (let m = start; m < end; m += 30) ctx.db.run('INSERT INTO reservation_slots (room_id,date,start_min,reservation_id) VALUES (?,?,?,?)', input.room_id, input.date, m, id);
    return view(select(ctx.db, ctx.userId, code)!);
  });
}
export function cancelReservation(ctx: DomainContext, input: ToolParams['cancel_reservation']): ReservationRecord {
  const code = parseId(input.reservation_id, 'RSV');
  return inTransaction(ctx.db, () => { const row = select(ctx.db, ctx.userId, code); if (!row) throw new DomainError('not_found', '预约不存在', 404);
    if (row.status === 'active') { const at = (ctx.now ?? new Date()).toISOString(); ctx.db.run("UPDATE reservations SET status='cancelled',cancelled_at=? WHERE id=?", at, row.id as number); ctx.db.run('DELETE FROM reservation_slots WHERE reservation_id=?', row.id as number); }
    return view(select(ctx.db, ctx.userId, code)!); });
}
export function listReservations(ctx: DomainContext): ReservationRecord[] { return ctx.db.all("SELECT x.*,r.name AS room_name,r.location FROM reservations x JOIN rooms r ON r.id=x.room_id WHERE x.user_id=? AND x.source='agent' ORDER BY x.id DESC", ctx.userId).map(view); }
export function validateReservation(ctx: DomainContext, input: ToolParams['reserve_room']): void {
  if (!input.purpose.trim()) throw new DomainError('invalid_input','用途必填');
  const room = ctx.db.get<RoomRow>('SELECT * FROM rooms WHERE id=?', input.room_id); if (!room) throw new DomainError('not_found','场地不存在',404);
  if (input.party_size > room.capacity) throw new DomainError('capacity_exceeded','人数超过场地容量',409);
  const [start,end] = validateRoomInterval(input.date,input.start,input.end,room,ctx.now ?? new Date());
  if (end-start>240) throw new DomainError('invalid_time','单次预约不能超过 4 小时');
  if (ctx.db.get("SELECT 1 FROM reservations WHERE room_id=? AND date=? AND status='active' AND start_min < ? AND end_min > ?",input.room_id,input.date,end,start)) throw new DomainError('slot_conflict','该时段已被占用',409);
}
export function validateCancelReservation(ctx: DomainContext, input: ToolParams['cancel_reservation']): void {
  const row = select(ctx.db,ctx.userId,parseId(input.reservation_id,'RSV')); if (!row) throw new DomainError('not_found','预约不存在',404);
}
