import type { Db } from '../db';
import type { ToolParams } from '../../shared/schemas';
import type { DomainContext } from './reservations';
import { dateInRange, parseLocalDateTime, todayStr } from '../clock';
import { DomainError, inTransaction, nextCode, parseId } from './common';

export interface ErrandRecord { errand_id: string; pickup: string; dropoff: string; item: string; reward_yuan: number; deadline: string; note: string; status: 'open'|'cancelled'; created_at: string; cancelled_at: string|null; run_seq: number|null }
function view(r: Record<string, unknown>): ErrandRecord { return { errand_id: String(r.code), pickup: String(r.pickup), dropoff: String(r.dropoff), item: String(r.item), reward_yuan: Number(r.reward_cents)/100, deadline: String(r.deadline), note: String(r.note), status: r.status as 'open'|'cancelled', created_at: String(r.created_at), cancelled_at: r.cancelled_at as string|null, run_seq: r.run_seq as number|null }; }
function select(db: Db, userId: string, code: string) { return db.get('SELECT * FROM errands WHERE user_id=? AND code=?',userId,code); }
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
    ctx.db.run("INSERT INTO errands (code,user_id,pickup,dropoff,item,reward_cents,deadline,note,status,run_seq,created_at) VALUES (?,?,?,?,?,?,?,?, 'open',?,?)",code,ctx.userId,input.pickup,input.dropoff,input.item,Math.round(input.reward_yuan*100),input.deadline,input.note ?? '',ctx.runSeq ?? null,now.toISOString());
    return view(select(ctx.db,ctx.userId,code)!); });
}
export function cancelErrand(ctx: DomainContext, input: ToolParams['cancel_errand']): ErrandRecord {
  const code=parseId(input.errand_id,'ERR'); return inTransaction(ctx.db, () => { const row=select(ctx.db,ctx.userId,code); if(!row) throw new DomainError('not_found','跑腿不存在',404);
    if(row.status==='open') ctx.db.run("UPDATE errands SET status='cancelled',cancelled_at=? WHERE id=?",(ctx.now ?? new Date()).toISOString(),row.id as number);
    return view(select(ctx.db,ctx.userId,code)!); });
}
export function listErrands(ctx: DomainContext): ErrandRecord[] { return ctx.db.all('SELECT * FROM errands WHERE user_id=? ORDER BY id DESC',ctx.userId).map(view); }
export function validateCancelErrand(ctx: DomainContext,input: ToolParams['cancel_errand']): void { if(!select(ctx.db,ctx.userId,parseId(input.errand_id,'ERR'))) throw new DomainError('not_found','跑腿不存在',404); }
