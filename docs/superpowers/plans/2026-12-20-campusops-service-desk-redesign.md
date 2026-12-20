# CampusOps 校园服务台视觉重做 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 CampusOps 从“深色 AI 宣言页”改成浅色、信息可视化、文字更少、像真实校园服务门户的“校园服务台”，同时保留现有 Agent、确认与事务语义。

**Architecture:** 后端新增一个只读的场地余量查询（按 30 分钟块合并空闲/占用/已过去），前端用一块“场地空档”看板接收并以可点击时段回填自然语言需求。原有单页 App 状态机保持不变，仅重构布局与呈现：左主列 = 需求输入 + 办理卡 + 看板，右侧 = 我的事务，执行 trace 折叠；删除宣言、眉标和 REVIEW 大块。

**Tech Stack:** React 19 + TypeScript + Vite 7；Hono + SQLite；Vitest；Playwright core（Microsoft Edge）；Caddy + systemd 部署。

**Spec:** `docs/superpowers/specs/2026-12-20-campusops-service-desk-redesign.md`

## Global Constraints

- 项目根：`D:\下载\实习\campusops`，分支 `master`，起始提交 `9ca8a5f`，工作区干净。
- 不改 `server/agent/**`、`server/guard/**`、预约/跑腿写入和确认语义；仅新增只读余量 API。POST runs/messages/confirm/cancel/retry 的请求、响应、幂等、限流、cookie 不变。
- Node ≥ 22.19；不新增 npm 依赖；保留 `data`、`node_modules`、`.env` 不动；不在仓库、截图或回复中出现任何密钥。
- 数据为合成数据，非官方；页面必须标注，不使用“真实校园系统”的暗示；无头截图也遵守。
- 主色墨蓝 + 青绿表示空闲/成功 + 橙色表示待确认/提醒；浅背景；正文系统中文无衬线；不要深色大标题、编号眉标、长段宣言。页脚保留一行诚实的演示说明。
- 保留可访问名称：`开始编排`、`核对无误，确认执行`、`取消本方案`、`补充`、`重置会话`、`我的预约`、`我的跑腿`；`#request` textarea；`已提交到事务` 回执文案；`.receipt`、`.record-columns`、`.action-card` 类名或同步修改浏览器 QA。
- 日期是中国时区 Asia/Shanghai；“今天”的已过去时段不可被当作可约；今日已全部过去时默认看明天。
- 视觉改动完成前不得改生产；部署在新构建、测试、真实浏览器 QA 均通过之后。

## Review Focus

- **晚间打开页面**：当前是 23:00 时，“今天”的时段全是已过去；首屏默认应选“明天”，否则看板看起来一片死。Task 2 的 `initialBoardDate` 单测和 Task 3 的浏览器检查覆盖。
- **无效/越界日期**：`/api/availability?date=2026-12-27` 或 `2026-13-40` 必须返回 422 `invalid_date`，不能 500，也不能泄漏 `note`。Task 1 测试覆盖；前端错误态不阻塞输入与办理。Task 2 的 request map 覆盖。
- **确认后的看板刷新**：确认提交 B1-204 16–18 后，看板同一日期的 16:00 块要变成 busy；否则“可视化余量”会说谎。Task 3 的 browser QA 断言。
- **390px 横向溢出**：房间信息、时间轴、按钮和 30 分钟块不能把页面撑宽；只允许看板内部横向滚动。Task 3 的 `scrollWidth === clientWidth` 断言。
- **点击空档不产生写入**：点可用时间只把具体日期/场地/时段填入 `#request`，不会自动提交、不会覆盖正在查询的草稿；等待/处理中点击被禁用。Task 2 的 `onPick` 与 Task 3 的 QA 覆盖。

---

### Task 1: 只读场地余量 API

**Files:**
- Create: `server/domain/availability.ts`
- Modify: `shared/api.ts` (在 `HealthView` 后追加共享 DTO)
- Modify: `server/api/app.ts` (import `availabilityView` 及 `dateInRange/isValidDate`；`/api/health` 后新增 `GET /api/availability`)
- Test: `tests/integration/availability.test.ts`

**Interfaces:**
- Consumes: `Db`, `ensureSeed`；`OPEN_MIN=480`、`CLOSE_MIN=1320`、`TIME_STEP_MIN=30`；`todayStr`、`fmtHHMM`、`nowMinutes`、`isValidDate`、`dateInRange`。
- Produces:
  ```ts
  // shared/api.ts
  export type AvailabilityBlockState = 'free' | 'busy' | 'past';
  export interface AvailabilityBlock { start: string; end: string; state: AvailabilityBlockState }
  export interface AvailabilityRoom {
    id: string; name: string; kind: string; capacity: number; amenities: string[]; location: string;
    blocks: AvailabilityBlock[];
  }
  export interface AvailabilityView {
    date: string; today: string; open: string; close: string;
    source: 'synthetic'; rooms: AvailabilityRoom[];
  }
  // server/domain/availability.ts
  export function availabilityView(db: Db, date: string, now?: Date): AvailabilityView;
  ```

- [ ] **Step 1: Write failing tests** in `tests/integration/availability.test.ts`

  Setup mirrors `tests/integration/sessions.test.ts`：`beforeEach` 用 `tempDir()` + `openDb(path.join(dir,'availability.db'))` + `ensureSeed(db,'2026-12-20', NOW)`，`NOW = new Date('2026-12-20T04:00:00Z')`（上海 12:00），`afterEach` 关闭 DB 并 `removeDir(dir)`。`const app = createApp({db, now: () => NOW, provider: new RuleMockProvider(() => NOW)})`；helper `stateAt(room, hhmm)` 找 `b.start <= hhmm && hhmm < b.end` 的 block 返回 state。

  测试名字与断言：
  - `'returns four rooms with merged 30 minute blocks for tomorrow'`：`GET /api/availability?date=2026-12-21` 为 200；`body.date==='2026-12-21'`、`.today==='2026-12-20'`、`.open==='08:00'`、`.close==='22:00'`、`.source==='synthetic'`、`rooms.length===4`、ID 顺序 `r-b1-201,r-b1-204,r-t305,r-w1`；每间 `blocks[0].start==='08:00'`、最末 `end==='22:00'`、相邻块首尾相接且 `state` 不同；没有 `note` 字段；`stateAt(r-b1-204,'15:00')==='busy'`、`stateAt(r-b1-204,'16:00')==='free'`、`stateAt(r-b1-204,'17:30')==='free'`、`stateAt(r-b1-201,'16:00')==='busy'`、`stateAt(r-w1,'16:00')==='free'`。
  - `'marks elapsed slots as past for today'`：`GET /api/availability`（无 date）→ `body.date==='2026-12-20'`；所有在 `12:00` 前结束的 block 的 state 都不是 `'free'`，且至少有一个是 `'past'`。
  - `'reflects an active reservation immediately'`：调用 `reserveRoom({db,userId:'u-seed-01',now:NOW},{room_id:'r-b1-204',date:'2026-12-21',start:'16:00',end:'17:00',party_size:4,purpose:'测试'})`；再次 GET 明天：`stateAt(r-b1-204,'16:00')==='busy'`，17:00 仍 free（若 seed 的 protected 区域到 18:00，就断言 17:00 free）。
  - `'rejects malformed or out of horizon dates with 422'`：`date=2026-13-40`、`date=2026-12-27`、`date=abc` 均 422，`body.error.code==='invalid_date'`，`message` 是中文可读。

- [ ] **Step 2: Run test to verify red**

  `npx vitest run tests/integration/availability.test.ts` → FAIL（当前无 `availability` 模块/路由）。

- [ ] **Step 3: Implement**

  - `shared/api.ts`：加上 Interfaces 中三个类型，不要用 `RoomPublic` 依赖服务端。
  - `server/domain/availability.ts`：从 `rooms` 按 id 读四间房（`amenities` JSON 解析）；`SELECT start_min,end_min FROM reservations WHERE room_id=? AND date=? AND status='active' ORDER BY start_min`。对每个 30 分钟槽 `m`：若任意 active 预约 `start_min < m+30 && end_min > m` → `busy`，否则若 `date===todayStr(now) && m < nowMinutes(now)` → `past`，否则 `free`。相邻同 state 合并成一个 block；返回 DTO（不含 `note`，不泄漏任何用户信息）。
  - `server/api/app.ts`：`app.get('/api/availability', c => {...})`。`raw=c.req.query('date')`；为空→`todayStr(clock())`；用 `isValidDate` 与 `dateInRange(raw,today)`，不合法 `return error(c,422,'invalid_date','日期需为 YYYY-MM-DD，且在可预约的 7 天内')`；否则 `c.json(availabilityView(db,date,clock()))`。不要新增写入、不改其他路由。

- [ ] **Step 4: Run tests to verify green**

  `npx vitest run tests/integration/availability.test.ts` → 全部通过；然后 `npm test` → 原 86 + 新 4 全部通过。若原有 seed 测试对资源数字有硬编码，更新为新的实际数量并说明原因（仅新增只读无 DB 变更，通常不需要）。

- [ ] **Step 5: Commit**

  `git add shared/api.ts server/domain/availability.ts server/api/app.ts tests/integration/availability.test.ts && git commit -m "feat: expose read-only room availability"`

---

### Task 2: 日期工具、图标与“场地空档”看板

**Files:**
- Create: `src/lib/dates.ts`
- Create: `tests/unit/dates.test.ts`
- Create: `src/components/Icons.tsx`
- Create: `src/components/AvailabilityBoard.tsx`
- Modify: `src/main.tsx`（先接入数据状态与看板；这一步不删原布局）
- Modify: `src/style.css`（追加/替换看板样式；整页重做在 Task 3）

**Interfaces:**
- Produces `src/lib/dates.ts`:
  ```ts
  export function addDaysIso(date: string, days: number): string;
  export function shanghaiHour(iso: string): number;       // 0–23
  export function initialBoardDate(today: string, nowIso: string): string; // 上海 20:00 及以后 → 明天，否则今天
  export function dateTabLabel(date: string, today: string): string; // 今天/明天/后天，其余 "12月24日"
  ```
- Produces `src/components/Icons.tsx`: `function Icon({ name, size }: { name: 'calendar'|'clock'|'pin'|'users'|'plug'|'board'|'screen'|'projector'|'arrow'|'check'|'refresh'|'chevron'; size?: number })`，全部 inline SVG，`aria-hidden="true"`，`currentColor`。
- Produces `src/components/AvailabilityBoard.tsx`:
  ```tsx
  interface AvailabilityBoardProps {
    view: AvailabilityView | null;
    selectedDate: string;
    today: string;
    loading: boolean;
    error: string;
    onSelectDate: (date: string) => void;
    onRetry: () => void;
    onPick: (room: AvailabilityRoom, block: AvailabilityBlock) => void;
  }
  export function AvailabilityBoard(props: AvailabilityBoardProps): JSX.Element;
  ```
- App 内部新增 state：`today`、`selectedDate`、`availability`、`boardLoading`、`boardError`、`boardTick`。`health.time` 到达后设置 `today` 和 `initialBoardDate(today, now)`；`useEffect([selectedDate, boardTick])` GET `/api/availability?date=` 并处理过期响应。

- [ ] **Step 1: Write failing date tests** in `tests/unit/dates.test.ts`

  - `addDaysIso('2026-12-31',1)==='2027-01-01'`，`addDaysIso('2026-03-01',-1)==='2026-02-28'`。
  - `shanghaiHour('2026-12-20T13:00:00Z')===21`。
  - `initialBoardDate('2026-12-20','2026-12-20T13:00:00Z')==='2026-12-21'`；`initialBoardDate('2026-12-20','2026-12-20T04:00:00Z')==='2026-12-20'`；边界 `12:00Z`（20:00 上海）也返回明天。
  - `dateTabLabel('2026-12-20','2026-12-20')==='今天'`、`...21...==='明天'`、`...22...==='后天'`、`...24...==='12月24日'`。
  运行 `npx vitest run tests/unit/dates.test.ts` → FAIL（模块不存在）。

- [ ] **Step 2: Implement `src/lib/dates.ts`**

  用 UTC 日期段 `Date.UTC(y,m-1,d)+days*86400000` 后 `toISOString().slice(0,10)`，避免本地时区漂移；`shanghaiHour` 用 `Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hour12:false}).format(new Date(iso))` 取整数。重新运行上面的测试 → PASS。

- [ ] **Step 3: Build `AvailabilityBoard`**

  结构固定给 CSS/QA 用：`<section className="availability-board" data-date={view?.date ?? selectedDate} aria-live="polite">`；顶部 `.board-head`：`<h2>场地空档</h2>` + 小徽标“演示数据”；7 个日期按钮 `.date-tab[data-date]`（`aria-pressed`，文案 `dateTabLabel`，若今天是 `today` 再配月/日小字）；`.availability-legend` 只放三个色块legend（可约/已占用/已过去）；看板 `.room-rows` 每个 `.room-row[data-room-id]`：左边 `.room-info` 显示 `room.name`、地点、`capacity 人` 和最多 4 个设施小标签（用 `AMENITY_LABELS`），右边 `.room-track` 是 `flex` 轨道，`.avail-block` 带 `data-room`、`data-start`、`data-end`、`data-state`、`style={{flexGrow: hours}}`。`state==='free'` 时渲染 `<button type="button" className="avail-block avail-block--free" aria-label="选择 {date} {room.name} {block.start} 至 {block.end}" onClick={()=>onPick(room,block)}>`，busy/past 用 `<span>` 且 `aria-hidden` 或可读 text 都可；块内只在宽度≥60min时显示时间标签（`16:00`），不要显示长文案。底部时间刻度 `.time-scale`：只放 `08:00 10:00 … 22:00`。`loading` 显示 4 行浅灰骨架（不要整页遮罩）；`error` 显示一行“余量暂时读不到”+`重新加载`按钮调用 `onRetry`，不抛异常；`view===null && !loading` 也走空态。所有内容使用 CSS 变量色，不靠外部图片。

- [ ] **Step 4: Integrate into App**

  - `useEffect` 取 `/api/health` 时继续设置 `providerMode`；同时从 `h.time` 设置 `today` 与 `selectedDate`（只在 `selectedDate` 为空时初始化，避免重置用户选择）。
  - `useEffect` on `[selectedDate, boardTick]` 请求 `api<AvailabilityView>('/api/availability?date=' + encodeURIComponent(selectedDate))`；`let cancelled=false`，cleanup 设 true；成功 `setAvailability`、`setToday(v.today)`、清错，失败 `setBoardError(e.message)` 且保留旧 view 或置 null。依赖 `boardTick`。
  - After `confirm` succeeds and after `refreshMine()`：`setBoardTick(t => t + 1)`。`reset` 不自动改变 selectedDate（保持今天/明天选择）；不修改其他状态机。
  - `pickSlot(room, block)`：若 `locked` 直接 return；构造 `const dateText = selectedDate; const needs = room.amenities.includes('outlets') ? '，需要插座' : ''; setMessage(`${selectedDate} ${block.start}–${block.end}，预约${room.name}（${room.capacity} 人，用途：小组讨论${needs}）。`)`，然后 `document.getElementById('request')?.focus()`；**不调用 submit、不修改 run**。
  - 在 UI 里把 `<AvailabilityBoard view={availability} selectedDate={selectedDate} today={today} loading={boardLoading} error={boardError} onSelectDate={setSelectedDate} onRetry={() => setBoardTick(t=>t+1)} onPick={pickSlot} />` 放在输入卡下方（位于原 workspace 之前即可；Task 3 再移动为最终位置）。保留旧的其余 JSX 让它继续编译。

- [ ] **Step 5: Verify**

  `npm test`（原 86 + Task 1 4 + dates 3 = 93）→ 全过；`npm run typecheck`、`npm run build` → 通过。Run local mock server on a temp DB on port 3331 and `curl` `/api/availability?date=...` to 200; take one desktop screenshot for self-check. If date on 2026-12-20 is late night, UI default may select 12-21 and show board; screenshot should show it with no page horizontal overflow.

- [ ] **Step 6: Commit**

  `git add src/lib/dates.ts tests/unit/dates.test.ts src/components/Icons.tsx src/components/AvailabilityBoard.tsx src/main.tsx src/style.css && git commit -m "feat: add visual room availability board"`

---

### Task 3: 服务台界面、办理卡与响应式视觉

**Files:**
- Modify: `src/main.tsx`（完整重排，不改状态机语义）
- Modify: `src/style.css`（整个文件重写为浅色服务台设计系统）
- Modify: `scripts/browser-qa.mjs`（选择器与新流程同步）
- 可能 Modify: `index.html`（title/描述：`CampusOps · 校园事务`）

**Interfaces:**
- 保留 Task 2 的 `AvailabilityBoard` 接口；`onPick` 接法不改。
- 浏览器契约（同步写入 QA）：`#request`；`.status`（只用于 run 状态）；`.run-id`（如 `RUN-0001`）；`.action-card`；`.receipt`；`.record-columns`；`.availability-board[data-date]`；`.room-row[data-room-id]`；`.avail-block[data-room][data-start][data-end][data-state]`；`.date-tab[data-date]`；`details.trace-details`；`details.about-demo`。
- 删除的旧节点：`.section-divider`、`.review`、`.review-panel`、`.notice`。不要为了让旧 QA 通过而保留它们。

- [ ] **Step 1: 先把 QA 改成新契约（红）**

  `scripts/browser-qa.mjs` 保留原有 mock 确认+回执、390px 无溢出、追问不新建 run、取消不落库、重置、token 不渲染的检查，替换旧选择器/示例名：
  - `functions` 取 `health.time.today` 并用 UTC 计算明日；点击 `[data-date="${tomorrow}"]` 等看板更新；断言 `.room-row` 4 个；在 room B1-204 的 `16:00` 找到 `.avail-block--free`，点击，断言 `#request` 值包含 `B1-204` 和 `16:00–18:00`；用 `#request.fill(request)` 后正常开始编排。
  - pending 用 `.action-card` count 2；确认等待 `已提交到事务`；记录 `.record-columns` 含 `RSV-`/`ERR-`；额外等 `.availability-board[data-date="${tomorrow}"] .avail-block[data-room="r-b1-204"][data-start="16:00"][data-state="busy"]`（超时 10s），确认看板刷新。
  - 示例按钮改名为：`约研讨间 + 跑腿`（完整示例）、`只查空档`、`发跑腿`（缺截止时间，用于追问）。追问前后比较 `.run-id` 文本；取消等待正文 `方案已取消`，`.record-columns` 不含 `ERR-`。重置后 `.run-id` count 0；点击 `summary` 文本 `关于这个演示` 等 `.about-demo[open]` 或 `details` 打开并检查“验证”与“合成数据”出现。
  - 保存新截图：`docs/assets/campusops-desk-desktop.png`（桌面初始/看板）、`...-confirmation.png`（待确认）、`...-receipt.png`（回执）、`...-mobile-390.png`。移动端用 390×844 同样流程（至少 pending→confirm→receipt 与宽度断言）。
  - 用本地 mock server 对旧 UI 跑新 QA → 应在 board/tab 或新文案处 FAIL（证明测试针对新界面）。

- [ ] **Step 2: 重写 `src/main.tsx` 布局（不改业务回调）**

  - 顶部 `<header className="site-header"><div className="topbar">…`：wordmark 用 `Icon` + `CampusOps` + “校园事务”小字；nav 链接 `办事`（`#request`）、`场地空档`（`#availability`）、`我的事务`（`#records`）；右侧保留 `providerMode` 文案（`规则模拟 · 本地演示` / `真实模型 · 服务端调用`）装进 `.mode` 小 pill（含状态点），`重置会话` 做成低权重按钮，`访客`圆角头像。无编号眉标、无英文 manifesto。
  - `<main className="shell">` 内：`section.intro`（h1 `今天要办什么？`，一行 subtitle `预约、跑腿，一句话说清。`）；然后 `.desk-grid`：左 `.desk-main` = `.card.request-card`（`#request` textarea + 字符计数 `<span>` + `开始编排` button + 三个 example chip；`#request` 的 placeholder 只留短示例；`examples` 用对象数组：label、prompt，分别 `约研讨间 + 跑腿`、`只查空档`、`发跑腿`）；紧接 `<div id="availability"><AvailabilityBoard … /></div>`；然后 `<section className="card run-card" aria-live="polite">` = 办理卡。右侧 `<aside className="side">`： `<RecordList title="我的预约" code="RESERVATIONS" .../>` / `<RecordList title="我的跑腿" code="ERRANDS" .../>` 包裹在 `.record-columns#records` 内；`刷新`按钮保留、aria-label。注意 `RecordList` 的映射仍用现有 `mine.reservations` / `mine.errands`，保持 `record-columns` 包含全部编号、状态。
  - 办理卡内容：无 run 时只显示一行 `.run-empty` `提交需求后，方案和进度会出现在这里。`；有 run 时 `.run-head` 显示 `h2`（有 run 时 `办理进展` 或 `本单记录`）和 `<span className="status">{statusTitle}</span>`；`.run-meta` 显示 `<span className="run-id">RUN-{seq}</span>`、`{duration} ms`（可加小号）。原始需求用小 `.request-bubble`。`run.model_note` 用 `.model-note`；question 保持 `<form className="question">` + `.question input` + button text `补充`；`actions.length` 用 `.plan-title`（`待确认方案` 文案保留给 QA） + ActionCard 列表 + `.confirm-actions`（`核对无误，确认执行`、`取消本方案`）；receipt 保留 `.receipt` 和 `已提交到事务`，内部 `.receipt-row`；BLOCKED/FAILED/CANCELLED 分支保留按钮 `让 Agent 重新安排`/`重试规划` 与文案 `方案已取消`。Trace 放 `<details className="trace-details"><summary>处理记录 · {steps.length} 步</summary> … </details>` 默认关闭，展开后仍用 `labels`、step 序号、`<pre>{pretty(s.data)}</pre>` 和 `MOCK/REAL` 页脚；`expanded` state 可以移除或保留但默认折叠，不得总是撑开。
  - `ActionCard`：保留对 `reserve_room`/`create_errand` 的字段读取，不调用后端。用 `roomName = availability?.rooms.find(r=>r.id===String(p.room_id))?.name ?? String(p.room_id)` 显示场地名（availability 未加载时 fallback id）；预约显示 `date`、`start–end`、`people`、`purpose`，跑腿显示 `item`、`pickup → dropoff`、`money`、`deadline`。加小图标（Calendar/Clock/Users/MapPin/Wallet）。额外 action 仍 fallback `<pre>`。
  - 删除 `view='review'` state 和 REVIEW 大块。改 `<footer className="site-footer">` 一行：`CampusOps · 非官方学生作品 · 合成数据演示 · 不连接真实校园系统`，右侧 `<details className="about-demo"><summary>关于这个演示</summary>`，里面 2–3 行以内放“验证：86+ 项测试 / 真实模型线上冒烟 / 22/22 脚本评测”、链接到 `docs/STATUS.md` 文字即可（也可放 `<a href="https://github.com/...">` 不发新链接）。
  - Error banner 移到主列输入卡之后、run 卡之前；保留 `role="alert"`。
  - 不改 `api`、`post`、`execute`、`submit`、`followup`、`confirm`、`cancel`、`retry`、`reset` 的请求逻辑；只加上面说的 availability states 和 pickSlot。`refreshMine` 仍先尝试两请求并发。

- [ ] **Step 3: Rewrite `src/style.css` visually**

  - 用规范、可读的多行 CSS（不再单行压缩风格）。定义 tokens：`--bg:#f3f6f8; --surface:#ffffff; --ink:#152435; --muted:#68778a; --line:#dfe7ef; --primary:#143e60; --primary-soft:#e9f1f8; --free:#e5f4ed; --free-ink:#1c6b50; --busy:#e9eef3; --past:#f5f7f9; --warn:#fff3df; --warn-ink:#9a5c12; --ok:#e8f5ee; --ok-ink:#1e6a4a; --radius:16px; --shadow:0 8px 24px rgba(20,50,80,.06)` 等。
  - 桌面 ≥1200：`.shell max-width:1240px`；`body` 浅灰；`header` 白色/半透明、底部细边；`.intro` 只 60px 左右高度；`.desk-grid { display:grid; grid-template-columns:minmax(0,1fr) 310px; gap:20px; align-items:start }`；卡片白底、16px 圆角、细边、shadow 温和；`.side { position:sticky; top:84px }`；`.availability-board` 的行用 grid `190px minmax(0,1fr)`，轨道 display:flex，gap:2px，块高 30–36px、小圆角，free hover 亮起。日期 tabs 做成 segmented pill；选中的 navy底白字；`.time-scale` 与轨道对齐（左边留 `.room-info` 宽度）。
  - Composer：textarea 至少 96px 高、浅色内底、focus 用 navy outline/ring；button primary 深蓝白字，hover lighten；examples 为灰色 chip 小号。Run card：状态 pill 颜色按 status（PLANNING navy/soft；NEEDS_INPUT/ AWAITING warn；SUCCEEDED/已提交 ok；BLOCKED/FAILED/CANCELLED 红灰）；`.action-card` 左侧图标浅底，内部 2×2 grid 小标签；`.confirm` 主按钮满宽/或大；`.receipt` 绿白底、左绿线；`.trace-details` 小字、摘要可点，`pre` 横向滚动；`.question` 黄色提示块。
  - 移动端 `@media (max-width: 960px)`：`.desk-grid` 单列，`.side { position:static; order:…}`；topbar 的 nav 可横滚或隐藏为两三项。`@media (max-width:680px)`：shell padding 16px；h1 `clamp(26px, 7vw, 40px)`；card padding 16px；room-row 改为 single column 或 `.room-info` 行在上 + `.room-track` 宽 100%，确保页面 `scrollWidth===clientWidth`；`.time-scale` 可隐藏次要标签或左右滚动。可给 `.room-track` `overflow-x:auto` 但内部必须有 min-width 或 fixed width，不能撑破 body；用 `min-width:0` 于 grid/flex 子项。动效仅 hover/加载淡入，`@media(prefers-reduced-motion:reduce)` 清零。
  - 检查所有 color 的对比度（正文至少 4.5:1）和 focus-visible 样式。

- [ ] **Step 4: Run unit/type/build + QA**

  `npm test`（≥93 通过，按实际更新）、`npm run typecheck`、`npm run build`。启动本地 mock：`$env:LLM_PROVIDER='mock'; $env:PORT='3331'; $env:DATABASE_PATH='D:\下载\实习\_tmp\ui-qa.sqlite'` 前先删旧 DB，`node dist-server/index.mjs`；`$env:CAMPUSOPS_URL='http://127.0.0.1:3331'; node scripts/browser-qa.mjs` → 输出所有断言通过、consoleErrors 0、mobile width 390/390。查看新截图（desktop 初始、confirmation、receipt、390）确认视觉真的更轻、不歪、不裂；审慎看 room row 在 390 是否在视口内。

- [ ] **Step 5: If QA fails, fix only within Task 2/3 scope and rerun all; do not weaken assertions**（无水平溢出、确认后 board busy、可点击回填、同 run 追问、取消无写入、token 不可见）。

- [ ] **Step 6: Commit**

  `git add index.html src/main.tsx src/style.css scripts/browser-qa.mjs docs/assets/campusops-desk-* && git commit -m "feat: redesign CampusOps as a visual campus service desk"`

---

### Task 4: 文档、截图与线上部署验收

**Files:**
- Modify: `README.md`（界面描述、截图链接、验证命令、部署说明；把旧深色“调度台/调度单”措辞改为服务台/看板）
- Modify: `docs/STATUS.md`（记录本次视觉重做与最新测试/fresh 验证结果）
- Modify: `docs/CASE-STUDY.md`（只改过时的界面描述；保留问题、决策、真实模型、边界）
- Modify: `D:\下载\实习\CampusOps-简历更新.md`（如有旧界面描述则同步；把“可提交作品”描述成“可视化校园服务台”，不能编造新指标）
- Copy screenshots: `docs/assets/campusops-desk-*.png`（由 QA 生成）
- Possibly Modify: `scripts/` / `README` command for QA only if path changed.
- 部署使用现有 `C:\...\_tmp\...` SSH helper（如不存在，用现有 CVM 密码/密钥重新连接；不输出密码）。

- [ ] **Step 1: Update docs truthfully**

  写清楚：浅色校园服务台，新增 `/api/availability`（只读合成数据），30 分钟块，4 个场地，`past` 处理，热/忙为 0 真实校务；保留原确认/事务；最新验证数字必须从刚跑出的输出复制（不要沿用旧 86 如果变了）。所有截图的 markdown 路径存在并在仓库中。不要提到已删除的 REVIEW。不要改旧设计规格（已批准的历史文件）或新增无依据 claims。

- [ ] **Step 2: Fresh local verification**

  `npm test`、`npm run typecheck`、`npm run build`、`npm run eval`（应为 22/22，因为未改 agent）；重新运行 `scripts/browser-qa.mjs`。确保 QA 使用全新 DB（否则可用性被之前的预约影响：B1-204 16–18 会 busy，测试预期 free 失败）；用 `_tmp/ui-qa.sqlite` 新路径并删除旧文件。截图检查后 commit docs/screenshots（如前面 Task 3 commit 已含 screenshots，本任务把 docs 和最终截图纳入一个 docs commit，例如 `docs: record service desk redesign`）。

- [ ] **Step 3: Build and deploy to existing CVM**

  本地新构建后，仅上传 `dist/`、`dist-server/`、`scripts/build-server.mjs`、源文件或整份 tar（排除 node_modules/data/.env/.git/qa-artifacts），解压到 `/home/ubuntu/campusops` 对应路径；依赖未变不重装。`sudo systemctl restart campusops`；等待数秒；`curl -fsS https://campusops.huangzhenyang.cn/api/health` → `ok:true`, `llm.provider=openai`, `configured:true`, `model=deepseek-v4.1-flash`；`curl -fsS -o /dev/null -w '%{http_code}' https://campusops.huangzhenyang.cn/` → 200；HTML script 文件名与本地新 `dist/index.html` 一致（如 `assets/index-...js`）；`/api/availability?date=<tomorrow>` 公开 200/4 rooms。**不重置生产数据库**（当前已验证的 148 条 seed/0 用户写入，除非有证据需要）；如需清测试数据，先备份并说明。

- [ ] **Step 4: Public browser/visual verification**

  如果本机 Edge 对 HTTPS 公网稳定，可直接跑 `CAMPUSOPS_URL=https://campusops.huangzhenyang.cn node scripts/browser-qa.mjs`；若与之前一样出现浏览器超时而 Node fetch 正常，至少用 Playwright 截图首页（强制 host-resolver 到 247 IP，若仍失败记录为已知观测限制）或 CS 级截图另存本地；不要用旧封面/旧截图冒充新站。至少确认 homepage 200 且新资产包含 `site-header`/`月度` 字串。将线上检查和本地 QA 结果一起汇总。

- [ ] **Step 5: Final sanity + present**

  `git status` 干净（或只留不应提交的产物在 ignored 目录）；`git log -3 --oneline` 包含本次 commits。确认密钥不在仓库/文档/截图；用 `search_files`/`rg` 查 `sk-` 等。把新版作品截图作为最终回复中的主图；说明在线链接、真实模型运行、可用时段看板、减少了哪些文字、测试结果。用 `present` 呈现更新后的简历更新文档/源码 zip（如源码 zip 需重新打包以含新版本，则重新 zip 并验证无密钥）。

- [ ] **Step 6: Commit docs and finish**

  `git add … && git commit -m "docs: record service desk redesign"`，若 deploy 期间无代码变更，无需新 commit。不要伪造提交 hash/测试结果。
