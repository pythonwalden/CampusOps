import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { createApp } from '../../server/api/app';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { reserveRoom } from '../../server/domain/reservations';
import { tempDir, removeDir } from '../helpers';
import { serve } from '@hono/node-server';

let db: Db, dir: string;
const now = () => new Date('2026-12-20T04:00:00Z');
beforeEach(() => { dir=tempDir(); db=openDb(path.join(dir,'api.db')); ensureSeed(db,'2026-12-20',now()); });
afterEach(() => { db.close(); removeDir(dir); });
function cookie(response: Response) { return response.headers.get('set-cookie')!.split(';')[0]!; }

it('creates anonymous identity with an HttpOnly cookie and stores only a token hash', async () => {
  const app=createApp({db,now}); const r=await app.request('/api/session');
  expect(r.status).toBe(200); expect(r.headers.get('set-cookie')).toContain('HttpOnly'); expect(r.headers.get('set-cookie')).toContain('SameSite=Lax');
  const token=cookie(r).split('=').slice(1).join('=');
  expect(db.get<{n:number}>('SELECT COUNT(*) n FROM sessions WHERE token_hash=?',token)?.n).toBe(0);
  const view=await r.json() as {user:{id:string};created:boolean}; expect(view.created).toBe(true);
  const stored=db.get<{token_hash:string}>('SELECT token_hash FROM sessions WHERE user_id=?',view.user.id)!;
  expect(stored.token_hash).not.toBe(token); expect(stored.token_hash).toMatch(/^[a-f0-9]{64}$/);
});
it('adds the Secure cookie attribute when explicitly configured for HTTPS', async () => {
  const app=createApp({db,now,secureCookies:true});const response=await app.request('/api/session');
  expect(response.headers.get('set-cookie')).toContain('Secure');
  expect(response.headers.get('set-cookie')).toContain('HttpOnly');
});
it('isolates records by cookie and reset revokes the old identity', async () => {
  const app=createApp({db,now}); const a=await app.request('/api/session'); const ca=cookie(a); const av=await a.json() as {user:{id:string}};
  reserveRoom({db,userId:av.user.id,now:now()}, {room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'17:00',party_size:2,purpose:'讨论'});
  const b=await app.request('/api/session'); const cb=cookie(b); expect(ca).not.toBe(cb);
  const mine=await app.request('/api/my/reservations',{headers:{Cookie:cb}}); expect((await mine.json() as {reservations:unknown[]}).reservations).toEqual([]);
  const own=await app.request('/api/my/reservations',{headers:{Cookie:ca}}); expect((await own.json() as {reservations:unknown[]}).reservations).toHaveLength(1);
  const reset=await app.request('/api/session/reset',{method:'POST',headers:{Cookie:ca}}); const next=cookie(reset);
  expect(next).not.toBe(ca); expect((await reset.json() as {user:{id:string}}).user.id).not.toBe(av.user.id);
  const revoked=await app.request('/api/my/reservations',{headers:{Cookie:ca}}); expect((await revoked.json() as {reservations:unknown[]}).reservations).toEqual([]);
});
it('returns health and a unified 404 envelope', async () => {
  const app=createApp({db,now}); expect((await app.request('/api/health')).status).toBe(200);
  const r=await app.request('/api/missing'); expect(r.status).toBe(404); expect(await r.json()).toEqual({error:{code:'not_found',message:'资源不存在'}});
});
it('serves the session API over a real ephemeral HTTP port',async()=>{
  const app=createApp({db,now});let boundPort=0;let server:ReturnType<typeof serve>|undefined;
  const ready=new Promise<number>(resolve=>{server=serve({fetch:app.fetch,port:0,hostname:'127.0.0.1'},info=>resolve(info.port));});
  try {
    boundPort=await ready;
    const response=await fetch(`http://127.0.0.1:${boundPort}/api/session`);
    expect(response.status).toBe(200);expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    expect((await response.json() as {created:boolean}).created).toBe(true);
  } finally { if(server)await new Promise<void>(resolve=>server!.close(()=>resolve())); }
});
