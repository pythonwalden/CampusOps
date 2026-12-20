import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { assistant, ScriptedMockProvider } from '../../server/llm/mock';
import { createRun } from '../../server/agent/runtime';
import { confirmRun, cancelPending, GuardError } from '../../server/guard/confirm';
import { tempDir, removeDir } from '../helpers';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';

let db:Db,dir:string; const now=new Date('2026-12-20T04:00:00Z'); const user='u-guard';
beforeEach(()=>{dir=tempDir();db=openDb(path.join(dir,'guard.db'));ensureSeed(db,'2026-12-20',now);db.run("INSERT INTO users(id,display_name,created_at) VALUES(?,?,?)",user,'Guard',now.toISOString());});
afterEach(()=>{db.close();removeDir(dir);});
const call=(name:string,args:unknown,id='c1')=>({id,type:'function' as const,function:{name,arguments:JSON.stringify(args)}});
const reserve={room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'18:00',party_size:4,purpose:'讨论'};
const errand={pickup:'图书馆',dropoff:'A03',item:'材料',reward_yuan:6,deadline:'2026-12-21T17:30'};
async function stage(actions:Array<{name:string;args:unknown}>,owner=user){
  const p=new ScriptedMockProvider([assistant(null,actions.map((a,i)=>call(a.name,a.args,`c${i}`))),assistant('方案已登记，请确认。')]);
  return createRun({db,provider:p,userId:owner,now:()=>now},'请处理事务');
}
it('confirms atomically and duplicate token returns the same receipt without duplicate writes',async()=>{
  const run=await stage([{name:'reserve_room',args:reserve},{name:'create_errand',args:errand}]);
  const first=confirmRun(db,user,run.runId,run.confirmationToken!,now); expect(first.status).toBe('succeeded');
  const replay=confirmRun(db,user,run.runId,run.confirmationToken!,now); expect(replay).toMatchObject({status:'succeeded',replayed:true});
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',user)?.n).toBe(1);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM errands WHERE user_id=?',user)?.n).toBe(1);
});
it('rolls back earlier writes when a later action fails and consumes the token',async()=>{
  const run=await stage([{name:'reserve_room',args:reserve},{name:'create_errand',args:errand}]);
  const batch=db.get<{id:number}>('SELECT id FROM run_batches WHERE run_seq=?',run.seq)!;
  db.run('UPDATE pending_actions SET params=? WHERE batch_id=? AND position=2',JSON.stringify({...errand,deadline:'2026-12-20T11:00'}),batch.id);
  const result=confirmRun(db,user,run.runId,run.confirmationToken!,now); expect(result).toMatchObject({ok:false,body:{error:{details:{rolled_back:true,failed_action:{position:2}}}}});
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',user)?.n).toBe(0);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM errands WHERE user_id=?',user)?.n).toBe(0);
  expect(db.get<{status:string}>('SELECT status FROM runs WHERE seq=?',run.seq)?.status).toBe('BLOCKED');
  expect(confirmRun(db,user,run.runId,run.confirmationToken!,now)).toEqual(result);
});
it('isolates confirmation by session and rejects fabricated tokens without consuming the batch',async()=>{
  const other='u-other';db.run("INSERT INTO users(id,display_name,created_at) VALUES(?,?,?)",other,'Other',now.toISOString());
  const run=await stage([{name:'reserve_room',args:reserve}]);
  expect(()=>confirmRun(db,other,run.runId,run.confirmationToken!,now)).toThrowError(GuardError);
  expect(()=>confirmRun(db,user,run.runId,'x'.repeat(43),now)).toThrowError(GuardError);
  expect(db.get<{status:string}>('SELECT status FROM run_batches WHERE run_seq=?',run.seq)?.status).toBe('active');
  expect(confirmRun(db,user,run.runId,run.confirmationToken!,now).status).toBe('succeeded');
});
it('cancel invalidates pending work without writing domain rows',async()=>{
  const run=await stage([{name:'reserve_room',args:reserve}]); cancelPending(db,user,run.runId,now);
  expect(db.get<{status:string}>('SELECT status FROM runs WHERE seq=?',run.seq)?.status).toBe('CANCELLED');
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',user)?.n).toBe(0);
  expect(()=>confirmRun(db,user,run.runId,run.confirmationToken!,now)).toThrowError(GuardError);
});
it('only one session wins the last remaining reservation slot',async()=>{
  const users=Array.from({length:20},(_,i)=>`u-race-${i}`);
  for(const id of users) db.run("INSERT INTO users(id,display_name,created_at) VALUES(?,?,?)",id,id,now.toISOString());
  const staged=await Promise.all(users.map((id,i)=>stage([{name:'reserve_room',args:reserve}],id).then(r=>({...r,userId:id,token:r.confirmationToken!,index:i}))));
  const bundlePath=path.join(dir,'guard-worker-bundle.mjs');
  await build({stdin:{contents:"export { confirmRun } from './server/guard/confirm.ts'; export { openDb } from './server/db.ts';",resolveDir:process.cwd(),sourcefile:'confirm-worker-entry.ts',loader:'ts'},bundle:true,platform:'node',format:'esm',outfile:bundlePath});
  const moduleUrl=pathToFileURL(bundlePath).href;
  const results=await Promise.all(staged.map(r=>new Promise<string>((resolve,reject)=>{
    const worker=new Worker(`const { parentPort, workerData } = require('node:worker_threads'); (async()=>{ const {openDb,confirmRun}=await import(workerData.bundle); const db=openDb(workerData.file); try { const result=confirmRun(db,workerData.userId,workerData.runId,workerData.token,new Date(workerData.now)); parentPort.postMessage(result.status); } catch(e) { parentPort.postMessage('error'); } finally { db.close(); } })().catch(()=>parentPort.postMessage('error'));`,{eval:true,workerData:{file:path.join(dir,'guard.db'),userId:r.userId,runId:r.runId,token:r.token,now:now.toISOString(),bundle:moduleUrl}});
    worker.once('message',value=>{resolve(value as string);worker.terminate();});worker.once('error',reject);
  })));
  expect(results.filter(r=>r==='succeeded')).toHaveLength(1);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE room_id=? AND date=? AND start_min=960 AND status=\'active\'',reserve.room_id,reserve.date)?.n).toBe(1);
});
