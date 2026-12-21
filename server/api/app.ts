import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Db } from '../db';
import { dateInRange, isValidDate, nowIso, todayStr } from '../clock';
import { randomToken, randomHex, sha256 } from '../util/crypto';
import { listReservations, reserveRoom, cancelReservation } from '../domain/reservations';
import { listErrands, listErrandBoard, createErrand, cancelErrand, acceptErrand, releaseErrand } from '../domain/errands';
import { DomainError } from '../domain/common';
import type { HealthView, SessionView } from '../../shared/api';
import type { LlmProvider } from '../../shared/llm';
import { LlmError } from '../../shared/llm';
import { messageBody, confirmBody, emptyBody, manualReservationBody, manualErrandBody, advisorBody, xiaopiaopaiChatBody, type AdvisorView, type RunView, type RunDto, type StepDto, type PendingActionDto, type XiaopiaopaiChatResponse, type XiaopiaopaiQuotaView } from '../../shared/api';
import { createRun, continueRun } from '../agent/runtime';
import { OpenAICompatibleProvider } from '../llm/openai';
import { RuleMockProvider } from '../llm/mock';
import { DAILY_MODEL_QUOTA_MESSAGE, getDailyModelQuota, isDailyQuotaError, reserveModelCallOrThrow } from '../llm/quota';
import { XIAOPAIPAI_QUOTA_MESSAGE, getXiaopiaopaiQuota, reserveXiaopiaopaiQuestion } from '../xiaopiaopai/quota';
import { XIAOPAIPAI_SYSTEM_PROMPT } from '../xiaopiaopai/knowledge';
import { confirmRun, cancelPending, GuardError } from '../guard/confirm';
import { RATE_LIMIT_PER_HOUR, RATE_LIMIT_PER_MINUTE } from '../../shared/constants';
import { availabilityView } from '../domain/availability';
import { ADVISOR_NOTICE, handbookAnswer, searchHandbook } from '../../shared/handbook';

const COOKIE = 'campusops_session';
export interface AppOptions { db: Db; now?: () => Date; provider?: LlmProvider; xiaopiaopaiProvider?: LlmProvider; version?: string; secureCookies?: boolean }
type Variables = { userId: string; sessionId: string; sessionCreated: boolean; sessionToken: string };
export type CampusApp = Hono<{ Variables: Variables }>;

function cookieValue(c: Context<{ Variables: Variables }>): string | null {
  const raw = c.req.header('Cookie') ?? '';
  for (const part of raw.split(';')) { const [k,...v] = part.trim().split('='); if (k === COOKIE) { try { return decodeURIComponent(v.join('=')); } catch { return null; } } }
  return null;
}
const GUEST_NAMES = ['陈一诺', '赵明远', '沈佳宁', '顾清和', '宋知远', '苏念安', '叶嘉禾', '温以宁'];
function newSession(db: Db, now: Date) {
  const token = randomToken(32), userId = `u-${randomHex(12)}`, sessionId = `s-${randomHex(12)}`, at = nowIso(now);
  const display = GUEST_NAMES[parseInt(randomHex(2), 16) % GUEST_NAMES.length];
  db.tx(() => { db.run("INSERT INTO users(id,display_name,kind,created_at) VALUES(?,?,'session',?)", userId, display, at); db.run('INSERT INTO sessions(id,token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?,?)', sessionId, sha256(token), userId, at, at); });
  return { token, userId, sessionId };
}
function setSessionCookie(c: Context, token: string, secure = false) { c.header('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? '; Secure' : ''}`); }
function error(c: Context, status: number, code: string, message: string) { return c.json({ error: { code, message } }, status as 400); }

export function createApp(options: AppOptions): CampusApp {
  const { db } = options, clock = options.now ?? (() => new Date()), secureCookies = options.secureCookies ?? process.env.COOKIE_SECURE === '1';
  const provider=options.provider ?? (process.env.LLM_PROVIDER==='mock'
    ? new RuleMockProvider(clock)
    : new OpenAICompatibleProvider({ beforeRequest: () => reserveModelCallOrThrow(db, clock()) }));
  // 小小派有自己的全站每日 10 问额度。这里刻意不挂 CampusOps 的 beforeRequest，
  // 否则一次官网提问就会消耗小航的 5 次模型调用额度。
  const xiaopiaopaiProvider=options.xiaopiaopaiProvider ?? (process.env.LLM_PROVIDER==='mock'
    ? new RuleMockProvider(clock)
    : new OpenAICompatibleProvider());
  const confirmationTokens=new Map<string,string>();
  const rateHistory=new Map<string,number[]>();
  const app: CampusApp = new Hono<{ Variables: Variables }>();
  const allowedXiaopiaopaiOrigin=(origin:string|undefined)=>origin && (
    origin==='https://huangzhenyang.cn' || origin==='https://www.huangzhenyang.cn'
    || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  ) ? origin : null;
  app.use('/api/*', async (c, next) => {
    // 公开的个人网站问答：不需要也不创建 CampusOps 访客会话。
    if (c.req.path==='/api/xiaopiaopai' || c.req.path.startsWith('/api/xiaopiaopai/')) return next();
    const now = clock(), token = cookieValue(c), hash = token ? sha256(token) : '';
    const session = token ? db.get<{ id: string; user_id: string }>('SELECT id,user_id FROM sessions WHERE token_hash=? AND revoked_at IS NULL', hash) : undefined;
    if (session) {
      c.set('userId', session.user_id); c.set('sessionId', session.id); c.set('sessionCreated', false); c.set('sessionToken', token!);
      db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', nowIso(now), session.id);
    } else {
      const created = newSession(db, now); c.set('userId', created.userId); c.set('sessionId', created.sessionId); c.set('sessionCreated', true); c.set('sessionToken', created.token);
      setSessionCookie(c, created.token, secureCookies);
    }
    await next();
  });
  app.onError((e,c) => { console.error('api internal error', e instanceof Error ? e.name : 'unknown'); return error(c,500,'internal_error','服务暂时不可用'); });
  app.use('/api/xiaopiaopai/*', async (c,next)=>{
    const origin=allowedXiaopiaopaiOrigin(c.req.header('Origin'));
    if(origin){c.header('Access-Control-Allow-Origin',origin);c.header('Vary','Origin');}
    c.header('Access-Control-Allow-Headers','content-type');
    c.header('Access-Control-Allow-Methods','GET,POST,OPTIONS');
    c.header('Cache-Control','no-store');
    if(c.req.method==='OPTIONS') return c.body(null,204);
    await next();
  });
  app.get('/api/xiaopiaopai/quota',c=>{
    const view:XiaopiaopaiQuotaView={quota:getXiaopiaopaiQuota(db,clock())};
    return c.json(view);
  });
  app.post('/api/xiaopiaopai/chat',async c=>{
    const parsed=xiaopiaopaiChatBody.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success) return error(c,400,'invalid_request','问题请写 1–200 个字，对话上下文最多 6 条。');
    const now=clock();
    if(!reserveXiaopiaopaiQuestion(db,now)){
      return c.json({error:{code:'xiaopiaopai_quota_exhausted',message:XIAOPAIPAI_QUOTA_MESSAGE},quota:getXiaopiaopaiQuota(db,now)},429 as 400);
    }
    try{
      const result=await xiaopiaopaiProvider.chat({
        messages:[
          {role:'system',content:XIAOPAIPAI_SYSTEM_PROMPT},
          ...parsed.data.history.map(h=>({role:h.role,content:h.content})),
          {role:'user',content:parsed.data.question},
        ],
        tools:[],
      });
      const answer=result.message.content?.trim();
      if(!answer){
        return c.json({error:{code:'xiaopiaopai_upstream_error',message:'小小派刚才走神了，再问一次吧。'},quota:getXiaopiaopaiQuota(db,now)},502 as 400);
      }
      const body:XiaopiaopaiChatResponse={answer,model:result.model||xiaopiaopaiProvider.model||null,quota:getXiaopiaopaiQuota(db,now)};
      return c.json(body);
    }catch(e){
      // 只回友好文案：不把上游地址、状态码细节、API key 或堆栈带给访客。
      const message=e instanceof LlmError&&e.kind==='not_configured'?'小小派还没准备好，晚点再来看看。':'小小派刚才走神了，再问一次吧。';
      return c.json({error:{code:'xiaopiaopai_upstream_error',message},quota:getXiaopiaopaiQuota(db,now)},503 as 400);
    }
  });
  app.get('/api/health', (c) => {
    const configured=provider.id==='mock' || Boolean(process.env.LLM_BASE_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL);
    const result: HealthView = { ok:true, version:options.version ?? '0.1.0', llm:{provider:provider.id==='mock'?'mock':'openai',configured,model:provider.model || process.env.LLM_MODEL || null}, time:{now:clock().toISOString(),today:todayStr(clock()),tz:'Asia/Shanghai'}, dailyQuota:getDailyModelQuota(db,clock()) };
    return c.json(result);
  });
  app.get('/api/availability', (c) => {
    const raw = c.req.query('date');
    const date = raw || todayStr(clock());
    if (!isValidDate(date) || !dateInRange(date, todayStr(clock()))) {
      return error(c, 422, 'invalid_date', '日期需为 YYYY-MM-DD，且在可预约的 7 天内');
    }
    return c.json(availabilityView(db, date, clock()));
  });
  app.get('/api/session', (c) => {
    const user = db.get<{ id: string; display_name: string }>('SELECT id,display_name FROM users WHERE id=?',c.get('userId'))!;
    const body: SessionView = { user, created:c.get('sessionCreated') }; return c.json(body);
  });
  app.post('/api/session/reset', (c) => {
    db.run('UPDATE sessions SET revoked_at=? WHERE id=?',clock().toISOString(),c.get('sessionId'));
    const created = newSession(db,clock()); c.set('userId',created.userId); c.set('sessionId',created.sessionId); c.set('sessionToken',created.token); c.set('sessionCreated',true); setSessionCookie(c,created.token,secureCookies);
    const user = db.get<{ id:string; display_name:string }>('SELECT id,display_name FROM users WHERE id=?',created.userId)!; return c.json({user,created:true});
  });
  app.get('/api/my/reservations',(c) => c.json({reservations:listReservations({db,userId:c.get('userId'),now:clock()})}));
  app.get('/api/my/errands',(c) => c.json({errands:listErrands({db,userId:c.get('userId'),now:clock()})}));
  // 手工办事：表单直接写入，不经过模型，也不需要确认令牌。
  app.get('/api/errands',(c) => c.json({errands:listErrandBoard({db,userId:c.get('userId'),now:clock()})}));
  app.post('/api/reservations',async c=>{
    const parsed=manualReservationBody.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success) return error(c,400,'invalid_request','请检查预约信息是否完整');
    try { const reservation=reserveRoom({db,userId:c.get('userId'),now:clock()},parsed.data); return c.json({reservation},201); }
    catch(e){ if(e instanceof DomainError) return error(c,e.status,e.code,e.message); throw e; }
  });
  app.post('/api/reservations/:id/cancel',c=>{
    try { const reservation=cancelReservation({db,userId:c.get('userId'),now:clock()},{reservation_id:c.req.param('id')}); return c.json({reservation}); }
    catch(e){ if(e instanceof DomainError) return error(c,e.status,e.code,e.message); throw e; }
  });
  app.post('/api/errands',async c=>{
    const parsed=manualErrandBody.safeParse(await c.req.json().catch(()=>null));
    if(!parsed.success) return error(c,400,'invalid_request','请检查跑腿信息是否完整');
    try { const errand=createErrand({db,userId:c.get('userId'),now:clock()},parsed.data); return c.json({errand},201); }
    catch(e){ if(e instanceof DomainError) return error(c,e.status,e.code,e.message); throw e; }
  });
  app.post('/api/errands/:id/accept',c=>{
    try { return c.json({errand:acceptErrand({db,userId:c.get('userId'),now:clock()},c.req.param('id'))}); }
    catch(e){ if(e instanceof DomainError) return error(c,e.status,e.code,e.message); throw e; }
  });
  app.post('/api/errands/:id/release',c=>{
    try { return c.json({errand:releaseErrand({db,userId:c.get('userId'),now:clock()},c.req.param('id'))}); }
    catch(e){ if(e instanceof DomainError) return error(c,e.status,e.code,e.message); throw e; }
  });
  app.post('/api/errands/:id/cancel',c=>{
    try { return c.json({errand:cancelErrand({db,userId:c.get('userId'),now:clock()},{errand_id:c.req.param('id')})}); }
    catch(e){ if(e instanceof DomainError) return error(c,e.status,e.code,e.message); throw e; }
  });
  const runForUser=(id:string,userId:string)=>db.get<Record<string,unknown>>('SELECT * FROM runs WHERE id=? AND user_id=?',id,userId);
  const runView=(id:string,userId:string):RunView|null=>{
    const raw=runForUser(id,userId); if(!raw) return null;
    const usage=JSON.parse(String(raw.usage));
    const run:RunDto={run_id:String(raw.id),seq:Number(raw.seq),status:raw.status as RunDto['status'],title:String(raw.title),provider:raw.provider as string|null,model:raw.model as string|null,created_at:String(raw.created_at),updated_at:String(raw.updated_at),finished_at:raw.finished_at as string|null,usage,duration_ms:Number(raw.duration_ms),turns_used:Number(raw.turns_used),question:raw.question as string|null,error:raw.error?JSON.parse(String(raw.error)):null,model_note:raw.model_note as string|null};
    const steps:StepDto[]=db.all('SELECT * FROM run_steps WHERE run_seq=? ORDER BY seq',run.seq).map(s=>({seq:Number(s.seq),type:s.type as StepDto['type'],status:s.status as StepDto['status'],summary:String(s.summary),data:JSON.parse(String(s.data)),duration_ms:s.duration_ms===null?null:Number(s.duration_ms),created_at:String(s.created_at)}));
    const pending_actions:PendingActionDto[]=db.all('SELECT id,position,action_type,params,status,error FROM pending_actions WHERE run_seq=? ORDER BY position,id',run.seq).map(a=>({id:String(a.id),position:Number(a.position),action_type:a.action_type as PendingActionDto['action_type'],params:JSON.parse(String(a.params)),status:a.status as PendingActionDto['status'],error:a.error?JSON.parse(String(a.error)):null}));
    return {run,steps,pending_actions,confirmation_token:run.status==='AWAITING_CONFIRMATION'?confirmationTokens.get(id) ?? null:null,receipt:raw.receipt?JSON.parse(String(raw.receipt)):null,llm_mode:provider.id==='mock'?'mock':'real'};
  };
  const owned=(c:Context<{Variables:Variables}>,id:string)=>runForUser(id,c.get('userId'));
  const rate=(c:Context<{Variables:Variables}>)=>{
    const now=clock().getTime(),ip=(c.req.header('x-forwarded-for')??'local').split(',')[0]!.trim().slice(0,80),key=`${ip}|${c.get('sessionId')}`;
    const recent=(rateHistory.get(key)??[]).filter(t=>now-t<3600000); const minute=recent.filter(t=>now-t<60000).length;
    if(minute>=RATE_LIMIT_PER_MINUTE||recent.length>=RATE_LIMIT_PER_HOUR) return false;
    recent.push(now);rateHistory.set(key,recent);return true;
  };
  app.post('/api/advisor', async c => {
    if (!rate(c)) return error(c, 429, 'rate_limited', '问得太快啦，请稍等一会儿再试');
    const parsed = advisorBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return error(c, 400, 'invalid_request', '请把问题写清楚一些');
    const question = parsed.data.question;
    const hits = searchHandbook(question, 2);
    const references = hits.map(h => ({ id: h.id, title: h.title }));
    let view: AdvisorView = { answer: handbookAnswer(hits), mode: 'handbook', references, notice: ADVISOR_NOTICE, dailyQuota: getDailyModelQuota(db, clock()) };
    if (hits.length > 0 && provider.id !== 'mock') {
      try {
        const material = hits.map(h => `【${h.title}】\n${h.body}`).join('\n\n');
        const result = await provider.chat({
          messages: [
            {
              role: 'system',
              content: '你是“小航”，CampusOps 的校园事务助手。用简洁、温和、自然的中文回答校内事务，像一位耐心的学长/学姐。只能依据下面的手册内容作答，不要补充手册没有写明的时间、地点、电话、处罚或制度；手册没写就直说不知道。不要用“作为AI”之类的套话。先用一两句话回答，再给 2–4 条短步骤；总字数不超过 180 字。不要假装掌握学校官方信息。',
            },
            { role: 'user', content: `示例手册资料：\n${material}\n\n同学的问题：${question}` },
          ],
          tools: [],
        });
        const answer = result.message.content?.trim();
        if (answer) view = { answer, mode: 'model', references, notice: ADVISOR_NOTICE, dailyQuota: getDailyModelQuota(db, clock()) };
      } catch (e) {
        view = {
          answer: handbookAnswer(hits),
          mode: 'handbook',
          references,
          notice: isDailyQuotaError(e)
            ? `${ADVISOR_NOTICE} ${DAILY_MODEL_QUOTA_MESSAGE}`
            : `${ADVISOR_NOTICE} 当前模型连接不稳定，这次先给出示例手册原文。`,
          dailyQuota: getDailyModelQuota(db, clock()),
        };
      }
    }
    return c.json(view);
  });
  const startRun=(promise:Promise<{runId:string;confirmationToken:string|null}>,idempotency?:{key:string;userId:string})=>{
    promise.then(result=>{if(result.confirmationToken)confirmationTokens.set(result.runId,result.confirmationToken);if(idempotency)db.run('UPDATE idempotency_keys SET result=? WHERE key=?',JSON.stringify({run_id:result.runId}),idempotency.key);}).catch(()=>{});
  };
  app.post('/api/runs',async c=>{
    if(!rate(c)) return error(c,429,'rate_limited','请求过于频繁，请稍后再试');
    const parsed=messageBody.safeParse(await c.req.json().catch(()=>null)); if(!parsed.success) return error(c,400,'invalid_request','请求内容无效');
    const userId=c.get('userId'),header=c.req.header('Idempotency-Key');
    if(header && (!/^[\w.:-]{8,128}$/.test(header))) return error(c,400,'invalid_idempotency_key','幂等键格式无效');
    const key=header?`${userId}:create:${header}`:null;
    if(key){const previous=db.get<{result:string}>('SELECT result FROM idempotency_keys WHERE key=?',key);if(previous){const id=(JSON.parse(previous.result) as {run_id:string}).run_id;const existing=runView(id,userId);return existing?c.json(existing):error(c,404,'not_found','运行记录不存在');}}
    const promise=createRun({db,provider,userId,now:clock},parsed.data.message);
    const first=db.get<{id:string}>('SELECT id FROM runs WHERE user_id=? ORDER BY seq DESC LIMIT 1',userId)!;
    if(key) db.run('INSERT INTO idempotency_keys(key,user_id,scope,result,created_at) VALUES(?,?,\'create\',?,?)',key,userId,JSON.stringify({run_id:first.id}),clock().toISOString());
    const resultPromise=promise.then(r=>({runId:r.runId,confirmationToken:r.confirmationToken})); startRun(resultPromise,key?{key,userId}:undefined);
    if(c.req.query('wait')==='1') {const result=await resultPromise;if(result.confirmationToken) confirmationTokens.set(result.runId,result.confirmationToken);if(key) db.run('UPDATE idempotency_keys SET result=? WHERE key=?',JSON.stringify({run_id:result.runId}),key);return c.json(runView(result.runId,userId),201);}
    return c.json(runView(first.id,userId),202);
  });
  app.post('/api/runs/:id/messages',async c=>{
    if(!rate(c)) return error(c,429,'rate_limited','请求过于频繁，请稍后再试');
    const id=c.req.param('id'),raw=owned(c,id);if(!raw)return error(c,404,'not_found','运行记录不存在');
    if(raw.status!=='NEEDS_INPUT')return error(c,409,'invalid_state','当前运行不在等待补充信息');
    const parsed=messageBody.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return error(c,400,'invalid_request','请求内容无效');
    const promise=continueRun({db,provider,userId:c.get('userId'),now:clock},raw as never,parsed.data.message).then(r=>({runId:r.runId,confirmationToken:r.confirmationToken}));startRun(promise);
    if(c.req.query('wait')==='1'){const result=await promise;if(result.confirmationToken)confirmationTokens.set(id,result.confirmationToken);return c.json(runView(id,c.get('userId')));}
    return c.json(runView(id,c.get('userId')),202);
  });
  app.post('/api/runs/:id/retry',async c=>{
    if(!rate(c))return error(c,429,'rate_limited','请求过于频繁，请稍后再试');
    const id=c.req.param('id'),raw=owned(c,id);if(!raw)return error(c,404,'not_found','运行记录不存在');
    const parsed=emptyBody.safeParse(await c.req.json().catch(()=>({})));if(!parsed.success)return error(c,400,'invalid_request','请求内容无效');
    if(raw.status!=='BLOCKED'&&raw.status!=='FAILED')return error(c,409,'invalid_state','当前运行不能重新安排');
    const promise=continueRun({db,provider,userId:c.get('userId'),now:clock},raw as never,'请根据原始需求重新安排，保留所有约束。').then(r=>({runId:r.runId,confirmationToken:r.confirmationToken}));startRun(promise);
    if(c.req.query('wait')==='1'){const result=await promise;if(result.confirmationToken)confirmationTokens.set(id,result.confirmationToken);return c.json(runView(id,c.get('userId')));}
    return c.json(runView(id,c.get('userId')),202);
  });
  app.get('/api/runs/:id',c=>{const view=runView(c.req.param('id'),c.get('userId'));return view?c.json(view):error(c,404,'not_found','运行记录不存在');});
  app.post('/api/runs/:id/confirm',async c=>{
    const id=c.req.param('id'),raw=owned(c,id);if(!raw)return error(c,404,'not_found','运行记录不存在');
    const parsed=confirmBody.safeParse(await c.req.json().catch(()=>null));if(!parsed.success)return error(c,400,'invalid_request','请求内容无效');
    try {const result=confirmRun(db,c.get('userId'),id,parsed.data.confirmation_token,clock());if('ok'in result&&result.ok===false)return c.json(result.body,409);confirmationTokens.delete(id);return c.json(result);} catch(e){if(e instanceof GuardError)return error(c,e.status,e.code,e.message);throw e;}
  });
  app.post('/api/runs/:id/cancel',c=>{
    const id=c.req.param('id');if(!owned(c,id))return error(c,404,'not_found','运行记录不存在');
    try{cancelPending(db,c.get('userId'),id,clock());confirmationTokens.delete(id);return c.json(runView(id,c.get('userId')));}catch(e){if(e instanceof GuardError)return error(c,e.status,e.code,e.message);throw e;}
  });
  app.notFound((c) => error(c,404,'not_found','资源不存在'));
  return app;
}
