# TSF 红蓝对抗层（@deepseek-ai/dsh-tsf-redblue，P4 MVP）

产品内置 bundle（TSF fork，tsf-client 分支）。**战役本地先行，中台零改动**。

## 机制落点

| 面 | 落点 | 说明 |
| --- | --- | --- |
| 战役实体 | `u_tsf_campaigns`（pentest 同一工作区库 pentest-sessions.db，产品目录 TSF_HOME > APPDATA/TSF > ~/.tsf；DSH_PENTEST_DB 重定向同口径） | id/projectId/phase(ATT&CK 战术)/objective/timeWindowStart/End/roeRef/status/createdAt/updatedAt；node:sqlite DatabaseSync，照 pentest sqlite-store 范式 |
| 状态机 | draft→active/closed；active→paused/closed；paused→active/closed；closed 终态 | 同值流转幂等；时间窗成对校验 [start,end) |
| agent 工具面 | 预设引擎行 `@deepseek-ai/dsh-tsf-redblue/redblue`（会话面） | tsf_campaign_create/list/get/update/status + tsf_chain_get/patch/drafts/outbox（链生命周期补口，薄委托 pentest chain-api） |
| 时间窗门禁 | 宿主行 ctx.tools.guard（tsf-* 门控，单调拒绝） | campaign active 且 now ∉ timeWindow → 拒绝网络执行类；经 pentest guard-state **同源扩展点**读战役快照（readCampaignSnapshot/campaignWindowVerdict），P3 guard 包内部零改动；拒绝经 noteGuardAudit 落 P3 只增 JSONL 审计 |
| 面板 | conversation.view slot `redblue-campaigns`（order 9，tsf-* 门控） | 「战役」视图：阶段看板（campaign phase × 链归属）+ ATT&CK 覆盖矩阵（已执行/已验证/未覆盖）；数据经 typert RPC（redblueCampaigns 服务，manifest 单一真源 + parity 守门） |
| 投影 | `redblue`（操作轨迹，stateVersion 1）/ `redblueMounted` | apply 纯同步、两阶段写入（tool/call 暂存 → tool/result 物化；PTC isError 丢弃） |
| 预设 | web-app `presets/tsf-redblue.patch.yml`（order 2） | 指挥 persona（继承 tsf-pentest 总指挥纪律）+ 红队按链分派（Team 任务板 team_task_*）+ 蓝队只读检测验证；plugins 复用 tsf-pentest 核心行 + 本包引擎行 |
| 调度 | 预设 persona 指引（dsh-schedule 既有 schedule_* 工具） | 定时启动/暂停/结束战役；不新造调度器 |

## 同源消费（外置运行时 import，splitting chunk 单例）

- `@deepseek-ai/dsh-tsf-pentest/guard-state`：guardSessionContext / classifyTool /
  noteGuardAudit + **P4 扩展** CAMPAIGNS_TABLE / campaignStoreFileOf /
  readCampaignSnapshot / campaignWindowVerdict。
- `@deepseek-ai/dsh-tsf-pentest/chain-api`（P4 新增只读 facade）：createVulnHubClient /
  resolveVulnHubCredentials / chainPatchOf / listDrafts / listOutbox /
  deriveLocalChains / ATTACK_TACTIC_ORDER / ATTACK_TACTIC_LABEL 等既有实现再导出。

## 覆盖口径（与平台攻击矩阵对齐）

- 已执行：≥1 链步骤标注该战术/技术（链=执行单元）。
- 已验证：覆盖步骤 verification 非空且有实证（responsePacket / evidenceIds /
  evidences），或整链平台状态 validated/delivered。
- 未覆盖：战术无任何链步骤。
- 链归属：链战术集合（链级 attackTactics + 步骤 attackTactic）含战役 phase 编号；
  本地派生关系，平台链 DTO 无 campaign 字段（中台零改动）。

## 构建 / 测试

```
node scripts/build-host.mjs     # lib/ host 工件（zod 内联，pentest/dsh-tools 外置）
node scripts/build-client.mjs   # lib/client.js（__ModuleLoader__ 工厂）
pnpm test                       # 8 个守门套件（node --no-warnings test/*.mjs）
```

## 边界（MVP）

- 平台推理链 ai-infer:* 闭环不做（二期）；中台 campaign API / 对抗时间线 /
  EDR/SIEM 接入不做（二期）。
- 链级 PATCH 只发链级字段（平台 UpdateChainDto 无 steps）；steps 收敛走
  push_chain/sync 整链 POST；PATCH 后本地副本由下一轮 pull/sync 对账。
- 时间窗拒绝不可申诉（硬 RoE）：调整窗口（update）/暂停/结束（status）/等窗口开始。
- 多 active 战役时保守 fail-closed：任一窗口排除当前时间即拒绝（建议一项目一 active）。