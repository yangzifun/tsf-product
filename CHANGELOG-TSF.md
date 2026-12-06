# TSF 产品变更记录

产品层变更（底座同步与上游 CHANGELOG 不在此重复）。版本与底座同轨（当前 `0.2.2-rc.5`）。

## 2026-12-05 · 产品初始化（P0–P4）

- **P0 底座**：以 `deepseek-ai/deepseek-harness@dsh-v0.2.2-rc.5`（`9c2670d3`）为基线建立产品仓；`tsf-client` 分支；构建链（`build:artifacts`）8/8 门禁通过。
- **P1 品牌壳**：桌面壳换牌为 TSF（productName/artifact/appId/协议显示名/8 语界面文案/注册表键/安装器文案家族）；新增 `ui-brand-tsf` 品牌包（侧栏标识 + 首页视觉，恒注册）；关闭桌面产品遥测与产品分析两行；Web 标题与图标；新品牌图标/托盘。
- **P2 引擎内置化**：`packages/tsf/pentest` 内置化（引擎 12 模块、22 个纯 Node 模块、客户端面板、5 个技能、契约 fixture）；内置登记（apps/cli、web-app、official-bundles、python 运行时闭包）；预设名册切换（四官方预设默认禁用，`tsf-pentest` 为默认）；漂移修复（恢复 12 个探索工具、15+12 契约、口径对齐远端权威）；产品状态目录与迁移脚本；1000+ 条同步回归。
- **P3 合规层**：`packages/tsf/guard` — RoE 必填、`ctx.tools.guard` 网络执行类范围门禁、申诉/危险命令审批（一次性凭据、fail-closed）、只增审计 JSONL 与导出、沙箱与权限捆绑、遥测 opt-out 落实。
- **P4 红蓝层**：`packages/tsf/redblue` — 战役实体与工具面、`tsf-redblue` 预设、ATT&CK 战役面板、演练时间窗硬拒绝、链生命周期补口。

## 2026-12-05 · 交付通道（P5）

- GitHub Actions Windows 打包流水线：冻结锁文件安装、pinned tarball 校验、安装器静默安装冒烟、Release 自动发布。
- 新增 `prepack` 钩子，保证干净检出打包含构建产物。
- 品牌资产补齐：安装器横幅、矢量图标源、托盘图标。
- 安装后内置能力断言（`scripts/verify-shipped-tsf.mjs`）：四包、两预设、运行时清单必须随包。
- 产品文档：`README-TSF.md`、`docs/RELEASE-CHANNELS.md`、`NOTICE-TSF.md`。

## 2026-12-06 · 更新通道与离线部署（P5 收尾）

- **更新 feed 可用**：fork 支持显式 `TSF_UPDATE_FEED_URL`，unsigned 构建也会生成 `app-update.yml` 与 `stable.yml`；流水线把元数据与安装器发布到滚动 `tsf-feed` 发布并回读校验（名称 + sha512）。无需自有域名即可验证更新通道。
- **CI 测试门禁**：构建产物 + 三包 build/test 前置，失败即不出包。
- **内置能力断言**：安装后读取 `app.asar` 校验四包、两预设与运行时清单。
- **离线/私有化文档**：`docs/OFFLINE-DEPLOYMENT.md`。
- **发布治理**：`docs/RELEASE-CHANNELS.md`、`README-TSF.md`、`NOTICE-TSF.md`。

## 已知限制

- 当前为 **unsigned 内部通道**：更新元数据已可用，但安装器未签名（首次运行会有 SmartScreen 提示）；签名切换见 `docs/RELEASE-CHANNELS.md`。
- macOS / Linux 打包未启用（Windows x64 首发）。
- 中台侧为唯一真相；红蓝战役实体目前仅本地（中台 campaign API 为二期）。
- 上游 13 项 Windows 平台既有 e2e 断言（POSIX 口径）未修，记录于 `packages/tsf/pentest/docs/MIGRATION-TESTS.md`。
- **更新流程未做端到端实测**（需装 A 版→发 B 版→应用内检查更新）：CI 仅验证元数据与安装器一致；该用例待签名通道就绪后补。