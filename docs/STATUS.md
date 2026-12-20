# CampusOps 状态

记录日期：2026-12-20。当前分支 `master`。公网演示已于当天上线：<https://campusops.huangzhenyang.cn>（当前 `LLM_PROVIDER=mock`，规则模拟）。

## 已完成

- T0–T7：Node/SQLite 服务骨架、合成种子数据、场地与跑腿领域操作、匿名会话隔离、Agent run 状态、确认闸门和真实 HTTP API。
- T8：中文调度台、待确认单、数据库回执、展开式 trace、个人预约/跑腿、取消、同 run 追问、阻塞重排入口、会话重置和设计/评测说明页。
- T9：22 个固定场景，覆盖正常 5、歧义追问 4、条件回退 4、安全与越权 5、健壮性 4。每场景独立临时数据库并通过真实 HTTP 执行。
- T10：运行说明、实现决策、状态和案例复盘。

## 当前验证

2026-12-20 的最后一次完整验证：

| 检查 | 结果 |
|---|---:|
| `npm test` | 83 项通过，10 个文件通过 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过 |
| `npm run eval` | 22 / 22 通过，脚本化 mock |
| Microsoft Edge 生产构建浏览器检查 | 桌面与 390px 流程通过，控制台错误 0，横向溢出 0px |
| 公网 HTTPS 浏览器检查 | 桌面与 390px 流程通过，控制台错误 0，横向溢出 0px |

评测详情和每条原始 trace 见 [`eval/results/latest.json`](../eval/results/latest.json)。浏览器截图：[`桌面待确认`](assets/campusops-desktop-confirmation.png)、[`桌面回执`](assets/campusops-desktop-receipt.png)、[`390px 回执`](assets/campusops-mobile-390-receipt.png)。

## 未完成与限制

- 未调用真实 LLM，未验证真实模型的工具调用质量、约束遵循率、耗时或成本。22/22 仅表示预先脚本化的模拟交互满足各自断言。
- 公网演示已部署（腾讯云 CVM、systemd、Caddy 自动 HTTPS、Node 22.24 + SQLite，单机）；未接入学校系统，未进行真实手机设备或校园网络验收，也不是高可用部署。
- “评测与设计”入口展示静态说明和文档位置；场景筛选表格是 P1 范围，本轮未做。
- 真实模型配置默认不会降级到 mock。若未配置上游，Agent 会如实返回失败。
- 本地实现是单进程 Node + SQLite。限流记录是内存状态；服务重启会丢失当前进程持有的待确认明文 token，旧待确认批次需重排。
- 2026-12-20 的 `npm audit` 报告 4 项依赖问题（2 项 moderate、2 项 critical），其中 1 项 moderate 在生产依赖树；建议修复要求主版本升级，尚未应用。
- 所有校园地点、预约和跑腿内容均为合成数据。项目是个人独立作品，非学校官方系统。
