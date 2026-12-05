/**
 * @deepseek-ai/dsh-tsf-guard —— TSF 产品级合规层（内置 host 行）。
 *
 * 机制落点（dsh-doc practices 纪律）：
 *   · **guard 同步拒绝**：ctx.tools.guard() 注册单调拒绝（与注册顺序无关），
 *     对网络执行类工具校验 RoE 授权 + 项目连接 + 目标 host ∈ 授权范围；越界 deny + 审计。
 *     只读本地工具不拦（classifyTool='local' 直接放行）。
 *   · **ask 走 tools/pre-execute**：越界但可申诉的目标，pre-execute 经 ctx.approval.request
 *     走审批（approval/asked + approval/decided 审计对落会话日志）；获批后按 callId 记一次性
 *     放行凭据，使单调 guard 对该次调用放行（申诉放行 = 审批 + 审计，防误杀）。
 *   · **投影纯同步 / 同源读取**：合规数据经 @deepseek-ai/dsh-tsf-pentest/guard-state 外置
 *     运行时 import（与 pentest 宿主半共享 ESM 单例），guard 内全部同步读，绝不发网络请求。
 *   · **effect 双 disposer**：guard()/on()/register() 的注销函数统一收进 ctx.effect，
 *     插件卸载即移除；审计 sink 经 attachGuardAudit 接线、ctx.effect 注销。
 *
 * 参考实现：packages/guard/timeout-policy（tools/execute wrapper 范式）、
 * packages/guard/repeat-tool-reminder（advisory guard 范式）。本包是产品级同步门禁，
 * 与 preset 无关地挂在宿主平面，按 exec.agent.session 的 tsf-* 预设门控生效范围。
 */
import { z } from 'zod'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  attachGuardAudit, guardSessionContext, classifyTool, extractTargetHosts, hostInScope,
} from '@deepseek-ai/dsh-tsf-pentest/guard-state'
import { createAuditStore } from './audit.js'
import { DEFAULT_DANGEROUS_PATTERNS, compilePatterns, matchesDangerous } from './dangerous.js'

export const name = '@deepseek-ai/dsh-tsf-guard'

/** 工具注册表是必需服务；agentPresets/approval 机会性 ctx.get（缺席降级，不抛）。 */
export const inject = ['tools']

/**
 * 部署级 Config（行 config 缺省按 {} 处理；旧安装不写 config 完全不受影响）。
 * - whitelist：关联域白名单（域名/IP/CIDR，支持 *.example.com 通配），永久放行防误杀。
 * - appeal：越界目标是否允许申诉放行（走审批+审计）；false 时越界直接 guard deny。
 * - denyUnconnected：无项目连接时网络执行类工具默认 deny（未授权不测试）。
 * - askDangerous：利用/持久化/横向/破坏性命令模式默认 ask（走审批+审计）。
 * - dangerousCommandPatterns：危险命令正则覆盖（缺省内置保守集；大小写不敏感）。
 * - auditFile：审计 JSONL 路径覆盖（缺省产品目录 guard/audit.jsonl；env TSF_GUARD_AUDIT 同效）。
 */
export const Config = z.preprocess(
  (value) => (value === null || value === undefined ? {} : value),
  z.object({
    whitelist: z.array(z.string()).default([]),
    appeal: z.boolean().default(true),
    denyUnconnected: z.boolean().default(true),
    askDangerous: z.boolean().default(true),
    dangerousCommandPatterns: z.array(z.string()).default(DEFAULT_DANGEROUS_PATTERNS),
    auditFile: z.string().optional(),
  }),
)

/** 拒绝错误身份（结构化 code 供重试/沙箱/回放路由）。 */
const DENY_NAME = 'TsfGuardDeniedError'

/** 会话 id 提取（与 pentest sessionOf 同口径）。 */
const sessionOf = (exec) => {
  const id = exec?.agent?.session?.id ?? exec?.sessionId ?? exec?.session?.id ?? exec?.agent?.sessionId
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** 从工具结果提取非密提交回执引用（有界；绝不带 Key/口令/报文原文）。 */
function receiptRefOf(value) {
  if (value === null || typeof value !== 'object') return undefined
  const ref = {}
  for (const key of ['platformCode', 'vulnId', 'chainId', 'externalId', 'proposalId']) {
    if (typeof value[key] === 'string' && value[key] !== '') ref[key] = value[key]
  }
  if (value.receipt !== null && typeof value.receipt === 'object') {
    const receipt = value.receipt
    if (typeof receipt.code === 'string') ref.receiptCode = receipt.code
    if (typeof receipt.status === 'string') ref.receiptStatus = receipt.status
  }
  return Object.keys(ref).length > 0 ? ref : undefined
}

export function apply(ctx, config) {
  const cfg = config ?? {}
  const whitelist = Array.isArray(cfg.whitelist) ? cfg.whitelist : []
  const appealEnabled = cfg.appeal !== false
  const denyUnconnected = cfg.denyUnconnected !== false
  const askDangerous = cfg.askDangerous !== false
  const dangerousCompiled = compilePatterns(Array.isArray(cfg.dangerousCommandPatterns) ? cfg.dangerousCommandPatterns : DEFAULT_DANGEROUS_PATTERNS)

  const audit = createAuditStore({ file: cfg.auditFile })
  // pentest 非工具通道（verify 发包越界 / RoE 更新）经此 sink 留痕；卸载注销。
  const detachSink = attachGuardAudit((record) => audit.append(record))
  if (typeof ctx.effect === 'function') ctx.effect(() => detachSink)
  if (typeof ctx.effect === 'function') ctx.effect(() => () => audit.close())

  // 申诉获批的一次性放行凭据：callId → 被豁免的 guard 拒绝 code 集合。
  // **按 code 豁免**：越界申诉只豁免 OUT_OF_SCOPE，绝不豁免连接/RoE 授权（危险命令
  // 审批不记 guard 凭据——guard 仍独立校验授权/范围）。guard 消费即删，单调拒绝不可被顺序绕过。
  const grants = new Map()

  /** 是否 tsf-* 预设会话（合规层只对产品渗透会话生效；其它会话放行）。 */
  const isTsf = (exec) => {
    let presets = null
    try { presets = typeof ctx.get === 'function' ? ctx.get('agentPresets') : null } catch { presets = null }
    const session = exec?.agent?.session
    if (presets === null || presets === undefined || session === null || session === undefined) return false
    if (typeof presets.presetForSession !== 'function') return false
    let preset = null
    try { preset = presets.presetForSession(session) } catch { preset = null }
    return typeof preset === 'string' && preset.startsWith('tsf-')
  }

  /**
   * 同步授权判定（guard 与 pre-execute 共用）。**只门禁网络执行类工具**
   * （web_fetch、web_search、ego_ 前缀、pwsh 与 bash 网络命令）：连接 + RoE + 目标范围。
   * 只读本地工具与平台提交类工具（push_vuln、sync、save_proof 等）不在此硬拒——
   * 提交类由 pentest 自身连接/全本地（免登录独立可用，只写副本+发件箱）逻辑治理，
   * guard 只对其留审计（提交回执引用），避免误杀本地工作流。verify 发包越界由
   * pentest typert 侧同源门禁拒绝（非工具通道）。
   * @returns {{reason:string, code:string, hosts?:string[]}|null} null=放行
   */
  function evaluate(exec, context) {
    if (classifyTool(exec.name, exec.arguments) !== 'network') return null
    if (!context.connected) {
      if (!denyUnconnected) return null
      return { reason: '未连接安全中台或本会话未绑定项目：未授权不测试。先 pentest_vulnhub_connect（带 projectId 与 RoE 授权要素 authorizer/scope/timeWindow/contact）完成连接授权。', code: 'TSF_GUARD_NO_CONNECTION' }
    }
    if (!context.roeComplete) {
      return { reason: 'RoE 授权要素不全（authorizer/scope/timeWindow/contact 四项必填）：网络执行类工具已拒绝。请用 pentest_vulnhub_connect 带授权要素重连，或在连接设置补全 RoE 后重试。', code: 'TSF_GUARD_ROE_MISSING' }
    }
    if (!context.hasTargets) {
      return { reason: '授权范围未知：先 pentest_vulnhub_targets 拉取项目目标（domains/ipRanges）确认被测系统清单后再执行网络操作。', code: 'TSF_GUARD_NO_SCOPE' }
    }
    const hosts = [...extractTargetHosts(exec.name, exec.arguments)]
    const scope = { ...context.scope, whitelist }
    const out = hosts.filter((host) => !hostInScope(host, scope))
    if (out.length > 0) {
      return { reason: `目标越界：${out.join(', ')} 不在项目授权范围（domains/ipRanges）内。只在授权范围内测试；确需访问请走申诉放行（审批+审计）或配置关联域白名单。`, code: 'TSF_GUARD_OUT_OF_SCOPE', hosts: out }
    }
    return null
  }

  /**
   * 经审批 seam 询问一次（ask 走 tools/pre-execute 纪律）：获批时若 waiveCode 非空，
   * 记 callId→code 一次性凭据使单调 guard 对该 code 放行；+ 审计。拒绝/取消/无通道/抛错
   * → deny（**fail closed**，与宿主 serviceAsk 无审批服务降级 deny 同口径）+ 审计。
   * @param {object} opts {reason, auditKind, hosts, projectId, denyCode, waiveCode}
   * @returns {Promise<object>} PreToolDecision（allow/deny）。
   */
  async function askApproval(exec, { reason, auditKind, hosts, projectId, denyCode, waiveCode }) {
    const sessionId = sessionOf(exec)
    const unavailable = () => {
      audit.append({ kind: 'appeal-unavailable', tool: exec.name, sessionId: sessionId ?? null, hosts, category: auditKind })
      return { kind: 'deny', reason: `${reason} 无可用审批通道（fail closed）。`, info: { name: DENY_NAME, code: denyCode } }
    }
    let approval = null
    try { approval = typeof ctx.get === 'function' ? ctx.get('approval') : null } catch { approval = null }
    if (approval === null || approval === undefined || exec.agent === null || exec.agent === undefined) return unavailable()
    let outcome
    try {
      outcome = await approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, reason, signal: exec.signal })
    } catch { return unavailable() }
    if (outcome === 'allowed-once') {
      if (typeof waiveCode === 'string' && waiveCode !== '') {
        const set = grants.get(exec.callId) ?? new Set()
        set.add(waiveCode)
        grants.set(exec.callId, set)
      }
      audit.append({ kind: 'appeal-granted', tool: exec.name, sessionId: sessionId ?? null, projectId: projectId ?? null, hosts, category: auditKind })
      return { kind: 'allow' }
    }
    audit.append({ kind: 'appeal-denied', tool: exec.name, sessionId: sessionId ?? null, projectId: projectId ?? null, hosts, outcome, category: auditKind })
    return { kind: 'deny', reason: `${reason} 审批未获批准（${outcome}）。`, info: { name: DENY_NAME, code: denyCode } }
  }

  // ── 同步单调 guard（与顺序无关的拒绝；只读本地工具不拦）─────────────────────
  const disposeGuard = ctx.tools.guard((exec) => {
    if (!isTsf(exec)) return undefined
    // 只门禁网络执行类；只读本地与平台提交类直接放行（提交类留审计于 tools/result）。
    if (classifyTool(exec.name, exec.arguments) !== 'network') return undefined
    const sessionId = sessionOf(exec)
    const context = guardSessionContext(sessionId)
    const verdict = evaluate(exec, context)
    if (verdict === null) return undefined
    // 申诉获批的一次性豁免（按 code；消费即删）。只豁免被批准的拒绝类别，
    // 绝不连带豁免连接/RoE 授权（那些 code 不在凭据集合里）。
    const waived = grants.get(exec.callId)
    if (waived !== undefined && waived.has(verdict.code)) {
      waived.delete(verdict.code)
      if (waived.size === 0) grants.delete(exec.callId)
      return undefined
    }
    audit.append({ kind: 'guard-deny', tool: exec.name, sessionId: sessionId ?? null, projectId: context.projectId, code: verdict.code, reason: verdict.reason, hosts: verdict.hosts ?? [] })
    return { reason: verdict.reason, info: { name: DENY_NAME, code: verdict.code } }
  })
  if (typeof ctx.effect === 'function') ctx.effect(() => disposeGuard)

  // ── ask 层（tools/pre-execute）：危险命令审批 + 越界申诉放行（审批+审计）────────
  const offPre = ctx.on('tools/pre-execute', async (exec, next) => {
    if (!isTsf(exec)) return next()
    const kind = classifyTool(exec.name, exec.arguments)
    const sessionId = sessionOf(exec)

    // ① 危险命令模式（利用/持久化/横向/破坏性）默认 ask——独立于范围门禁，
    //    即使目标在授权范围内仍需人工确认。pwsh/bash 的 command 命中即询问。
    //    获批**不记 guard 凭据**（waiveCode 空）：guard 仍独立校验连接/RoE/范围；
    //    拒绝/无通道 → deny（fail closed）。获批后继续走范围检查（不提前返回）。
    if (askDangerous && (exec.name === 'pwsh' || exec.name === 'bash')) {
      const command = typeof exec.arguments?.command === 'string' ? exec.arguments.command : ''
      if (matchesDangerous(command, dangerousCompiled)) {
        const preview = command.length > 160 ? `${command.slice(0, 160)}…` : command
        const decision = await askApproval(exec, {
          reason: `危险命令（利用/持久化/横向/破坏性模式）需人工确认后才执行：${preview}`,
          auditKind: 'dangerous-command', hosts: [], projectId: null, denyCode: 'TSF_GUARD_DANGEROUS_DENIED', waiveCode: null,
        })
        if (decision.kind !== 'allow') return decision
      }
    }

    // ② 网络执行类越界申诉放行（获批豁免 OUT_OF_SCOPE，记 callId→code 凭据）。
    if (kind !== 'network') return next()
    const context = guardSessionContext(sessionId)
    // 未连接/未授权/范围未知由 guard 硬拒（不可申诉——须先补授权），这里不接管。
    if (!context.connected || !context.roeComplete || !context.hasTargets) return next()
    const hosts = [...extractTargetHosts(exec.name, exec.arguments)]
    const scope = { ...context.scope, whitelist }
    const out = hosts.filter((host) => !hostInScope(host, scope))
    if (hosts.length === 0 || out.length === 0) return next()
    if (!appealEnabled) return next()  // guard 将 deny
    return askApproval(exec, {
      reason: `越界目标 ${out.join(', ')} 不在项目 ${context.projectId} 授权范围（domains/ipRanges）内。申诉放行本次 ${exec.name} 调用？（放行将留审计）`,
      auditKind: 'scope-appeal', hosts: out, projectId: context.projectId, denyCode: 'TSF_GUARD_APPEAL_DENIED', waiveCode: 'TSF_GUARD_OUT_OF_SCOPE',
    })
  })
  if (typeof ctx.effect === 'function') ctx.effect(() => offPre)

  // ── 工具执行摘要 + 提交回执引用（只增审计；含被拒结果）────────────────────────
  const offResult = ctx.on('tools/result', (exec, result) => {
    if (!isTsf(exec)) return
    const kind = classifyTool(exec.name, exec.arguments)
    if (kind === 'local') return
    const sessionId = sessionOf(exec)
    const record = { kind: 'tool-result', tool: exec.name, sessionId: sessionId ?? null, isError: result?.isError === true }
    const code = result?.error?.info?.code
    if (typeof code === 'string') record.code = code
    const receipt = receiptRefOf(result?.value)
    if (receipt !== undefined) record.receipt = receipt
    audit.append(record)
  })
  if (typeof ctx.effect === 'function') ctx.effect(() => offResult)

  // ── 审计导出工具（对接中台 audit 口径；只读导出 + 追加导出回执）────────────────
  const exportTool = defineTool({
    name: 'tsf_guard_audit_export',
    description: 'Export the TSF compliance audit log (storage domain tsf-guard v1, append-only JSONL, 0600) to a standalone JSON deliverable aligned with the platform audit caliber. Read-only over the log: the export never modifies or truncates existing records; it appends one audit-export receipt referencing the output path, record count and sha256. Optional filters: sessionId (one session), kind (record kind such as guard-deny / tool-result / appeal-granted). Returns {ok,file,count,sha256}. Use it to hand compliance evidence to the platform audit module or to archive a engagement trail.',
    parameters: {
      sessionId: { type: 'string', description: 'Only export records of this session (optional).' },
      kind: { type: 'string', description: 'Only export records of this kind, e.g. guard-deny / tool-result / appeal-granted / audit-export (optional).' },
      outFile: { type: 'string', description: 'Absolute destination path for the export JSON (optional; defaults beside the audit log).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          file: { type: 'string' },
          count: { type: 'number', required: true },
          sha256: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Exported ${value.count} audit record(s) to ${value.file} (sha256 ${String(value.sha256).slice(0, 12)}…).`
          : `Audit export failed: ${value.error}`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const result = audit.export({ sessionId: args.sessionId, kind: args.kind, outFile: args.outFile })
      // 输出 schema 要求 string：失败分支 file/sha256 归一为空串（绝不回 null）。
      return { ok: result.ok, file: result.file ?? '', count: result.count, sha256: result.sha256 ?? '', error: result.error }
    },
  })
  const disposeExport = ctx.tools.register(exportTool)
  if (typeof ctx.effect === 'function') ctx.effect(() => disposeExport)
}

export default { name, inject, Config, apply }
