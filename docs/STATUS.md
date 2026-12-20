# CampusOps 状态

记录日期：2026-12-20。当前分支 `master`。公网演示已于当天上线：<https://campusops.huangzhenyang.cn>（当前 `LLM_PROVIDER=openai`，YZStudio 的 `deepseek-v4.1-flash`，页面显示“真实模型 · 服务端调用”）。

## 已完成

- T0–T7：Node/SQLite 服务骨架、合成种子数据、场地与跑腿领域操作、匿名会话隔离、Agent run 状态、确认闸门和真实 HTTP API。
- T8：中文调度台（初版）、待确认单、数据库回执、展开式 trace、个人预约/跑腿、取消、同 run 追问、阻塞重排入口、会话重置和设计/评测说明页。
- 视觉重做（2026-12-20 晚）：把首版深色长文页面重做为浅色服务台。新增只读场地空档 API 与可视化看板：4 个合成场地、含今天在内的 7 天、08:00–22:00、30 分钟粒度；连续同状态合并显示，今天已过时段标为已过去；点击可约时段只回填输入框，不直接写库。输入、待确认方案与数据库回执在主列，个人记录在侧栏，trace 默认折叠；390px 下无页面横向溢出。
- T9：22 个固定场景，覆盖正常 5、歧义追问 4、条件回退 4、安全与越权 5、健壮性 4。每场景独立临时数据库并通过真实 HTTP 执行。
- T10：运行说明、实现决策、状态和案例复盘。

## 当前验证

2026-12-20 的最后一次完整验证：

| 检查 | 结果 |
|---|---:|
| `npm test` | 94 项通过，12 个文件通过 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过 |
| `npm run eval` | 22 / 22 通过，脚本化 mock |
| Microsoft Edge 生产构建浏览器检查（浅色服务台版） | 桌面与 390px 流程通过，控制台错误 0，横向溢出 0px |
| 公网 HTTPS 浏览器检查（浅色服务台版） | 通过；Edge 桌面 1440px 与 390px 加载真实模型页面，四房空档与日期切换正常，控制台错误 0、横向溢出 0px；本次为只读检查，未重跑写事务 |
| 真实模型线上 API 冒烟（2026-12-20 晚，改版前） | 通过；4 次模型调用、16.1 秒、12,700 tokens，进入待确认；确认后 `SUCCEEDED`，返回预约与跑腿回执 |
| 真实模型线上浏览器冒烟（2026-12-20 晚，改版前界面） | 通过；约 15.6 秒出现 2 项待确认动作，确认后“已核验提交”，控制台错误 0 |

评测详情和每条原始 trace 见 [`eval/results/latest.json`](../eval/results/latest.json)。浅色服务台截图：[`初始页面与场地空档`](assets/campusops-desk-desktop.png)、[`待确认方案`](assets/campusops-desk-desktop-confirmation.png)、[`数据库回执`](assets/campusops-desk-desktop-receipt.png)、[`390px 回执`](assets/campusops-desk-mobile-390.png)。真实模型接入时的深色初版截图：[`待确认`](assets/campusops-real-desktop-confirmation.png)、[`回执`](assets/campusops-real-desktop-receipt.png)。

## 未完成与限制

- `npm run eval` 的 22/22 是确定性脚本 mock，不代表真实模型效果。真实模型只完成了两次线上端到端冒烟（API + 浏览器，2026-12-20 晚）；尚未用真实模型跑完整 22 场景，因此没有真实模型的泛化、稳定性、约束遵循率或成本结论。
- 公网演示已部署（腾讯云 CVM、systemd、Caddy 自动 HTTPS、Node 22.24 + SQLite，单机），并已接入真实模型；浅色服务台版已部署并完成只读公网检查，线上没有重跑真实模型写事务。未接入学校系统，未进行真实手机设备或校园网络验收，也不是高可用部署。
- “评测与设计”入口展示静态说明和文档位置；场景筛选表格是 P1 范围，本轮未做。
- 真实模型配置默认不会降级到 mock。若未配置上游，Agent 会如实返回失败。
- `LLM_TIMEOUT_MS`、`LLM_MAX_RETRIES`、`LLM_MAX_RUN_TOKENS` 目前在 README / `.env.example` 中标注为未接线或预留；实际超时固定 30 秒、重试 1 次、最多 8 轮，无 token 硬预算。
- 本地实现是单进程 Node + SQLite。限流记录是内存状态；服务重启会丢失当前进程持有的待确认明文 token，旧待确认批次需重排。
- 2026-12-20 的 `npm audit` 报告 4 项依赖问题（2 项 moderate、2 项 critical），其中 1 项 moderate 在生产依赖树；建议修复要求主版本升级，尚未应用。
- 所有校园地点、预约和跑腿内容均为合成数据。项目是个人独立作品，非学校官方系统。
