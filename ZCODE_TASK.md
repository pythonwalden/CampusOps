# ZCode 实现任务：CampusOps

先完整阅读已批准的 `docs/superpowers/specs/2026-12-20-campusops-design.md`，然后在本仓库实现它。用户已批准设计并指定先用 ZCode + GLM-5.4 制作。现在直接开始，不要只给建议。

## 本轮要做到

把 P0 做成真正可运行、可测试的 MVP（不是静态页面、不是 mock 演示）：

1. 先写实施计划到 `docs/superpowers/plans/2026-12-20-campusops.md`（简洁但可执行：Global Constraints、任务、每步的测试/验证/commit），然后立即执行，不要停下来问问题。
2. 先采用 **Node 22 + SQLite + 同源 HTTP API + React/Vite 前端**（设计允许的回退路线），把真实事务、并发、确认 token 一次性消费、会话隔离跑通。SQLite 可用 `better-sqlite3` 或 Node 内置 `node:sqlite`，以稳定为先。提供 `npm run dev` / `npm run build` / `npm test` 等清晰命令。不要把密钥写入代码或仓库。
3. 按设计实现领域：4 个合成场地、种子数据（由服务器今天滚动生成日期，保证明天打开也可用）、预约、跑腿、我的预约/跑腿。真实 SQLite，不是内存数组。
4. 确认闸门：写动作先 pending + 持久化 trace；确认接口用单事务重新校验并写入；任何一项失败整单回滚；token 只能消费一次；重复确认返回第一次结果；最后时段并发只成功一个。对越权/跨会话不泄露内容。
5. Agent 主循环：兼容 OpenAI chat completions 的环境变量（`LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` 之类），带工具 schema、最多 8 轮、JSON 解析/校验、工具错误回喂、缺信息则在同一个 run 中追问（`NEEDS_INPUT` + `POST /api/runs/:id/messages`）。LLM 不可用时诚实失败，不伪造成功。测试用 mock provider，不需要真实密钥。
6. 前端：中文调度台，第一屏就是输入框 + 三个示例；桌面两栏（左调度单/确认/单据，右编号日志 trace），390px 手机可完成；视觉按“校园运行控制台的打印件”（深墨底、米白单据、橙红 pending/冲突、绿色成功、等宽编号）。不要做通用聊天气泡或紫色 AI 光晕。
7. 测试：核心单元、真实 SQLite 集成（幂等、并发、回滚、隔离）、至少一组 API 流程测试、`npm run build` 通过。准备至少 18 条评测场景的静态 fixture/脚本（能真正跑多少是多少，别伪造结果）。
8. 更新 README（怎么跑、测过什么、限制与合成数据声明）；再把你的实现决定与未完成项写进 `docs/DECISIONS.md` 或 `STATUS.md`。不要夸大，不要把没跑过的测试写成通过。

## 纪律

- 遇到范围过大时优先保证一个能真实运行的端到端纵向切片：提交→读工具→模型→pending→确认→DB→回执→trace；不要用假数据代替真实流程。
- 自测：每次改完运行相关测试；最后必须运行完整 `npm test` 和 `npm run build` 并报告结果。
- 每个连贯阶段 `git commit`（仓库还没有提交；如缺 user.name/email 用本仓库本地配置）。不 push。
- 不改已批准 spec。若遇到需要拍板的小歧义，选最小连贯方案并记录在 `DECISIONS.md`。
- 不做真实学校预约、不接真实支付、不声称是哈工大官方项目。所有展示数据为合成，页面要有“独立作品/合成数据/非官方”声明。
- 我会在你完成或阶段输出后检查代码与测试，然后继续部署/验收。请现在开始并尽量一次做完。
