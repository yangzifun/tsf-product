# TSF — 安全服务客户端

以 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）为底座改造的独立安全客户端，面向**渗透测试**与**红蓝对抗**两类安全服务，以 VulnHub 安全中台作为交付真相源。

本仓库是 DSH 的产品 fork：内核保持上游不变，产品能力以「内置 bundle + 产品预设 + 品牌包」叠加，因此上游升级可薄合并。

## 能力

| 层 | 包 | 说明 |
|---|---|---|
| 渗透工作流 | `packages/tsf/pentest` | 内置渗透引擎（目标/意图/事实/资产/边）、洞察/漏洞/攻击链路/设置四个面板、测试用例真实发包校验、一键双向同步、证据回执、等保与提交规范技能 |
| 红蓝对抗 | `packages/tsf/redblue` | 战役实体（ATT&CK 阶段/时间窗/状态机）、红队按链分派（Team 任务板）、ATT&CK 覆盖面板、蓝队检测验证、演练时间窗外硬拒绝 |
| 合规层 | `packages/tsf/guard` | 授权（RoE）必填、网络执行类工具范围门禁（项目 targets 域/IP 段）、危险操作审批、只增审计 JSONL 与导出 |
| 品牌 | `packages/client/ui-brand-tsf` + `apps/desktop` | TSF 侧栏标识、首页视觉、安装器横幅、图标/托盘 |

产品预设：`tsf-pentest`（默认）与 `tsf-redblue`；上游 `standard/ptc/minimal/cordis` 四预设保留但默认禁用。

## 构建

### GitHub Actions（推荐）

推送到 `tsf-client` 或手动触发 `TSF Windows Package` 工作流，pipeline 会：

1. 拉取并校验 pinned xlsx tarball（不入库，见 `vendor-tarballs/README.md`）
2. `pnpm install --frozen-lockfile --trust-lockfile`
3. 生成 gitignore 的 `apps/desktop/.env.windows`
4. 构建并打包 NSIS 安装器（unsigned 通道）
5. **静默安装 → 校验 `TSF.exe` 身份 → 运行内置 CLI → 卸载** 冒烟
6. **校验安装树内含 tsf-pentest/guard/redblue/brand 包与 `tsf-*` 预设、registry default=tsf-pentest**
7. 上传 artifact 并创建 prerelease 发布安装器

### 本地

```powershell
# 依赖（本机网络特殊：pnpm 元数据请求不可用，必须走 lockfile + trust）
pnpm install --frozen-lockfile --trust-lockfile

# 仅编译
pnpm run build:artifacts

# 产物验证（不产安装器，无需签名/VS 工具链）
$env:DSH_DESKTOP_SKIP_INSTALLER_UI = '1'
pnpm --filter @deepseek-ai/dsh-desktop exec tsx scripts/package-target.ts win-x64 --dir --unsigned

# 安装器（需要 VS C++ 工具链 + apps/desktop/.env.windows）
pnpm --filter @deepseek-ai/dsh-desktop exec tsx scripts/package-target.ts win-x64 --unsigned
```

## 发布渠道与配置

- 当前渠道：**unsigned prerelease**（`v<version>-ci.<run>`）。签名证书与正式更新域到位后切 signed stable。
- 发布参数集中在 `apps/desktop/.env.windows`（gitignored，CI 每次生成）：`DSH_DESKTOP_APP_ID`、更新/强更 origin、通道。
- 安装器横幅与图标源：`apps/desktop/installer/assets/`、`apps/desktop/resources/`；托盘图标由 `render:tray-icon` 从 `icon-windows.svg` 再生。

## 与 TSF 插件版的关系

此前的 `dsh-TSF-pentest-engine` 是 DSH 的用户插件。本仓库把同一引擎内置化，并新增合规层与红蓝层。旧状态目录可用 `packages/tsf/pentest/scripts/migrate-state.mjs` 迁移（dry-run 默认、逐条校验发件箱/草稿）：

```powershell
node packages/tsf/pentest/scripts/migrate-state.mjs --apply
```

## 许可与声明

- 底座与部分包沿用上游 MIT；TSF 渗透/红蓝包为 Apache-2.0（各包内 LICENSE/NOTICE，含对 `@howmp/dsh-pentest` MIT 参考实现的声明）。
- 产品用途限于**经授权的**安全服务；授权范围门禁与审计由 `tsf-guard` 强制执行。

## 目录

```
apps/desktop      Electron 桌面壳（品牌、NSIS、更新、托盘）
apps/cli          dsh CLI 与 profile 启动
apps/web          Web 前端构建
packages/tsf      产品包：pentest / guard / redblue
packages/client   客户端 UI（含 ui-brand-tsf）
packages/bundle   bundle 组合（web-app 含预设名册）
.github/workflows 产品构建流水线
```