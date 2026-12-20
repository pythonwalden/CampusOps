import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunView, ReservationView, ErrandView, HealthView, AvailabilityBlock, AvailabilityRoom, AvailabilityView } from '../shared/api';
import { AvailabilityBoard } from './components/AvailabilityBoard';
import { initialBoardDate } from './lib/dates';
import './style.css';

const examples = [
  '明天下午 15:00 优先约 4 人研讨间 2 小时，要插座；没有就改 16:00。用途是小组讨论。顺便从图书馆取一份材料送到 A03 公寓，跑腿费 6 元，17:30 前送到。',
  '明天 15:00 约 4 人研讨间两小时，用途是小组讨论。若没有插座场地，先告诉我有哪些可选时间，不要自行改时段。',
  '帮我发布一单跑腿：从图书馆取一份材料送到 A03，跑腿费 6 元。',
];
const titles: Record<string, string> = { PLANNING: '正在编排', NEEDS_INPUT: '等待补充', AWAITING_CONFIRMATION: '待你确认', SUCCEEDED: '已核验提交', BLOCKED: '确认受阻', FAILED: '规划失败', CANCELLED: '已取消' };
const labels: Record<string, string> = { user: '需求', assistant: '编排', tool_call: '工具调用', tool_result: '工具返回', validation: '校验', pending: '待确认', confirmation: '人工确认', commit: '事务提交', error: '错误', system: '系统' };
const pretty = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null';
const money = (v: number) => `¥${v.toFixed(2)}`;
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: { message?: string } }).error?.message ?? `请求失败 (${response.status})`);
  return body as T;
}
const post = (url: string, body: unknown = {}) => api<RunView>(url, { method: 'POST', body: JSON.stringify(body) });

function App() {
  const [view, setView] = useState<'dispatch' | 'review'>('dispatch');
  const [message, setMessage] = useState('');
  const [run, setRun] = useState<RunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mine, setMine] = useState<{ reservations: ReservationView[]; errands: ErrandView[] }>({ reservations: [], errands: [] });
  const [providerMode, setProviderMode] = useState<'mock' | 'real' | null>(null);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [today, setToday] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [availability, setAvailability] = useState<AvailabilityView | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState('');
  const [boardTick, setBoardTick] = useState(0);
  const pending = run?.run.status === 'AWAITING_CONFIRMATION';
  const statusTitle = run?.run.status === 'SUCCEEDED' && !run.receipt ? '已完成查询' : (run ? titles[run.run.status] ?? run.run.status : '待命');
  const locked = busy || run?.run.status === 'PLANNING';
  const refreshMine = async () => {
    try { const [r, e] = await Promise.all([api<{ reservations: ReservationView[] }>('/api/my/reservations'), api<{ errands: ErrandView[] }>('/api/my/errands')]); setMine({ reservations: r.reservations, errands: e.errands }); }
    catch (e) { setError(e instanceof Error ? e.message : '读取记录失败'); }
  };
  useEffect(() => { void refreshMine(); }, []);
  useEffect(() => {
    void api<HealthView>('/api/health').then(h => {
      setProviderMode(h.llm.provider === 'mock' ? 'mock' : 'real');
      setToday(h.time.today);
      setSelectedDate(prev => prev || initialBoardDate(h.time.today, h.time.now));
    }).catch(e => setError(e instanceof Error ? e.message : '读取服务模式失败'));
  }, []);
  useEffect(() => {
    if (!selectedDate) return;
    let cancelled = false;
    setBoardLoading(true);
    void api<AvailabilityView>(`/api/availability?date=${encodeURIComponent(selectedDate)}`)
      .then(view => { if (cancelled) return; setAvailability(view); setToday(view.today); setBoardError(''); })
      .catch(e => { if (!cancelled) setBoardError(e instanceof Error ? e.message : '读取场地余量失败'); })
      .finally(() => { if (!cancelled) setBoardLoading(false); });
    return () => { cancelled = true; };
  }, [selectedDate, boardTick]);
  useEffect(() => {
    if (!run || run.run.status !== 'PLANNING') return;
    const id = run.run.run_id;
    const timer = window.setInterval(() => { void api<RunView>(`/api/runs/${id}`).then(setRun).catch(e => { setError(e.message); window.clearInterval(timer); }); }, 450);
    return () => window.clearInterval(timer);
  }, [run?.run.run_id, run?.run.status]);
  const execute = async (fn: () => Promise<RunView>) => { setBusy(true); setError(''); try { const next = await fn(); setRun(next); setExpanded([]); } catch (e) { setError(e instanceof Error ? e.message : '操作失败'); } finally { setBusy(false); } };
  const submit = () => { if (!message.trim()) return; void execute(() => post('/api/runs', { message: message.trim() })); };
  const followup = (value: string) => { if (!run) return; void execute(() => post(`/api/runs/${run.run.run_id}/messages`, { message: value })); setMessage(''); };
  const confirm = async () => {
    if (!run?.confirmation_token) return;
    setBusy(true); setError('');
    try { await api(`/api/runs/${run.run.run_id}/confirm`, { method: 'POST', body: JSON.stringify({ confirmation_token: run.confirmation_token }) }); setRun(await api(`/api/runs/${run.run.run_id}`)); await refreshMine(); setBoardTick(t => t + 1); }
    catch (e) { setError(e instanceof Error ? e.message : '确认失败'); try { setRun(await api(`/api/runs/${run.run.run_id}`)); } catch { /* retain useful local error */ } }
    finally { setBusy(false); }
  };
  const cancel = () => { if (run) void execute(() => post(`/api/runs/${run.run.run_id}/cancel`)); };
  const retry = () => { if (run) void execute(() => post(`/api/runs/${run.run.run_id}/retry`)); };
  const reset = async () => { setBusy(true); setError(''); try { await api('/api/session/reset', { method: 'POST' }); setRun(null); setMessage(''); setMine({ reservations: [], errands: [] }); await refreshMine(); } catch (e) { setError(e instanceof Error ? e.message : '重置失败'); } finally { setBusy(false); } };
  const actions = run?.pending_actions.filter(a => a.status === 'pending') ?? [];
  const receipt = run?.receipt;
  const isError = run && ['BLOCKED', 'FAILED', 'CANCELLED'].includes(run.run.status);
  const duration = useMemo(() => run?.run.duration_ms ?? 0, [run?.run.duration_ms]);
  const pickSlot = (room: AvailabilityRoom, block: AvailabilityBlock) => {
    if (locked) return;
    const needs = room.amenities.includes('outlets') ? '，需要插座' : '';
    setMessage(`${selectedDate} ${block.start}–${block.end}，预约${room.name}（${room.capacity} 人，用途：小组讨论${needs}）。`);
    document.getElementById('request')?.focus();
  };
  return <main className="shell">
    <header className="topbar"><a className="wordmark" href="#top" onClick={() => setView('dispatch')}><span className="seal">C<span>·</span>O</span><span>CAMPUS<span className="wordmark-light">OPS</span><small>校 园 服 务 调 度</small></span></a><div className="top-meta"><span className="mode"><i />{providerMode === 'mock' ? '规则模拟 · 本地演示' : providerMode === 'real' ? '真实模型 · 服务端调用' : '正在读取服务模式…'}</span><button className="quiet reset" onClick={reset} disabled={locked}>重置会话 ↻</button></div></header>
    <div className="notice"><span>独立作品</span><b> / </b>合成数据 · 非官方 · 演示记录不会连接真实校园服务</div>
    <section className="hero" id="top"><div className="eyebrow"><span>01</span> DISPATCH DESK <span className="line" /></div><div className="hero-title"><h1>校园事务，<br /><em>先排清楚。</em></h1><p>说清楚要办的事。Agent 查询可用资源、整理方案；<br className="desktop" />每一项写入，都等你核对后亲自确认。</p></div><div className="composer"><label htmlFor="request">调度需求 <span>自然语言 · 最多 500 字</span></label><textarea id="request" value={message} onChange={e => setMessage(e.target.value)} placeholder="例如：明天下午约一个研讨间……" maxLength={500} disabled={!!locked} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(); }} /><div className="compose-foot"><span>{message.length} / 500 <kbd>⌘</kbd><kbd>↵</kbd> 提交</span><button className="primary" disabled={!message.trim() || !!locked} onClick={submit}>{locked ? '正在处理…' : '开始编排'} <span>↗</span></button></div><div className="examples"><span>试一个</span>{examples.map((x, i) => <button key={i} onClick={() => setMessage(x)} disabled={!!locked}><b>0{i + 1}</b>{['双事务 · 备选时间', '只问可约时段', '缺少截止时间'][i]}<span>↗</span></button>)}</div></div></section>
    {selectedDate && <div id="availability" className="availability-wrap"><AvailabilityBoard view={availability} selectedDate={selectedDate} today={today} loading={boardLoading} error={boardError} onSelectDate={setSelectedDate} onRetry={() => setBoardTick(t => t + 1)} onPick={pickSlot} /></div>}
    <div className="section-divider"><span>LIVE RUN / 工作区</span><span>{run ? `RUN-${String(run.run.seq).padStart(4, '0')}` : '等待调度输入'}</span></div>
    <section className="workspace">
      <article className="paper order"><div className="paper-head"><span>调 度 单 <small>DISPATCH ORDER</small></span><span className={`status ${isError ? 'bad' : receipt ? 'good' : pending ? 'warm' : ''}`}>{statusTitle}</span></div>
        {!run ? <div className="empty"><div className="empty-mark">01<span>—</span></div><h2>还没有进行中的调度</h2><p>从上方写下需求，方案、确认与执行记录<br />都会在这里按真实状态展开。</p></div> : <><div className="run-summary"><div><span>请求编号</span><b className="mono">RUN-{String(run.run.seq).padStart(4, '0')}</b></div><div><span>调度状态</span><b>{statusTitle}</b></div><div><span>用时</span><b className="mono">{duration} ms</b></div></div><div className="quoted"><span>原始需求</span><p>{String((run.steps.find(s => s.type === 'user')?.data as { message?: string } | undefined)?.message ?? '')}</p></div>{run.run.model_note && <div className="model-note"><span>方案说明 · 尚非执行结果</span><p>{run.run.model_note}</p></div>}
        {run.run.question && <form className="question" onSubmit={e => { e.preventDefault(); followup(message); }}><label>{run.run.question}</label><div><input value={message} onChange={e => setMessage(e.target.value)} placeholder="补充必要信息" disabled={!!locked} /><button className="primary" disabled={!message.trim() || !!locked}>补充 ↗</button></div><small>将追加到当前运行，保留此前上下文。</small></form>}
        {actions.length > 0 && <div className="actions"><div className="awaiting"><span>!</span><div><b>待确认方案</b><small>尚未写入数据库；请核对每一项</small></div></div>{actions.map(a => <ActionCard key={a.id} action={a} />)}<div className="confirm-actions"><button className="confirm" disabled={!!locked || !run.confirmation_token} onClick={confirm}>核对无误，确认执行 <span>→</span></button><button className="cancel" disabled={!!locked} onClick={cancel}>取消本方案</button></div><p className="gate-note">确认后服务端会在一个事务中复核并提交。出现冲突时整单回滚。</p></div>}
        {receipt && <div className="receipt"><div className="receipt-title"><span>✓</span><div><b>已提交到事务</b><small>结果由数据库记录生成，不由模型生成</small></div></div><div className="receipt-ref mono">RCP · {receipt.run_seq} · {time(receipt.committed_at)}</div>{receipt.reservations.map(r => <div className="receipt-row" key={r.reservation_id}><span>预约 · {r.room_name}</span><b>{r.date}　{r.start}–{r.end} · {r.party_size} 人</b><small>{r.location} / {r.purpose}</small><code>{r.reservation_id}</code></div>)}{receipt.errands.map(e => <div className="receipt-row" key={e.errand_id}><span>跑腿 · {e.item}</span><b>{e.pickup} → {e.dropoff}</b><small>{e.deadline} 前　·　{money(e.reward_yuan)}</small><code>{e.errand_id}</code></div>)}</div>}
        {run.run.status === 'BLOCKED' && <div className="failure"><b>整单没有写入</b><p>{run.run.error?.message ?? '确认时资源状态发生变化，事务已回滚。'}</p><button onClick={retry} disabled={!!locked}>让 Agent 重新安排 ↻</button><small>新方案仍需重新确认；旧确认凭证已经作废。</small></div>}{run.run.status === 'FAILED' && <div className="failure"><b>规划未能完成</b><p>{run.run.error?.message ?? '服务未返回可验证的结果。'}</p><button onClick={retry} disabled={!!locked}>重试规划 ↻</button></div>}{run.run.status === 'CANCELLED' && <div className="failure"><b>方案已取消</b><p>本次操作未写入任何预约或跑腿记录。</p></div>}
        </>}</article>
      <aside className="trace"><div className="trace-head"><div><span className="eyebrow"><span>02</span> EXECUTION TRACE</span><h2>执行记录</h2></div><span className="trace-count">{run ? `${String(run.steps.length).padStart(2, '0')} STEPS` : 'NO RUN'}</span></div>{!run ? <div className="trace-empty"><span>—</span><p>等待运行<br />每一步都会依序留痕</p></div> : <ol className="trace-list">{run.steps.map((s, i) => <li className={s.status === 'error' ? 'trace-error' : ''} key={`${s.seq}-${s.type}`}><span className="trace-number">{String(i + 1).padStart(2, '0')}</span><div className="trace-body"><div className="trace-line"><b>{labels[s.type] ?? s.type}</b><span>{s.duration_ms === null ? '—' : `${s.duration_ms} ms`}</span></div><p>{s.summary}</p><details open={expanded.includes(s.seq)} onToggle={e => setExpanded(v => (e.currentTarget.open ? [...new Set([...v, s.seq])] : v.filter(x => x !== s.seq)))}><summary>查看结构化数据 <span>＋</span></summary><pre>{pretty(s.data)}</pre></details></div></li>)}</ol>}{run && <div className="trace-foot"><span>本地会话 · 仅本浏览器可见</span><span>{run.llm_mode === 'mock' ? 'MOCK' : 'REAL'} / {run.run.provider ?? 'provider'}</span></div>}</aside>
    </section>
    {error && <div role="alert" className="error-banner"><b>请求未完成</b><span>{error}</span><button onClick={() => setError('')} aria-label="关闭错误">×</button></div>}
    <section className="records"><div className="records-heading"><div className="eyebrow"><span>03</span> PERSONAL LEDGER</div><h2>我的事务<span>属于当前匿名演示会话</span></h2><button className="quiet" onClick={refreshMine} disabled={!!busy}>刷新列表 ↻</button></div><div className="record-columns"><RecordList title="我的预约" code="RESERVATIONS" empty="还没有预约记录。待确认的方案不会出现在这里。" items={mine.reservations.map(x => ({ id: x.reservation_id, main: x.room_name, detail: `${x.date} · ${x.start}–${x.end} · ${x.party_size} 人`, status: x.status === 'active' ? '有效' : '已取消' }))} /><RecordList title="我的跑腿" code="ERRANDS" empty="还没有跑腿记录。确认提交后会从数据库显示在这里。" items={mine.errands.map(x => ({ id: x.errand_id, main: `${x.pickup} → ${x.dropoff}`, detail: `${x.item} · ${x.deadline} 前 · ${money(x.reward_yuan)}`, status: x.status === 'open' ? '进行中' : '已取消' }))} /></div></section>
    <section className="review"><span>04 / REVIEW</span><p>规则先行，权限有界，提交可查。</p><button onClick={() => setView(view === 'review' ? 'dispatch' : 'review')}>{view === 'review' ? '返回调度台 ↑' : '评测与设计 ↗'}</button></section>
    {view === 'review' && <div className="review-panel"><button className="review-close" onClick={() => setView('dispatch')}>关闭 ×</button><span className="eyebrow">DESIGN NOTES / 设计记录</span><h2>Agent 负责编排，<br />事务边界由系统守住。</h2><p>每个写操作先成为待确认方案。确认接口在 SQLite 单事务里重新校验所有动作，失败整单回滚。回执按已提交数据库行生成，模型文案从不替代业务事实。</p><div className="principles"><div><b>01 / 有边界</b><p>匿名会话隔离；写入前必须由用户确认。</p></div><div><b>02 / 可核对</b><p>每次工具调用、参数校验和事务结果按序记录。</p></div><div><b>03 / 诚实呈现</b><p>模拟规则只覆盖有限演示路径，不代表真实模型能力。</p></div></div><div className="eval-status"><span>当前验证状态</span><b>自动化测试与 HTTP 评测结果</b><p>完整数字与各场景断言见仓库 <code>docs/STATUS.md</code>；评测在本地规则模拟模式运行，未调用真实模型。</p><p>设计依据：<code>docs/superpowers/specs/2026-12-20-campusops-design.md</code>（批准规格，不作更改）。</p></div><p className="review-links">独立作品 · 合成校园数据 · 非官方系统</p></div>}
    <footer><span>CampusOps <i>·</i> 校园服务调度台</span><span>INDEPENDENT / SYNTHETIC DATA / UNOFFICIAL</span></footer>
  </main>;
}
function ActionCard({ action }: { action: RunView['pending_actions'][number] }) {
  const p = action.params as Record<string, unknown>;
  if (action.action_type === 'reserve_room') return <div className="action-card"><span>01 / 场地预约</span><h3>{String(p.room_id)}</h3><div className="action-grid"><div><small>日期</small><b>{String(p.date)}</b></div><div><small>时段</small><b>{String(p.start)} — {String(p.end)}</b></div><div><small>人数</small><b>{String(p.party_size)} 人</b></div><div><small>用途</small><b>{String(p.purpose)}</b></div></div><code>{String(p.room_id)}</code></div>;
  if (action.action_type === 'create_errand') return <div className="action-card"><span>02 / 发布跑腿</span><h3>{String(p.item)}</h3><div className="action-grid"><div><small>取件</small><b>{String(p.pickup)}</b></div><div><small>送达</small><b>{String(p.dropoff)}</b></div><div><small>跑腿费</small><b>{money(Number(p.reward_yuan))}</b></div><div><small>送达时间</small><b>{String(p.deadline)}</b></div></div></div>;
  return <div className="action-card"><span>待确认操作</span><pre>{pretty(p)}</pre></div>;
}
function RecordList({ title, code, empty, items }: { title: string; code: string; empty: string; items: Array<{ id: string; main: string; detail: string; status: string }> }) {
  return <article className="record-list"><div className="record-title"><h3>{title}</h3><span>{code}</span></div>{items.length === 0 ? <p className="record-empty">{empty}</p> : items.map(x => <div className="record-item" key={x.id}><div><b>{x.main}</b><small>{x.detail}</small><code>{x.id}</code></div><span>{x.status}</span></div>)}</article>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
