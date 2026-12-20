# CampusOps

CampusOps 是一个带可视化场地空档的校园事务板：直接看空档、填表约场地，或者发布跑腿、在广场接单和取消，所有普通操作都用按钮完成；另有一个默认折叠的「代填助手」，把中文需求变成待确认方案。它是**个人独立作品、合成演示数据、非学校官方系统**，不连接真实校园服务、支付或身份系统。

**在线演示：** <https://campusops.huangzhenyang.cn>

当前公网实例运行 `LLM_PROVIDER=openai`（OpenAI 兼容上游 YZStudio，模型 `deepseek-v4.1-flash`；助理卡里显示“可选 · 已接入服务端模型”）。部署日期为 2026-12-20：腾讯云 CVM（Ubuntu 24.04、2C2G）、Node.js 22.24、systemd 托管、Caddy 2.6.2 自动 HTTPS（Let's Encrypt）与本地 SQLite。域名只新增 `campusops.huangzhenyang.cn` 子域，原主域保持不变。真实模型依赖上游的可用性或额度，失败时系统会如实返回失败，不会静默切回 mock。

界面采用暖白纸感与深绿的校园服务台，主路径不经过模型：**01 约一个场地**（选日期、场地、人数、开始/结束时间和用途；点空档只把场地和时间回填到表单，按“确认预约”才写入），**02 发一条跑腿**（取送地点、带什么、跑腿费、最晚送到），**03 跑腿广场**（直接“接这单”“取消接单”“撤销发布”）。右栏“我的事务”可以取消预约、查看我的发布和我的接单；发布者撤销后跑腿会从广场移除，接单人的记录标记为已取消。默认折叠的“不想填表？让助理代填”在页面最下面，展开后才会出现输入框；助手提出的写操作仍需用户确认才写入。

预约表单下方保留只读场地空档看板：4 个合成场地、含今天在内的 7 天、08:00–22:00、30 分钟粒度；连续同状态时段合并，今天已过时段标为“已过去”。空档来自 `GET /api/availability?date=YYYY-MM-DD`；广场来自 `GET /api/errands`。手写表单的预约提交 `POST /api/reservations`，取消走 `POST /api/reservations/:id/cancel`；发单 `POST /api/errands`，接单/取消接单/撤销发布分别是 `POST /api/errands/:id/accept|release|cancel`。这些都是普通表单和按钮，不涉及模型。

## 本地运行

需要 Node.js 22.19 或更新版本。默认使用内置 SQLite，不需要单独安装数据库。

```powershell
npm install
Copy-Item .env.example .env
$env:LLM_PROVIDER = "mock"
npm run dev
```

开发页面在 `http://localhost:5173`，Vite 将 `/api` 转发给本地 Node 服务（默认 3000 端口）。规则模拟模式只覆盖少量固定演示路径，页面助理卡会标为“可选 · 规则演示”；它不代表真实 LLM 的能力或质量。

生产构建和同源服务可这样运行：

```powershell
$env:LLM_PROVIDER = "mock"
npm run build
npm start
```

然后打开 `http://127.0.0.1:3000`。生产服务器同时提供 `dist/` 静态文件和 `/api`。`npm run start` 不会静默切换成 mock：未配置模型时会如实返回规划失败。

## 环境变量

| 变量 | 默认值 | 用途 |
|---|---|---|
| `PORT` | `3000` | HTTP 服务端口 |
| `DATABASE_PATH` | `./data/campusops.sqlite` | SQLite 数据库文件 |
| `COOKIE_SECURE` | `0` | HTTPS 部署时设为 `1`，会话 Cookie 加 `Secure` |
| `LLM_PROVIDER` | `openai` | `mock` 使用有限规则演示；`openai` 使用 OpenAI 兼容接口 |
| `LLM_BASE_URL` | 空 | 兼容接口根地址，服务端拼接 `/chat/completions` |
| `LLM_API_KEY` | 空 | 仅服务端读取；不要提交到仓库或日志 |
| `LLM_MODEL` | 空 | 兼容接口模型名 |
| `LLM_TIMEOUT_MS` | `30000`（代码内置） | 单次模型调用超时；当前版本尚未读取该环境变量 |
| `LLM_MAX_RETRIES` | `1`（代码内置） | 失败后最多再试 1 次；当前版本尚未读取该环境变量 |
| `LLM_MAX_RUN_TOKENS` | 未启用 | 预留项，当前版本没有 token 硬预算，只有最多 8 轮模型调用 |

Node 启动脚本不会自动加载 `.env`；请在启动服务的 shell 或进程管理器中设置变量。`.env.example` 可作配置参考。线上 CVM 把 `LLM_API_KEY` 放在仅服务用户可读的 `.env` 中，由 systemd `EnvironmentFile` 读取；密钥不进入仓库、前端、日志或文档。默认数据文件也在被忽略的 `data/` 目录。

## 验证记录

本地验证日期：2026-12-20。

- `npm test`：**98 项通过，13 个测试文件通过**。
- `npm run typecheck`：通过。
- `npm run build`：通过，包含 Vite 前端与 Node 生产服务。
- `npm run eval`：**22 / 22 通过**，每个场景独立临时 SQLite 数据库与真实 HTTP 端口；全部是确定性脚本 mock，不是真实模型评测。完整结果含逐条 trace、HTTP 状态、耗时和断言，保存在 [`eval/results/latest.json`](eval/results/latest.json)。
- 生产构建浏览器检查（手动优先版）：使用 Microsoft Edge 与 `LLM_PROVIDER=mock` 和全新数据库。桌面 1440px 下点空档回填表单并直接预约、取消预约、空档回到可约；另一浏览器会话接单、取消接单，再由发布者撤销，侧栏“我的事务”同步。默认折叠的助理仍可展开并完成自己的待确认 + 回执流程。390px 视口内容宽度 390px，无横向溢出；控制台错误 0。运行 `node scripts/browser-qa.mjs` 重跑（先启动生产服务并准备干净数据库；QA 会写入演示数据）。
- 公网 HTTPS 验收（手动优先版上线后）：用 Microsoft Edge 打开发布地址，桌面 1440px 与 390px 均通过；标题为“约场地，发跑腿，顺手接个单。”，助理默认折叠并显示“可选 · 已接入服务端模型”，4 行场地空档与 4 条跑腿显示正常，页面无横向溢出、控制台错误 0。此次为只读检查，未在公网重跑写事务。发布前先把合成演示库重置为干净种子（4 位合成种子用户、4 个场地、148 条合成占用、4 条跑腿、0 次 agent run）。QA 会写入演示数据库，重跑前请用干净数据库（重置数据目录中的 `campusops.sqlite`）。
- 真实模型线上冒烟（2026-12-20 晚，手动改版之前）：对公网 API 发送“预约 + 跑腿”双事务请求，`deepseek-v4.1-flash` 调用 4 次，16.1 秒后进入 `AWAITING_CONFIRMATION`，确认后 `SUCCEEDED`，返回数据库回执；随后在 Microsoft Edge 对公网页面走了一遍相同流程，15.6 秒出现两项待确认动作，确认后显示“已核验提交”，控制台错误 0。这两次冒烟只证明该时点的真实链路可用；手动优先改版后尚未重跑真实模型写事务。

实际浏览器截图：

- [手动优先版 · 初始页面（预约表单、空档、跑腿表单与广场）](docs/assets/campusops-home-desktop.png)
- [手动优先版 · 点空档回填后直接预约成功](docs/assets/campusops-booking-desktop.png)
- [手动优先版 · 另一个访客接单后的跑腿广场](docs/assets/campusops-errands-desktop.png)
- [手动优先版 · 390px 页面](docs/assets/campusops-home-mobile-390.png)

以上截图由 `LLM_PROVIDER=mock` 的本地验收生成，所以助理卡标为“可选 · 规则演示”；线上实例在同位置显示“可选 · 已接入服务端模型”。更早的浅色服务台版与深色初版截图仍保留在 `docs/assets/`，作为迭代记录。

## 设计与边界

- 普通表单的写操作直接进入业务服务；**助手**提出的写操作先进入待确认方案，用户确认后服务端在一个 SQLite 事务中重新校验并提交，冲突回滚整批。两条入口最终走同一套校验。
- `GET /api/availability?date=YYYY-MM-DD` 是公开、只读、无会话的接口：4 个合成场地、含今天在内的 7 天、08:00–22:00、30 分钟粒度；连续同状态时段合并，今天已过时段标 `past`。它不读取真实校务占用，也不写库。
- 预约、跑腿列表和最终回执都从数据库记录产生。模型说明只作为方案文案展示；手动操作不调用模型，也不需要等待模型。
- trace 仅对当前匿名会话可读。会话重置会建立新演示身份；已有数据库记录仍归属旧会话。
- 规则 mock 只服务于本地演示与自动化场景，不适合作为自然语言能力、质量或可靠性的证据。
- 22/22 评测结果来自确定性脚本 mock，不是公开的真实模型评测；真实模型只做了线上冒烟（2026-12-20 晚），没有完成 22 场景的真实模型对照，也没有稳定性、成功率或成本结论。公网演示已上线（<https://campusops.huangzhenyang.cn>）并接入真实模型；没有进行真实手机设备验收或真实校园系统集成。公网实例为单机 CVM，不是高可用部署。
- 本地 Node/SQLite 方案面向单进程演示。限流状态是进程内存；进程重启会丢失待确认批次的明文 token，因此部署多实例或重启恢复需要额外设计。
- 2026-12-20 的 `npm audit` 报告 4 项已知依赖问题（2 项 moderate、2 项 critical），其中 1 项 moderate 位于生产依赖树。审计工具给出的修复版本涉及主版本升级，本轮没有贸然升级；上线前尚未完成这项治理，后续应评估修复。
- “哈尔滨工业大学校园”仅是虚构场景背景；场地、占用与示例都为合成数据。项目不代表学校或其部门。

设计规格保持在 [`docs/superpowers/specs/2026-12-20-campusops-design.md`](docs/superpowers/specs/2026-12-20-campusops-design.md)，当前状态见 [`docs/STATUS.md`](docs/STATUS.md)，案例复盘见 [`docs/CASE-STUDY.md`](docs/CASE-STUDY.md)。
