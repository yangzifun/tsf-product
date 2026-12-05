/**
 * @deepseek-ai/dsh-tsf-redblue 的 Host 面 Typert 清单（typert-loader 扫描 ./typert 出口）。
 *
 * 开关：**默认开**，TSF_REDBLUE_TYPERT=0 才关（照 pentest 口径）。关闭时返回空清单、
 * 不注册服务——面板显示「存储通道未挂载」提示，不影响工具面。
 *
 * 契约单一真源在 typert-manifest.js（照 pentest P2-2 范式）：这里只保留 host 实现
 * 细节（参数/结果 zod schema + 服务实现）；test/typert-parity.test.mjs 双侧守门。
 *
 * 数据源（全部本地只读，零平台请求）：
 *   · 战役：campaign-store（u_tsf_campaigns，与 guard-state 快照同库同源）；
 *   · 链：pentest deriveLocalChains（findings+边自动组链 + 平台链记录，与面板/
 *     pentest_chains 同一函数）；sqliteFile 显式传产品目录口径（campaignStoreFileOf），
 *     不依赖 deriveLocalChains 的遗留默认路径。
 */
import { z } from 'zod'
import { guardSessionContext, campaignStoreFileOf } from '@deepseek-ai/dsh-tsf-pentest/guard-state'
import { deriveLocalChains } from '@deepseek-ai/dsh-tsf-pentest/chain-api'
import { listCampaigns } from './campaign-store.js'
import { aggregateCoverage, attributeChains } from './coverage.js'
import { REDBLUE_TYPERT_MANIFEST, methodSignatureOf } from './typert-manifest.js'

export const enabled = process.env.TSF_REDBLUE_TYPERT !== '0'

const strictCodec = (name, schema) => ({
  mode: 'strict',
  typeSymbol: `@deepseek-ai/dsh-tsf-redblue#${name}`,
  schema,
  create: () => schema,
})

/* ── 参数/结果 schema（host 实现细节；契约本体在 manifest）────────────────── */

const campaignSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  phase: z.string(),
  objective: z.string(),
  timeWindowStart: z.string().nullable(),
  timeWindowEnd: z.string().nullable(),
  roeRef: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
}).catchall(z.unknown())

const campaignListSchema = z.object({
  ok: z.boolean(),
  error: z.string(),
  campaigns: z.array(campaignSchema),
  count: z.number(),
}).catchall(z.unknown())

const chainSlimSchema = z.object({
  id: z.string(),
  name: z.string(),
  externalId: z.string(),
  platformChainCode: z.string(),
  platformStatus: z.string(),
  platformStatusLabel: z.string(),
  attackTactics: z.array(z.string()),
  attackTechniques: z.array(z.string()),
  stepCount: z.number(),
  source: z.string(),
}).catchall(z.unknown())

const boardCampaignSchema = campaignSchema.extend({
  phaseLabel: z.string(),
  chains: z.array(chainSlimSchema),
  chainCount: z.number(),
})

const boardPhaseSchema = z.object({
  phase: z.string(),
  label: z.string(),
  campaigns: z.array(boardCampaignSchema),
  campaignCount: z.number(),
  chainCount: z.number(),
})

const boardSchema = z.object({
  ok: z.boolean(),
  error: z.string(),
  projectId: z.string().nullable(),
  phases: z.array(boardPhaseSchema),
  unassigned: z.array(chainSlimSchema),
  totals: z.object({
    campaigns: z.number(),
    activeCampaigns: z.number(),
    chains: z.number(),
    assignedChains: z.number(),
    unassignedChains: z.number(),
  }),
  hint: z.string().optional(),
}).catchall(z.unknown())

const techniqueCellSchema = z.object({
  technique: z.string(),
  label: z.string(),
  executed: z.number(),
  verified: z.number(),
  chains: z.array(z.string()),
})

const matrixRowSchema = z.object({
  tactic: z.string(),
  label: z.string(),
  covered: z.boolean(),
  executed: z.number(),
  verified: z.number(),
  techniques: z.array(techniqueCellSchema),
})

const coverageSchema = z.object({
  ok: z.boolean(),
  error: z.string(),
  projectId: z.string().nullable(),
  matrix: z.array(matrixRowSchema),
  totals: z.object({
    tacticsTotal: z.number(),
    tacticsCovered: z.number(),
    tacticsUncovered: z.number(),
    stepsExecuted: z.number(),
    stepsVerified: z.number(),
    techniquesExecuted: z.number(),
    techniquesVerified: z.number(),
  }),
  chainCount: z.number(),
  stepCount: z.number(),
}).catchall(z.unknown())

const PARAM_SCHEMAS = {
  CampaignQuery: z.string().max(4096),
  SessionId: z.string().min(1).max(512),
}
const RESULT_SCHEMAS = {
  CampaignListResult: campaignListSchema,
  CampaignBoard: boardSchema,
  CoverageMatrix: coverageSchema,
}
const paramSchemaOf = (type) => {
  const schema = PARAM_SCHEMAS[type]
  if (schema === undefined) throw new Error(`redblue typert-manifest 参数类型 ${type} 没有 zod schema`)
  return schema
}
const resultSchemaOf = (name) => {
  const schema = RESULT_SCHEMAS[name]
  if (schema === undefined) throw new Error(`redblue typert-manifest 结果类型 ${name} 没有 zod schema`)
  return schema
}

const invocations = enabled
  ? REDBLUE_TYPERT_MANIFEST.methods.map((entry) => ({
      id: `${REDBLUE_TYPERT_MANIFEST.package}#${REDBLUE_TYPERT_MANIFEST.namespace}/${entry.method}`,
      service: REDBLUE_TYPERT_MANIFEST.service,
      namespace: REDBLUE_TYPERT_MANIFEST.namespace,
      method: entry.method,
      invocation: { kind: 'direct' },
      parameters: entry.params.map((param) => ({
        name: param.wire,
        wire: param.wire,
        source: 'json',
        codec: strictCodec(param.type, paramSchemaOf(param.type)),
      })),
      result: strictCodec(entry.result, resultSchemaOf(entry.result)),
    }))
  : []

const member = (name, signature, summary) => ({ kind: 'method', name, signature, summary, jsDoc: `/** ${summary} */` })

const MEMBER_SUMMARIES = {
  campaigns: '战役列表（工作区层本地实体，中台零改动）：inputJson={projectId?,status?}，缺省全量；返回 {ok,error,campaigns,count}（createdAt 升序）。只读 u_tsf_campaigns，零平台请求。',
  board: '阶段看板（campaign phase × 链归属）：入参 sessionId，项目从会话 Key 绑定派生（guardSessionContext 同源）；14 ATT&CK 战术列恒在，每战役卡片挂战术匹配的链（本地派生+平台链，deriveLocalChains 同源），未匹配链进 unassigned。返回 {ok,error,projectId,phases,unassigned,totals,hint?}。',
  coverage: 'ATT&CK 覆盖矩阵：入参 sessionId；链步骤 tactic/technique 聚合（与平台攻击矩阵同口径）——已执行=有覆盖步骤，已验证=verification+实证或整链平台 validated/delivered，未覆盖=战术无步骤。返回 {ok,error,projectId,matrix,totals,chainCount,stepCount}。',
}

export const TYPERT = {
  package: '@deepseek-ai/dsh-tsf-redblue',
  face: 'host',
  schemas: [],
  invocations,
  model: {
    services: [{
      description: '@deepseek-ai/dsh-tsf-redblue 战役/覆盖只读服务（ctx.redblueCampaigns）：面板「战役」视图数据源（阶段看板 + ATT&CK 覆盖矩阵）。',
      summary: '@deepseek-ai/dsh-tsf-redblue campaigns service (read-only, local-first).',
      tags: [],
      jsDoc: '/** @deepseek-ai/dsh-tsf-redblue 战役/覆盖只读服务。 */',
      key: 'redblueCampaigns',
      exportName: 'RedblueCampaignsService',
      types: [],
      members: REDBLUE_TYPERT_MANIFEST.methods.map((entry) => {
        const summary = MEMBER_SUMMARIES[entry.method]
        if (summary === undefined) throw new Error(`redblue typert-manifest 方法 ${entry.method} 缺少 MEMBER_SUMMARIES 摘要`)
        return member(entry.method, methodSignatureOf(entry), summary)
      }),
    }],
    events: [],
    objects: [],
  },
}

/** 会话 → 链视图（显式产品目录库路径；失败降级空列表，绝不抛）。 */
function chainsOf(sessionId) {
  try {
    const result = deriveLocalChains({ sessionId, sqliteFile: campaignStoreFileOf() })
    return result.ok === true && Array.isArray(result.chains) ? result.chains : []
  } catch {
    return []
  }
}

/** 供 apply() 与测试共用的服务实现；未启用时返回 null 表示不注册。 */
export function createCampaignsService() {
  if (!enabled) return null
  return {
    campaigns: async (inputJson) => {
      let query = {}
      try { query = typeof inputJson === 'string' && inputJson.trim() !== '' ? JSON.parse(inputJson) : (inputJson ?? {}) } catch { query = {} }
      const filter = {}
      if (typeof query.projectId === 'string' && query.projectId.trim() !== '') filter.projectId = query.projectId.trim()
      if (typeof query.status === 'string' && query.status.trim() !== '') filter.status = query.status.trim()
      const result = listCampaigns(filter)
      return { ok: result.ok, error: result.error ?? '', campaigns: result.campaigns ?? [], count: result.count ?? 0 }
    },
    board: async (sessionId) => {
      const context = guardSessionContext(sessionId)
      const projectId = context.projectId
      const campaignsResult = listCampaigns(projectId === null ? {} : { projectId })
      const campaigns = campaignsResult.campaigns ?? []
      const chains = chainsOf(sessionId)
      const board = attributeChains(campaigns, chains)
      return {
        ok: true,
        error: '',
        projectId,
        ...board,
        ...(projectId === null ? { hint: '本会话未绑定项目：展示全部战役与本地链。连接（pentest_vulnhub_connect）后按项目归属过滤。' } : {}),
      }
    },
    coverage: async (sessionId) => {
      const context = guardSessionContext(sessionId)
      const chains = chainsOf(sessionId)
      const coverage = aggregateCoverage(chains)
      return { ok: true, error: '', projectId: context.projectId, ...coverage }
    },
  }
}