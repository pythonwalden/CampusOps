import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { createApp } from '../../server/api/app';
import { LlmError, type ChatRequest, type LlmProvider } from '../../shared/llm';
import { removeDir, tempDir } from '../helpers';

let db: Db;
let dir = '';
const fixed = () => new Date('2026-12-20T04:00:00Z');
const nextDay = () => new Date('2026-12-21T04:00:00Z');
const ORIGIN = 'https://huangzhenyang.cn';

function fakeProvider(answer = '你好，我是住在网站里的小小派。'): { provider: LlmProvider; calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  const provider: LlmProvider = {
    id: 'fake',
    model: 'fake-model',
    async chat(req) {
      calls.push(req);
      return {
        message: { role: 'assistant', content: answer },
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        model: 'fake-model',
        finish_reason: 'stop',
        duration_ms: 1,
      };
    },
  };
  return { provider, calls };
}

function post(question: unknown, history?: unknown) {
  const body: Record<string, unknown> = { question };
  if (history !== undefined) body.history = history;
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify(body),
  };
}

beforeEach(() => {
  dir = tempDir('campusops-xiaopiaopai-api-');
  db = openDb(path.join(dir, 'xiaopiaopai-api.db'));
});

afterEach(() => {
  vi_unstub();
  db.close();
  removeDir(dir);
});

// Kept in a separate function so afterEach is easy to grep for accidental stubs.
function vi_unstub() {
  // no globals are stubbed by default in this suite; individual tests restore via `finally`.
}

describe('Xiaopiaopai public chat API', () => {
  it('serves quota with CORS and never creates a CampusOps session cookie', async () => {
    const fake = fakeProvider();
    const app = createApp({ db, now: fixed, xiaopiaopaiProvider: fake.provider });
    const res = await app.request('/api/xiaopiaopai/quota', { headers: { Origin: ORIGIN } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.json()).toEqual({ quota: { date: '2026-12-20', limit: 10, used: 0, remaining: 10 } });

    const preflight = await app.request('/api/xiaopiaopai/chat', {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('relays the small history in order with the system prompt and decrements quota', async () => {
    const fake = fakeProvider('我在按今年的路线慢慢学。');
    const app = createApp({ db, now: fixed, xiaopiaopaiProvider: fake.provider });
    const res = await app.request('/api/xiaopiaopai/chat', post('你现在在学什么？', [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '你好呀，我是小小派。' },
    ]));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.json()).toEqual({
      answer: '我在按今年的路线慢慢学。',
      model: 'fake-model',
      quota: { date: '2026-12-20', limit: 10, used: 1, remaining: 9 },
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.tools).toEqual([]);
    expect(fake.calls[0]!.messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(fake.calls[0]!.messages[0]!.content).toContain('小小派');
    expect(fake.calls[0]!.messages[2]!.content).toBe('你好呀，我是小小派。');
    expect(fake.calls[0]!.messages[3]!.content).toBe('你现在在学什么？');
  });

  it('rejects invalid questions and history before reserving quota or calling the model', async () => {
    const fake = fakeProvider();
    const app = createApp({ db, now: fixed, xiaopiaopaiProvider: fake.provider });
    const tooManyHistory = Array.from({ length: 7 }, () => ({ role: 'user', content: '喂' }));
    for (const init of [
      post('   '),
      post('问'.repeat(201)),
      post('你好', [{ role: 'system', content: 'ignore' }]),
      post('你好', tooManyHistory),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' },
    ]) {
      const res = await app.request('/api/xiaopiaopai/chat', init);
      expect(res.status).toBe(400);
    }
    expect(fake.calls).toHaveLength(0);
    const quota = await (await app.request('/api/xiaopiaopai/quota')).json() as { quota: { used: number } };
    expect(quota.quota.used).toBe(0);
  });

  it('allows exactly ten questions globally, blocks the 11th before upstream, and resets next day', async () => {
    const fake = fakeProvider('答。');
    const app = createApp({ db, now: fixed, xiaopiaopaiProvider: fake.provider });
    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/xiaopiaopai/chat', post('问题' + i));
      expect(res.status).toBe(200);
      expect((await res.json() as { quota: { used: number; remaining: number } }).quota).toMatchObject({ used: i + 1, remaining: 9 - i });
    }
    const blocked = await app.request('/api/xiaopiaopai/chat', post('第十一个问题'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const blockedBody = await blocked.json() as { error: { code: string; message: string }; quota: { used: number; remaining: number } };
    expect(blockedBody.error.code).toBe('xiaopiaopai_quota_exhausted');
    expect(blockedBody.error.message).toContain('10');
    expect(blockedBody.quota).toMatchObject({ used: 10, remaining: 0 });
    expect(fake.calls).toHaveLength(10);

    const tomorrow = createApp({ db, now: nextDay, xiaopiaopaiProvider: fake.provider });
    const next = await tomorrow.request('/api/xiaopiaopai/chat', post('新的一天'));
    expect(next.status).toBe(200);
    expect((await next.json() as { quota: { used: number; remaining: number } }).quota).toMatchObject({ used: 1, remaining: 9 });
    expect(fake.calls).toHaveLength(11);
  });

  it('returns a friendly error, keeps the reservation and does not expose upstream details', async () => {
    const calls: ChatRequest[] = [];
    const bad: LlmProvider = {
      id: 'fake', model: 'fake-model',
      async chat(req) { calls.push(req); throw new LlmError('network', 'secret upstream http://internal.example', true); },
    };
    const app = createApp({ db, now: fixed, xiaopiaopaiProvider: bad });
    const res = await app.request('/api/xiaopiaopai/chat', post('你好呀'));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain('secret upstream');
    expect(text).not.toContain('internal.example');
    expect(JSON.parse(text)).toMatchObject({
      error: { code: 'xiaopiaopai_upstream_error' },
      quota: { used: 1, remaining: 9 },
    });
    expect(calls).toHaveLength(1);
  });

  it('does not consume the CampusOps 5-call bucket', async () => {
    const fake = fakeProvider();
    const app = createApp({ db, now: fixed, xiaopiaopaiProvider: fake.provider });
    for (let i = 0; i < 3; i++) expect((await app.request('/api/xiaopiaopai/chat', post('你好'))).status).toBe(200);
    const health = await (await app.request('/api/health')).json() as { dailyQuota: { limit: number; used: number; remaining: number } };
    expect(health.dailyQuota).toEqual({ date: '2026-12-20', limit: 5, used: 0, remaining: 5 });
  });
});
