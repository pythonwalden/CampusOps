# CampusOps

CampusOps 是一个校园服务 Agent 调度台原型：用户用中文描述场地预约或跑腿需求，系统先查询、编排并等待用户确认，再由服务端在 SQLite 事务中提交。它是**个人独立作品、合成演示数据、非学校官方系统**，不连接真实校园服务、支付或身份系统。

**在线演示：** <https://campusops.huangzhenyang.cn>

当前公网实例运行 `LLM_PROVIDER=openai`（OpenAI 兼容上游 YZStudio，模型 `deepseek-v4.1-flash`，页面会显示“真实模型 · 服务端调用”）。部署日期为 2026-12-20：腾讯云 CVM（Ubuntu 24.04、2C2G）、Node.js 22.24、systemd 托管、Caddy 2.6.2 自动 HTTPS（Let's Encrypt）与本地 SQLite。域名只新增 `campusops.huangzhenyang.cn` 子域，原主域保持不变。真实模型依赖上游的可用性与额度，失败时系统会如实返回失败，不会静默切回 mock。

## 本地运行

需要 Node.js 22.19 或更新版本。默认使用内置 SQLite，不需要单独安装数据库。

```powershell
npm install
Copy-Item .env.example .env
$env:LLM_PROVIDER = "mock"
npm run dev
```

开发页面在 `http://localhost:5173`，Vite 将 `/api` 转发给本地 Node 服务（默认 3000 端口）。规则模拟模式只覆盖少量固定演示路径，页面会明确显示“规则模拟 · 本地演示”；它不代表真实 LLM 的能力或质量。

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

- `npm test`：**86 项通过，10 个测试文件通过**。
- `npm run typecheck`：通过。
- `npm run build`：通过，包含 Vite 前端与 Node 生产服务。
- `npm run eval`：**22 / 22 通过**，每个场景独立临时 SQLite 数据库与真实 HTTP 端口；全部是确定性脚本 mock，不是真实模型评测。完整结果含逐条 trace、HTTP 状态、耗时和断言，保存在 [`eval/results/latest.json`](eval/results/latest.json)。
- 生产构建浏览器检查：使用 Microsoft Edge 与 `LLM_PROVIDER=mock`，桌面及 390px 视口均完成预约 + 跑腿确认；同 run 追问、取消和会话重置通过；控制台错误 0、390px 横向溢出 0px。可用 `node scripts/browser-qa.mjs` 重跑（需先启动生产服务，并安装可用的 Edge）。
- 公网 HTTPS 验收（切换到真实模型之前的 mock 阶段）：对 `https://campusops.huangzhenyang.cn` 用同一脚本重跑，上述流程全部通过。QA 会写入演示数据库，重跑前请用干净数据库（重置数据目录中的 `campusops.sqlite`）。
- 真实模型线上冒烟（2026-12-20 晚）：对公网 API 发送“预约 + 跑腿”双事务请求，`deepseek-v4.1-flash` 调用 4 次，16.1 秒后进入 `AWAITING_CONFIRMATION`，确认后 `SUCCEEDED`，返回数据库回执；随后在 Microsoft Edge 对公网页面走了一遍相同流程，15.6 秒出现两项待确认动作，确认后显示“已核验提交”，控制台错误 0。两次冒烟只证明该次真实链路可用，不等于对模型稳定性、泛化或成本的全面评测。

实际浏览器截图：

- [桌面待确认方案](docs/assets/campusops-desktop-confirmation.png)
- [桌面数据库回执](docs/assets/campusops-desktop-receipt.png)
- [390px 手机宽度回执](docs/assets/campusops-mobile-390-receipt.png)
- [真实模型 · 桌面待确认方案](docs/assets/campusops-real-desktop-confirmation.png)
- [真实模型 · 桌面数据库回执](docs/assets/campusops-real-desktop-receipt.png)

## 设计与边界

- 写操作先进入待确认方案。用户确认后，服务端在单个 SQLite 事务中重新校验并提交；冲突会回滚整批。
- 预约、跑腿列表和最终回执从数据库记录产生。模型说明只作为方案文案展示。
- trace 仅对当前匿名会话可读。会话重置会建立新演示身份；已有数据库记录仍归属旧会话。
- 规则 mock 只服务于本地演示与自动化场景，不适合作为自然语言能力、质量或可靠性的证据。
- 22/22 评测结果来自确定性脚本 mock，不是公开的真实模型评测；真实模型只做了线上冒烟（2026-12-20 晚），没有完成 22 场景的真实模型对照，也没有稳定性、成功率或成本结论。公网演示已上线（<https://campusops.huangzhenyang.cn>）并接入真实模型；没有进行真实手机设备验收或真实校园系统集成。公网实例为单机 CVM，不是高可用部署。
- 本地 Node/SQLite 方案面向单进程演示。限流状态是进程内存；进程重启会丢失待确认批次的明文 token，因此部署多实例或重启恢复需要额外设计。
- 2026-12-20 的 `npm audit` 报告 4 项已知依赖问题（2 项 moderate、2 项 critical），其中 1 项 moderate 位于生产依赖树。审计工具给出的修复版本涉及主版本升级，本轮没有贸然升级；上线前尚未完成这项治理，后续应评估修复。
- “哈尔滨工业大学校园”仅是虚构场景背景；场地、占用与示例都为合成数据。项目不代表学校或其部门。

设计规格保持在 [`docs/superpowers/specs/2026-12-20-campusops-design.md`](docs/superpowers/specs/2026-12-20-campusops-design.md)，当前状态见 [`docs/STATUS.md`](docs/STATUS.md)，案例复盘见 [`docs/CASE-STUDY.md`](docs/CASE-STUDY.md)。
