# @deepseek-ai/dsh-tsf-guard

TSF 产品级合规层（内置 host 行，MIT 随仓）。与 `@deepseek-ai/dsh-tsf-pentest` 同组
（`packages/tsf/`），薄 fork 不动内核：全部机制走宿主既有扩展点。

## 机制落点

| 能力 | 落点 | 纪律 |
|---|---|---|
| RoE 授权必填 | pentest 连接记录扩展 `{authorizer,scope,timeWindow,contact}`；guard 同步读 | 旧记录缺字段视为未授权 → 执行类工具 deny + 提示补授权 |
| 范围门禁 | `ctx.tools.guard()`（同步单调拒绝） | 网络执行类工具目标 host ∈ 项目 targets `domains/ipRanges`；越界 deny + 审计；只读本地工具不拦 |
| 申诉放行 | `tools/pre-execute` → `ctx.approval.request` | 越界目标走审批（`approval/asked`+`approval/decided` 落会话日志）；获批按 `callId` 记一次性凭据使 guard 放行 |
| 关联域白名单 | 行 `config.whitelist` | 域名/IP/CIDR（支持 `*.example.com`），永久放行防误杀 |
| 审计日志 | 新 storage domain `tsf-guard` v1，只增 JSONL，0600 | 工具执行摘要 / 授权判定 / 越界拒绝 / 申诉 / 提交回执引用 / 导出回执；绝不重写截断 |
| 审计导出 | agent 工具 `tsf_guard_audit_export` | 只读导出独立 JSON 交付文件（对接中台 audit 口径）+ 追加导出回执 |

合规数据经 **`@deepseek-ai/dsh-tsf-pentest/guard-state`** 外置运行时 import 同源读取
（与 pentest 宿主半共享 ESM 单例，credentials/targets 状态一致）。guard 内全部同步读，
绝不发网络请求。生效范围按 `exec.agent.session` 的 `tsf-*` 预设门控（其它会话放行）。

网络执行类工具：`web_fetch` / `web_search` / `ego_*` 前缀 / `pwsh`·`bash` 含网络命令者 /
pentest `verify` 发包（typert 通道，pentest 侧同源门禁）——受连接 + RoE + 目标范围门禁。
只读本地工具与平台提交类工具（`pentest_vulnhub_push_vuln`/`sync`/`push_chain`/`save_proof`/…）
**不硬拒**：提交类由 pentest 自身连接/全本地（免登录独立可用，只写副本+发件箱）逻辑治理，
guard 只对其留审计（提交回执引用），避免误杀本地工作流；本地记录工具
（`pentest_submit`/`add_finding`/`state`/`graph`）属只读本地，全程不拦。

## 配置（web-app host 行 `tsf-guard`）

```yaml
- id: tsf-guard
  name: '@deepseek-ai/dsh-tsf-guard'
  config:
    whitelist: []          # 关联域白名单（域名/IP/CIDR）
    appeal: true           # 越界申诉放行（审批+审计）
    denyUnconnected: true  # 无项目连接网络执行类默认 deny
    # auditFile: ...       # 审计 JSONL 路径覆盖（缺省产品目录 guard/audit.jsonl）
```

审计文件位置：`TSF_GUARD_AUDIT` env > 产品目录（`TSF_HOME` > `%APPDATA%/TSF` > `~/.tsf`）
`guard/audit.jsonl`。

## 构建 / 测试

```
node scripts/build-host.mjs   # esbuild → lib/index.js（zod 内联，pentest/guard-state + dsh-tools 外置）
node --no-warnings test/guard.test.mjs
node --no-warnings test/audit.test.mjs
node --no-warnings test/preset-link.test.mjs
```
