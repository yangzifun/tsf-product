# TSF Linux 版本

Linux x64 首发形态为 **AppImage**（免安装、单文件），与 Windows 构建共用同一底座的同一套产品包（`tsf-pentest` / `tsf-guard` / `tsf-redblue` / 品牌包）与默认预设。

## 1. 获取与运行

- 下载：滚动 feed 发布下的 `tsf-<version>-linux-x86_64-unsigned.AppImage`（见 Releases 中 `v<version>-ci-linux.<run>` 与 `tsf-feed-linux`）。
- 运行：

```bash
chmod +x tsf-<version>-linux-x86_64-unsigned.AppImage
./tsf-<version>-linux-x86_64-unsigned.AppImage
```

- 若系统未启用 FUSE，可用解包方式运行：

```bash
./tsf-<version>-linux-x86_64-unsigned.AppImage --appimage-extract
./squashfs-root/tsf
```

## 2. 构建（CI）

`TSF Windows Package` 工作流中的 `Package TSF for Linux x64` job（`ubuntu-22.04`）：

1. 安装 musl 工具链（沙箱辅助二进制需要：`flock` 链接 Node-API 头、`landlock-run` 静态 musl）
2. 拉取并校验 pinned xlsx tarball →`pnpm install --frozen-lockfile --trust-lockfile`
3. `pnpm run build:artifacts` → 构建并测试 `tsf-pentest` / `tsf-guard` / `tsf-redblue`
4. 生成 `apps/desktop/.env.macos`（非 Windows 目标复用该 release 环境文件）
5. `package-target.ts linux-x64 --unsigned` 产出 AppImage + `stable-linux.yml`
6. 校验：安装目录 `linux-unpacked` 的内置能力（四包/两预设/运行时清单）→ AppImage 解包断言（`tsf` 可执行、`app.asar`、`primary-runtime`、desktop entry、`app-update.yml` 指向 `tsf-feed-linux`）
7. 发布：滚动 `tsf-feed-linux`（`stable-linux.yml` + AppImage，回读校验 sha512）与 `v<version>-ci-linux.<run>` 预发布

本地构建需在 **Linux x64** 主机执行（脚本会拒绝跨平台的 Linux 目标）：

```bash
pnpm install --frozen-lockfile --trust-lockfile
pnpm run build:artifacts
# 需要 vendor-tarballs/xlsx-0.20.3.tgz 存在（见 vendor-tarballs/README.md）
pnpm --filter @deepseek-ai/dsh-desktop exec tsx scripts/package-target.ts linux-x64 --unsigned
```

## 3. 更新通道

- 更新元数据：`stable-linux.yml`（generic provider，channel `stable`），随 AppImage 一起发布到 `tsf-feed-linux` 滚动发布。
- 客户端 `resources/app-update.yml` 指向该 feed；electron-updater 的 AppImage 更新路径依赖 `APPIMAGE` 环境变量，安装为普通解包目录时不会自更新。
- Windows 使用独立的 `tsf-feed` 滚动发布（`stable.yml` + `.exe`），两者互不干扰。

## 4. 已知限制（Linux 首版）

| 限制 | 说明 | 后续 |
|---|---|---|
| Office 文档转换不可用 | LibreOfficeKit 的 Linux 包（`@deepseek-ai/libreoffice-kit-linux-x64-glibc`）尚不在锁定文件中，因此 Linux 打包跳过 Office 转换冒烟 | 把该平台包加入 lockfile 后恢复冒烟与转换 |
| 未签名 | AppImage 未签名/未做 GPG 校验 | 签名通道就绪后补 AppImage 签名与校验 |
| 更新实际应用未实测 | CI 只验证元数据一致；`APPIMAGE` 场景下的原地更新需人工/后续 e2e | 增加 AppImage 更新 e2e |
| 桌面集成 | 首次运行 AppImage 会询问是否集成到应用菜单（electron-builder 默认行为） | 可按需关闭或提供 `.desktop` 安装脚本 |
| 仅 x64 | 未提供 arm64 构建 | 复用 `linux-arm64` 运行时锁条目扩展 |

## 5. 与 Windows 的差异

- 相同的产品包、预设（默认 `tsf-pentest`）、合规层与红蓝层。
- 品牌：窗口标题/侧栏/首页视觉与 Windows 一致；应用图标为 TSF 1024px 品牌图；desktop entry `Name=TSF`、`Categories=Utility;Security;Network;`。
- 沙箱：Linux 使用 landlock/flock 辅助二进制（构建期编译），与 Windows ACL 方案不同但同属 `dsh-sandbox-local` 能力面。