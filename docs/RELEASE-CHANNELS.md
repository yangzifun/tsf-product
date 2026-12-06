# TSF 发布渠道与签名

本文件描述从「内部 unsigned 通道」切换到「正式签名通道」需要改什么、去哪里改。当前 CI 默认走内部通道。

## 1. 现状

| 项 | 当前值 | 位置 |
|---|---|---|
| 应用标识 | `com.tsf.client` | `apps/desktop/.env.windows`（CI 每次生成） |
| 通道 | `stable`（更新元数据） | 流水线环境变量 `TSF_UPDATE_FEED_CHANNEL` |
| 更新 feed | **GitHub rolling release**：`https://github.com/yangzifun/tsf-product/releases/download/tsf-feed/` | 流水线 `TSF_UPDATE_FEED_URL`；fork 的 `electron-builder-config.mjs` 读取 |
| 强更策略域 | `https://update.tsf.example`（占位） | `DSH_DESKTOP_MANDATORY_UPDATE_*` |
| 签名 | 关闭（`--unsigned`） | 流水线命令 `package-target.ts win-x64 --unsigned` |
| 产物 | `tsf-<version>-win-x64-unsigned.exe` + `.blockmap` + `stable.yml` | Release `v<version>-ci.<run>`，feed 资产在 `tsf-feed` |

**更新链路已可用**：fork 允许显式 feed URL 在 unsigned 构建下生成更新元数据。流水线会：
1. 打包时写出 `resources/app-update.yml`（指向 feed、channel=stable）；
2. 生成 `stable.yml`（`path`/`sha512`/`size`/`version`）；
3. 把 `stable.yml` + 安装器上传到滚动发布 `tsf-feed`（clobber 覆盖）；
4. 回读 feed 校验元数据引用的安装器名与 sha512 一致。

因此**不再需要自有域名即可验证更新通道**；强更策略域仍需真实域名（占位值只影响强制更新策略，不影响常规更新检查）。

## 2. 切换到签名正式通道

1. **证书**：准备 Authenticode 代码签名证书（PFX 或 USB token / 云签名），填入 `apps/desktop/.env.windows`（或 CI secrets 映射为环境变量）：
   - `DSH_DESKTOP_WINDOWS_CER_FILE`（公钥证书路径）
   - 令牌类签名另需 `DSH_DESKTOP_WINDOWS_SIGNTOOL`、`DSH_DESKTOP_WINDOWS_KEY_CONTAINER`、`DSH_DESKTOP_WINDOWS_TOKEN_PIN`
2. **通道与域名**：把 `DSH_DESKTOP_AUTO_UPDATE_ENV` 切到 `production`，并设置 `DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN`（强更策略域）。自有 feed 域若启用，改 `TSF_UPDATE_FEED_URL` 指向自建目录即可（保持 `stable.yml` + 安装器同目录）。
3. **流水线命令**：把 `package-target.ts win-x64 --unsigned` 改为 `win-x64`（去掉 `--unsigned`）。
4. **上传**：使用仓库自带的 publish/upload 脚本（`upload:win:x64`）或对象存储同步；GitHub `tsf-feed` 滚动发布可继续作为镜像/备用源。

## 3. 版本与标签

- 产品版本来自 `apps/desktop/package.json` 的 `version`（当前 `0.2.2-rc.5`，与底座同轨）。
- 正式发版建议改为产品独立版本（如 `2.0.0`）并同步根 `package.json` 与各 `packages/tsf/*/package.json`；`release:dsh` 脚本族管理版本号。
- CI Release 使用 `v<version>-ci.<run>` 预发布标签；正式渠道建议 `<version>` 或 `v<version>`，并去掉 `--prerelease`。

## 4. 验收口径（切换后必跑）

1. CI 全绿：安装冒烟 + 内置能力断言（`scripts/verify-shipped-tsf.mjs`）。
2. `latest.yml` 存在且 `path`/`sha512` 与安装器一致。
3. 旧版本客户端能检查到新版本、下载、校验签名并完成更新。
4. 新机器静默安装后 `TSF.exe` 的 `ProductName=TSF`，且"关于"页显示产品版本与底座版本。

## 5. 回滚

- 关闭签名步骤即回到 unsigned 内部通道；Release 保留历史 prerelease 供回退下载。
- feed 侧保留上一版 `latest.yml` 备份，可直接覆盖回滚。