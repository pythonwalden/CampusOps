import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunView, ReservationView, ErrandView, HealthView, AvailabilityBlock, AvailabilityRoom, AvailabilityView } from '../shared/api';
import { AvailabilityBoard } from './components/AvailabilityBoard';
import { Icon } from './components/Icons';
import { initialBoardDate } from './lib/dates';
import './style.css';

const examples = [
  { label: '约研讨间 + 跑腿', prompt: '明天下午 15:00 优先约 4 人研讨间 2 小时，要插座；没有就改 16:00。用途是小组讨论。顺便从图书馆取一份材料送到 A03 公寓，跑腿费 6 元，17:30 前送到。' },
  { label: '只查空档', prompt: '明天下午 15:00 想约 4 人研讨间 2 小时，要插座。先帮我看看有哪些空档，不用预约，也不要发跑腿。' },
  { label: '发跑腿', prompt: '帮我发布一单跑腿：从图书馆取一份材料送到 A03，跑腿费 6 元。' },
];
const titles: Record<string, string> = { PLANNING: '正在安排', NEEDS_INPUT: '等待补充', AWAITING_CONFIRMATION: '待你确认', SUCCEEDED: '已核验提交', BLOCKED: '确认受阻', FAILED: '安排未完成', CANCELLED: '已取消' };
const labels: Record<string, string> = { user: '需求', assistant: '助手', tool_call: '工具调用', tool_result: '工具返回', validation: '校验', pending: '待确认', confirmation: '人工确认', commit: '事务提交', error: '错误', system: '系统' };
const pretty = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null';
const money = (v: number) => `¥${v.toFixed(2)}`;
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });
const dateLabel = (isoDate: string) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(`${isoDate}T00:00:00`));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: { message?: string } }).error?.message ?? `请求失败 (${response.status})`);
  return body as T;
}
const post = (url: string, body: unknown = {}) => api<RunView>(url, { method: 'POST', body: JSON.stringify(body) });

function App() {
  const [message, setMessage] = useState('');
  const [run, setRun] = useState<RunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mine, setMine] = useState<{ reservations: ReservationView[]; errands: ErrandView[] }>({ reservations: [], errands: [] });
  const [providerMode, setProviderMode] = useState<'mock' | 'real' | null>(null);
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
  const execute = async (fn: () => Promise<RunView>) => { setBusy(true); setError(''); try { const next = await fn(); setRun(next); } catch (e) { setError(e instanceof Error ? e.message : '操作失败'); } finally { setBusy(false); } };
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
  const statusClass = receipt ? 'status--success' : pending || run?.run.status === 'NEEDS_INPUT' ? 'status--pending' : isError ? 'status--error' : run?.run.status === 'PLANNING' ? 'status--busy' : '';
  const requestText = String((run?.steps.find(s => s.type === 'user')?.data as { message?: string } | undefined)?.message ?? '');
  return <div className="app" id="top">
    <header className="site-header">
      <div className="topbar">
        <a className="wordmark" href="#top" aria-label="CampusOps 首页"><span className="brand-mark"><Icon name="board" size={20} /></span><span className="brand-name">CampusOps<small>校园事务</small></span></a>
        <nav className="main-nav" aria-label="页面导航"><a href="#request">办事</a><a href="#availability">场地空档</a><a href="#records">我的事务</a></nav>
        <div className="top-actions">
          <span className="mode"><i className={providerMode === 'real' ? 'is-real' : ''} />{providerMode === 'mock' ? '规则模拟 · 本地演示' : providerMode === 'real' ? '真实模型 · 服务端调用' : '正在读取服务模式…'}</span>
          <button className="link-button reset" onClick={reset} disabled={locked}><Icon name="refresh" size={14} />重置会话</button>
          <span className="avatar" aria-hidden="true">访</span>
        </div>
      </div>
    </header>
    <main className="shell">
      <section className="intro" aria-labelledby="intro-title">
        <div><h1 id="intro-title">今天要办什么？</h1><p>预约、跑腿，一句话说清。</p></div>
        {today && <div className="today-chip"><Icon name="calendar" size={16} /><span>今天 · {dateLabel(today)}</span></div>}
      </section>
      <div className="desk-grid">
        <div className="desk-main">
          <section className="card request-card" aria-labelledby="request-title">
            <div className="card-head"><label htmlFor="request" id="request-title" className="field-label"><span className="field-icon"><Icon name="arrow" size={17} /></span>需要办什么</label><span className="char-count">{message.length} / 500</span></div>
            <textarea id="request" value={message} onChange={e => setMessage(e.target.value)} placeholder="例如：明天下午约 4 人研讨间，2 小时，要插座。" maxLength={500} disabled={!!locked} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(); }} />
            <div className="compose-row"><span className="compose-hint"><kbd>Ctrl</kbd><span>+</span><kbd>Enter</kbd> 快速提交</span><button className="primary" disabled={!message.trim() || !!locked} onClick={submit}>{locked ? '正在处理…' : '开始安排'}<Icon name="arrow" size={17} /></button></div>
            <div className="examples"><span>试试</span>{examples.map(e => <button type="button" className="example-chip" key={e.label} onClick={() => setMessage(e.prompt)} disabled={!!locked}>{e.label}</button>)}</div>
          </section>
          {selectedDate && <section id="availability" aria-label="场地空档"><AvailabilityBoard view={availability} selectedDate={selectedDate} today={today} loading={boardLoading} error={boardError} onSelectDate={setSelectedDate} onRetry={() => setBoardTick(t => t + 1)} onPick={pickSlot} /></section>}
          {error && <div role="alert" className="error-banner"><span className="error-icon">!</span><span>{error}</span><button onClick={() => setError('')} aria-label="关闭错误">×</button></div>}
          <section className="card run-card" aria-live="polite">
            {!run ? <div className="run-empty"><span className="run-empty-icon"><Icon name="clock" size={18} /></span><span>提交需求后，方案和进度会出现在这里。</span></div> : <>
              <div className="run-head"><h2>{receipt ? '本单记录' : '办理进展'}</h2><span className={`status ${statusClass}`}>{statusTitle}</span></div>
              <div className="run-meta"><span className="run-id">RUN-{String(run.run.seq).padStart(4, '0')}</span><span>{duration} ms</span>{run.llm_mode === 'real' && <span className="llm-tag">真实模型</span>}</div>
              {requestText && <div className="request-bubble"><span>你的需求</span><p>{requestText}</p></div>}
              {run.run.model_note && <div className="model-note"><span>方案说明</span><p>{run.run.model_note}</p></div>}
              {run.run.question && <form className="question" onSubmit={e => { e.preventDefault(); followup(message); }}><label>{run.run.question}</label><div><input value={message} onChange={e => setMessage(e.target.value)} placeholder="补充必要信息" disabled={!!locked} /><button className="primary" disabled={!message.trim() || !!locked}>补充<Icon name="arrow" size={16} /></button></div><small>将追加到当前办理，保留此前上下文。</small></form>}
              {actions.length > 0 && <div className="actions"><div className="plan-title"><h3>待确认方案</h3><span>{actions.length} 项</span></div>{actions.map(a => <ActionCard key={a.id} action={a} availability={availability} />)}<div className="confirm-actions"><button className="confirm" disabled={!!locked || !run.confirmation_token} onClick={confirm}><Icon name="check" size={18} />核对无误，确认执行</button><button className="cancel" disabled={!!locked} onClick={cancel}>取消本方案</button></div><p className="gate-note">确认后才会写入；遇到冲突会整单回滚。</p></div>}
              {receipt && <div className="receipt"><div className="receipt-title"><span><Icon name="check" size={17} /></span><div><b>已提交到事务</b><small>结果来自数据库记录</small></div></div><div className="receipt-ref">RCP · {receipt.run_seq} · {time(receipt.committed_at)}</div>{receipt.reservations.map(r => <div className="receipt-row" key={r.reservation_id}><span>预约 · {r.room_name}</span><b>{r.date}　{r.start}–{r.end} · {r.party_size} 人</b><small>{r.location} / {r.purpose}</small><code>{r.reservation_id}</code></div>)}{receipt.errands.map(e => <div className="receipt-row" key={e.errand_id}><span>跑腿 · {e.item}</span><b>{e.pickup} → {e.dropoff}</b><small>{e.deadline} 前　·　{money(e.reward_yuan)}</small><code>{e.errand_id}</code></div>)}</div>}
              {run.run.status === 'BLOCKED' && <div className="failure"><b>整单没有写入</b><p>{run.run.error?.message ?? '确认时资源状态发生变化，事务已回滚。'}</p><button onClick={retry} disabled={!!locked}>让 Agent 重新安排<Icon name="refresh" size={15} /></button><small>新方案仍需重新确认；旧确认凭证已经作废。</small></div>}
              {run.run.status === 'FAILED' && <div className="failure"><b>安排未能完成</b><p>{run.run.error?.message ?? '服务未返回可验证的结果。'}</p><button onClick={retry} disabled={!!locked}>重试安排<Icon name="refresh" size={15} /></button></div>}
              {run.run.status === 'CANCELLED' && <div className="failure"><b>方案已取消</b><p>本次操作未写入任何预约或跑腿记录。</p></div>}
              <details className="trace-details"><summary>处理记录 · {run.steps.length} 步</summary><div className="trace-body"><ol className="trace-list">{run.steps.map((s, i) => <li className={s.status === 'error' ? 'trace-error' : ''} key={`${s.seq}-${s.type}`}><span className="trace-number">{String(i + 1).padStart(2, '0')}</span><div><div className="trace-line"><b>{labels[s.type] ?? s.type}</b><span>{s.duration_ms === null ? '—' : `${s.duration_ms} ms`}</span></div><p>{s.summary}</p><pre>{pretty(s.data)}</pre></div></li>)}</ol><div className="trace-foot"><span>本地会话 · 仅本浏览器可见</span><span>{run.llm_mode === 'mock' ? 'MOCK' : 'REAL'} / {run.run.provider ?? 'provider'}</span></div></div></details>
            </>}
          </section>
        </div>
        <aside className="side" aria-label="我的事务">
          <div className="side-head"><div><h2>我的事务</h2><span>仅当前会话可见</span></div><button className="icon-button" aria-label="刷新列表" onClick={refreshMine} disabled={!!busy}><Icon name="refresh" size={17} /></button></div>
          <div className="record-columns" id="records">
            <RecordList title="我的预约" code="RESERVATIONS" empty="还没有预约。" items={mine.reservations.map(x => ({ id: x.reservation_id, main: x.room_name, detail: `${x.date} · ${x.start}–${x.end} · ${x.party_size} 人`, status: x.status === 'active' ? '有效' : '已取消' }))} />
            <RecordList title="我的跑腿" code="ERRANDS" empty="还没有跑腿。" items={mine.errands.map(x => ({ id: x.errand_id, main: `${x.pickup} → ${x.dropoff}`, detail: `${x.item} · ${x.deadline} 前 · ${money(x.reward_yuan)}`, status: x.status === 'open' ? '进行中' : '已取消' }))} />
          </div>
        </aside>
      </div>
      <footer className="site-footer"><span>CampusOps · 非官方学生作品 · 合成数据演示 · 不连接真实校园系统</span><details className="about-demo"><summary>关于这个演示<Icon name="chevron" size={14} /></summary><div className="about-demo-body"><p>独立学生作品，使用合成数据，不代表真实校园服务。</p><p>验证：94 项自动化测试、22/22 脚本评测、真实模型线上冒烟；记录见 <code>docs/STATUS.md</code>。</p></div></details></footer>
    </main>
  </div>;
}
function ActionCard({ action, availability }: { action: RunView['pending_actions'][number]; availability: AvailabilityView | null }) {
  const p = action.params as Record<string, unknown>;
  if (action.action_type === 'reserve_room') {
    const room = availability?.rooms.find(r => r.id === String(p.room_id));
    return <div className="action-card"><div className="action-head"><span className="action-icon"><Icon name="calendar" size={19} /></span><div><span className="action-kicker">场地预约</span><h3>{room?.name ?? String(p.room_id)}</h3></div><code>{String(p.room_id)}</code></div><dl className="action-grid"><div><dt><Icon name="calendar" size={13} />日期</dt><dd>{String(p.date)}</dd></div><div><dt><Icon name="clock" size={13} />时段</dt><dd>{String(p.start)}–{String(p.end)}</dd></div><div><dt><Icon name="users" size={13} />人数</dt><dd>{String(p.party_size)} 人</dd></div><div><dt><Icon name="pin" size={13} />用途</dt><dd>{String(p.purpose)}</dd></div></dl></div>;
  }
  if (action.action_type === 'create_errand') return <div className="action-card"><div className="action-head"><span className="action-icon"><Icon name="pin" size={19} /></span><div><span className="action-kicker">发布跑腿</span><h3>{String(p.item)}</h3></div></div><dl className="action-grid"><div><dt><Icon name="pin" size={13} />取件</dt><dd>{String(p.pickup)}</dd></div><div><dt><Icon name="pin" size={13} />送达</dt><dd>{String(p.dropoff)}</dd></div><div><dt><Icon name="clock" size={13} />跑腿费</dt><dd>{money(Number(p.reward_yuan))}</dd></div><div><dt><Icon name="clock" size={13} />送达时间</dt><dd>{String(p.deadline)}</dd></div></dl></div>;
  return <div className="action-card"><div className="action-head"><span className="action-icon"><Icon name="board" size={19} /></span><div><span className="action-kicker">待确认操作</span></div></div><pre>{pretty(p)}</pre></div>;
}
function RecordList({ title, code, empty, items }: { title: string; code: string; empty: string; items: Array<{ id: string; main: string; detail: string; status: string }> }) {
  return <article className="record-list"><div className="record-title"><h3>{title}</h3><span>{code}</span></div>{items.length === 0 ? <p className="record-empty">{empty}</p> : items.map(x => <div className="record-item" key={x.id}><div><b>{x.main}</b><small>{x.detail}</small><code>{x.id}</code></div><span className={x.status === '有效' || x.status === '进行中' ? 'record-status active' : 'record-status'}>{x.status}</span></div>)}</article>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
