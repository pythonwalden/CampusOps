import type { Db } from '../db';
import { sha256 } from '../util/crypto';
import type { ToolName } from '../../shared/schemas';
import type { ConfirmFailed, ConfirmSucceeded, Receipt } from '../../shared/api';
import { DomainError } from '../domain/common';
import type { DomainContext } from '../domain/reservations';
import { cancelReservation, reserveRoom } from '../domain/reservations';
import { cancelErrand, createErrand } from '../domain/errands';

interface GuardRun extends Record<string,unknown> { seq:number; id:string; user_id:string; status:string; created_at:string }
interface Batch extends Record<string,unknown> { id:number; run_seq:number; token_hash:string; status:string; result:string|null }
interface Action extends Record<string,unknown> { id:number; position:number; action_type:ToolName; params:string; status:string }
export class GuardError extends Error { constructor(public readonly code:string,message:string,public readonly status:number){super(message);this.name='GuardError';} }
type Failed = { ok:false; status:409; body:ConfirmFailed };
export type ConfirmResult = ConfirmSucceeded | Failed;
function append(db:Db,seq:number,type:string,status:string,summary:string,data:unknown,at:string) {
  const n=db.get<{n:number}>('SELECT COALESCE(MAX(seq),0)+1 n FROM run_steps WHERE run_seq=?',seq)!.n;
  db.run('INSERT INTO run_steps(run_seq,seq,type,status,summary,data,created_at) VALUES(?,?,?,?,?,?,?)',seq,n,type,status,summary,JSON.stringify(data),at);
}
function failBody(error:{code:string;message:string},action:Action,actions:Action[]):Failed {
  const body:ConfirmFailed={error:{code:'confirm_failed',message:'确认时校验失败，整单未写入',details:{rolled_back:true,failed_action:{position:action.position,action_type:action.action_type,error},actions:actions.map(a=>({position:a.position,action_type:a.action_type,status:a.position===action.position?'failed':'abandoned'}))}}};
  return {ok:false,status:409,body};
}
function receipt(db:Db,seq:number,reservations:unknown[],errands:unknown[],now:Date):Receipt {
  const runSeq=db.get<{n:number}>('SELECT seq n FROM runs WHERE seq=?',seq)!.n;
  return {committed_at:now.toISOString(),run_seq:runSeq,reservations:reservations as Receipt['reservations'],errands:errands as Receipt['errands'],text:`已提交 ${reservations.length} 项预约和 ${errands.length} 项跑腿。`};
}
export function confirmRun(db:Db,userId:string,runId:string,token:string,now=new Date()):ConfirmResult {
  const run=db.get<GuardRun>('SELECT * FROM runs WHERE id=? AND user_id=?',runId,userId);
  if(!run) throw new GuardError('not_found','运行记录不存在',404);
  const hash=sha256(token);
  const batch=db.get<Batch>('SELECT * FROM run_batches WHERE run_seq=? AND token_hash=?',run.seq,hash);
  if(!batch) throw new GuardError('invalid_confirmation','确认凭证无效',403);
  if(batch.status==='consumed' && batch.result) { const first=JSON.parse(batch.result) as ConfirmSucceeded; return {...first,replayed:true}; }
  if(batch.status==='failed' && batch.result) return JSON.parse(batch.result) as Failed;
  if(batch.status!=='active' || run.status!=='AWAITING_CONFIRMATION') throw new GuardError('invalid_state','该方案已不能确认',409);
  const actions=db.all<Action>('SELECT * FROM pending_actions WHERE batch_id=? ORDER BY position',batch.id);
  if(!actions.length) throw new GuardError('invalid_state','待确认方案为空',409);
  const ctx:DomainContext={db,userId,now,runSeq:run.seq}; const committed: {reservations:unknown[];errands:unknown[]}={reservations:[],errands:[]};
  try {
    const success=db.tx(() => {
      for(const action of actions) {
        const params=JSON.parse(action.params) as never;
        try {
          switch(action.action_type) {
            case 'reserve_room': committed.reservations.push(reserveRoom(ctx,params)); break;
            case 'cancel_reservation': committed.reservations.push(cancelReservation(ctx,params)); break;
            case 'create_errand': committed.errands.push(createErrand(ctx,params)); break;
            case 'cancel_errand': committed.errands.push(cancelErrand(ctx,params)); break;
            default: throw new DomainError('invalid_action','待确认操作类型无效',400);
          }
        } catch(e) {
          const code=e instanceof DomainError?e.code:'commit_failed',message=e instanceof Error?e.message:'写入失败';
          throw Object.assign(new Error(message),{action,code});
        }
      }
      const r=receipt(db,run.seq,committed.reservations,committed.errands,now);
      db.run("UPDATE pending_actions SET status='executed',settled_at=? WHERE batch_id=?",now.toISOString(),batch.id);
      db.run("UPDATE run_batches SET status='consumed',result=?,http_status=200,settled_at=? WHERE id=?",JSON.stringify({status:'succeeded',run_id:runId,receipt:r,replayed:false}),now.toISOString(),batch.id);
      db.run("UPDATE runs SET status='SUCCEEDED',receipt=?,updated_at=?,finished_at=? WHERE seq=?",JSON.stringify(r),now.toISOString(),now.toISOString(),run.seq);
      append(db,run.seq,'confirmation','ok','用户确认了待执行方案',{batch_id:batch.id},now.toISOString());
      append(db,run.seq,'commit','ok','整批操作已提交',{reservations:r.reservations.map(x=>x.reservation_id),errands:r.errands.map(x=>x.errand_id)},now.toISOString());
      return {status:'succeeded' as const,run_id:runId,receipt:r,replayed:false};
    });
    return success;
  } catch(e) {
    const action=(e as {action?:Action}).action;
    if(!action) throw e;
    const error={code:String((e as {code?:string}).code ?? 'commit_failed'),message:e instanceof Error?e.message:'确认校验失败'};
    const failed=failBody(error,action,actions);
    db.tx(()=>{
      db.run("UPDATE pending_actions SET status=CASE WHEN position=? THEN 'failed' ELSE 'abandoned' END,error=CASE WHEN position=? THEN ? ELSE NULL END,settled_at=? WHERE batch_id=?",action.position,action.position,JSON.stringify(error),now.toISOString(),batch.id);
      db.run("UPDATE run_batches SET status='failed',result=?,http_status=409,settled_at=? WHERE id=?",JSON.stringify(failed),now.toISOString(),batch.id);
      db.run("UPDATE runs SET status='BLOCKED',error=?,updated_at=?,finished_at=? WHERE seq=?",JSON.stringify(failed.body.error),now.toISOString(),now.toISOString(),run.seq);
      append(db,run.seq,'confirmation','error','确认失败，整批事务已回滚',{failed_action:action.position,error,rolled_back:true},now.toISOString());
    });
    return failed;
  }
}
export function cancelPending(db:Db,userId:string,runId:string,now=new Date()):void {
  const run=db.get<GuardRun>('SELECT * FROM runs WHERE id=? AND user_id=?',runId,userId); if(!run) throw new GuardError('not_found','运行记录不存在',404);
  if(run.status!=='AWAITING_CONFIRMATION') throw new GuardError('invalid_state','当前没有待确认方案',409);
  db.tx(()=>{ const batch=db.get<Batch>("SELECT * FROM run_batches WHERE run_seq=? AND status='active' ORDER BY batch_no DESC LIMIT 1",run.seq); if(!batch) throw new GuardError('invalid_state','当前没有待确认方案',409);
    db.run("UPDATE pending_actions SET status='cancelled',settled_at=? WHERE batch_id=?",now.toISOString(),batch.id);
    db.run("UPDATE run_batches SET status='cancelled',settled_at=? WHERE id=?",now.toISOString(),batch.id);
    db.run("UPDATE runs SET status='CANCELLED',updated_at=?,finished_at=? WHERE seq=?",now.toISOString(),now.toISOString(),run.seq);
    append(db,run.seq,'confirmation','info','用户取消了待确认方案',{batch_id:batch.id},now.toISOString()); });
}
