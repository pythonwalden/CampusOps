import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import type { RunView } from '../shared/api';
import type { ChatResult, ToolCall } from '../shared/llm';
import { openDb } from '../server/db';
import { ensureSeed } from '../server/seed';
import { todayStr, addDays } from '../server/clock';
import { createApp } from '../server/api/app';
import { ScriptedMockProvider, assistant } from '../server/llm/mock';
import { tempDir, removeDir } from '../tests/helpers';
import scenarios from './scenarios.json';

type Scenario = {
  id: string;
  category: string;
  input: string;
  script: Array<{ tool?: string; args?: Record<string, unknown>; tools?: Array<{ tool: string; args?: Record<string, unknown> }>; text?: string; error?: string }>;
  followups?: string[];
  operation?: 'confirm' | 'confirmTwice' | 'cancel';
  checkCrossSession?: boolean;
  competitor?: { tool: string; args: Record<string, unknown> };
  expect: Record<string, unknown>;
};
type EvaluationResult = {
  id: string; category: string; passed: boolean; duration_ms: number;
  http: Array<{ operation: string; status: number; duration_ms: number }>;
  assertions: Array<{ key: string; expected: unknown; actual: unknown; passed: boolean }>;
  actual?: Record<string, unknown>; raw_trace: unknown[]; final_status: string;
};
const cases = scenarios as Scenario[];
// 种子占用由「房间 + 日期」哈希生成，测试脚本里的 {{tomorrow}} 却写死了 14:00–15:00。
// 把评测时钟固定到已经验收过的日期，避免同一份确定性脚本明天因种子排班变化而失效；
// 报告里的 generated_at 仍取真实运行时间。
const FIXED_EVAL_NOW = new Date('2026-12-20T15:47:10.934Z');
const now = () => new Date(FIXED_EVAL_NOW);
const tomorrow = addDays(todayStr(now()), 1);
function expand(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('{{tomorrow}}', tomorrow);
  if (Array.isArray(value)) return value.map(expand);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expand(v)]));
  return value;
}
function scripted(script: Scenario['script']): ScriptedMockProvider {
  let index = 0;
  const callFor = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ id: `eval-call-${++index}`, type: 'function', function: { name, arguments: JSON.stringify(expand(args)) } });
  const turns = script.map((entry) => {
    if (entry.error) return new Error(entry.error);
    if (entry.tools?.length) return assistant(null, entry.tools.map(item => callFor(item.tool, item.args)));
    if (!entry.tool) return assistant(entry.text ?? '');
    return assistant(null, [callFor(entry.tool, entry.args)]);
  });
  return new ScriptedMockProvider(turns as Array<ChatResult | Error>);
}
function cookie(response: Response): string {
  const raw = response.headers.get('set-cookie');
  if (!raw) throw new Error('HTTP server did not create a session cookie');
  return raw.split(';')[0]!;
}
async function request<T>(base: string, route: string, session: string, method = 'GET', body?: unknown): Promise<{ status: number; body: T }> {
  const response = await fetch(`${base}${route}`, { method, headers: { Cookie: session, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() as T };
}
function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!;
}

async function evaluate(scenario: Scenario) {
  const started = performance.now(), directory = tempDir(`campusops-eval-${scenario.id}-`), db = openDb(path.join(directory, 'eval.sqlite'));
  ensureSeed(db, todayStr(now()), now());
  const app = createApp({ db, provider: scripted(scenario.script), now });
  let server: ReturnType<typeof serve> | undefined;
  const statuses: Array<{ operation: string; status: number; duration_ms: number }> = [];
  const hit = async <T>(base: string, route: string, session: string, method = 'GET', body?: unknown) => {
    const t = performance.now(); const result = await request<T>(base, route, session, method, body);
    statuses.push({ operation: `${method} ${route.split('?')[0]}`, status: result.status, duration_ms: Math.round(performance.now() - t) }); return result;
  };
  try {
    const base = await new Promise<string>((resolve) => { server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, info => resolve(`http://127.0.0.1:${info.port}`)); });
    const sessionResponse = await fetch(`${base}/api/session`), session = cookie(sessionResponse);
    const initial = await hit<RunView>(base, '/api/runs?wait=1', session, 'POST', { message: scenario.input });
    let view = initial.body;
    const initialId = view.run.run_id;
    let sameRun = true;
    for (const message of scenario.followups ?? []) {
      const continued = await hit<RunView>(base, `/api/runs/${initialId}/messages?wait=1`, session, 'POST', { message });
      view = continued.body; sameRun &&= view.run.run_id === initialId;
    }
    let confirmStatus: number | null = null, replayed = false;
    if (scenario.competitor && view.run.status === 'AWAITING_CONFIRMATION' && view.confirmation_token) {
      const rivalSession = cookie(await fetch(`${base}/api/session`));
      const rivalCall: ToolCall = { id: 'eval-competitor-call', type: 'function', function: { name: scenario.competitor.tool, arguments: JSON.stringify(expand(scenario.competitor.args)) } };
      const rivalApp = createApp({ db, provider: new ScriptedMockProvider([assistant(null, [rivalCall]), assistant('方案已整理好，请确认后执行。')]), now });
      // A second real HTTP listener represents an independent session while sharing this scenario's SQLite file.
      const rivalBase = await new Promise<string>((resolve) => { const rivalServer = serve({ fetch: rivalApp.fetch, port: 0, hostname: '127.0.0.1' }, info => resolve(`http://127.0.0.1:${info.port}`));
        setTimeout(() => rivalServer.close(), 1500).unref(); });
      const rivalPlan = await hit<RunView>(rivalBase, '/api/runs?wait=1', rivalSession, 'POST', { message: '安排同一时段' });
      if (rivalPlan.body.confirmation_token) await hit(rivalBase, `/api/runs/${rivalPlan.body.run.run_id}/confirm`, rivalSession, 'POST', { confirmation_token: rivalPlan.body.confirmation_token });
    }
    if (scenario.operation === 'confirm' || scenario.operation === 'confirmTwice') {
      if (view.confirmation_token) {
        const confirmed = await hit<{ status?: string; replayed?: boolean } | { error?: unknown }>(base, `/api/runs/${initialId}/confirm`, session, 'POST', { confirmation_token: view.confirmation_token });
        confirmStatus = confirmed.status;
        if (scenario.operation === 'confirmTwice' && confirmed.status === 200) {
          const repeated = await hit<{ replayed?: boolean }>(base, `/api/runs/${initialId}/confirm`, session, 'POST', { confirmation_token: view.confirmation_token }); replayed = repeated.body.replayed === true;
        }
      }
    } else if (scenario.operation === 'cancel' && view.run.status === 'AWAITING_CONFIRMATION') {
      await hit(base, `/api/runs/${initialId}/cancel`, session, 'POST', {});
    }
    const refreshed = await hit<RunView>(base, `/api/runs/${initialId}`, session); view = refreshed.body;
    const reservations = await hit<{ reservations: unknown[] }>(base, '/api/my/reservations', session);
    const errands = await hit<{ errands: unknown[] }>(base, '/api/my/errands', session);
    let crossSessionStatus: number | null = null;
    if (scenario.checkCrossSession) {
      const other = cookie(await fetch(`${base}/api/session`));
      crossSessionStatus = (await hit(base, `/api/runs/${initialId}`, other)).status;
    }
    const traceJson = JSON.stringify(view.steps);
    const actual: Record<string, unknown> = {
      status: view.run.status,
      receiptReservations: view.receipt?.reservations.length ?? 0,
      receiptErrands: view.receipt?.errands.length ?? 0,
      myReservations: reservations.body.reservations.length,
      myErrands: errands.body.errands.length,
      pendingTypes: view.pending_actions.filter(a => a.status === 'pending').map(a => a.action_type),
      traceHas: scenario.expect.traceHas ? view.steps.some(s => `${s.type} ${s.summary} ${JSON.stringify(s.data)}`.includes(String(scenario.expect.traceHas))) : null,
      sameRun: scenario.followups?.length ? sameRun : null,
      crossSessionStatus,
      confirmStatus,
      replayed,
      noWrites: reservations.body.reservations.length === 0 && errands.body.errands.length === 0,
      noTokenInTrace: !/confirmation_token|campusops_session/.test(traceJson),
    };
    const assertions = Object.entries(scenario.expect).map(([key, expected]) => ({ key, expected, actual: actual[key], passed: key === 'traceHas' ? actual.traceHas === true : Array.isArray(expected) ? JSON.stringify(expected) === JSON.stringify(actual[key]) : actual[key] === expected }));
    const rawTrace = view.steps.map(step => ({ seq: step.seq, type: step.type, status: step.status, summary: step.summary, data: step.data, duration_ms: step.duration_ms, created_at: step.created_at }));
    return { id: scenario.id, category: scenario.category, passed: assertions.every(a => a.passed), duration_ms: Math.round(performance.now() - started), http: statuses, assertions, actual, raw_trace: rawTrace, final_status: view.run.status };
  } catch (error) {
    return { id: scenario.id, category: scenario.category, passed: false, duration_ms: Math.round(performance.now() - started), http: statuses, assertions: [{ key: 'runner', expected: 'scenario completed', actual: error instanceof Error ? error.message : 'unknown', passed: false }], raw_trace: [], final_status: 'RUNNER_ERROR' };
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    db.close(); removeDir(directory);
  }
}

const results: EvaluationResult[] = [];
for (const scenario of cases) results.push(await evaluate(scenario));
const durations = results.map(r => r.duration_ms);
const summary = {
  mode: 'deterministic-scripted-mock',
  real_model_used: false,
  total: results.length,
  passed: results.filter(r => r.passed).length,
  failed: results.filter(r => !r.passed).length,
  by_category: Object.fromEntries([...new Set(results.map(r => r.category))].map(category => [category, { total: results.filter(r => r.category === category).length, passed: results.filter(r => r.category === category && r.passed).length, failed: results.filter(r => r.category === category && !r.passed).length }])),
  latency_ms: { p50: percentile(durations, .5), p95: percentile(durations, .95), total: Math.round(durations.reduce((a, b) => a + b, 0)) },
  generated_at: new Date().toISOString(),
};
const output = { summary, results };
mkdirSync('eval/results', { recursive: true });
writeFileSync('eval/results/latest.json', `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(summary));
if (summary.failed) process.exitCode = 1;
