import { afterEach,beforeEach,expect,it } from 'vitest';
import path from 'node:path';
import { openDb,type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { createApp } from '../../server/api/app';
import { assistant,RuleMockProvider,ScriptedMockProvider } from '../../server/llm/mock';
import { tempDir,removeDir } from '../helpers';

let db:Db,dir:string; const fixed=()=>new Date('2026-12-20T04:00:00Z');
beforeEach(()=>{dir=tempDir();db=openDb(path.join(dir,'runs.db'));ensureSeed(db,'2026-12-20',fixed());});
afterEach(()=>{db.close();removeDir(dir);});
const call=(name:string,args:unknown,id='c')=>({id,type:'function' as const,function:{name,arguments:JSON.stringify(args)}});
const reserve={room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'18:00',party_size:4,purpose:'讨论'};
const errand={pickup:'图书馆',dropoff:'A03',item:'材料',reward_yuan:6,deadline:'2026-12-21T17:30'};
async function session(app:ReturnType<typeof createApp>){const r=await app.request('/api/session');return r.headers.get('set-cookie')!.split(';')[0]!;}
const post=(app:ReturnType<typeof createApp>,url:string,cookie:string,body?:unknown,extra:Record<string,string>={})=>app.request(url,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json',...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});

it('runs submit → same-run question → pending → confirm → receipt → my records',async()=>{
  const provider=new ScriptedMockProvider([assistant(null,[call('ask_user',{question:'用途是什么？',missing:['purpose']})]),assistant(null,[call('reserve_room',reserve),call('create_errand',errand,'c2')]),assistant('方案已登记，请确认。')]);
  const app=createApp({db,provider,now:fixed}),cookie=await session(app);
  const created=await post(app,'/api/runs?wait=1',cookie,{message:'明天约房间并发跑腿'},{'Idempotency-Key':'flow-key-0001'});
  const waiting=await created.json() as {run:{run_id:string;status:string};steps:unknown[]};expect(waiting.run.status).toBe('NEEDS_INPUT');
  const followed=await post(app,`/api/runs/${waiting.run.run_id}/messages?wait=1`,cookie,{message:'用途是小组讨论'});
  const pending=await followed.json() as {run:{status:string};confirmation_token:string|null;pending_actions:unknown[]};
  expect(pending.run.status).toBe('AWAITING_CONFIRMATION');expect(pending.pending_actions).toHaveLength(2);expect(pending.confirmation_token).toBeTruthy();
  const refreshed=await app.request(`/api/runs/${waiting.run.run_id}`,{headers:{Cookie:cookie}});expect((await refreshed.json() as typeof pending).confirmation_token).toBe(pending.confirmation_token);
  const confirmed=await post(app,`/api/runs/${waiting.run.run_id}/confirm`,cookie,{confirmation_token:pending.confirmation_token});
  expect(confirmed.status).toBe(200);expect(await confirmed.json()).toMatchObject({status:'succeeded',receipt:{reservations:[{purpose:'讨论'}],errands:[{item:'材料'}]}});
  const repeated=await post(app,`/api/runs/${waiting.run.run_id}/confirm`,cookie,{confirmation_token:pending.confirmation_token});expect(await repeated.json()).toMatchObject({replayed:true});
  const myReservations=await Promise.resolve(app.request('/api/my/reservations',{headers:{Cookie:cookie}}));
  const myErrands=await Promise.resolve(app.request('/api/my/errands',{headers:{Cookie:cookie}}));
  expect((await myReservations.json() as {reservations:unknown[]}).reservations).toHaveLength(1);
  expect((await myErrands.json() as {errands:unknown[]}).errands).toHaveLength(1);
  const repeat=await post(app,'/api/runs?wait=1',cookie,{message:'明天约房间并发跑腿'},{'Idempotency-Key':'flow-key-0001'});expect((await repeat.json() as typeof waiting).run.run_id).toBe(waiting.run.run_id);
});
it('supports cancellation and retry after a blocked confirmation batch',async()=>{
  const provider=new ScriptedMockProvider([assistant(null,[call('reserve_room',reserve)]),assistant('方案已登记，请确认。'),assistant(null,[call('reserve_room',reserve)]),assistant('方案已登记，请确认。'),assistant(null,[call('reserve_room',reserve)]),assistant('方案已登记，请确认。')]);
  const app=createApp({db,provider,now:fixed}),cookie=await session(app);
  const first=await post(app,'/api/runs?wait=1',cookie,{message:'约房'});const run=await first.json() as {run:{run_id:string};confirmation_token:string};
  const cancelled=await post(app,`/api/runs/${run.run.run_id}/cancel`,cookie,{});expect((await cancelled.json() as {run:{status:string}}).run.status).toBe('CANCELLED');
  const next=await post(app,'/api/runs?wait=1',cookie,{message:'再约一次'});const staged=await next.json() as {run:{run_id:string};confirmation_token:string};
  const b=db.get<{id:number}>('SELECT id FROM run_batches WHERE status=? ORDER BY id DESC LIMIT 1','active')!;
  db.run('UPDATE pending_actions SET params=? WHERE batch_id=?',JSON.stringify({...reserve,party_size:99}),b.id);
  const failed=await post(app,`/api/runs/${staged.run.run_id}/confirm`,cookie,{confirmation_token:staged.confirmation_token});expect(failed.status).toBe(409);
  const retry=await post(app,`/api/runs/${staged.run.run_id}/retry?wait=1`,cookie,{});const retried=await retry.json() as {run:{status:string};confirmation_token:string|null};
  expect(retried.run.status).toBe('AWAITING_CONFIRMATION');expect(retried.confirmation_token).toBeTruthy();
});
it('rule mock plans the documented two-action fallback flow and returns a committed DB receipt',async()=>{
  const app=createApp({db,provider:new RuleMockProvider(fixed),now:fixed}),cookie=await session(app);
  const started=await post(app,'/api/runs?wait=1',cookie,{message:'明天下午 15:00 优先约 4 人研讨间 2 小时，要插座；没有就改 16:00。用途是小组讨论。顺便从图书馆取一份材料送到 A03 公寓，跑腿费 6 元，17:30 前送到。'});
  const pending=await started.json() as {run:{run_id:string;status:string};pending_actions:unknown[];confirmation_token:string};
  expect(pending.run.status).toBe('AWAITING_CONFIRMATION');expect(pending.pending_actions).toHaveLength(2);
  const confirmed=await post(app,`/api/runs/${pending.run.run_id}/confirm`,cookie,{confirmation_token:pending.confirmation_token});
  expect(confirmed.status).toBe(200);expect(await confirmed.json()).toMatchObject({status:'succeeded',receipt:{reservations:[{date:'2026-12-21',start:'16:00',end:'18:00'}],errands:[{pickup:'图书馆',dropoff:'A03 公寓',reward_yuan:6}]}});
});
it('rule mock asks for a missing errand deadline and continues within the same run',async()=>{
  const app=createApp({db,provider:new RuleMockProvider(fixed),now:fixed}),cookie=await session(app);
  const started=await post(app,'/api/runs?wait=1',cookie,{message:'帮我从图书馆取材料送到 A03，跑腿费 6 元。'});
  const waiting=await started.json() as {run:{run_id:string;status:string}};expect(waiting.run.status).toBe('NEEDS_INPUT');
  const followed=await post(app,`/api/runs/${waiting.run.run_id}/messages?wait=1`,cookie,{message:'请在 17:30 前送到'});
  const result=await followed.json() as {run:{run_id:string;status:string};pending_actions:unknown[]};
  expect(result.run.run_id).toBe(waiting.run.run_id);expect(result.run.status).toBe('AWAITING_CONFIRMATION');expect(result.pending_actions).toHaveLength(1);
});
it('rule mock replans a rolled-back reservation batch after the retry action',async()=>{
  const app=createApp({db,provider:new RuleMockProvider(fixed),now:fixed}),cookie=await session(app);
  const started=await post(app,'/api/runs?wait=1',cookie,{message:'明天 15:00 约 4 人研讨间两小时，用途小组讨论。没有就改 16:00。'});
  const pending=await started.json() as {run:{run_id:string;status:string};confirmation_token:string};expect(pending.run.status).toBe('AWAITING_CONFIRMATION');
  const batch=db.get<{id:number}>('SELECT id FROM run_batches WHERE status=? ORDER BY id DESC LIMIT 1','active')!;
  db.run('UPDATE pending_actions SET params=? WHERE batch_id=?',JSON.stringify({room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'18:00',party_size:99,purpose:'小组讨论'}),batch.id);
  const failed=await post(app,`/api/runs/${pending.run.run_id}/confirm`,cookie,{confirmation_token:pending.confirmation_token});expect(failed.status).toBe(409);
  const retried=await post(app,`/api/runs/${pending.run.run_id}/retry?wait=1`,cookie,{});
  const result=await retried.json() as {run:{status:string};pending_actions:Array<{action_type:string;status:string}>};
  expect(retried.status).toBe(200);expect(result.run.status).toBe('AWAITING_CONFIRMATION');expect(result.pending_actions.some(a=>a.action_type==='reserve_room'&&a.status==='pending')).toBe(true);
});
it('enforces the 6 per minute session rate limit and hides cross-session runs',async()=>{
  const provider=new ScriptedMockProvider(Array.from({length:6},()=>assistant('已检查。'))),app=createApp({db,provider,now:fixed});const a=await session(app),b=await session(app);
  let runId='';for(let i=0;i<6;i++){const r=await post(app,'/api/runs?wait=1',a,{message:`查一下 ${i}`});const body=await r.json() as {run:{run_id:string}};runId=body.run.run_id;}
  const limited=await post(app,'/api/runs?wait=1',a,{message:'再查一次'});expect(limited.status).toBe(429);
  const hidden=await app.request(`/api/runs/${runId}`,{headers:{Cookie:b}});expect(hidden.status).toBe(404);expect(await hidden.json()).toMatchObject({error:{code:'not_found'}});
});
