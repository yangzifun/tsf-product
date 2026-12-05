# TSF 离线与私有化部署

目标场景：客户内网无外网出口，或安全要求不允许客户端回连官方域。当前产品已具备离线部署所需的全部结构，本文件说明边界与步骤。

## 1. 离线可行性结论

| 项 | 是否依赖外网 | 说明 |
|---|---|---|
| 安装器 | 否 | NSIS 安装包自包含：Electron 运行时、Node、pnpm、Python 运行时、LibreOffice 引擎、全部 dsh 包（含 tsf-pentest/guard/redblue/brand） |
| 首次启动 | 否 | 桌面宿主从安装树加载，不下载插件 |
| 遥测/分析 | 已关闭 | 桌面产品遥测与产品分析两行 `disabled: true`；`DSH_TELEMETRY_DISABLED=1` 于 desktop-host 启动时强制设置 |
| 自动更新 | 是（可关） | unsigned 通道不产生更新元数据，天然不检查更新；签名通道需把 feed 指向内网静态服务或关闭 |
| 模型能力 | 是（需内网端点） | 接入内网 OpenAI 兼容端点或私有化模型服务，见第 3 节 |
| 安全中台 | 是（需内网中台） | 连接内网 VulnHub 部署；连接与设备授权走内网地址 |

## 2. 离线安装步骤

1. 拷贝 `tsf-<version>-win-x64-unsigned.exe`（或签名版）到目标机。
2. 静默安装（可选自定义目录）：
   ```powershell
   .\tsf-0.2.2-rc.5-win-x64-unsigned.exe /S /D=C:\TSF
   ```
3. 校验安装：`C:\TSF\TSF.exe` 的文件属性应显示 `ProductName=TSF`；内置 CLI：`C:\TSF\resources\runtime\cli\bin\dsh.cmd --version`。
4. 卸载：`C:\TSF\Uninstall TSF.exe /S`。

## 3. 内网模型端点配置

产品使用 DSH 的 provider 中立 LLM seam，无需改代码即可指向内网：

1. 打开 TSF → 设置 → 模型，添加 OpenAI 兼容端点（Base URL 指向内网网关，模型名按网关实际暴露填写）。
2. 若需预置到安装包（离线开箱即用），在 `apps/desktop/.env.windows` 同目录维护 profile 补丁，或由 IT 在首次启动前放置 `%APPDATA%\TSF\cordis.patch.yml`，将 `agent-default-model` / provider 行指向内网端点（参考上游 `dsh-llm-pi-ai` provider 配置）。
3. 私有化常见组合：vLLM / SGLang / Ollama 的 OpenAI 兼容层；注意上下文长度需 ≥32k 才能承载渗透会话。

## 4. 内网中台连接

- 设置页填写内网 VulnHub 地址（HTTPS + 内网 CA）。
- 首次连接走浏览器设备授权（loopback 回环，不需要外网）：中台 `/device-auth` 回传会话 Key。
- 若内网使用自签证书，需把 CA 加入系统信任存储（产品不跳过 TLS 校验）。

## 5. 关闭更新通道（气隙环境）

- unsigned 通道：默认无更新元数据，客户端不发起更新检查。
- 签名通道：把 `DOWNLOAD_*_ORIGIN` 指向内网静态目录，或直接用不含 `publish` 的构建；气隙环境建议后者，并在升级时手工分发安装器（覆盖安装保留用户数据）。

## 6. 数据与升级边界

- 用户数据在 `%APPDATA%\TSF`（可用 `TSF_HOME` 重定向到受控目录）。
- 覆盖安装不删除 `%APPDATA%\TSF`；卸载器是否保留数据以安装器选项为准，建议 IT 制定备份策略。
- 版本升级跨大版本时先备份 `%APPDATA%\TSF`，再用 `packages/tsf/pentest/scripts/migrate-state.mjs`（如涉及插件版状态迁移）。

## 7. 验收清单（离线环境）

1. 断外网安装成功，`TSF.exe` 启动进入会话页，品牌为 TSF。
2. 设置内网模型端点后，能完成一次问答与一次工具调用。
3. 连接内网中台，设备授权成功，能看到项目与目标。
4. 抓包确认无 `harness.deepseek.com` / `download.deepseek.com` / 遥测端点外联。
5. 权限门禁生效：无授权项目时执行网络工具被拒绝并有审计记录。