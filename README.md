<div align="center">
  <img src="docs/assets/readme-banner.png" alt="CampusOps：约场地，发跑腿，顺手接个单。" width="100%">
  <h1>CampusOps <sub>校园事务板</sub></h1>
  <p><strong>手动操作优先的校园事务板。</strong><br>
  约场地、发跑腿、接单和取消都能用按钮直接完成；需要时，再叫一声「小航」。</p>
  <p>
    <a href="https://campusops.huangzhenyang.cn"><img alt="在线体验" src="https://img.shields.io/badge/LIVE_DEMO-campusops.huangzhenyang.cn-143e60?style=for-the-badge"></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/LICENSE-MIT-1e765b?style=for-the-badge"></a>
    <img alt="Tests: 117 passed" src="https://img.shields.io/badge/TESTS-117_PASSED-1e765b?style=for-the-badge">
  </p>
  <p>
    <img alt="Node.js >= 22.19" src="https://img.shields.io/badge/Node.js-%E2%89%A522.19-3c873a?style=flat-square">
    <img alt="React 19" src="https://img.shields.io/badge/React-19-149eca?style=flat-square">
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178c6?style=flat-square">
    <img alt="SQLite" src="https://img.shields.io/badge/SQLite-local-0b5d7a?style=flat-square">
  </p>
  <p>
    <a href="#一分钟了解">一分钟了解</a> ·
    <a href="#功能一览">功能一览</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#技术架构">技术架构</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#每日模型额度">每日额度</a> ·
    <a href="#验证记录">验证记录</a> ·
    <a href="#设计与边界">设计与边界</a>
  </p>
</div>

> [!NOTE]
> **这是个人独立作品，使用合成演示数据，非学校官方系统。** 它不连接真实校园服务、支付或身份系统。
> 主路径不经过模型：手动预约、发单、接单和取消一直可用。小航的写操作必须由你确认，服务端重验后才会在一个 SQLite 事务中提交。

---

## 一分钟了解

**CampusOps 不要求你先和 AI 聊天。** 它把校园里最常见的两类小事——「找个地方」和「找人帮个忙」——做成一张可以直接看、直接点的服务台。

- **手动优先**：空隙、表单、接单、取消全部是按钮与普通 HTTP 表单，不调用模型、不用等回答。
- **看得见的空档**：4 个合成场地 × 未来 7 天 × 08:00–22:00；点一下时间块只回填表单，按「确认预约」才落库。
- **AI 是加号，不是门槛**：右侧常驻的「辅导员小航」可以查示例手册、改写回答，或在你不想填表时先拟一份**待确认方案**。
- **有边界的设计**：联系手机、取件码不会出现在陌生人的列表里；真实模型有全站共享的每日额度，用尽后手动流程照常可用。

## 功能一览

| 入口 | 你可以直接做 | 关键细节 |
|---|---|---|
| **01 约一个场地** | 选日期、场地、人数、时间与用途；点空档回填；确认预约或取消预约 | 支持联系手机、给场地管理方的备注；空档 30 分钟一格，已过时段标为「已过去」 |
| **02 发一条跑腿** | 填写取送地点、物品、跑腿费、最晚送达时间与联系方式，发布到广场 | 可填取件码、类别、大小、交接方式和易碎标记；这些细节进入「我的事务」 |
| **03 跑腿广场** | 「接这单」「取消接单」「撤销发布」 | 联系手机和取件码只对发布者、接单者显示，不会出现在广场公开卡片上 |
| **04 我的事务** | 查看并取消自己的预约；查看我的发布、我的接单及其联系信息 | 仅显示当前匿名会话在数据库里的记录 |
| **辅导员小航** | 问校规与办事流程；切到「帮我代填」让它准备一份预约或跑腿方案 | 写操作必须点确认；模型不可用时，问答退回示例手册原文 |
| **场地空档看板** | 只读查看 4 个合成场地的可用时段与已占用时段 | 公开只读：`GET /api/availability?date=YYYY-MM-DD`；广场为 `GET /api/errands` |

手动操作对应 `POST /api/reservations`、`POST /api/reservations/:id/cancel`、`POST /api/errands`、`POST /api/errands/:id/accept|release|cancel`，都是普通表单和按钮，不涉及模型。小航的流程问答走 `POST /api/advisor`：先检索本地示例手册；只有命中手册且配置了真实模型时，模型才会基于匹配到的片段改写回答，没有命中时会明确说「没有收录」，不调用模型。

## 界面预览

<p align="center">
  <a href="docs/assets/readme-home-live.png"><img src="docs/assets/readme-home-live-top.png" alt="CampusOps 首页：约场地表单、场地空档看板与右侧辅导员小航" width="100%"></a>
  <br><sub>线上实例首页（2026-12-22，只读访问 1440×1000）；点击查看完整首页长图。</sub>
</p>

<details>
<summary><b>更多验收截图（2026-12-21 本地 mock，点击展开）</b></summary>

- [点空档回填后直接预约成功（含联系手机与备注）](docs/assets/campusops-booking-desktop.png)
- [另一个访客接单后的跑腿广场](docs/assets/campusops-errands-desktop.png)
- [小航回答「发烧了怎么请假？」](docs/assets/campusops-advisor-desktop.png)
- [390px 页面（右下角小航入口）](docs/assets/campusops-home-mobile-390.png)
- [390px 小航抽屉](docs/assets/campusops-advisor-mobile-390.png)

以上为本地 `LLM_PROVIDER=mock` 验收截图。页面显示回答正文、手册来源、必要提示和今日剩余额度，不再显示回答模式标签；这些截图摄于每日额度改版前，未展示额度提示行。还有更早的浅色服务台版与深色初版截图，保留在 `docs/assets/` 作为迭代记录。

</details>

## 技术架构

```mermaid
flowchart LR
    B["浏览器<br/>React 19 · TypeScript"] -->|同源 /api| S["Node.js 22 · Hono"]
    S --> M["手动流程<br/>预约 · 跑腿 · 接单"]
    S --> Q["辅导员小航"]
    Q --> H["示例手册检索"]
    H -.->|命中且已配置模型| L["OpenAI 兼容模型<br/>全站每日 5 次"]
    Q -->|写操作| C["待确认方案"]
    C -->|用户确认| M
    M --> D[("SQLite")]
    S --> D
    L -.->|只改写有手册依据的回答| Q
```

- **两条路径，一个落点。** 手动表单和确认后的助手方案最终走同一套业务校验，再写入 SQLite。模型只负责改写回答或提出方案，不直接写业务表。
- **确认闸门。** 助手的写操作先进入 `AWAITING_CONFIRMATION`；用户确认后，服务端在单个 SQLite 事务中重新校验并提交，冲突则整批回滚。
- **无模型也能用。** 小航问答先用示例手册检索；`LLM_PROVIDER=mock` 时只覆盖少量固定演示路径，不代表真实 LLM 的能力或质量。

| 层 | 选型 |
|---|---|
| 前端 | React 19、TypeScript、Vite 7、原生 CSS |
| 服务端 | Node.js 22、Hono、Zod、内置 `node:sqlite` |
| 模型 | OpenAI 兼容接口（线上使用 `deepseek-v4.1-flash`）；可切规则 mock |
| 验证 | Vitest、`tsc`、Playwright-core + Edge 浏览器验收、确定性 eval |
| 部署 | 腾讯云 Lighthouse（Ubuntu 24.04）、systemd、Caddy 2.6.2、acme.sh / Let's Encrypt |

<details>
<summary><b>展开项目结构</b></summary>

```text
src/           React 单页界面：预约、跑腿广场、我的事务、小航
server/        Hono API、领域服务、SQLite 迁移、LLM provider、Agent runtime
shared/        前后端共享 DTO、Zod schema、常量
tests/         单元与集成测试
eval/          22 个确定性场景与 mock 评测
scripts/       构建、浏览器 QA
docs/          设计规格、状态、案例复盘与截图
```

</details>

## 快速开始

需要 **Node.js 22.19 或更新版本**。默认使用内置 SQLite，不需要单独安装数据库。

```powershell
npm install
$env:LLM_PROVIDER = "mock"
npm run dev
```

开发页面在 `http://localhost:5173`，Vite 把 `/api` 转发给本地 Node 服务（默认 3000 端口）。规则 mock 只覆盖少量固定演示路径，不适合作为真实 LLM 能力的证据。

生产构建与同源服务：

```powershell
$env:LLM_PROVIDER = "mock"
npm run build
npm start
```

然后打开 `http://127.0.0.1:3000`：生产服务器同时提供 `dist/` 静态文件与 `/api`。`npm start` 不会静默切成 mock——未配置模型时会如实返回规划失败。

> [!IMPORTANT]
> Node 启动脚本不会自动读取 `.env` 文件。请像上面一样在当前 shell 或进程管理器中设置变量；`.env.example` 是可复制的配置清单。线上 Lighthouse 把 `LLM_API_KEY` 放在仅服务用户可读的 `.env`，通过 systemd `EnvironmentFile` 注入。密钥不进入仓库、前端、日志或文档。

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
| `LLM_MAX_RUN_TOKENS` | 未启用 | 预留项；当前没有 token 硬预算，只有最多 8 轮模型调用 |

## 每日模型额度

**全站所有用户合计，每个 Asia/Shanghai 自然日最多 5 次真实模型上游请求，自动重试也计，次日零点重置。** 上限是 `shared/constants.ts` 的 `DAILY_MODEL_CALL_LIMIT`，不是每用户 5 次，也不能用环境变量关闭。

- **只算真正发出 upstream 请求。** 每次 HTTP 尝试前在 SQLite 的 `model_daily_usage` 表中用条件 UPSERT 原子预占；超时后的自动重试每次都会再占一次，重试不能绕过上限。`LLM_PROVIDER=mock` 和测试里的假 provider 不消耗真实额度。
- **两个模型入口共用。** 小航「问校务」与「帮我代填」共享同一份额度；所有匿名会话和用户也共享。
- **用尽后优雅退化。** 第 6 次在联网前停止：小航仍返回手册检索并附「今日 AI 调用额度已用完…」，`/api/runs` 标 `FAILED`（`error.code=budget`）且不写预约或跑腿。手动预约、发单、接单、取消，以及不需要模型的手册问答都不受影响。
- **可见、持久。** `GET /api/health` 与 `POST /api/advisor` 都返回 `dailyQuota: {date, limit, used, remaining}`；网页在小航回答顶部显示今日剩余次数；额度与业务数据同一 SQLite 库，自迁移 v5 起持久化，服务重启不会清零。

### 同库的「小小派」接口

同一后端还给个人站点 <https://huangzhenyang.cn> 的小小派问答供能：`GET /api/xiaopiaopai/quota` 返回 `{quota:{date,limit,used,remaining}}`；`POST /api/xiaopiaopai/chat` 接收 `{question,history?}`，返回 `{answer,model,quota}`。它不调用任何工具，不能写预约或跑腿。

- 与 CampusOps 的 5 次模型额度**分表、分开计**：`xiaopiaopai_daily_usage` 每天最多 10 个提问（Asia/Shanghai 零点重置），经校验的提问在调用模型前原子预占 1 次；`XIAOPAIPAI_DAILY_QUESTION_LIMIT = 10` 与 `DAILY_MODEL_CALL_LIMIT = 5` 互不消耗。
- 最多带 6 条历史消息（逐条 300 字），问题 1–200 字；拒绝 `system` 角色、空问题和超长输入。上游错误或超时仍保留已预占的这次，但返回统一友好错误，不泄露 upstream 地址或密钥。
- 不建立 CampusOps 会话 Cookie；CORS 只允许 `https://huangzhenyang.cn`、`https://www.huangzhenyang.cn` 和本机预览来源。第 11 个提问在联网前返回 429（`xiaopiaopai_quota_exhausted`）。
- 该接口不能操作 CampusOps 业务表，只共享同一数据库文件以持久化自己的一张计数表。

## 验证记录

本地验证日期：2026-12-21（2026-12-22 补充小小派生产上线）。

| 检查 | 结果 |
|---|---|
| `npm test` | **117 passed / 18 files** |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过（Vite 前端 + Node 生产服务） |
| `npm run eval` | **22 / 22**；确定性脚本 mock，不是真实模型评测 |
| `npm run eval` 产物 | 每场景独立临时 SQLite 与真实 HTTP 端口；逐条 trace 在 [`eval/results/latest.json`](eval/results/latest.json) |

<details>
<summary><b>展开详细验收记录（额度、浏览器 QA、公网验证）</b></summary>

- **全站额度测试（2026-12-21）**：`tests/unit/quota.test.ts` 2 项、`tests/integration/quota-api.test.ts` 4 项通过。覆盖北京时间零点重置、重启保留、不同用户与小航/代填共用 5 次、第 6 次不联网、失败重试也计数、对话中途用尽后 run 失败且不写入。同轮把会随现实日期漂移的 eval 场景时钟固定到已验收日期；业务时钟与报告 `generated_at` 不受影响，结果回到 **22 / 22**。
- **小小派接口测试（2026-12-21）**：`tests/integration/xiaopiaopai-api.test.ts` 与 `tests/unit/xiaopiaopai-quota.test.ts` 共 9 项通过。覆盖 CORS 白名单与 preflight、不写会话 Cookie、6 条 history 的顺序、非法输入不预占、全局 10 次且第 11 次不联网返回 429、次日重置、上游失败仍保留预占且不泄露内部细节、与 5 次额度互不消耗。全量由此前 108 项 / 16 文件升至 **117 项 / 18 文件**。
- **生产部署（2026-12-22 00:02 左右，commit `b2c0329`）**：Lighthouse 的 `campusops` 与 `caddy` 均为 active，SQLite `user_version=6` 且存在 `xiaopiaopai_daily_usage` 表。`GET /api/xiaopiaopai/quota` 初始 `date=2026-12-21, limit=10, used=0, remaining=10`，CORS preflight 204。个人站点真实公网问答两次（桌面、移动各一次，`deepseek-v4.1-flash`）均成功：之后 `used=1,remaining=9` → `used=2,remaining=8`。同时 `GET /api/health` 的 CampusOps 5 次额度仍独立，00:05 左右为 `date=2026-12-22,limit=5,used=0,remaining=5`。没有在公网耗尽 10 次去测第 11 次（由本地集成测试覆盖）。
- **全站额度生产上线（2026-12-21 12:54，commit `6617944`）**：SQLite 迁到 `user_version=5`，`model_daily_usage` 表存在，健康接口返回 `dailyQuota {date:2026-12-21, limit:5, used:0, remaining:5}`。随后真实模型线上冒烟「发烧了怎么请假？」返回 200、约 9.14 秒、`mode:model`、1 条手册引用、125 字；响应与再次读取的 health 均为 `used:1,remaining:4`。该次消耗当日额度 1 次；没有在线上耗尽去测第 6 次。部署前已做 SQLite 一致快照与源码备份。
- **浏览器 QA（手动优先 + 小航，mock，2026-12-21）**：Microsoft Edge 与全新数据库，1440px 下完成点空档回填并预约、取消预约；发布跑腿（手机、取件码、类别、大小、交接方式、易碎标记）→ 另一会话接单前看不到手机号 → 接单后可看联系信息与取件码 → 取消接单 → 再次接单 → 发布者撤销；右侧小航回答手册问题并给引用，切到「帮我代填」仍可完成待确认 → 回执。390px 视口无横向溢出，移动端右下角小航抽屉可开合，控制台错误 0。重跑需干净数据库；该 QA 会写入演示数据。
- **公网 HTTPS 与迁移（2026-12-21）**：从旧 CVM 移到 Lighthouse（`111.230.145.111`，实例 `lhins-99cnmkdd`），`campusops` A 记录已改到新 IP；因旧 DNS 缓存导致 HTTP-01/TLS-ALPN 验证不通过，后用 acme.sh 以 DNS-01 手工验证签发 EC-384 证书，由 Caddy 加载，`https://campusops.huangzhenyang.cn/` 返回 200。原实例服务已停，数据留作回滚。证书到期约 2027-03-21 01:04（北京时间），续期仍需人工完成 DNS-01。健康接口为 `provider=openai, configured=true, model=deepseek-v4.1-flash`；公开 `GET /api/errands` 为 4 条 seed 且未登录访客的 `contact_phone`/`pickup_code` 为 null。
- **真实模型线上冒烟（2026-12-20 晚，手动改版前）**：公网 API 发送「预约 + 跑腿」双事务请求，`deepseek-v4.1-flash` 调用 4 次、16.1 秒后进入 `AWAITING_CONFIRMATION`，确认后 `SUCCEEDED` 并返回数据库回执；随后在 Edge 公网页面走过同一流程，15.6 秒出现两项待确认，确认后显示「已核验提交」，控制台错误 0。这只证明当时链路可用；手动优先改版后未重跑真实模型写事务。公网其他验收主要为只读与小航问答，未在公网重跑写事务。

</details>

开头的 2026-12-21 截图来自本地 mock 验收；新的线上首页截图（2026-12-22）为只读访问。公开验证是真实模型的冒烟与只读检查，**不是** 22 个场景的真实模型评测。

## 设计与边界

- **助手不直接写库。** 「问校务」不调用业务写工具，只依据示例手册回答；重要流程提示以学院通知与辅导员答复为准。「帮我代填」的写操作先进入待确认方案，确认后由服务端在一个 SQLite 事务中重新校验并提交，冲突则回滚整批。
- **细节字段与隐私。** 预约可选填联系手机与给管理方的备注；跑腿可填联系手机、取件码、类别、大小、交接方式与易碎标记。联系手机不会返回给广场上的无关用户；旧的手动流程（不带这些新字段）仍然兼容。
- **种子与空档。** 当天 4 条 seed 跑腿显示在广场；跨天后撤下前一天仍无人接的 seed 单，避免同名样例跨天成倍出现，真实发布与接单不受影响。空档接口公开、只读、无会话，覆盖 4 个合成场地、含今天在内的 7 天、08:00–22:00、30 分钟粒度；连续同状态时段合并，今天已过时段标 `past`。它不读取真实校务占用，也不写库。
- **记录与 trace。** 预约、跑腿列表和最终回执都从数据库记录产生。模型说明只作为方案文案展示；手动操作不调用模型。trace 仅对当前匿名会话可读；会话重置会建立新演示身份，已有数据库记录仍归属旧会话。
- **质量边界。** 22/22 来自确定性脚本 mock，不是公开真实模型评测；没有完成 22 场景的真实模型对照，也没有稳定性、成功率或成本结论。真实模型只做过线上冒烟（2026-12-20 晚、手动改版前）；公网演示已接真实模型，但未进行真实手机设备验收或真实校园系统集成。公网实例为单机 Lighthouse，不是高可用部署。
- **单进程假设。** 本地 Node/SQLite 方案面向单进程演示。HTTP 请求限流状态在进程内存；每日模型额度持久化在 SQLite、重启不清零，但不是跨多台服务器的全局计数。进程重启会丢失待确认批次的明文 token，多实例或重启恢复需要额外设计。
- **已知依赖项。** 2026-12-20 的 `npm audit` 报告 4 项问题（2 moderate、2 critical），其中 1 项 moderate 位于生产依赖树。给出的修复涉及主版本升级，本轮没有贸然升级；这项治理仍未完成，后续应评估修复。
- **场景为虚构。** 「哈尔滨工业大学校园」只是虚构场景背景；场地、占用与示例都为合成数据，项目不代表学校或其部门。

**延伸阅读：** [案例复盘](docs/CASE-STUDY.md) · [状态与完整验收历史](docs/STATUS.md) · [关键取舍](docs/DECISIONS.md) · [设计规格](docs/superpowers/specs/2026-12-20-campusops-design.md)

## 许可

本项目以 **MIT License** 开源，详见 [LICENSE](LICENSE)。欢迎学习、修改与复用；转载或再发布请保留版权与许可证声明。
