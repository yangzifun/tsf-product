# TSF 第三方许可与声明

本产品是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT）的产品 fork。以下按层次说明许可与必须随附的声明。

## 底座与上游包

- 上游 DSH 仓库与各 `@deepseek-ai/dsh-*` 包：**MIT**（见根 `LICENSE` 与各包 `LICENSE`）。
- 修改保持 MIT 许可，保留原始版权声明。
- 第三方依赖的完整清单由 `pnpm-lock.yaml` 固定；发布包内各依赖保留自身 `LICENSE`。打包流水线包含上游的第三方 NOTICE 生成校验（`gen-third-party-notices`）。

## 产品包

| 包 | 许可 | 说明 |
|---|---|---|
| `packages/tsf/pentest` | Apache-2.0 | 内置渗透引擎；`NOTICE` 记录来源于 `dsh-TSF-pentest-engine`，并声明对 `@howmp/dsh-pentest`（MIT）参考实现的致谢 |
| `packages/tsf/redblue` | Apache-2.0 | 红蓝对抗层；`NOTICE` 同上 |
| `packages/tsf/guard` | MIT | 合规层（随本仓） |
| `packages/client/ui-brand-tsf` | MIT | 品牌包（随本仓） |

随安装器分发的 `resources/` 内含 Apache-2.0 组件时，必须同时提供其 `LICENSE`/`NOTICE` 文本（打包已包含各包文件）。

## 品牌资产

- `apps/desktop/resources/`、`apps/desktop/installer/assets/` 下的 TSF 图标、横幅、矢量源为本产品资产。
- 上游鲸鱼等品牌资产已从本 fork 的桌面壳与安装器中移除。

## 用途声明

TSF 仅用于**经授权**的安全服务（渗透测试、红蓝对抗、安全评估）。产品内置：

- 授权（RoE）必填与范围门禁（`tsf-guard`）；
- 网络执行类工具的目标范围校验（项目 targets 域/IP 段）；
- 危险操作审批与只增审计日志。

使用者须自行确保测试目标在书面授权范围内；越界请求会被产品拒绝并留痕。