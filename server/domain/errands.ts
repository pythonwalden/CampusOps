import type { Db } from '../db';
import type { ToolParams } from '../../shared/schemas';
import type { DomainContext } from './reservations';
import { dateInRange, fmtLocalDateTime, nowMinutes, parseLocalDateTime, todayStr } from '../clock';
import { DomainError, inTransaction, nextCode, parseId } from './common';

export type ErrandStatus = 'open' | 'accepted' | 'cancelled';
export interface ErrandRecord { errand_id: string; pickup: string; dropoff: string; item: string; reward_yuan: number; deadline: string; note: string; status: ErrandStatus; created_at: string; cancelled_at: string|null; run_seq: number|null; owner_id: string; owner_name: string; accepted_by: string|null; accepted_by_name: string|null; accepted_at: string|null; contact_phone: string | null; pickup_code: string | null; item_category: string; item_size: string; handoff: string; fragile: boolean }

const SELECT = `SELECT e.*, owner.display_name AS owner_name, accepter.display_name AS accepted_by_name
  FROM errands e
  JOIN users owner ON owner.id = e.user_id
  LEFT JOIN users accepter ON accepter.id = e.accepted_by`;

function view(r: Record<string, unknown>, viewerId?: string): ErrandRecord {
  const privileged = Boolean(viewerId && (r.user_id === viewerId || r.accepted_by === viewerId));
  return {
    errand_id: String(r.code),
    pickup: String(r.pickup),
    dropoff: String(r.dropoff),
    item: String(r.item),
    reward_yuan: Number(r.reward_cents) / 100,
    deadline: String(r.deadline),
    note: String(r.note),
    status: r.status as ErrandStatus,
    created_at: String(r.created_at),
    cancelled_at: r.cancelled_at as string|null,
    run_seq: r.run_seq as number|null,
    owner_id: String(r.user_id),
    owner_name: String(r.owner_name),
    accepted_by: (r.accepted_by as string|null) ?? null,
    accepted_by_name: (r.accepted_by_name as string|null) ?? null,
    accepted_at: (r.accepted_at as string|null) ?? null,
    // 联系方式、取件码不能上公共广场：只有发布者和接了单的同学能拿到。
    contact_phone: privileged && r.contact_phone ? String(r.contact_phone) : null,
    pickup_code: privileged && r.pickup_code ? String(r.pickup_code) : null,
    item_category: String(r.item_category ?? '其他'),
    item_size: String(r.item_size ?? '普通'),
    handoff: String(r.handoff ?? '当面交付'),
    fragile: Boolean(r.fragile),
  };
}
function selectByCode(db: Db, code: string) { return db.get(`${SELECT} WHERE e.code=?`, code); }
function selectRelated(db: Db, userId: string, code: string) { return db.get(`${SELECT} WHERE e.code=? AND (e.user_id=? OR e.accepted_by=?)`, code, userId, userId); }

export function validateErrand(ctx: DomainContext, input: ToolParams['create_errand']): void {
  if (![input.pickup,input.dropoff,input.item].every(s => s.trim())) throw new DomainError('invalid_input','取送地点和物品均必填');
  if (input.reward_yuan < 0.5 || input.reward_yuan > 200 || Math.abs(Math.round(input.reward_yuan * 100) - input.reward_yuan * 100) > 1e-6) throw new DomainError('invalid_reward','跑腿费须为 0.5 至 200 元，最多两位小数');
  const parsed = parseLocalDateTime(input.deadline); if (!parsed) throw new DomainError('invalid_deadline','截止时间格式无效');
  const now = ctx.now ?? new Date();
  if (!Number.isFinite(parsed.epochMs) || parsed.epochMs <= now.getTime()) throw new DomainError('invalid_deadline','截止时间必须在未来');
  if (!dateInRange(parsed.date,todayStr(now))) throw new DomainError('invalid_deadline','截止时间必须在今天起 7 天内');
}

export function createErrand(ctx: DomainContext, input: ToolParams['create_errand']): ErrandRecord {
  validateErrand(ctx,input); const now=ctx.now ?? new Date();
  return inTransaction(ctx.db, () => { const code=nextCode(ctx.db,'ERR',todayStr(now));
    ctx.db.run("INSERT INTO errands (code,user_id,pickup,dropoff,item,reward_cents,deadline,note,contact_phone,pickup_code,item_category,item_size,handoff,fragile,status,run_seq,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'open',?,?)",code,ctx.userId,input.pickup,input.dropoff,input.item,Math.round(input.reward_yuan*100),input.deadline,input.note ?? '',input.contact_phone ?? '',input.pickup_code ?? '',input.item_category ?? '其他',input.item_size ?? '普通',input.handoff ?? '当面交付',input.fragile ? 1 : 0,ctx.runSeq ?? null,now.toISOString());
    return view(selectByCode(ctx.db,code)!,ctx.userId); });
}
export function cancelErrand(ctx: DomainContext, input: ToolParams['cancel_errand']): ErrandRecord {
  const code=parseId(input.errand_id,'ERR'); return inTransaction(ctx.db, () => { const row=selectRelated(ctx.db,ctx.userId,code); if(!row) throw new DomainError('not_found','跑腿不存在',404);
    const at=(ctx.now ?? new Date()).toISOString();
    if(row.user_id===ctx.userId) {
      if(row.status!=='cancelled') ctx.db.run("UPDATE errands SET status='cancelled',cancelled_at=? WHERE id=?",at,row.id as number);
    } else if(row.status==='accepted' && row.accepted_by===ctx.userId) {
      // 接单人取消自己的接单：放回广场，不删除发布者的记录。
      ctx.db.run("UPDATE errands SET status='open',accepted_by=NULL,accepted_at=NULL WHERE id=?",row.id as number);
    } else if(row.status!=='cancelled') {
      throw new DomainError('invalid_state','当前状态不能取消',409);
    }
    return view(selectByCode(ctx.db,code)!,ctx.userId); });
}
export function listErrands(ctx: DomainContext): ErrandRecord[] { return ctx.db.all(`${SELECT} WHERE e.user_id=? OR e.accepted_by=? ORDER BY e.id DESC`,ctx.userId,ctx.userId).map(r => view(r,ctx.userId)); }
export function listErrandBoard(ctx: DomainContext): ErrandRecord[] {
  const now = ctx.now ?? new Date();
  const cutoff = fmtLocalDateTime(todayStr(now), nowMinutes(now));
  return ctx.db.all(`${SELECT} WHERE e.status IN ('open','accepted') AND e.deadline > ?
    ORDER BY CASE e.status WHEN 'open' THEN 0 ELSE 1 END, e.deadline ASC, e.id DESC`, cutoff).map(r => view(r,ctx.userId));
}
export function acceptErrand(ctx: DomainContext, code: string): ErrandRecord {
  parseId(code, 'ERR');
  return inTransaction(ctx.db, () => {
    const row = selectByCode(ctx.db, code);
    if (!row) throw new DomainError('not_found', '跑腿不存在', 404);
    if (row.user_id === ctx.userId) throw new DomainError('cannot_accept_own', '不能接自己发布的跑腿', 409);
    if (row.status === 'cancelled') throw new DomainError('errand_closed', '这单已取消', 409);
    if (row.status === 'accepted') throw new DomainError('already_accepted', '这单已被其他同学接单', 409);
    if (row.status !== 'open') throw new DomainError('errand_closed', '这单已不能接', 409);
    const now = ctx.now ?? new Date(), parsed = parseLocalDateTime(String(row.deadline));
    if (!parsed || parsed.epochMs <= now.getTime()) throw new DomainError('errand_expired', '这单已经过了截止时间', 409);
    const changed = ctx.db.run("UPDATE errands SET status='accepted',accepted_by=?,accepted_at=? WHERE id=? AND status='open'", ctx.userId, now.toISOString(), row.id as number);
    if (changed.changes !== 1) throw new DomainError('already_accepted', '这单已被其他同学接单', 409);
    return view(selectByCode(ctx.db, code)!, ctx.userId);
  });
}
export function releaseErrand(ctx: DomainContext, code: string): ErrandRecord {
  parseId(code, 'ERR');
  return inTransaction(ctx.db, () => {
    const row = selectByCode(ctx.db, code);
    if (!row) throw new DomainError('not_found', '跑腿不存在', 404);
    if (row.accepted_by !== ctx.userId) throw new DomainError('not_acceptor', '只有接单人才能取消接单', 409);
    ctx.db.run("UPDATE errands SET status='open',accepted_by=NULL,accepted_at=NULL WHERE id=?", row.id as number);
    return view(selectByCode(ctx.db, code)!, ctx.userId);
  });
}
export function validateCancelErrand(ctx: DomainContext,input: ToolParams['cancel_errand']): void { if(!selectRelated(ctx.db,ctx.userId,parseId(input.errand_id,'ERR'))) throw new DomainError('not_found','跑腿不存在',404); }
