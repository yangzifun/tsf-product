/**
 * @deepseek-ai/dsh-tsf-redblue —— TSF 红蓝对抗层（内置 host 行，P4 MVP）。
 *
 * 机制落点（dsh-doc practices 纪律，照 P3 guard 范式）：
 *   · **guard 同步拒绝**：ctx.tools.guard() 单调拒绝（与注册顺序无关）——战役 active
 *     且当前时间 ∉ timeWindow 时拒绝网络执行类工具（P3 遗留 timeWindow 判定在此落实）。
 *     合规数据经 @deepseek-ai/dsh-tsf-pentest/guard-state **同源扩展点**读取
 *     （campaign 快照与 pentest 副本库同一文件），P3 guard 包内部零改动；
 *     拒绝经 noteGuardAudit 落 P3 只增 JSONL 审计（sink 由 guard 包 attach）。
 *   · **tsf-* 门控**：与 P3 guard 同口径（agentPresets.presetForSession），
 *     非产品会话放行；只读本地工具不拦（classifyTool='local'）。
 *   · **工作区层服务**：战役库就绪（u_tsf_campaigns，幂等建表）+ redblueCampaigns
 *     typert 只读服务（面板阶段看板/覆盖矩阵数据源）。宿主面能力不随会话卸载消失。
 *   · **effect 双 disposer**：guard()/provide 的注销统一收进 ctx.effect。
 *
 * 中台零改动：战役本地先行；平台 campaign API / 对抗时间线 / EDR 接入列二期。
 */
import { z } from 'zod'
import {
  guardSessionContext, classifyTool, readCampaignSnapshot, campaignWindowVerdict, noteGuardAudit,
} from '@deepseek-ai/dsh-tsf-pentest/guard-state'
import { ensureCampaignStore } from './campaign-store.js'
import { createCampaignsService } from './typert.host.js'

export const name = '@deepseek-ai/dsh-tsf-redblue'

/** 工具注册表是必需服务；agentPresets 机会性 ctx.get（缺席降级放行，不抛）。 */
export const inject = ['tools']

/**
 * 部署级 Config（行 config 缺省按 {} 处理）。
 * - windowGuard：演练时间窗门禁开关（默认开；关闭只影响时间窗判定，P3 门禁不受影响）。
 */
export const Config = z.preprocess(
  (value) => (value === null || value === undefined ? {} : value),
  z.object({
    windowGuard: z.boolean().default(true),
  }),
)

/** 拒绝错误身份（结构化 code 供重试/回放路由；与 P3 TsfGuardDeniedError 并列）。 */
const DENY_NAME = 'TsfRedblueDeniedError'
export const WINDOW_DENY_CODE = 'TSF_REDBLUE_CAMPAIGN_WINDOW'

/** 会话 id 提取（与 pentest/guard 同口径）。 */
const sessionOf = (exec) => {
  const id = exec?.agent?.session?.id ?? exec?.sessionId ?? exec?.session?.id ?? exec?.agent?.sessionId
  return typeof id === 'string' && id !== '' ? id : undefined
}

export function apply(ctx, config) {
  const cfg = config ?? {}
  const windowGuardEnabled = cfg.windowGuard !== false

  // 战役库就绪（幂等建表；失败只降级——存储异常绝不搞挂宿主启动，工具面各自返回可读错误）。
  try { ensureCampaignStore() } catch { /* ensureCampaignStore 自身不抛；双保险 */ }

  // 面板数据服务（typert 只读贡献：redblueCampaigns）。Cordis：先声明服务名再赋值。
  const service = createCampaignsService()
  if (service !== null) {
    if (typeof ctx.provide === 'function') ctx.provide('redblueCampaigns')
    if (typeof ctx.set === 'function') ctx.set('redblueCampaigns', service)
    else ctx.redblueCampaigns = service
  }

  /** 是否 tsf-* 预设会话（与 P3 guard 同口径；缺席降级放行）。 */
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

  // ── 同步单调 guard：演练时间窗（campaign active 且 now ∉ window → 拒绝网络执行类）──
  // 与 P3 guard 叠加（单调拒绝与顺序无关）：未连接/未授权/范围未知仍由 P3 guard 硬拒，
  // 本 guard 只在已连接且绑定项目时按战役快照追加时间窗判定；无 active 战役 → 无意见。
  const disposeGuard = ctx.tools.guard((exec) => {
    if (!windowGuardEnabled) return undefined
    if (!isTsf(exec)) return undefined
    if (classifyTool(exec.name, exec.arguments) !== 'network') return undefined
    const sessionId = sessionOf(exec)
    const context = guardSessionContext(sessionId)
    if (!context.connected || context.projectId === null) return undefined
    const campaigns = readCampaignSnapshot(context.projectId)
    const verdict = campaignWindowVerdict(campaigns)
    if (verdict === null) return undefined
    noteGuardAudit({
      kind: 'guard-deny',
      tool: exec.name,
      sessionId: sessionId ?? null,
      projectId: context.projectId,
      code: WINDOW_DENY_CODE,
      reason: verdict.reason,
      campaignIds: verdict.campaigns.map((campaign) => campaign.id),
      hosts: [],
    })
    return { reason: verdict.reason, info: { name: DENY_NAME, code: WINDOW_DENY_CODE } }
  })
  if (typeof ctx.effect === 'function') ctx.effect(() => disposeGuard)
}

export default { name, inject, Config, apply }