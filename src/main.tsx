import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunView, ReservationView, ErrandView, HealthView, AvailabilityBlock, AvailabilityRoom, AvailabilityView, SessionView } from '../shared/api';
import { AvailabilityBoard } from './components/AvailabilityBoard';
import { Icon } from './components/Icons';
import { addDaysIso, dateTabLabel, initialBoardDate } from './lib/dates';
import './style.css';

type Notice = { tone: 'ok' | 'err'; text: string };
type Busy = null | 'booking' | 'errand' | 'refresh' | 'assistant' | 'confirm' | 'reset' | 'cancel';
type ErrandForm = { pickup: string; dropoff: string; item: string; reward: string; deadline: string; note: string };

const examples = [
  { label: '约研讨间 + 发跑腿', prompt: '明天下午 15:00 优先约 4 人研讨间 2 小时，要插座；没有就改 16:00。用途是小组讨论。顺便从图书馆取一份材料送到 A03 公寓，跑腿费 6 元，17:30 前送到。' },
  { label: '只查空档', prompt: '明天下午 15:00 想约 4 人研讨间 2 小时，要插座。先帮我看看有哪些空档，不用预约，也不要发跑腿。' },
  { label: '发跑腿', prompt: '帮我发布一单跑腿：从图书馆取一份材料送到 A03，跑腿费 6 元。' },
];
const titles: Record<string, string> = { PLANNING: '正在处理', NEEDS_INPUT: '还差一点信息', AWAITING_CONFIRMATION: '等你确认', SUCCEEDED: '已经办妥', BLOCKED: '没有提交成功', FAILED: '没有办成', CANCELLED: '已取消' };
const labels: Record<string, string> = { user: '你的话', assistant: '助手的安排', tool_call: '查询', tool_result: '查询结果', validation: '校验', pending: '待确认', confirmation: '确认', commit: '提交', error: '错误', system: '系统' };
const pretty = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null';
const money = (v: number) => `¥${v.toFixed(2)}`;
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });
const dateLabel = (isoDate: string) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(`${isoDate}T00:00:00`));
const errText = (value: unknown) => (value instanceof Error ? value.message : '操作没有成功，请再试一次');
const deadlineLabel = (value: string) => {
  const [date, clock] = value.split('T');
  if (!date || !clock) return value;
  const [, month, day] = date.split('-');
  return `${Number(month)}月${Number(day)}日 ${clock.slice(0, 5)}`;
};
const dayDiffLabel = (isoDate: string, today: string) => {
  if (!today) return '';
  if (isoDate === today) return '今天';
  if (isoDate === addDaysIso(today, 1)) return '明天';
  return dateTabLabel(isoDate, today);
};
const initials = (name: string) => name.trim().slice(0, 1) || '同';
const START_OPTIONS = Array.from({ length: 28 }, (_, i) => { const minutes = 8 * 60 + i * 30; return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 === 0 ? '00' : '30'}`; });
const END_OPTIONS = Array.from({ length: 28 }, (_, i) => { const minutes = 8 * 60 + 30 + i * 30; return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 === 0 ? '00' : '30'}`; });
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: { message?: string } }).error?.message ?? `请求失败 (${response.status})`);
  return body as T;
}
const postRun = (url: string, body: unknown = {}) => api<RunView>(url, { method: 'POST', body: JSON.stringify(body) });

function App() {
  const [me, setMe] = useState<SessionView['user'] | null>(null);
  const [today, setToday] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [availability, setAvailability] = useState<AvailabilityView | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState('');
  const [boardTick, setBoardTick] = useState(0);
  const [mine, setMine] = useState<{ reservations: ReservationView[]; errands: ErrandView[] }>({ reservations: [], errands: [] });
  const [boardErrands, setBoardErrands] = useState<ErrandView[]>([]);
  const [errandsLoading, setErrandsLoading] = useState(true);
  const [errandsError, setErrandsError] = useState('');
  const [providerMode, setProviderMode] = useState<'mock' | 'real' | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [booking, setBooking] = useState({ roomId: '', start: '', end: '', partySize: '4', purpose: '' });
  const [bookingNote, setBookingNote] = useState<Notice | null>(null);
  const [errandForm, setErrandForm] = useState<ErrandForm>({ pickup: '', dropoff: '', item: '', reward: '', deadline: '', note: '' });
  const [errandNote, setErrandNote] = useState<Notice | null>(null);
  const [errandsNote, setErrandsNote] = useState<Notice | null>(null);
  const [mineNote, setMineNote] = useState<Notice | null>(null);

  // The optional assistant still lives below the manual tools; it is only a helper.
  const [message, setMessage] = useState('');
  const [run, setRun] = useState<RunView | null>(null);
  const [error, setError] = useState('');
  const [resetDone, setResetDone] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const runPanelRef = useRef<HTMLDivElement | null>(null);

  const pending = run?.run.status === 'AWAITING_CONFIRMATION';
  const locked = busy !== null || run?.run.status === 'PLANNING';
  const actions = run?.pending_actions.filter(a => a.status === 'pending') ?? [];
  const receipt = run?.receipt;
  const isError = run && ['BLOCKED', 'FAILED', 'CANCELLED'].includes(run.run.status);
  const statusTitle = run?.run.status === 'SUCCEEDED' && !run.receipt ? '已完成查询' : (run ? titles[run.run.status] ?? run.run.status : '还没有开始');
  const dates = useMemo(() => today ? Array.from({ length: 7 }, (_, i) => addDaysIso(today, i)) : [], [today]);
  const currentRoom = availability?.rooms.find(room => room.id === booking.roomId) ?? null;
  const myErrands = mine.errands;

  const refreshMine = async () => {
    try {
      const [r, e] = await Promise.all([api<{ reservations: ReservationView[] }>('/api/my/reservations'), api<{ errands: ErrandView[] }>('/api/my/errands')]);
      setMine({ reservations: r.reservations, errands: e.errands });
    } catch (e) { setMineNote({ tone: 'err', text: errText(e) }); }
  };
  const refreshErrands = async () => {
    setErrandsLoading(true);
    try {
      const r = await api<{ errands: ErrandView[] }>('/api/errands');
      setBoardErrands(r.errands);
      setErrandsError('');
    } catch (e) { setErrandsError(errText(e)); }
    finally { setErrandsLoading(false); }
  };

  useEffect(() => {
    let cancelled = false;
    // 先等 /api/session 把 cookie 种下来，再并行读其他接口；否则首次打开时多个请求同时各自新建访客会抢 cookie。
    void (async () => {
      try {
        const s = await api<SessionView>('/api/session');
        if (cancelled) return;
        setMe(s.user);
        const h = await api<HealthView>('/api/health');
        if (cancelled) return;
        setProviderMode(h.llm.provider === 'mock' ? 'mock' : 'real');
        setToday(h.time.today);
        setSelectedDate(prev => prev || initialBoardDate(h.time.today, h.time.now));
        setErrandForm(prev => prev.deadline ? prev : { ...prev, deadline: `${addDaysIso(h.time.today, 1)}T18:00` });
        await Promise.all([refreshMine(), refreshErrands()]);
      } catch (e) { if (!cancelled) setError(errText(e)); }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!selectedDate) return;
    let cancelled = false;
    setBoardLoading(true);
    void api<AvailabilityView>(`/api/availability?date=${encodeURIComponent(selectedDate)}`)
      .then(view => {
        if (cancelled) return;
        setAvailability(view);
        setToday(view.today);
        setBoardError('');
        setBooking(prev => prev.roomId ? prev : { ...prev, roomId: view.rooms[0]?.id ?? '' });
      })
      .catch(e => { if (!cancelled) setBoardError(errText(e)); })
      .finally(() => { if (!cancelled) setBoardLoading(false); });
    return () => { cancelled = true; };
  }, [selectedDate, boardTick]);

  useEffect(() => {
    if (!run || run.run.status !== 'PLANNING') return;
    const id = run.run.run_id;
    const timer = window.setInterval(() => { void api<RunView>(`/api/runs/${id}`).then(setRun).catch(e => { setError(errText(e)); window.clearInterval(timer); }); }, 450);
    return () => window.clearInterval(timer);
  }, [run?.run.run_id, run?.run.status]);

  const reloadAfterChange = async () => {
    setBoardTick(t => t + 1);
    await Promise.all([refreshMine(), refreshErrands()]);
  };

  const changeDate = (date: string) => {
    if (date === selectedDate) return;
    setSelectedDate(date);
    setBooking(prev => ({ ...prev, start: '', end: '' }));
    setBookingNote(null);
  };

  const pickSlot = (room: AvailabilityRoom, block: AvailabilityBlock) => {
    if (locked) return;
    setBooking(prev => ({ ...prev, roomId: room.id, start: block.start, end: block.end, purpose: prev.purpose || '小组讨论' }));
    setBookingNote({ tone: 'ok', text: `已带入 ${room.name} · ${selectedDate} ${block.start}–${block.end}。确认人数和用途后就可以预约。` });
    window.setTimeout(() => document.getElementById('booking-purpose')?.focus(), 0);
  };

  const submitBooking = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!booking.roomId || !booking.start || !booking.end || !booking.purpose.trim()) {
      setBookingNote({ tone: 'err', text: '请先把场地、开始和结束时间、用途填完整。' });
      return;
    }
    setBusy('booking');
    setBookingNote(null);
    try {
      const result = await api<{ reservation: ReservationView }>('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({ room_id: booking.roomId, date: selectedDate, start: booking.start, end: booking.end, party_size: Number(booking.partySize), purpose: booking.purpose.trim() }),
      });
      const r = result.reservation;
      setBookingNote({ tone: 'ok', text: `已预约：${r.room_name}，${r.date} ${r.start}–${r.end}，${r.party_size} 人。记录 ${r.reservation_id}。` });
      setBooking(prev => ({ ...prev, start: '', end: '', purpose: '' }));
      await reloadAfterChange();
    } catch (e) { setBookingNote({ tone: 'err', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const cancelBooking = async (reservation: ReservationView) => {
    if (busy || !window.confirm(`取消 ${reservation.room_name} ${reservation.date} ${reservation.start}–${reservation.end} 的预约？`)) return;
    setBusy('cancel');
    setMineNote(null);
    try {
      await api<{ reservation: ReservationView }>(`/api/reservations/${reservation.reservation_id}/cancel`, { method: 'POST', body: '{}' });
      setSelectedDate(reservation.date);
      setMineNote({ tone: 'ok', text: `已取消 ${reservation.room_name} ${reservation.date} ${reservation.start}–${reservation.end} 的预约，时段已经放回去了。` });
      await reloadAfterChange();
    } catch (e) { setMineNote({ tone: 'err', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const submitErrand = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!errandForm.pickup.trim() || !errandForm.dropoff.trim() || !errandForm.item.trim() || !errandForm.reward || !errandForm.deadline) {
      setErrandNote({ tone: 'err', text: '取件地点、送到哪里、是什么东西、跑腿费和截止时间都要填。' });
      return;
    }
    setBusy('errand');
    setErrandNote(null);
    try {
      const result = await api<{ errand: ErrandView }>('/api/errands', {
        method: 'POST',
        body: JSON.stringify({ pickup: errandForm.pickup.trim(), dropoff: errandForm.dropoff.trim(), item: errandForm.item.trim(), reward_yuan: Number(errandForm.reward), deadline: errandForm.deadline, note: errandForm.note.trim() }),
      });
      setErrandNote({ tone: 'ok', text: `已经发布到跑腿广场：${result.errand.item}，${money(result.errand.reward_yuan)}。` });
      setErrandForm(prev => ({ ...prev, pickup: '', dropoff: '', item: '', reward: '', note: '' }));
      await reloadAfterChange();
    } catch (e) { setErrandNote({ tone: 'err', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const acceptErrand = async (errand: ErrandView) => {
    if (busy) return;
    setBusy('errand');
    setErrandsNote(null);
    try {
      await api<{ errand: ErrandView }>(`/api/errands/${errand.errand_id}/accept`, { method: 'POST', body: '{}' });
      setErrandsNote({ tone: 'ok', text: `已接单：${errand.item}。发布人 ${errand.owner_name}，记得在 ${deadlineLabel(errand.deadline)} 前完成。` });
      await reloadAfterChange();
    } catch (e) { setErrandsNote({ tone: 'err', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const releaseErrand = async (errand: ErrandView) => {
    if (busy) return;
    setBusy('errand');
    setErrandsNote(null);
    try {
      await api<{ errand: ErrandView }>(`/api/errands/${errand.errand_id}/release`, { method: 'POST', body: '{}' });
      setErrandsNote({ tone: 'ok', text: `已取消接单，${errand.item} 回到广场等别人接。` });
      await reloadAfterChange();
    } catch (e) { setErrandsNote({ tone: 'err', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const cancelErrand = async (errand: ErrandView) => {
    if (busy || !window.confirm(`撤销发布「${errand.item}」？`)) return;
    setBusy('errand');
    setErrandsNote(null);
    try {
      await api<{ errand: ErrandView }>(`/api/errands/${errand.errand_id}/cancel`, { method: 'POST', body: '{}' });
      setErrandsNote({ tone: 'ok', text: `已撤销发布：${errand.item}。` });
      await reloadAfterChange();
    } catch (e) { setErrandsNote({ tone: 'err', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const refreshAll = async () => {
    if (busy) return;
    setBusy('refresh');
    try {
      setBoardTick(t => t + 1);
      await Promise.all([refreshMine(), refreshErrands()]);
      setMineNote({ tone: 'ok', text: '列表已经刷新。' });
    } finally { setBusy(null); }
  };

  const executeRun = async (fn: () => Promise<RunView>) => {
    setBusy('assistant'); setError(''); setResetDone(false);
    try { setRun(await fn()); } catch (e) { setError(errText(e)); }
    finally { setBusy(null); }
  };
  const submitAssistant = () => { if (!message.trim()) return; void executeRun(() => postRun('/api/runs', { message: message.trim() })); };
  const followup = (value: string) => { if (!run) return; void executeRun(() => postRun(`/api/runs/${run.run.run_id}/messages`, { message: value })); setMessage(''); };
  const confirmRun = async () => {
    if (!run?.confirmation_token || confirming) return;
    setConfirming(true); setBusy('confirm'); setError('');
    try {
      await api(`/api/runs/${run.run.run_id}/confirm`, { method: 'POST', body: JSON.stringify({ confirmation_token: run.confirmation_token }) });
      setRun(await api<RunView>(`/api/runs/${run.run.run_id}`));
      await reloadAfterChange();
    } catch (e) { setError(errText(e)); try { setRun(await api<RunView>(`/api/runs/${run.run.run_id}`)); } catch { /* keep the error already shown */ } }
    finally { setConfirming(false); setBusy(null); }
  };
  const cancelRun = () => { if (run) void executeRun(() => postRun(`/api/runs/${run.run.run_id}/cancel`)); };
  const retryRun = () => { if (run) void executeRun(() => postRun(`/api/runs/${run.run.run_id}/retry`)); };
  const resetAll = async () => {
    if (busy) return;
    if (!window.confirm('换一个访客身份？当前的“我的预约 / 我的跑腿”会清空；广场上已经发布的内容不会消失。')) return;
    setBusy('reset'); setError('');
    try {
      const session = await api<SessionView>('/api/session/reset', { method: 'POST', body: '{}' });
      setMe(session.user);
      setRun(null); setMessage(''); setMine({ reservations: [], errands: [] });
      setBookingNote(null); setErrandNote(null); setErrandsNote(null); setMineNote(null);
      setErrandForm(prev => ({ ...prev, reward: '', pickup: '', dropoff: '', item: '', note: '' }));
      setResetDone(true);
      await reloadAfterChange();
    } catch (e) { setError(errText(e)); }
    finally { setBusy(null); }
  };

  const runStatusClass = receipt ? 'status--success' : pending || run?.run.status === 'NEEDS_INPUT' ? 'status--pending' : isError ? 'status--error' : run?.run.status === 'PLANNING' ? 'status--busy' : '';
  const requestText = String((run?.steps.find(s => s.type === 'user')?.data as { message?: string } | undefined)?.message ?? '');
  const assistantNote = providerMode === 'mock' ? '规则演示' : providerMode === 'real' ? '已接入服务端模型' : '读取中';

  return <div className="app" id="top">
    <header className="site-header">
      <div className="topbar">
        <a className="wordmark" href="#top" aria-label="CampusOps 校园事务板首页"><span className="brand-mark"><Icon name="board" size={20} /></span><span className="brand-name">CampusOps<small>校园事务板</small></span></a>
        <nav className="main-nav" aria-label="页面导航"><a href="#book">约场地</a><a href="#errands">跑腿广场</a><a href="#new-errand">发跑腿</a><a href="#mine">我的事务</a><a href="#assistant">代填助手</a></nav>
        <div className="top-actions">
          {today && <span className="today-chip"><Icon name="calendar" size={15} /><span>{dateLabel(today)}</span></span>}
          <button className="link-button reset" onClick={resetAll} disabled={locked}><Icon name="refresh" size={14} />换个身份</button>
          <span className="avatar" aria-hidden="true">{me ? initials(me.display_name) : '访'}</span>
        </div>
      </div>
    </header>
    <main className="shell">
      <section className="intro" aria-labelledby="intro-title">
        <div>
          <p className="intro-kicker">校内办事 · 合成数据演示</p>
          <h1 id="intro-title">约场地，发跑腿，<br />顺手接个单。</h1>
          <p className="intro-lead">自己点两下就能办。不想填表的话，页面最下面有代填助手。</p>
        </div>
        <div className="hero-actions" aria-label="快捷入口"><a className="primary" href="#book">找场地 <Icon name="arrow" size={16} /></a><a className="btn-quiet" href="#new-errand">发一条跑腿</a></div>
      </section>

      {resetDone && <div className="inline-note ok" role="status">已经换成新的访客身份，当前没有预约或跑腿记录。</div>}
      {error && <div role="alert" className="error-banner"><span className="error-icon">!</span><span>{error}</span><button type="button" onClick={() => setError('')} aria-label="关闭错误">×</button></div>}

      <div className="desk-grid">
        <div className="desk-main">
          <section className="card form-card" id="book" aria-labelledby="book-title">
            <div className="section-head">
              <div><span className="section-index">01</span><h2 id="book-title">约一个场地</h2><p>选日期、场地和时间，填完直接提交。不用先和谁说话。</p></div>
              <span className="section-hint">08:00–22:00 · 30 分钟一档</span>
            </div>
            <form className="booking-form" onSubmit={submitBooking}>
              <div className="form-grid booking-grid">
                <label>日期<select value={selectedDate} onChange={e => changeDate(e.target.value)} disabled={!today || locked}>{dates.map(date => <option key={date} value={date}>{dayDiffLabel(date, today)} · {date.slice(5).replace('-', '月')}日 {dateLabel(date).match(/周[一二三四五六日]/)?.[0] ?? ''}</option>)}</select></label>
                <label className="span-2">场地<select value={booking.roomId} onChange={e => setBooking(prev => ({ ...prev, roomId: e.target.value }))} disabled={locked}>{availability?.rooms.map(room => <option key={room.id} value={room.id}>{room.name} · {room.capacity} 人 · {room.location}</option>)}</select></label>
                <label>人数<input type="number" min="1" max="50" step="1" value={booking.partySize} onChange={e => setBooking(prev => ({ ...prev, partySize: e.target.value }))} disabled={locked} /></label>
                <label>开始<select value={booking.start} onChange={e => setBooking(prev => ({ ...prev, start: e.target.value }))} disabled={locked}><option value="">请选择</option>{START_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                <label>结束<select value={booking.end} onChange={e => setBooking(prev => ({ ...prev, end: e.target.value }))} disabled={locked}><option value="">请选择</option>{END_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                <label className="span-2">用途<input id="booking-purpose" value={booking.purpose} onChange={e => setBooking(prev => ({ ...prev, purpose: e.target.value }))} maxLength={60} placeholder="比如：小组讨论、读书会" disabled={locked} /></label>
              </div>
              <div className="form-actions"><span className="form-hint">也可以直接在下面的空档上点一下，场地和时间会自动带进来。</span><button type="submit" className="primary" disabled={!!locked}>{busy === 'booking' ? '正在预约…' : '确认预约'} <Icon name="arrow" size={16} /></button></div>
              {bookingNote && <div className={`inline-note ${bookingNote.tone}`} role="status">{bookingNote.text}</div>}
            </form>
            {booking.start && currentRoom && <p className="slot-picked">已选：{currentRoom.name} · {booking.start}–{booking.end || '未选结束时间'}</p>}
            {selectedDate && <div id="availability" className="availability-wrap"><AvailabilityBoard view={availability} selectedDate={selectedDate} today={today} loading={boardLoading} error={boardError} onSelectDate={changeDate} onRetry={() => setBoardTick(t => t + 1)} onPick={pickSlot} /></div>}
          </section>

          <section className="card form-card" id="new-errand" aria-labelledby="errand-title">
            <div className="section-head">
              <div><span className="section-index">02</span><h2 id="errand-title">发一条跑腿</h2><p>取快递、带饭、打印材料，写清楚就行。发布后大家都能在广场看到。</p></div>
              <span className="section-hint">合成数据 · 不涉及真实付款</span>
            </div>
            <form className="errand-form" onSubmit={submitErrand}>
              <div className="form-grid errand-grid">
                <label>从哪儿取<input value={errandForm.pickup} onChange={e => setErrandForm(prev => ({ ...prev, pickup: e.target.value }))} maxLength={80} placeholder="比如：菜鸟驿站" disabled={locked} /></label>
                <label>送到哪儿<input value={errandForm.dropoff} onChange={e => setErrandForm(prev => ({ ...prev, dropoff: e.target.value }))} maxLength={80} placeholder="比如：图书馆 B1 入口" disabled={locked} /></label>
                <label>带什么<input value={errandForm.item} onChange={e => setErrandForm(prev => ({ ...prev, item: e.target.value }))} maxLength={120} placeholder="比如：一个中号快递" disabled={locked} /></label>
                <label>跑腿费（元）<input type="number" min="0.5" max="200" step="0.5" value={errandForm.reward} onChange={e => setErrandForm(prev => ({ ...prev, reward: e.target.value }))} placeholder="6" disabled={locked} /></label>
                <label>最晚送到<input type="datetime-local" value={errandForm.deadline} onChange={e => setErrandForm(prev => ({ ...prev, deadline: e.target.value }))} disabled={locked} /></label>
                <label>备注（选填）<input value={errandForm.note} onChange={e => setErrandForm(prev => ({ ...prev, note: e.target.value }))} maxLength={120} placeholder="比如：不要香菜、放门卫处" disabled={locked} /></label>
              </div>
              <div className="form-actions"><span className="form-hint">发布后可以在“我的事务”里撤销；别人接单后也能看到。</span><button type="submit" className="primary" disabled={!!locked}>{busy === 'errand' ? '正在发布…' : '发布到广场'} <Icon name="arrow" size={16} /></button></div>
              {errandNote && <div className={`inline-note ${errandNote.tone}`} role="status">{errandNote.text}</div>}
            </form>
          </section>

          <section className="card list-card" id="errands" aria-labelledby="errands-title">
            <div className="section-head">
              <div><span className="section-index">03</span><h2 id="errands-title">跑腿广场</h2><p>顺路、有空，就接一单。接单和取消都在这里直接点。</p></div>
              <button className="ghost-button" type="button" onClick={() => { void refreshErrands(); }} disabled={!!locked}><Icon name="refresh" size={15} />刷新</button>
            </div>
            {errandsNote && <div className={`inline-note ${errandsNote.tone}`} role="status">{errandsNote.text}</div>}
            {errandsLoading ? <p className="loading-line">正在读取广场上的委托…</p> : errandsError ? <div className="load-error"><p>{errandsError}</p><button type="button" className="ghost-button" onClick={() => { void refreshErrands(); }}>重新加载</button></div> : boardErrands.length === 0 ? <div className="empty-card"><b>广场暂时是空的</b><span>那就发第一条吧。</span></div> : <div className="errand-list">
              {boardErrands.map(errand => {
                const mineOwned = errand.owner_id === me?.id;
                const mineAccepted = errand.accepted_by === me?.id;
                return <article className={`errand-card${mineOwned ? ' is-mine' : ''}`} key={errand.errand_id} data-errand-id={errand.errand_id}>
                  <div className="errand-avatar" aria-hidden="true">{initials(errand.owner_name)}</div>
                  <div className="errand-body">
                    <div className="errand-top"><h3>{errand.item}</h3><span className="reward">{money(errand.reward_yuan)}</span><span className={`errand-status status-${errand.status}`}>{errand_status_label(errand.status)}</span></div>
                    <div className="errand-route"><span><Icon name="pin" size={13} />{errand.pickup}</span><Icon name="arrow" size={14} /><span>{errand.dropoff}</span></div>
                    <div className="errand-meta"><span>{errand.owner_name} 发布</span><span><Icon name="clock" size={13} />{deadlineLabel(errand.deadline)} 前</span>{errand.accepted_by_name && <span>{errand.accepted_by_name} 接了这单</span>}</div>
                    {errand.note && <p className="errand-note">“{errand.note}”</p>}
                  </div>
                  <div className="errand-side">
                    {errand.status === 'open' && !mineOwned && <button className="primary small" type="button" onClick={() => { void acceptErrand(errand); }} disabled={!!locked}>{busy === 'errand' ? '处理中…' : '接这单'}</button>}
                    {errand.status === 'open' && mineOwned && <span className="owner-mark">等同学接单</span>}
                    {mineOwned && errand.status !== 'cancelled' && <button className="text-action danger" type="button" onClick={() => { void cancelErrand(errand); }} disabled={!!locked}>撤销发布</button>}
                    {mineAccepted && errand.status === 'accepted' && <button className="text-action" type="button" onClick={() => { void releaseErrand(errand); }} disabled={!!locked}>取消接单</button>}
                    {!mineOwned && !mineAccepted && errand.status === 'accepted' && <span className="owner-mark">{errand.accepted_by_name ?? '有人'} 正在办</span>}
                  </div>
                </article>;
              })}
            </div>}
          </section>
        </div>

        <aside className="side" aria-label="我的事务和代填助手">
          <section className="side-section" id="mine" aria-labelledby="mine-title">
            <div className="side-head"><div><h2 id="mine-title">我的事务</h2><span>{me ? `当前访客 · ${me.display_name}` : '正在建立本地访客…'}</span></div><button className="icon-button" type="button" aria-label="刷新我的事务" onClick={() => { void refreshAll(); }} disabled={!!locked}><Icon name="refresh" size={16} /></button></div>
            {mineNote && <div className={`inline-note ${mineNote.tone}`} role="status">{mineNote.text}</div>}
            <div className="record-group">
              <div className="record-group-title"><h3>我的场地预约</h3><span>{mine.reservations.filter(r => r.status === 'active').length} 条有效</span></div>
              {mine.reservations.length === 0 ? <p className="record-empty">还没有预约。上面选个空档试试。</p> : mine.reservations.map(r => <article className={`my-card ${r.status}`} key={r.reservation_id} data-res-id={r.reservation_id}>
                <div><b>{r.room_name}</b><span>{r.date} · {r.start}–{r.end}</span><small>{r.party_size} 人 · {r.purpose}</small></div>
                {r.status === 'active' ? <button className="text-action danger" type="button" onClick={() => { void cancelBooking(r); }} disabled={!!locked}>取消预约</button> : <span className="muted-tag">已取消</span>}
              </article>)}
            </div>
            <div className="record-group">
              <div className="record-group-title"><h3>我的跑腿</h3><span>{myErrands.filter(e => e.status !== 'cancelled').length} 条进行中</span></div>
              {myErrands.length === 0 ? <p className="record-empty">没有发过或接过的跑腿。</p> : myErrands.map(e => {
                const owner = e.owner_id === me?.id;
                return <article className={`my-card ${e.status}`} key={e.errand_id} data-errand-id={e.errand_id}>
                  <div><div className="my-card-tag">{owner ? '我发布的' : '我接的'} · {errand_status_label(e.status)}</div><b>{e.item}</b><span>{e.pickup} → {e.dropoff}</span><small>{deadlineLabel(e.deadline)} 前 · {money(e.reward_yuan)}</small></div>
                  {owner && e.status !== 'cancelled' && <button className="text-action danger" type="button" onClick={() => { void cancelErrand(e); }} disabled={!!locked}>撤销发布</button>}
                  {!owner && e.accepted_by === me?.id && e.status === 'accepted' && <button className="text-action" type="button" onClick={() => { void releaseErrand(e); }} disabled={!!locked}>取消接单</button>}
                </article>;
              })}
            </div>
          </section>

          <details className="assistant-card" id="assistant">
            <summary><span className="assistant-icon"><Icon name="arrow" size={16} /></span><div><b>不想填表？让助理代填</b><small>可选 · {assistantNote}</small></div><Icon name="chevron" size={16} /></summary>
            <div className="assistant-body">
              <div className="assistant-disclaimer">助理只会先给出方案，要你点“确认”才会写入。直接填上面的表就不用这一步。</div>
              <div className="request-card">
                <div className="card-head"><label htmlFor="request" className="field-label"><span className="field-icon"><Icon name="arrow" size={16} /></span>告诉助理要办什么</label><span className="char-count">{message.length} / 500</span></div>
                <textarea id="request" value={message} onChange={e => setMessage(e.target.value)} placeholder="比如：明天下午约 4 人研讨间，2 小时，要插座。" maxLength={500} disabled={!!locked} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submitAssistant(); }} />
                <div className="compose-row"><span className="compose-hint"><kbd>Ctrl</kbd><span>+</span><kbd>Enter</kbd> 提交</span><button className="primary" type="button" disabled={!message.trim() || !!locked} onClick={submitAssistant}>{locked ? '正在处理…' : '让助理先看看'} <Icon name="arrow" size={16} /></button></div>
                <div className="examples"><span>例子</span>{examples.map(e => <button type="button" className="example-chip" key={e.label} onClick={() => setMessage(e.prompt)} disabled={!!locked}>{e.label}</button>)}</div>
              </div>
              <div ref={runPanelRef} aria-live="polite">
                <section className="card run-card">
                  {!run ? <div className="run-empty"><span className="run-empty-icon"><Icon name="clock" size={17} /></span><span>提交后，助理的建议会出现在这里。</span></div> : <>
                    <div className="run-head"><h2>{receipt ? '这次办好了' : '助理的安排'}</h2><span className={`status ${runStatusClass}`}>{statusTitle}</span></div>
                    <div className="run-meta"><span className="run-id">{String(run.run.seq).padStart(4, '0')}</span><span>{run.run.duration_ms} ms</span>{run.llm_mode === 'real' && <span className="llm-tag">服务端模型</span>}</div>
                    {requestText && <div className="request-bubble"><span>你刚才说</span><p>{requestText}</p></div>}
                    {run.run.model_note && <div className="model-note"><span>助理的说明</span><p>{run.run.model_note}</p></div>}
                    {run.run.question && <form className="question" onSubmit={e => { e.preventDefault(); followup(message); }}><label>{run.run.question}</label><div><input value={message} onChange={e => setMessage(e.target.value)} placeholder="补充一句" disabled={!!locked} /><button className="primary" disabled={!message.trim() || !!locked}>回复</button></div><small>回复只补充给这次助理，不会改动你的表单。</small></form>}
                    {actions.length > 0 && <div className="actions"><div className="plan-title"><h3>需要你确认</h3><span>{actions.length} 项</span></div>{actions.map(a => <ActionCard key={a.id} action={a} availability={availability} />)}<div className="confirm-actions"><button className="confirm" type="button" disabled={!!locked || !run.confirmation_token} onClick={confirmRun}><Icon name="check" size={18} />核对一下，确认执行</button><button className="cancel" type="button" disabled={!!locked} onClick={cancelRun}>算了</button></div><p className="gate-note">只有点了确认才会提交。</p></div>}
                    {receipt && <div className="receipt"><div className="receipt-title"><span><Icon name="check" size={17} /></span><div><b>已经记到你的名下</b><small>结果来自数据库记录</small></div></div><div className="receipt-ref">{time(receipt.committed_at)}</div>{receipt.reservations.map(r => <div className="receipt-row" key={r.reservation_id}><span>预约 · {r.room_name}</span><b>{r.date} {r.start}–{r.end} · {r.party_size} 人</b><small>{r.location} / {r.purpose}</small><code>{r.reservation_id}</code></div>)}{receipt.errands.map(e => <div className="receipt-row" key={e.errand_id}><span>跑腿 · {e.item}</span><b>{e.pickup} → {e.dropoff}</b><small>{e.deadline} 前 · {money(e.reward_yuan)}</small><code>{e.errand_id}</code></div>)}</div>}
                    {run.run.status === 'BLOCKED' && <div className="failure"><b>没有提交</b><p>{run.run.error?.message ?? '确认时资源状态发生变化，整单没有写入。'}</p><button type="button" onClick={retryRun} disabled={!!locked}>让助理重新安排 <Icon name="refresh" size={15} /></button><small>重新排过的方案还需要你再确认一次。</small></div>}
                    {run.run.status === 'FAILED' && <div className="failure"><b>这次没有办成</b><p>{run.run.error?.message ?? '服务没有返回可用的结果。'}</p><button type="button" onClick={retryRun} disabled={!!locked}>再试一次 <Icon name="refresh" size={15} /></button></div>}
                    {run.run.status === 'CANCELLED' && <div className="failure"><b>已经取消</b><p>这次没有写入任何预约或跑腿。</p></div>}
                    <details className="trace-details"><summary>查看处理记录 · {run.steps.length} 步</summary><div className="trace-body"><ol className="trace-list">{run.steps.map((s, i) => <li className={s.status === 'error' ? 'trace-error' : ''} key={`${s.seq}-${s.type}`}><span className="trace-number">{String(i + 1).padStart(2, '0')}</span><div><div className="trace-line"><b>{labels[s.type] ?? s.type}</b><span>{s.duration_ms === null ? '—' : `${s.duration_ms} ms`}</span></div><p>{s.summary}</p><pre>{pretty(s.data)}</pre></div></li>)}</ol><div className="trace-foot"><span>只在本浏览器可见</span><span>{run.llm_mode === 'mock' ? '规则演示' : '服务端模型'}</span></div></div></details>
                  </>}
                </section>
              </div>
            </div>
          </details>
        </aside>
      </div>

      <footer className="site-footer"><span>CampusOps · 非官方学生作品 · 合成数据演示 · 不连接真实校园系统</span><details className="about-demo"><summary>关于这个演示<Icon name="chevron" size={14} /></summary><div className="about-demo-body"><p>独立学生作品，使用合成数据，不代表真实校园服务。预约、跑腿和接单都可以直接点表单完成，助理只是可选的代填方式。</p><p>当前页面由测试覆盖；说明与已知限制见 <code>docs/STATUS.md</code>。</p></div></details></footer>
    </main>
  </div>;
}

function errand_status_label(status: ErrandView['status']): string {
  return status === 'open' ? '待接单' : status === 'accepted' ? '已接单' : '已取消';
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

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
