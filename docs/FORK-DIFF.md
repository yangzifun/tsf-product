# TSF 产品 fork 差异审计

对照基线：`deepseek-ai/deepseek-harness` 标签 `dsh-v0.2.2-rc.5`（`9c2670d3bce5275e0d1610272958121af87787bb`）。
审计方式：`git diff --name-only <base> HEAD` + 分区统计 + 凭据扫描（`git grep` 于跟踪文件）。

## 1. 规模

- 变更文件：**394**
- 行数：**+51,754 / −11,919**
- 说明：其中约一半行数来自内置化的渗透引擎与客户端界面（`packages/tsf/pentest` 的 `src/` 与面板），以及锁文件对 antd 依赖闭包的离线移植。

| 区域 | 文件数 | 内容 |
|---|---|---|
| `apps/desktop` | 136 | 品牌换牌（productName/appId/artifact/协议名/8 语文案/注册表键/安装器文案家族）、图标与安装器横幅、打包脚本适配、`prepack` 相关与冒烟脚本对接、更新 feed 覆盖 |
| `packages/tsf` | 117 | 产品包：`pentest`（内置引擎+面板+技能+测试）、`guard`（合规层）、`redblue`（红蓝层）及其测试 |
| `packages/client` | 35 | 新增 `ui-brand-tsf` 品牌包；`ui-theme` 等仅受品牌资源/文案联动 |
| `.github/workflows` | 34 | 移除上游 CI 脚手架，新增产品流水线 `tsf-windows-package.yml` |
| `apps/web` | 12 | 标题/图标/清单/构建标记 |
| `packages/bundle` | 9 | web-app 预设名册、遥测关闭、品牌行、guard 行 |
| 其他 | 51 | 根配置、锁文件、`docs/`、`scripts/verify-shipped-tsf.mjs`、`apps/cli` 注册、`official-bundles` 清单、`python/sdk-runtime` 部署根 |

## 2. 内核零改动（已核实）

以下区域在本 fork 中**没有任何变更文件**：

`packages/core/`、`packages/session/`、`packages/fs/`、`packages/sandbox/`、`packages/llm/`、`packages/subagent/`、`packages/team/`、`packages/tools`、`vendor/`、`native/`。

即：Agent 循环、工具管线、会话与投影、沙箱策略、LLM seam、子代理/团队、cordis 内核与 vendor 依赖均保持上游原样。产品能力全部通过「新增包 + 预设声明 + bundle patch + 品牌包」叠加。

## 3. 有意保留的 fork 差异（清单化）

| 差异 | 位置 | 原因 |
|---|---|---|
| 默认预设改为 `tsf-pentest`，四官方预设 `disabled: true`（保留行） | `packages/bundle/web-app/cordis.patch.yml`、`presets/tsf-pentest.patch.yml`、`presets/tsf-redblue.patch.yml` | 产品默认形态；遵循上游 disable 惯例便于合并 |
| 桌面产品遥测与产品分析两行 `disabled: true` | 同上 | 安全产品数据不出域 |
| 新增 `ui-brand-tsf` 恒注册侧栏标识与首页视觉 | `packages/client/ui-brand-tsf` | 品牌替换，去上游 `DSH_CLIENT_BUILD_PROFILE` 门控 |
| 更新 feed 覆盖：`TSF_UPDATE_FEED_URL`/`_CHANNEL` 时 unsigned 也产更新元数据 | `apps/desktop/scripts/electron-builder-config.mjs` | 无自有域名也能验证更新链路 |
| 打包辅助：`DSH_DESKTOP_SKIP_INSTALLER_UI=1`、loopback HTTP registry 允许 | `desktop-toolchain-preflight.ts`、`electron-builder-config.mjs`、`desktop-release-environment.mjs` | 无 MSVC / 网络受限构建机 |
| `xlsx` 改为 `file:` 依赖，tarball 不入库、由 CI 下载并 sha512 校验 | `packages/client/ui-sidebar-documentpreview/package.json`、`pnpm-lock.yaml`、`vendor-tarballs/README.md`、流水线 | SheetJS CDN 与 pnpm 元数据不可用 |
| tsf 三包 `prepack` 钩子 | `packages/tsf/*/package.json` | 干净检出的 `pack` 必须含构建产物 |
| CI 脚手架替换 | `.github/workflows/*`、移除 dependabot/review-ownership/issue-management/preview-sizing | 上游流水线只服务其仓库 |
| 产品文档 | `README-TSF.md`、`CHANGELOG-TSF.md`、`NOTICE-TSF.md`、`docs/*` | 产品交付与治理 |

## 4. 凭据与敏感文件扫描

- 未发现真实凭据。命中的 `sk-…` 字符串均为**上游测试夹具/示例**（如 `sk-1234567890abcdefghijklmnopqrstuvwxyz`、`sk-e2efixture1234567890`），位于上游测试文件，非本 fork 引入。
- 跟踪的 env 文件仅 `apps/desktop/.env.windows.example` 与 `.env.macos.example` 模板；运行期 `.env.windows` 为 gitignore 且由 CI 生成。
- 未跟踪任何 `.pfx`/`.p12`/token 文件。

## 5. 复现审计

```powershell
git -C <repo> diff --stat 9c2670d3bce5275e0d1610272958121af87787bb HEAD
git -C <repo> diff --name-only 9c2670d3bce5275e0d1610272958121af87787bb HEAD |
  ForEach-Object { ($_ -split '/')[0..1] -join '/' } | Group-Object | Sort-Object Count -Descending
git -C <repo> grep -I -n -E 'ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}' HEAD -- .
```