# CampusOps P0 实施计划

日期：2026-12-20
依据：`docs/superpowers/specs/2026-12-20-campusops-design.md`（已批准，本计划不改它）+ `ZCODE_TASK.md`

## 路线

Node 22 + 内置 `node:sqlite` + Hono 同源 HTTP API + React/Vite/TypeScript 前端（spec §6.1 允许的回退路线）。
领域层、Agent 层、接口契约都在 `server/`、`shared/` 里，不依赖 Vite，也不依赖任何浏览器全局。

选 `node:sqlite` 而非 `better-sqlite3`：Node 22.19 自带，零原生依赖、零下载风险；事务全同步（`BEGIN IMMEDIATE … COMMIT` 中间没有 `await`），单进程内天然串行。数据访问集中在 `server/db.ts`，以后换 D1 只动这一层。

## Global Constraints（每个任务都要满足）

1. **真实 SQLite**，不用内存数组冒充。测试用临时文件库。
2. **所有写操作走确认闸门**：写工具只登记 `pending_action`；只有 `POST /api/runs/:id/confirm` 带一次性 token 才执行；确认时在**单事务内重新校验并写入**，任何一项失败整单回滚，不留半单。
3. **数据库强制约束**：预约占用写入 `reservation_slots(room_id,date,start_min)` 主键，重叠预约即使绕过应用层检查也会被唯一约束拒绝。
4. **模型文字不是事实**：页面上的“已预约/已发布”只来自数据库行；成功回执由服务端确定性生成，不过模型。
5. **诚实失败**：LLM 不可用 / 坏 JSON / 未知工具 / 超轮次 → 记录 trace 并以 `FAILED` 停下，绝不伪造成功；不静默降级到 mock。
6. **不泄露**：API key、确认 token、Cookie 原文不进代码、仓库、trace、日志、页面；跨会话访问 run / 记录统一 404 且不返回内容；工具结果只暴露忙时段，不暴露他人身份。
7. **合成数据 + 非官方**：4 个虚构场地，种子按服务器“今天”（Asia/Shanghai）滚动；页面有“独立作品 / 合成数据 / 非官方”声明。
8. **报告真实**：没跑的测试不写通过；mock 结果明确标注 mock，不冒充真实模型结果。
9. **流程**：每个任务结束跑相关测试 + `npm run typecheck`，然后 `git commit`；不 push；不改 spec；需要拍板的小歧义选最小连贯方案并记入 `docs/DECISIONS.md`。

## 任务

### T0 脚手架
`package.json`（`dev` / `build` / `start` / `test` / `typecheck` / `eval`）、`tsconfig.json`、Vite 配置（`/api` 代理到 Node）、`.gitignore` / `.gitattributes` / `.env.example`、`index.html`、目录骨架、依赖安装。
- 验证：`npm run typecheck`、`npm run build`、一个冒烟测试通过。
- commit：`chore: scaffold …`

### T1 共享契约与时间
`shared/`：工具参数 schema（zod）、API DTO schema、常量（营业时间 08:00–22:00、30 分钟步进、今天起 7 天、状态机与错误码）。`server/clock.ts`：Asia/Shanghai 的“今天”、日期加减、星期、`HH:MM` ↔ 分钟。
- 测试：日期范围、步进校验、跨月/跨年加减、zod → JSON Schema 生成结果含 `required`/`pattern`。
- commit：`feat(shared): …`

### T2 数据库与种子
`server/db.ts`（打开、迁移、`tx()` 事务助手）、表：`users sessions rooms reservations reservation_slots errands runs run_steps run_batches pending_actions idempotency_keys meta`。`server/seed.ts`：4 个场地、固定随机种子的占位、**明天**主场景占用（15:00–17:00 无“4 人+插座”场地，16:00–18:00 有候选），按今天滚动且幂等。
- 测试（真实 SQLite）：两次建库内容一致；主场景断言；重复执行种子不产生重复行；模拟日期前移后新窗口被补种。
- commit：`feat(db): …`

### T3 领域服务
`server/domain/`：`rooms`（`list_rooms` 整段连续可约、`get_room` 详情与空闲时段）、`reservations`（事务内判重叠 + 写槽位、幂等取消、我的预约）、`errands`（发布、幂等取消、我的跑腿）。全部带 `userId`；对他人资源返回 `not_found`。
- 测试：重叠判定、容量超限、日期/时间越界、取消幂等、跨用户隔离、直接 SQL 插入重叠槽位被主键拒绝。
- commit：`feat(domain): …`

### T4 会话与 HTTP 骨架
Hono 应用工厂（可注入 db / provider / 时钟，便于测试）：Cookie 匿名会话（只存 token 的 SHA-256）、统一错误信封 `{error:{code,message}}`、限流（6 次/分钟、30 次/小时，按 IP+会话）、`/api/health`、`/api/session`、`/api/session/reset`、`/api/my/*`。
- 测试（真实 HTTP，临时端口）：首次请求下发 Cookie；两个会话数据互不可见；重置后成为新身份。
- commit：`feat(api): sessions …`

### T5 模型接入与 Agent 主循环
`server/llm/`：OpenAI 兼容 client（`LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`，超时、有限重试、响应结构校验、错误分类；密钥永不入错误信息）、`ScriptedMockProvider`（测试/评测）、`RuleMockProvider`（仅 `LLM_PROVIDER=mock`，UI 本地演示，页面显著标注）。`server/agent/`：工具注册表、系统提示词、主循环（最多 8 轮、参数 JSON 解析与校验、错误回喂、`ask_user` → `NEEDS_INPUT`、写工具只 staged、token/耗时记账、trace 写入）、run 状态机。
- 测试：只读 run → `SUCCEEDED`；主场景 → `AWAITING_CONFIRMATION` 且数据库零写入；坏 JSON / 未知工具被回喂；超轮次 → `FAILED`；LLM 挂掉 → `FAILED`（无伪造成功）；缺信息 → `NEEDS_INPUT` → `messages` 同 run 继续；trace 中不含密钥 / token / Cookie；client 对 401 / 429 / 5xx / 超时 / 坏响应的处理（对本地假 HTTP 服务发真实请求）。
- commit：`feat(agent): …`

### T6 确认闸门
`server/guard/confirm.ts`：单事务内——校验归属与 token → 重新校验每个动作 → 全部执行 → 消费 token → 记录幂等结果 → 生成回执。失败：整单回滚、run `BLOCKED`、结构化原因、token 作废。重复确认返回第一次结果。`cancel` 作废待确认单，不产生业务写入；`BLOCKED` 后可在同 run 重新规划出新批次（新 token）。
- 测试（真实 SQLite）：双击确认只写一次并返回同一结果；20 个会话并发抢最后一个时段只成功 1 个；半单回滚（第二项失败时第一项也不落库）；跨会话确认 → 404 且原批次不被消费；伪造 token → 403。
- commit：`feat(guard): …`

### T7 Run 接口
`POST /api/runs`（可选 `Idempotency-Key`）、`POST /api/runs/:id/messages`、`POST /api/runs/:id/retry`、`GET /api/runs/:id`、`POST /api/runs/:id/confirm`、`POST /api/runs/:id/cancel`；规划在后台执行、前端轮询，`?wait=1` 供脚本同步等待。
- 测试：完整 API 流程（提交 → 追问 → 待确认 → 确认 → 回执 → 我的记录）；取消路径；阻塞后重新安排；限流 429；跨会话 404。
- commit：`feat(api): runs …`

### T8 前端
中文调度台：第一屏输入框 + 三个示例；桌面两栏（左调度单 / 确认 / 单据，右编号 trace 日志，可展开 JSON）；底部“我的预约 / 我的跑腿”；“评测与设计”入口；390px 单列可完成主流程；`prefers-reduced-motion`。视觉：深墨底、米白单据、橙红待确认/冲突、绿色仅用于已核验成功、等宽编号；无聊天气泡、无紫色光晕。
- 验证：`npm run build` 通过；`npm start` 起生产构建，用 `LLM_PROVIDER=mock` 在真实浏览器走通主场景（桌面 + 390px 宽度）并截图核对。
- commit：`feat(web): …`

### T9 评测
`eval/scenarios.json`（≥18 条，按 spec §8 五类分布；断言以结果为准，mock 与真实模型共用）+ `eval/run-eval.ts`（每个场景独立会话与临时库，经真实 HTTP 执行，落盘原始 trace、HTTP 状态、耗时、断言明细与汇总）。先跑 mock（标注为 mock）；有真实密钥时再跑 real。
- 验证：脚本真实跑完，结果文件入库，失败如实保留。
- commit：`feat(eval): …`

### T10 文档与收尾
`README.md`（怎么跑、测过什么、限制、合成数据声明）、`docs/DECISIONS.md`、`docs/STATUS.md`（含未完成项）、`docs/CASE-STUDY.md`（案例复盘，只用真实运行数字）。最后完整跑 `npm test`、`npm run build`、`npm start` 冒烟。
- commit：`docs: …`

## 已知不在本轮范围
公网部署、真实手机网络验收、真实模型的完整评测（无授权密钥时只交付脚本并如实说明）、P1 的路线查询 / 评测页 / 消融 / MCP。
