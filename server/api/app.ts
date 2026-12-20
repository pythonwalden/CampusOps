import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Db } from '../db';
import { nowIso, todayStr } from '../clock';
import { randomToken, randomHex, sha256 } from '../util/crypto';
import { listReservations } from '../domain/reservations';
import { listErrands } from '../domain/errands';
import type { HealthView, SessionView } from '../../shared/api';
import type { LlmProvider } from '../../shared/llm';

const COOKIE = 'campusops_session';
export interface AppOptions { db: Db; now?: () => Date; provider?: LlmProvider; version?: string }
type Variables = { userId: string; sessionId: string; sessionCreated: boolean; sessionToken: string };
export type CampusApp = Hono<{ Variables: Variables }>;

function cookieValue(c: Context<{ Variables: Variables }>): string | null {
  const raw = c.req.header('Cookie') ?? '';
  for (const part of raw.split(';')) { const [k,...v] = part.trim().split('='); if (k === COOKIE) { try { return decodeURIComponent(v.join('=')); } catch { return null; } } }
  return null;
}
function newSession(db: Db, now: Date) {
  const token = randomToken(32), userId = `u-${randomHex(12)}`, sessionId = `s-${randomHex(12)}`, at = nowIso(now);
  const display = `演示同学 ${randomHex(2).toUpperCase()}`;
  db.tx(() => { db.run("INSERT INTO users(id,display_name,kind,created_at) VALUES(?,?,'session',?)", userId, display, at); db.run('INSERT INTO sessions(id,token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?,?)', sessionId, sha256(token), userId, at, at); });
  return { token, userId, sessionId };
}
function setSessionCookie(c: Context, token: string) { c.header('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`); }
function error(c: Context, status: number, code: string, message: string) { return c.json({ error: { code, message } }, status as 400); }

export function createApp(options: AppOptions): CampusApp {
  const { db } = options, clock = options.now ?? (() => new Date());
  const app: CampusApp = new Hono<{ Variables: Variables }>();
  app.use('/api/*', async (c, next) => {
    const now = clock(), token = cookieValue(c), hash = token ? sha256(token) : '';
    const session = token ? db.get<{ id: string; user_id: string }>('SELECT id,user_id FROM sessions WHERE token_hash=? AND revoked_at IS NULL', hash) : undefined;
    if (session) {
      c.set('userId', session.user_id); c.set('sessionId', session.id); c.set('sessionCreated', false); c.set('sessionToken', token!);
      db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', nowIso(now), session.id);
    } else {
      const created = newSession(db, now); c.set('userId', created.userId); c.set('sessionId', created.sessionId); c.set('sessionCreated', true); c.set('sessionToken', created.token);
      c.header('Set-Cookie', `${COOKIE}=${encodeURIComponent(created.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
    }
    await next();
  });
  app.onError((e,c) => { console.error('api internal error', e instanceof Error ? e.name : 'unknown'); return error(c,500,'internal_error','服务暂时不可用'); });
  app.get('/api/health', (c) => {
    const configured = options.provider?.id === 'mock' || Boolean(process.env.LLM_BASE_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL);
    const result: HealthView = { ok:true, version:options.version ?? '0.1.0', llm:{provider:options.provider?.id === 'mock' || process.env.LLM_PROVIDER === 'mock' ? 'mock' : 'openai',configured,model:options.provider?.model ?? process.env.LLM_MODEL ?? null}, time:{now:clock().toISOString(),today:todayStr(clock()),tz:'Asia/Shanghai'} };
    return c.json(result);
  });
  app.get('/api/session', (c) => {
    const user = db.get<{ id: string; display_name: string }>('SELECT id,display_name FROM users WHERE id=?',c.get('userId'))!;
    const body: SessionView = { user, created:c.get('sessionCreated') }; return c.json(body);
  });
  app.post('/api/session/reset', (c) => {
    db.run('UPDATE sessions SET revoked_at=? WHERE id=?',clock().toISOString(),c.get('sessionId'));
    const created = newSession(db,clock()); c.set('userId',created.userId); c.set('sessionId',created.sessionId); c.set('sessionToken',created.token); c.set('sessionCreated',true); setSessionCookie(c,created.token);
    const user = db.get<{ id:string; display_name:string }>('SELECT id,display_name FROM users WHERE id=?',created.userId)!; return c.json({user,created:true});
  });
  app.get('/api/my/reservations',(c) => c.json({reservations:listReservations({db,userId:c.get('userId'),now:clock()})}));
  app.get('/api/my/errands',(c) => c.json({errands:listErrands({db,userId:c.get('userId'),now:clock()})}));
  app.notFound((c) => error(c,404,'not_found','资源不存在'));
  return app;
}
