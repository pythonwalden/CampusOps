import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { assistant, ScriptedMockProvider } from '../../server/llm/mock';
import { createRun, continueRun } from '../../server/agent/runtime';
import { tempDir, removeDir } from '../helpers';
import { LlmError } from '../../shared/llm';
import { RuleMockProvider } from '../../server/llm/mock';

let db:Db,dir:string; const now=()=>new Date('2026-12-20T04:00:00Z'); let userId='u-agent-test';
beforeEach(()=>{dir=tempDir();db=openDb(path.join(dir,'agent.db'));ensureSeed(db,'2026-12-20',now());db.run("INSERT INTO users(id,display_name,created_at) VALUES(?,?,?)",userId,'Agent test',now().toISOString());});
afterEach(()=>{db.close();removeDir(dir);});
const opts=(provider:ScriptedMockProvider)=>({db,provider,userId,now});
const call=(name:string,args:unknown,id='call-1')=>({id,type:'function' as const,function:{name,arguments:JSON.stringify(args)}});

it('executes a read-only request and persists usage and trace',async()=>{
  const p=new ScriptedMockProvider([assistant(null,[call('list_rooms',{date:'2026-12-21',start:'16:00',end:'18:00',min_capacity:4,amenities:['outlets']})]),assistant('找到可用场地。')]);
  const r=await createRun(opts(p),'帮我查明天房间'); expect(r.status).toBe('SUCCEEDED');
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',userId)?.n).toBe(0);
  const row=db.get<{usage:string;turns_used:number}>('SELECT usage,turns_used FROM runs WHERE id=?',r.runId)!; expect(row.turns_used).toBe(2); expect(JSON.parse(row.usage).model_calls).toBe(2);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM run_steps WHERE run_seq=?',r.seq)?.n).toBeGreaterThan(3);
});
it('anchors relative dates to the current Shanghai date in the system prompt',async()=>{
  const p=new ScriptedMockProvider([assistant('明天是 2026-12-21。')]);
  await createRun(opts(p),'明天下午想约一个研讨间');
  expect(p.seen[0]!.messages[0]).toMatchObject({role:'system'});
  expect(p.seen[0]!.messages[0]!.content).toContain('今天是 2026-12-20');
  expect(p.seen[0]!.messages[0]!.content).toContain('相对日期');
});
it('stages writes and never writes a domain row before confirmation',async()=>{
  const p=new ScriptedMockProvider([assistant(null,[call('reserve_room',{room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'18:00',party_size:4,purpose:'讨论'}),call('create_errand',{pickup:'图书馆',dropoff:'A03',item:'材料',reward_yuan:6,deadline:'2026-12-21T17:30'},'call-2')]),assistant('方案已登记，请确认。')]);
  const r=await createRun(opts(p),'约房间并发跑腿'); expect(r.status).toBe('AWAITING_CONFIRMATION'); expect(r.confirmationToken).toHaveLength(43);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM pending_actions WHERE run_seq=?',r.seq)?.n).toBe(2);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',userId)?.n).toBe(0); expect(db.get<{n:number}>('SELECT COUNT(*) n FROM errands WHERE user_id=?',userId)?.n).toBe(0);
  expect(db.get<{token_hash:string}>('SELECT token_hash FROM run_batches WHERE run_seq=?',r.seq)?.token_hash).not.toBe(r.confirmationToken);
});
it('continues after an early staged write so a later turn can add the missing reservation',async()=>{
  const p=new ScriptedMockProvider([
    assistant(null,[call('list_rooms',{date:'2026-12-21',start:'15:00',end:'17:00',min_capacity:4,amenities:['outlets']}),call('create_errand',{pickup:'图书馆',dropoff:'A03',item:'材料',reward_yuan:6,deadline:'2026-12-21T17:30'},'call-2')]),
    assistant(null,[call('reserve_room',{room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'18:00',party_size:4,purpose:'讨论'},'call-3')]),
    assistant('方案已登记，请确认。'),
  ]);
  const r=await createRun(opts(p),'先改16:00约房再顺路跑腿');
  expect(r.status).toBe('AWAITING_CONFIRMATION');
  const pending=db.all<{action_type:string}>('SELECT action_type FROM pending_actions WHERE run_seq=? ORDER BY position',r.seq).map(a=>a.action_type);
  expect(pending).toEqual(['create_errand','reserve_room']);
  expect(p.seen).toHaveLength(3);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',userId)?.n).toBe(0);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM errands WHERE user_id=?',userId)?.n).toBe(0);
});
it('asks for missing information and continues on the same run with saved context',async()=>{
  const p=new ScriptedMockProvider([assistant(null,[call('ask_user',{question:'请问用途是什么？',missing:['purpose']})]),assistant('收到。')]);
  const first=await createRun(opts(p),'约个研讨间'); expect(first.status).toBe('NEEDS_INPUT');
  const row=db.get<{id:string;conversation:string}>('SELECT id,conversation FROM runs WHERE seq=?',first.seq)!;
  const second=await continueRun(opts(p),db.get('SELECT * FROM runs WHERE seq=?',first.seq) as never,'用途是小组讨论');
  expect(second.runId).toBe(row.id); expect(second.status).toBe('SUCCEEDED'); expect(JSON.parse(row.conversation)).toHaveLength(4);
});
it('counts model turns across same-run follow-up messages',async()=>{
  const script=Array.from({length:8},(_,i)=>assistant(null,[call('ask_user',{question:`第 ${i+1} 个问题`})]));
  const p=new ScriptedMockProvider(script),first=await createRun(opts(p),'约研讨间');expect(first.status).toBe('NEEDS_INPUT');
  let result=first;
  for(let i=1;i<8;i++) result=await continueRun(opts(p),db.get('SELECT * FROM runs WHERE seq=?',first.seq) as never,`回答 ${i}`);
  expect(result.status).toBe('NEEDS_INPUT');
  result=await continueRun(opts(p),db.get('SELECT * FROM runs WHERE seq=?',first.seq) as never,'再回答一次');
  expect(result.status).toBe('FAILED');expect(p.seen).toHaveLength(8);
});
it('feeds malformed JSON and unknown tools back, then can recover',async()=>{
  const p=new ScriptedMockProvider([assistant(null,[{id:'bad',type:'function',function:{name:'reserve_room',arguments:'{' }},{id:'unknown',type:'function',function:{name:'delete_everything',arguments:'{}'}}]),assistant('不能执行未注册或无效调用。')]);
  const r=await createRun(opts(p),'做点事'); expect(r.status).toBe('SUCCEEDED');
  expect(p.seen[1]!.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content!).error.code)).toEqual(['invalid_arguments','unknown_tool']);
  expect(db.get<{n:number}>("SELECT COUNT(*) n FROM run_steps WHERE run_seq=? AND type='validation' AND status='error'",r.seq)?.n).toBe(2);
});
it('fails honestly on provider errors and after eight model calls',async()=>{
  const down=new ScriptedMockProvider([new LlmError('network','无法连接模型服务',false)]); const a=await createRun(opts(down),'查房'); expect(a.status).toBe('FAILED');
  const loop=new ScriptedMockProvider(Array.from({length:8},(_,i)=>assistant(null,[call('list_my_errands',{},`call-${i}`)])));
  const b=await createRun(opts(loop),'约房'); expect(b.status).toBe('FAILED'); expect(loop.seen).toHaveLength(8);
});
it('rule mock handles the seeded fallback and stages a complete demo without committing',async()=>{
  const r=await createRun({db,provider:new RuleMockProvider(now),userId,now},'明天下午想约一个 4 个人的研讨间，3 点开始两小时，要有插座，用途是小组讨论。3 点没有就 4 点。预约成功后帮我发一个从图书馆到 A03 公寓的跑腿，代取一份材料，跑腿费 6 元，17:30 前送到。');
  expect(r.status).toBe('AWAITING_CONFIRMATION');
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM pending_actions WHERE run_seq=?',r.seq)?.n).toBe(2);
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM reservations WHERE user_id=?',userId)?.n).toBe(0);
});
