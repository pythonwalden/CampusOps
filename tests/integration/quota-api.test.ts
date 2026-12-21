import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { openDb, type Db } from '../../server/db';
import { ensureSeed } from '../../server/seed';
import { createApp } from '../../server/api/app';
import { reserveModelCall } from '../../server/llm/quota';
import { removeDir, tempDir } from '../helpers';

let db: Db;
let dir = '';
const fixed = () => new Date('2026-12-20T04:00:00Z');
type App = ReturnType<typeof createApp>;

function modelReply(content: string) {
  return Response.json({
    model: 'test-model',
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}

function stubOpenAI(fetcher?: (body: Record<string, unknown>, call: number) => Response | Promise<Response>) {
  let calls = 0;
  vi.stubEnv('LLM_PROVIDER', 'openai');
  vi.stubEnv('LLM_BASE_URL', 'http://llm.test/v1');
  vi.stubEnv('LLM_API_KEY', 'test-key');
  vi.stubEnv('LLM_MODEL', 'test-model');
  const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
    calls++;
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return fetcher ? fetcher(body, calls) : modelReply('这是一条来自测试模型的回答。');
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls: () => calls };
}

async function session(app: App) {
  const response = await app.request('/api/session');
  return response.headers.get('set-cookie')!.split(';')[0]!;
}

function post(app: App, url: string, cookie: string, body: unknown = {}) {
  return app.request(url, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const advisor = (app: App, cookie: string, question = '发烧了怎么请假？') =>
  post(app, '/api/advisor', cookie, { question });

beforeEach(() => {
  dir = tempDir('campusops-quota-api-');
  db = openDb(path.join(dir, 'quota-api.db'));
  ensureSeed(db, '2026-12-20', fixed());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  db.close();
  removeDir(dir);
});

describe('daily model quota at the API boundary', () => {
  it('shows the shared 0/5 budget in health and counts an advisor model reply', async () => {
    const model = stubOpenAI();
    const app = createApp({ db, now: fixed });
    const before = await (await app.request('/api/health')).json() as { dailyQuota: unknown };
    expect(before.dailyQuota).toEqual({ date: '2026-12-20', limit: 5, used: 0, remaining: 5 });

    const cookie = await session(app);
    const response = await advisor(app, cookie);
    const body = await response.json() as { mode: string; dailyQuota: unknown };
    expect(response.status).toBe(200);
    expect(body.mode).toBe('model');
    expect(body.dailyQuota).toEqual({ date: '2026-12-20', limit: 5, used: 1, remaining: 4 });
    const after = await (await app.request('/api/health')).json() as { dailyQuota: unknown };
    expect(after.dailyQuota).toEqual({ date: '2026-12-20', limit: 5, used: 1, remaining: 4 });
    expect(model.calls()).toBe(1);
  });

  it('shares the five requests across all users and across advisor + agent, then stops before upstream', async () => {
    const model = stubOpenAI((body) => modelReply(
      Array.isArray(body.tools) && body.tools.length > 0 ? '目前没有可以登记的完整方案。' : '这是一条来自测试模型的回答。',
    ));
    const app = createApp({ db, now: fixed });
    const a = await session(app), b = await session(app), c = await session(app);

    expect((await advisor(app, a)).status).toBe(200);
    const run = await post(app, '/api/runs?wait=1', a, { message: '帮我看看空教室' });
    expect(await run.json()).toMatchObject({ run: { status: 'SUCCEEDED' } });
    expect(model.calls()).toBe(2);
    for (let i = 0; i < 3; i++) expect((await advisor(app, b)).status).toBe(200);
    expect(model.calls()).toBe(5);
    expect(await (await app.request('/api/health')).json()).toMatchObject({
      dailyQuota: { limit: 5, used: 5, remaining: 0 },
    });

    const blocked = await advisor(app, c, '校园卡丢了怎么办？');
    const blockedBody = await blocked.json() as { mode: string; notice: string; dailyQuota: { remaining: number } };
    expect(blocked.status).toBe(200);
    expect(blockedBody.mode).toBe('handbook');
    expect(blockedBody.notice).toContain('额度');
    expect(blockedBody.dailyQuota.remaining).toBe(0);
    expect(model.calls()).toBe(5);

    const blockedRun = await post(app, '/api/runs?wait=1', c, { message: '帮我约个房间' });
    const failed = await blockedRun.json() as { run: { status: string; error: { code: string; message: string } } };
    expect(failed.run.status).toBe('FAILED');
    expect(failed.run.error.code).toBe('budget');
    expect(failed.run.error.message).toContain('5');
    expect(model.calls()).toBe(5);
  });

  it('counts each failed upstream attempt and retry, and never sends the sixth request', async () => {
    const model = stubOpenAI(() => { throw new Error('network down'); });
    const app = createApp({ db, now: fixed });
    const cookie = await session(app);

    const first = await (await advisor(app, cookie)).json() as { mode: string; notice: string; dailyQuota: { used: number } };
    expect(first.mode).toBe('handbook');
    expect(first.notice).not.toContain('额度');
    expect(first.dailyQuota.used).toBe(2);
    expect(model.calls()).toBe(2);

    expect((await advisor(app, cookie)).status).toBe(200);
    expect(model.calls()).toBe(4);
    const third = await (await advisor(app, cookie)).json() as { mode: string; notice: string; dailyQuota: { used: number } };
    expect(third.mode).toBe('handbook');
    expect(third.notice).toContain('额度');
    expect(third.dailyQuota.used).toBe(5);
    expect(model.calls()).toBe(5);

    await advisor(app, cookie);
    expect(model.calls()).toBe(5);
  });

  it('stops an agent before the next turn if the shared bucket runs out mid-conversation', async () => {
    const now = fixed();
    for (let i = 0; i < 4; i++) expect(reserveModelCall(db, now)).toBe(true);
    const model = stubModelWithToolCall();
    const app = createApp({ db, now: fixed });
    const cookie = await session(app);
    const startedResponse = await post(app, '/api/runs?wait=1', cookie, { message: '明天想约个研讨间' });
    const started = await startedResponse.json() as { run: { run_id: string; status: string } };
    expect(started.run.status).toBe('NEEDS_INPUT');
    expect(model.calls()).toBe(1);

    const continued = await post(app, `/api/runs/${started.run.run_id}/messages?wait=1`, cookie, { message: '用途是小组讨论' });
    const result = await continued.json() as { run: { status: string; error: { code: string; message: string } } };
    expect(result.run.status).toBe('FAILED');
    expect(result.run.error.code).toBe('budget');
    expect(result.run.error.message).toContain('5');
    expect(model.calls()).toBe(1);
    expect(await (await app.request('/api/health')).json()).toMatchObject({
      dailyQuota: { limit: 5, used: 5, remaining: 0 },
    });
  });
});

function stubModelWithToolCall() {
  return stubOpenAI(() => Response.json({
    model: 'test-model',
    choices: [{
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'ask_user', arguments: JSON.stringify({ question: '用途是什么？', missing: ['purpose'] }) } }],
      },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  }));
}
