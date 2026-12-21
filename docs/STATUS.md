# CampusOps 状态

记录日期：2026-12-21（2026-12-22 00:05 补充小小派生产验证）。当前分支 `main`。公网演示：<https://campusops.huangzhenyang.cn>（当前 `LLM_PROVIDER=openai`，YZStudio 的 `deepseek-v4.1-flash`；右侧常驻辅导员小航）。

## 已完成

- T0–T7：Node/SQLite 服务骨架、合成种子数据、场地与跑腿领域操作、匿名会话隔离、Agent run 状态、确认闸门和真实 HTTP API。
- T8：首版深色调度台、待确认单、数据库回执、展开式 trace、个人预约/跑腿、取消、同 run 追问、会话重置和设计/评测说明页。
- 第一次视觉重做：浅色服务台 + 只读场地空档看板。点空档只回填表单；主列与侧栏重新分层，390px 无横向溢出。
- **手动优先改版（2026-12-20 晚）**：用户反馈“不能光与模型对话，人也要有操作空间，模型只是辅助”。主路径因此改成三个直接可用的界面：
  - **约一个场地**：选日期、场地、人数、开始/结束与用途；点空档只回填表单，提交 `POST /api/reservations`。侧栏“我的事务”可直接取消预约。
  - **发一条跑腿 / 跑腿广场**：普通表单发布 `POST /api/errands`；在广场接单、取消接单；发布者可撤销发布。不能接自己的单，同一用户不会重复接单。
  - **我的事务**：只读展示并操作自己的预约、发布和接单记录，接单人与发布人的状态分别呈现。
   - 这些操作不调用模型、无需等待助手；服务端在 SQLite 事务中校验并写入。当时的助理曾保留在页面底部、默认折叠；2026-12-21 的改版已把它升级为右侧常驻的辅导员小航，见下。
  - 数据层新增 `errands.accepted_by / accepted_at` 和 `GET /api/errands`；`listErrands` 只返回与当前用户相关的记录，广场返回 open / accepted 的公开跑腿摘要。种子数据改成自然姓名与 4 条示例跑腿（数据仍是合成演示数据）。
- **细节与辅导员小航（2026-12-21）**：
  - 场地预约新增可选的联系手机、给场地管理方的备注；跑腿新增联系手机、取件码、物品类别、大小、交接方式与易碎标记。手机号仅出现在本人记录和已接单的跑腿卡片上，未接单的广场访客看不到；发单后所有细节都进入“我的事务”。
  - 右侧新增常驻的 **辅导员小航**（桌面 sticky，移动端收为右下角浮动入口和右侧抽屉）：`POST /api/advisor` 先用示例手册检索，再在真实模型可用时请模型只依据匹配到的片段改写回答；无匹配不调用模型并明确说“没有收录”。原有“帮我代填”保留为第二个 tab，仍需确认闸门。
  - “我的事务”从侧栏移到主列底部，`.desk-grid` 变为 1fr + 356px 小航栏；窄屏下小航变抽屉。新增 4 项 advisor 集成测试；发单/接单/详情字段改动通过 102 项全量测试。
- **全站每日模型额度（2026-12-21）**：
  - 所有用户、所有匿名会话、小航问答与“帮我代填”agent 共用一份持久额度：Asia/Shanghai 自然日最多 5 次真实上游请求，00:00 重置；重试的每一次 HTTP 尝试都算一次。上限是 `shared/constants.ts` 的 `DAILY_MODEL_CALL_LIMIT`，不可用环境变量关闭。
  - SQLite 迁移 v5 增加 `model_daily_usage(day PRIMARY KEY, calls, updated_at)`；`server/llm/quota.ts` 用条件 UPSERT 在联网前原子占额度。生产默认 `OpenAICompatibleProvider` 的 `beforeRequest` 每次实际请求（含重试）前调用；`mock`/测试假 provider 不计。服务重启保留计数。
  - 第 6 次在联网前停止：小航继续返回手册原文并显示额度用尽提示；`/api/runs` 标 `FAILED`、`error.code=budget`，不写业务表。手动预约、发单、接单、取消和无需模型的手册问答不受影响。`GET /api/health` 与 `POST /api/advisor` 增加 `dailyQuota:{date,limit,used,remaining}`，小航回答头显示今日剩余次数。
  - 新增 `tests/unit/quota.test.ts`（2 项）与 `tests/integration/quota-api.test.ts`（4 项）。全量测试由 102/14 文件升至 **108/16 文件通过**；typecheck、build 通过，`npm run eval` **22/22**。为消除原有 eval 场景随现实日期漂移（种子排班改变导致一条旧安全场景误伤），将 eval 固定时钟到已验收日期；业务时钟和报告 `generated_at` 不受影响。
- **个人站点「小小派」公开问答（2026-12-21）**：
  - 同源 Node 后端新增 `GET /api/xiaopiaopai/quota` 与 `POST /api/xiaopiaopai/chat`，供 <https://huangzhenyang.cn> 的“小小派”对话框调用。它是独立的全站 **10 个提问/日** 额度（`xiaopiaopai_daily_usage`，Asia/Shanghai 00:00 重置），不与 CampusOps 的 5 次模型调用额度共用；`XIAOPAIPAI_DAILY_QUESTION_LIMIT = 10` 等常量在 `shared/constants.ts`。经过校验的提问在调用模型前条件 UPSERT 预占，第 11 个在联网前返回 429 `xiaopiaopai_quota_exhausted`，前端禁用发送并显示「今天已经问完啦」。
  - 输入限制：问题 1–200 字，最多 6 条历史消息（每条 300 字），拒绝 `system` 角色；只接受 `GET/POST/OPTIONS`，不建立也不读取 CampusOps 会话 Cookie；CORS 白名单为 `https://huangzhenyang.cn`、`https://www.huangzhenyang.cn` 及 `localhost`/`127.0.0.1` 预览来源。模型只拿到知识 system prompt + 对话，不挂工具，不能写业务表。
  - 模型走独立 provider（默认同样 OpenAI 兼容配置，不挂 CampusOps 的 `beforeRequest` 计数）。网络失败/上游错误保留已预占的这一次并返回统一友好错误，不泄露 upstream 细节；答案为空返回 502。API 响应带 `quota:{date,limit,used,remaining}`；CampusOps 的 `GET /api/health` 与 `/api/advisor` 既有 `dailyQuota` 保持不变。
  - 新增 `tests/unit/xiaopiaopai-quota.test.ts` 与 `tests/integration/xiaopiaopai-api.test.ts`（共 9 项）：CORS/preflight、无 set-cookie、history 顺序与 system prompt、非法输入不扣额度、全局恰好 10 次/第 11 次不联网/次日重置、上游失败仍保留预占且不泄内部信息，以及不消耗 CampusOps 的 5 次桶。全量 **117 项通过，18 个测试文件通过**；typecheck、build、eval 22/22 通过。
- T9：22 个固定场景，覆盖正常 5、歧义追问 4、条件回退 4、安全与越权 5、健壮性 4。每场景独立临时 SQLite 与真实 HTTP。
- T10：运行说明、实现决策、状态和案例复盘。README / STATUS / CASE-STUDY 已按“手动优先 + 小航”版更新。

## 当前验证

2026-12-21 的本轮验证：

| 检查 | 结果 |
|---|---:|
| `npm test` | 117 项通过，18 个测试文件通过（含新增 6 项全站每日模型额度测试、9 项小小派接口测试） |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过；Vite 前端 128 modules + Node 服务构建成功 |
| `npm run eval` | 22 / 22 通过，确定性脚本 mock；p50 69 ms，p95 108 ms |
| 全站每日模型额度本地验证（2026-12-21） | 通过；同一上海日期前 5 次允许、第 6 次不联网；重启保留；跨用户/小航/代填共享；重试逐次计数；中途用尽则 agent run FAILED 且不写入；108 项测试 / 16 文件全绿（加入小小派后全量 117/18 仍绿） |
| 个人站点「小小派」接口本地验证（2026-12-21） | 通过；9 项新增测试覆盖 CORS、不建会话、history、校验、全局 10 问、第 11 问 429、次日重置、上游失败保留预占、与 5 次桶隔离；全量 117 tests / 18 files、typecheck、build、eval 22/22 |
| 全站每日模型额度生产上线（2026-12-21 12:54，`6617944`） | 通过；Lighthouse 上 `campusops`/`caddy` active，SQLite `user_version=5` 且已建 `model_daily_usage`；`/api/health` 初始 `dailyQuota` 为 `used=0,remaining=5`。线上真实 `POST /api/advisor`（“发烧了怎么请假？”）200、约 9.14 秒、`mode=model`、1 条引用，响应及随后健康接口均为 `used=1,remaining=4`。此次冒烟用掉当日 1 次额度；第 6 次阻断只在本地集成测试中验证，未在线耗尽额度 |
| 小小派公开问答生产上线（2026-12-22 00:02 左右，`b2c0329`） | 通过；`campusops`/`caddy` active，SQLite `user_version=6` 且有 `xiaopiaopai_daily_usage`；`GET /api/xiaopiaopai/quota` 初始 `date=2026-12-21,limit=10,used=0,remaining=10`，带 Origin 的预检 204。个人站点 <https://huangzhenyang.cn> 真实公网问答两次（桌面、移动各一次，`deepseek-v4.1-flash`）均成功，之后 `quota` 为 `date=2026-12-22,limit=10,used=2,remaining=8`；CampusOps `/api/health` 的独立 5 次桶仍为 `used=0,remaining=5`。未在公网耗尽额度测第 11 次（由本地集成测试覆盖） |
| 仓库密钥自检（2026-12-21） | 本地 Git 全历史对象（420 个，212 个 blob）未发现真实 `LLM_API_KEY`，5 个 `sk-` 样命中的是图片文件名；GitHub 公开 `main` 的 `.env` 返回 404；密钥只在服务器 `.env` |
| Microsoft Edge 生产构建浏览器检查（细节 + 小航版，mock） | 通过；桌面预约/取消（带手机、备注）、发跑腿（手机、取件码、类别、大小、交接、易碎）、接单前隐私、接单后详情、取消接单/再接受/撤销；小航 sticky、手册问答、代填确认回执；390px 内容宽度 390px，抽屉开合正常，控制台错误 0 |
| 公网 HTTPS 上线后的小航问答（2026-12-21，真实模型） | 通过；Edge 1440px 打开“小航 + 细节”版，小航 sticky、名称显示“辅导员小航”，点“发烧了怎么请假？”出现真实模型答案和 1 条手册引用，控制台错误 0；公网 API 同题 200、约 4.9 秒、`mode:model`，未收录问题约 0.24 秒返回 `mode:handbook`、0 引用且不调用模型 |
| 文案清理后的公网只读复验（2026-12-21，`ee6f7c7`） | 通过；Edge 1440px 与 390px 无横向溢出、控制台错误 0；页面不再出现“合成数据演示”“关于这个演示”“AI 回答”“手册速查”等旧文案；小航 title 为“辅导员小航”，sticky 在滚动后仍位于视口；真实模型问答约 3.4 秒返回答案与 1 条手册引用。未重跑写事务 |
| 公网只读与校验（2026-12-21，小航 + 细节版上线后） | `/api/health` 返回 `provider=openai, configured=true, model=deepseek-v4.1-flash`；`/api/errands` 返回当天 4 条 seed 跑腿，未登录访客 `contact_phone` / `pickup_code` 为 null；预约/跑腿不带联系手机的 POST 均 400。未在公网重跑写事务或 390px 真机 |
| 公网 HTTPS 只读检查（手动优先版，2026-12-20） | 通过；桌面 1440px、390px 均加载成功，4 行空档与 4 条跑腿，控制台错误 0、横向溢出 0px |
| 真实模型线上 API 冒烟（2026-12-20 晚，**手动改版前**） | 通过；4 次模型调用、16.1 秒、12,700 tokens，进入待确认；确认后 `SUCCEEDED`，返回预约与跑腿回执 |
| 真实模型线上浏览器冒烟（2026-12-20 晚，**手动改版前的深色界面**） | 通过；约 15.6 秒出现 2 项待确认动作，确认后“已核验提交”，控制台错误 0 |
| 迁移到 Lighthouse 后复验（2026-12-21 02:00 左右） | 通过；新机 `111.230.145.111`，DNSPod `campusops` A 记录已切换；`https://campusops.huangzhenyang.cn/` 200，证书由 Let's Encrypt DNS-01 签发（到期 2027-03-21 01:04 北京时间）；`/api/health` 返回 `provider=openai, configured=true, model=deepseek-v4.1-flash`；`/api/errands` 4 条，未登录访客联系方式和取件码为 null；`POST /api/advisor` 返回 200、`mode:model`、1 条引用、约 6.85 秒。未在公网重跑写事务 |

2026-12-20 手动优先版的公网只读检查是在重置干净合成库之后进行的。2026-12-21 的小航 + 细节版上线后，公网 API/Edge 检查了真实模型的小航问答；为保持演示库可读，没有在公网重跑写入流程。公网健康接口返回 `provider=openai, configured=true, model=deepseek-v4.1-flash`。完整评测见 [`eval/results/latest.json`](../eval/results/latest.json)。

细节 + 小航版截图（2026-12-21，本地 mock）：[初始页面](assets/campusops-home-desktop.png)、[预约成功](assets/campusops-booking-desktop.png)、[接单后的跑腿广场](assets/campusops-errands-desktop.png)、[小航问答](assets/campusops-advisor-desktop.png)、[390px 页面](assets/campusops-home-mobile-390.png)、[390px 小航抽屉](assets/campusops-advisor-mobile-390.png)。更早的浅色服务台、深色初版和真实模型接入截图仍保留在 `assets/` 作为迭代记录。

## 未完成与限制

- `npm run eval` 的 22/22 是确定性脚本 mock，不代表真实模型效果。真实模型完成了手动改版前的 API 与浏览器两次线上冒烟；小航 + 细节版上线后，公网验证了小航的真实模型问答（API 与 Edge）和只读数据，尚未用真实模型重跑手动改版后的写事务，也没有真实模型的 22 场景评测、泛化、稳定性或成本结论。
- 公网演示已部署在腾讯云 Lighthouse 轻量应用服务器（单机 Node 22.24 + SQLite + Caddy；2026-12-21 从 CVM 迁入）。HTTPS 证书当前由 acme.sh 经 DNS-01 手工验证签发（到期 2027-03-21 01:04 北京时间），续期仍需重新完成 DNS-01，不是全自动。旧 CVM 的 `campusops` 与 `caddy` 服务已停止，数据保留用于回滚。没有进行真实手机设备验收、真实校园系统集成，也没有高可用部署。
- 2026-12-21 的细节 + 小航版在本地 mock 下走通了写入/取消/接单/小航问答的浏览器验收，并已发布到公网；公网验证了小航问答和只读数据，但没有重跑写事务，也没有做 390px 真机测试。不能把改版前的真实模型冒烟当作改版后的写事务结果。
- `npm audit` 报告 4 项依赖问题（2 项 moderate、2 项 critical），其中 1 项 moderate 在生产依赖树；修复版本涉及主版本升级，尚未应用，上线前仍需评估。
- `LLM_TIMEOUT_MS`、`LLM_MAX_RETRIES`、`LLM_MAX_RUN_TOKENS` 在 README / `.env.example` 中标注为未接线或预留；实际超时固定 30 秒、重试 1 次、最多 8 轮，无 token 硬预算。
- 单进程 Node + SQLite：限流记录是内存状态；服务重启会丢失当前进程持有的待确认明文 token，旧待确认批次需重排。
- 全站每日模型额度 `model_daily_usage` 存在业务 SQLite 中，重启不会清零；当前是单机全局计数，多机部署若要全站共享需改成共享数据库。上限写死在代码里，改次数需要改 `DAILY_MODEL_CALL_LIMIT` 并重新部署。
- 未做 P1 的交互式评测筛选；“哈尔滨工业大学校园”仅是虚构场景背景，所有地点、预约和跑腿内容均为合成数据。项目是个人独立作品，非学校官方系统。
