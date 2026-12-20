import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { createApp } from '../../server/api/app';
import type { LlmProvider } from '../../shared/llm';
import { removeDir, tempDir } from '../helpers';

let db: Db, dir: string;
const fixed = () => new Date('2026-12-20T04:00:00Z');
beforeEach(() => {
  dir = tempDir('campusops-advisor-');
  db = openDb(path.join(dir, 'advisor.db'));
  ensureSeed(db, '2026-12-20', fixed());
});
afterEach(() => { db.close(); removeDir(dir); });

const neverCalled: LlmProvider = { id: 'mock', model: 'mock', chat: async () => { throw new Error('chat should not be called'); } };

async function ask(app: ReturnType<typeof createApp>, question: string) {
  return app.request('/api/advisor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  });
}

it('answers a rule question from the synthetic handbook without a real model', async () => {
  const res = await ask(createApp({ db, now: fixed, provider: { id: 'mock', model: 'mock', chat: async () => { throw new Error('mock should not call chat'); } } }), '发烧了怎么请假？');
  expect(res.status).toBe(200);
  const body = await res.json() as { answer: string; mode: string; references: Array<{ id: string; title: string }>; notice: string };
  expect(body.mode).toBe('handbook');
  expect(body.references[0]?.id).toBe('leave');
  expect(body.answer).toContain('请假');
  expect(body.notice).toContain('非官方');
});

it('does not call a model for questions the handbook cannot support', async () => {
  let called = 0;
  const app = createApp({ db, now: fixed, provider: { id: 'real', model: 'fake', chat: async () => { called++; throw new Error('not expected'); } } });
  const res = await ask(app, '火星上的食堂几点开门？');
  expect(res.status).toBe(200);
  const body = await res.json() as { mode: string; references: unknown[]; answer: string };
  expect(called).toBe(0);
  expect(body.mode).toBe('handbook');
  expect(body.references).toEqual([]);
  expect(body.answer).toContain('没有收录');
});

it('uses the model without tools for supported questions and falls back on failure', async () => {
  const seen: Array<Parameters<LlmProvider['chat']>[0]> = [];
  const model: LlmProvider = { id: 'fake', model: 'fake-1', chat: async (request) => {
    seen.push(request);
    return { message: { role: 'assistant', content: '先联系辅导员请假，再跟任课老师确认缺课安排。' }, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, model: 'fake-1', finish_reason: 'stop', duration_ms: 1 };
  } };
  const res = await ask(createApp({ db, now: fixed, provider: model }), '校园卡丢了怎么办');
  const body = await res.json() as { mode: string; answer: string; references: Array<{ id: string }> };
  expect(res.status).toBe(200);
  expect(body.mode).toBe('model');
  expect(body.references[0]?.id).toBe('card');
  expect(seen).toHaveLength(1);
  expect(seen[0]?.tools).toEqual([]);

  const broken = createApp({ db, now: fixed, provider: { ...model, chat: async () => { throw new Error('gateway down'); } } });
  const fallback = await ask(broken, '校园卡丢了怎么办');
  expect((await fallback.json() as { mode: string; notice: string }).mode).toBe('handbook');
});

it('rejects missing or overly long questions and never reflects upstream details', async () => {
  const app = createApp({ db, now: fixed, provider: neverCalled });
  expect((await app.request('/api/advisor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(400);
  expect((await ask(app, '问'.repeat(301))).status).toBe(400);
});
