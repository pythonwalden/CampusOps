# CampusOps

CampusOps 是一个带可视化场地空档的校园事务板：直接看空档、填表约场地，或者发布跑腿、在广场接单和取消，所有普通操作都用按钮完成。右侧常驻一位名叫「小航」的辅导员，可以查校规与办事流程，也可以在你不想填表时代填；写操作仍然要你确认才会提交。它是**个人独立作品、合成演示数据、非学校官方系统**，不连接真实校园服务、支付或身份系统。

**在线演示：** <https://campusops.huangzhenyang.cn>

当前公网实例运行 `LLM_PROVIDER=openai`（OpenAI 兼容上游 YZStudio，模型 `deepseek-v4.1-flash`）。2026-12-21 已迁至腾讯云 Lighthouse 轻量应用服务器（Ubuntu 24.04、2C2G4M、50GB SSD、广州），Node.js 22.24、systemd 托管、Caddy 2.6.2、经 acme.sh 用 Let's Encrypt DNS-01 签发的证书与本地 SQLite。域名只新增 `campusops.huangzhenyang.cn` 子域，原主域保持不变。证书到期日为 2027-03-21 01:04（北京时间）；当前续期仍需重新完成 DNS-01，不是自动续期。**全站所有用户合计每个 Asia/Shanghai 自然日最多 5 次真实模型上游请求（自动重试也计），次日零点重置**：额度用尽后小航退回示例手册原文并提示，代填任务明确失败，手动预约、跑腿与手册问答不受影响。模型出错时写事务会明确报错，小航问答会退回示例手册原文。

界面采用暖白纸感与深绿的校园服务台，主路径不经过模型：**01 约一个场地**（选日期、场地、人数、开始/结束时间、用途，另可填联系手机与给场地管理方的备注；点空档只把场地和时间回填到表单，按“确认预约”才写入），**02 发一条跑腿**（取送地点、物品、跑腿费、最晚送到、联系手机、取件码、类别、大小、交接方式和易碎标记），**03 跑腿广场**（直接“接这单”“取消接单”“撤销发布”；手机和取件码只对发布者、接单者显示），**04 我的事务**（直接取消预约，查看我的发布、我的接单及其联系信息）。页面右侧是固定跟随滚动的 **辅导员小航**，手机上收为右下角悬浮按钮；它可以“问校务”或“帮我代填”，不抢手动操作的位置。助手提出的写操作仍需用户确认才写入。

预约表单下方保留只读场地空档看板：4 个合成场地、含今天在内的 7 天、08:00–22:00、30 分钟粒度；连续同状态时段合并，今天已过时段标为“已过去”。空档来自 `GET /api/availability?date=YYYY-MM-DD`；广场来自 `GET /api/errands`。手写表单的预约提交 `POST /api/reservations`，取消走 `POST /api/reservations/:id/cancel`；发单 `POST /api/errands`，接单/取消接单/撤销发布分别是 `POST /api/errands/:id/accept|release|cancel`。这些都是普通表单和按钮，不涉及模型。小航的流程问答走 `POST /api/advisor`：先用示例手册检索；有匹配且配置了真实模型时，模型只依据匹配到的手册片段改写回答，没有匹配时明确说“没有收录”，不调用模型。手机号只对本人可见的发布记录和相应的接单者显示，不会出现在广场的公开卡片上。

## 本地运行

需要 Node.js 22.19 或更新版本。默认使用内置 SQLite，不需要单独安装数据库。

```powershell
npm install
Copy-Item .env.example .env
$env:LLM_PROVIDER = "mock"
npm run dev
```

开发页面在 `http://localhost:5173`，Vite 将 `/api` 转发给本地 Node 服务（默认 3000 端口）。规则模拟模式只覆盖少量固定演示路径；小航的问答会先查示例手册，代填助手仍按脚本响应。它不代表真实 LLM 的能力或质量。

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

Node 启动脚本不会自动加载 `.env`；请在启动服务的 shell 或进程管理器中设置变量。`.env.example` 可作配置参考。线上 Lighthouse 把 `LLM_API_KEY` 放在仅服务用户可读的 `.env` 中，由 systemd `EnvironmentFile` 读取；密钥不进入仓库、前端、日志或文档。默认数据文件也在被忽略的 `data/` 目录。

### 全站每日模型调用额度

- **所有匿名会话、所有用户、两个模型入口（小航“问校务”和“帮我代填”agent）共用一份额度**：每个 Asia/Shanghai 自然日最多 5 次真实模型上游请求，北京时间 00:00 重置。上限写在 `shared/constants.ts` 的 `DAILY_MODEL_CALL_LIMIT`，不是每用户 5 次，也不通过环境变量关闭。
- 只有真正发往模型上游的 HTTP 请求才计数：请求发出前在 SQLite 的 `model_daily_usage` 表中用单条条件 UPSERT 原子占用一次；网络超时后的自动重试，每一次尝试都再占一次，所以重试不能绕过 5 次上限。`LLM_PROVIDER=mock` 和测试里注入的假 provider 不调用真实上游，也不消耗额度。
- 第 6 次在联网前停止：小航仍返回手册检索结果，并附“今日 AI 调用额度已用完…”提示；`/api/runs` 的运行会标为失败（`error.code=budget`），不会写预约或跑腿。手动预约、发单、接单、取消，以及命中手册但不需要模型的手册问答都不受影响。
- `GET /api/health` 与 `POST /api/advisor` 的响应都带 `dailyQuota: {date,limit,used,remaining}`；网页在小航回答顶部显示今日剩余次数。额度存在业务 SQLite 的同库里（迁移 v5），服务重启不会清零。
- 2026-12-21 自检：扫描了本地 Git 的全部历史对象（420 个，其中 212 个 blob 对象）和 GitHub 上公开的 `main`，没有发现真实 `LLM_API_KEY`；`.env` 被 `.gitignore` 忽略，公开仓库的 `raw.githubusercontent.com/.../.env` 返回 404。真实密钥只存在于服务器仅服务用户可读的 `.env`。

### 个人站点的「小小派」接口（同库独立 10 次）

campusops.huangzhenyang.cn 之外，同源后端也为个人站点 <https://huangzhenyang.cn> 提供小小派问答：`GET /api/xiaopiaopai/quota` 返回 `{quota:{date,limit,used,remaining}}`，`POST /api/xiaopiaopai/chat` 接收 `{question,history?}` 并只返回 `{answer,model,quota}`，不调用任何工具，不能写预约或跑腿。

- 小小派与 CampusOps 的 5 次模型额度**分表、分开计**：`xiaopiaopai_daily_usage` 每天最多 10 个提问（Asia/Shanghai 00:00 重置），一次经过校验的提问在调用模型前用条件 UPSERT 原子预占 1 次。参数在 `shared/constants.ts` 的 `XIAOPAIPAI_DAILY_QUESTION_LIMIT = 10`；它与 `DAILY_MODEL_CALL_LIMIT = 5` 互不消耗。
- 最多带 6 条历史消息（逐条 300 字），问题 1–200 字；拒绝 `system` 角色、空问题和超长输入。上游错误、超时或重试仍保留已预占的这一次，但返回给访客的是统一友好错误，不泄露 upstream 地址或密钥。
- 接口不需要也不建立 CampusOps 会话 Cookie；CORS 只允许 `https://huangzhenyang.cn`、`https://www.huangzhenyang.cn` 和本机预览来源。第 11 个提问在联网前返回 429（`xiaopiaopai_quota_exhausted`），前端显示「今天已经问完啦」并禁用发送。
- 本地用 `LLM_PROVIDER=mock` 或测试注入的小小派 provider 不计真实额度；这层接口不能操作 CampusOps 的 SQLite 业务表，只共享同一数据库文件以持久化自己的一张计数表。

## 验证记录

本地验证日期：2026-12-21。

- `npm test`：**117 项通过，18 个测试文件通过**（其中 6 项是全站每日模型额度测试，9 项是小小派接口测试）。
- `npm run typecheck`：通过。
- `npm run build`：通过，包含 Vite 前端与 Node 生产服务。
- `npm run eval`：**22 / 22 通过**，每个场景独立临时 SQLite 数据库与真实 HTTP 端口；全部是确定性脚本 mock，不是真实模型评测。完整结果含逐条 trace、HTTP 状态、耗时和断言，保存在 [`eval/results/latest.json`](eval/results/latest.json)。
- 全站每日模型额度（2026-12-21）：`tests/unit/quota.test.ts` 2 项、`tests/integration/quota-api.test.ts` 4 项通过。覆盖北京时间零点重置、重启保留、不同用户/小航与代填共用 5 次、第 6 次不联网、失败重试也计数，以及对话中途用尽后 run 失败且不写入。此次也修复了 eval 原有随现实日期漂移的种子场景时钟：评测固定到已验收的日期后 **22 / 22**（不影响业务时钟，报告 `generated_at` 仍为真实运行时间）。
- 小小派公开问答（2026-12-21）：`tests/integration/xiaopiaopai-api.test.ts` 与 `tests/unit/xiaopiaopai-quota.test.ts` 共 9 项通过。覆盖 CORS 白名单与 preflight、不写会话 Cookie、6 条 history 顺序和 system prompt、非法输入不预占、全局 10 次且第 11 次不联网返回 429、次日重置、上游失败仍保留预占且不泄露内部细节、与 CampusOps 5 次桶互不相耗。全量 117 项测试 / 18 文件通过，typecheck、build、eval 22/22 通过。个人站点的本地 mock 验收见个人站点仓库；公网验证记录在部署后补充。
- 小小派公开问答生产上线（2026-12-22 00:02 左右，commit `b2c0329`）：部署到 Lighthouse 后 `campusops` 与 `caddy` 均为 active，SQLite `user_version=6` 且 `xiaopiaopai_daily_usage` 表存在；`GET /api/xiaopiaopai/quota` 为 `date=2026-12-21,limit=10,used=0,remaining=10`，CORS 预检 204。个人站点 <https://huangzhenyang.cn> 的真实公网问答两次（桌面、移动各一次，模型 `deepseek-v4.1-flash`）均成功：首次后 `used=1,remaining=9`，第二次后 `used=2,remaining=8`；北京时间已跨到 2026-12-22，额度在广州零点重置。同时 `GET /api/health` 的 CampusOps 5 次额度仍为独立计数，00:05 左右返回 `date=2026-12-22,limit=5,used=0,remaining=5`（此次小小派问答没有消耗它）。没有在公网耗尽 10 次去测第 11 次（由本地集成测试覆盖）。
- 生产构建浏览器检查（手动优先 + 小航，mock）：使用 Microsoft Edge 与全新数据库。桌面 1440px 下点空档回填表单并直接预约（带联系手机与备注）、取消预约、空档回到可约；发布跑腿时填写手机、取件码、类别、大小、交接方式与易碎标记，另一浏览器会话接单前看不到手机号，接单后可看到联系信息和取件码，取消接单、再次接单，再由发布者撤销。右侧小航常驻（sticky），回答“发烧了怎么请假？”并给出手册引用；切到“帮我代填”仍能完成待确认 + 回执流程。390px 视口内容宽度 390px，无横向溢出；右下角浮动按钮打开右侧小航抽屉并可关闭；控制台错误 0。运行 `node scripts/browser-qa.mjs` 重跑（先启动生产服务并准备干净数据库；QA 会写入演示数据）。
- 公网 HTTPS 验收（手动优先版上线后）：用 Microsoft Edge 打开发布地址，桌面 1440px 与 390px 均通过；标题为“约场地，发跑腿，顺手接个单。”，助理默认折叠并显示“可选 · 已接入服务端模型”，4 行场地空档与 4 条跑腿显示正常，页面无横向溢出、控制台错误 0。此次为只读检查，未在公网重跑写事务。发布前先把合成演示库重置为干净种子（4 位合成种子用户、4 个场地、148 条合成占用、4 条跑腿、0 次 agent run）。QA 会写入演示数据库，重跑前请用干净数据库（重置数据目录中的 `campusops.sqlite`）。
- 公网 HTTPS 验收（小航 + 细节版上线后，2026-12-21）：Microsoft Edge 1440px 打开正式地址，标题为“CampusOps · 校园事务”，小航在右侧为 sticky、名称为“辅导员小航”，点击“发烧了怎么请假？”后显示真实模型答案与 1 条示例手册来源，控制台错误 0。公网 `POST /api/advisor` 同题返回 200、约 4.9 秒、`mode:model`、1 个引用；未收录问题约 0.24 秒返回 `mode:handbook`、0 个引用（不调用模型）。`GET /api/errands` 返回当天 4 条 seed 跑腿，未登录访客的 `contact_phone` / `pickup_code` 为 null；不带联系手机的手动预约/跑腿 POST 均返回 400。此次没有在公网重跑写事务，也没有做 390px 真机验证；写入、取消、接单等流程已在本地同构 mock 浏览器 QA 中通过。
- 文案清理后的公网只读复验（2026-12-21，`ee6f7c7`）：部署后 Edge 1440px 与 390px 加载成功、无横向溢出、控制台错误 0；首屏和页脚不再出现“合成数据演示”“关于这个演示”等演示说明，回答区不再出现“AI 回答”“手册速查”，导航与面板只保留“小航”。小航标题为“辅导员小航”，sticky 在滚动后仍停留在视口内；点击“发烧了怎么请假？”约 3.4 秒返回真实模型答案和 1 条手册引用。此次也是只读检查，没有在公网重跑写事务。
- 迁移到 Lighthouse 并复验（2026-12-21 02:00 左右）：把同一份源码、SQLite 数据与 `.env` 从旧 CVM 迁到新实例（公网 IP `111.230.145.111`，实例 ID `lhins-99cnmkdd`）；DNSPod 的 `campusops` A 记录改为新 IP。因 Let's Encrypt 的 HTTP-01/TLS-ALPN 验证在旧 DNS 缓存下不通过，改用 acme.sh 以 DNS-01 手工验证签发 EC-384 证书，Caddy 加载后 `https://campusops.huangzhenyang.cn/` 返回 200。迁移后 `/api/health` 为 `provider=openai, configured=true, model=deepseek-v4.1-flash`；`GET /api/errands` 返回 4 条 seed 且未登录访客的 `contact_phone` / `pickup_code` 为 null；`POST /api/advisor` 返回 200、`mode:model`、1 条引用（约 6.85 秒）。未在公网重跑写事务。旧 CVM 的 `campusops` 与 `caddy` 服务已停止，数据保留用于回滚。
- 全站每日模型额度生产上线（2026-12-21 12:54，commit `6617944`）：部署到 Lighthouse 并重启后 `campusops` 与 `caddy` 均为 active，SQLite 已迁到 `user_version=5` 且 `model_daily_usage` 表存在；`GET /api/health` 返回 `dailyQuota: {"date":"2026-12-21","limit":5,"used":0,"remaining":5}`。随后用真实模型对线上 `POST /api/advisor` 冒烟（问题“发烧了怎么请假？”）：HTTP 200、约 9.14 秒、`mode:model`、1 条手册引用、125 字，响应额度为 `used:1,remaining:4`，再次读取健康接口同样显示已用 1 次。此次冒烟消耗了当日全站 5 次额度中的 1 次；没有在线上把额度用尽来测第 6 次（由本地集成测试覆盖）。部署前已对 SQLite 做一致快照并备份源码，旧版本可回滚。
- 真实模型线上冒烟（2026-12-20 晚，手动改版之前）：对公网 API 发送“预约 + 跑腿”双事务请求，`deepseek-v4.1-flash` 调用 4 次，16.1 秒后进入 `AWAITING_CONFIRMATION`，确认后 `SUCCEEDED`，返回数据库回执；随后在 Microsoft Edge 对公网页面走了一遍相同流程，15.6 秒出现两项待确认动作，确认后显示“已核验提交”，控制台错误 0。这两次冒烟只证明该时点的真实链路可用；手动优先改版后尚未重跑真实模型写事务。

实际浏览器截图（2026-12-21，本地 mock 验收）：

- [初始页面（预约表单、空档、跑腿表单与广场，右侧小航）](docs/assets/campusops-home-desktop.png)
- [点空档回填后直接预约成功（含联系手机与备注）](docs/assets/campusops-booking-desktop.png)
- [另一个访客接单后的跑腿广场](docs/assets/campusops-errands-desktop.png)
- [小航回答“发烧了怎么请假？”](docs/assets/campusops-advisor-desktop.png)
- [390px 页面（右下角小航入口）](docs/assets/campusops-home-mobile-390.png)
- [390px 小航抽屉](docs/assets/campusops-advisor-mobile-390.png)

以上截图由 `LLM_PROVIDER=mock` 的本地验收生成。页面显示回答正文、手册来源、必要提示和今日剩余额度，不再显示回答模式标签；这些截图摄于每日额度改版前，未展示额度提示行。更早的浅色服务台版与深色初版截图仍保留在 `docs/assets/`，作为迭代记录。

## 设计与边界

- 普通表单的写操作直接进入业务服务；**助手**提出的写操作先进入待确认方案，用户确认后服务端在一个 SQLite 事务中重新校验并提交，冲突回滚整批。两条入口最终走同一套校验。小航的“问校务”不调用业务写工具，只依据示例手册回答；重要流程仍提示以学院通知与辅导员答复为准。
- 预约和跑腿新增了更实用的细节：预约可选填联系手机、给管理方的备注；跑腿可填发布者联系手机、取件码、类别、大小、交接方式与是否易碎。手机号不会返回给广场上的无关用户。旧的手动流程（不带这些新字段）仍然兼容。
- 合成跑腿按天滚动：当天 4 条 seed 样例显示在广场，跨天后会撤下前一天仍无人接的 seed 单，避免同名样例跨天成倍出现；真实发布与接单记录不受影响。
- `GET /api/availability?date=YYYY-MM-DD` 是公开、只读、无会话的接口：4 个合成场地、含今天在内的 7 天、08:00–22:00、30 分钟粒度；连续同状态时段合并，今天已过时段标 `past`。它不读取真实校务占用，也不写库。
- 预约、跑腿列表和最终回执都从数据库记录产生。模型说明只作为方案文案展示；手动操作不调用模型，也不需要等待模型。
- trace 仅对当前匿名会话可读。会话重置会建立新演示身份；已有数据库记录仍归属旧会话。
- 规则 mock 只服务于本地演示与自动化场景，不适合作为自然语言能力、质量或可靠性的证据。
- 22/22 评测结果来自确定性脚本 mock，不是公开的真实模型评测；真实模型只做了线上冒烟（2026-12-20 晚，手动改版前），没有完成 22 场景的真实模型对照，也没有稳定性、成功率或成本结论。公网演示已上线（<https://campusops.huangzhenyang.cn>）并接入真实模型；没有进行真实手机设备验收或真实校园系统集成。公网实例为单机 Lighthouse，不是高可用部署。2026-12-21 的小航 + 细节版在本地 mock 完成写入流程验收后已上线；公网验证了小航问答与只读数据，未重跑真实模型写事务。HTTPS 证书当前需要通过 DNS-01 人工续期。
- 本地 Node/SQLite 方案面向单进程演示。HTTP 请求限流状态是进程内存；全站每日模型额度持久化在同一个 SQLite 中，服务重启不会清零，但它不是跨多台服务器的全局计数。进程重启会丢失待确认批次的明文 token，因此部署多实例或重启恢复需要额外设计。
- 2026-12-20 的 `npm audit` 报告 4 项已知依赖问题（2 项 moderate、2 项 critical），其中 1 项 moderate 位于生产依赖树。审计工具给出的修复版本涉及主版本升级，本轮没有贸然升级；上线后仍未完成这项治理，后续应评估修复。
- “哈尔滨工业大学校园”仅是虚构场景背景；场地、占用与示例都为合成数据。项目不代表学校或其部门。

设计规格保持在 [`docs/superpowers/specs/2026-12-20-campusops-design.md`](docs/superpowers/specs/2026-12-20-campusops-design.md)，当前状态见 [`docs/STATUS.md`](docs/STATUS.md)，案例复盘见 [`docs/CASE-STUDY.md`](docs/CASE-STUDY.md)。

## 许可

本项目以 MIT License 开源，详见 [LICENSE](LICENSE)。欢迎学习、修改与复用；转载或再发布请保留版权与许可证声明。
