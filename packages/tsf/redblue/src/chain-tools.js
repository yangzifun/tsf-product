/**
 * P4 链生命周期补口（TODO-v1.37 缺口）：链级 PATCH / getChain / 草稿与发件箱查询
 * 的 agent 工具入口。**薄委托**（照 pentest vulnhub-tool 范式）——client 层方法
 * （getChain/updateChain）与本地草稿/发件箱查询都是 pentest 既有实现，经
 * @deepseek-ai/dsh-tsf-pentest/chain-api 外置运行时 import 同源消费，不复制第二套。
 *
 * 边界（MVP）：
 *   · 平台推理链 ai-infer:* 闭环不做（二期）；
 *   · PATCH 只发链级字段（chainPatchOf 收敛：平台 UpdateChainDto 无 steps；
 *     steps 收敛仍走 push_chain/sync 的整链 POST 去重命中路径）；
 *   · PATCH 成功后本地副本由下一轮 pull/sync 对账（平台权威，R1），不双写；
 *   · 草稿/发件箱是纯本地只读查询（免连接）；get/patch 需会话已连接
 *     （resolveVulnHubCredentials 同源解析，Key 绝不回显）。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  createVulnHubClient, VulnHubApiError, resolveVulnHubCredentials, chainPatchOf,
  listDrafts, listOutbox, outboxCountsOf, localStoreFileOf,
} from '@deepseek-ai/dsh-tsf-pentest/chain-api'

const sessionOf = (exec) => {
  const id = exec?.agent?.session?.id ?? exec?.sessionId ?? exec?.session?.id ?? exec?.agent?.sessionId
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** 凭证卫生：错误消息里的平台 Key 一律掩码（与 pentest 工具同口径）。 */
const redact = (text) => String(text ?? '').replace(/\bvh_[A-Za-z0-9_-]+/g, '<REDACTED>')

/** 平台/网络错误 → 工具结果（code/status/missing 原样带给模型）。 */
function errorResult(error) {
  if (error instanceof VulnHubApiError) {
    return {
      ok: false, error: redact(error.message), code: error.code ?? '', status: error.status ?? 0,
      ...(Array.isArray(error.missing) && error.missing.length > 0 ? { missing: error.missing } : {}),
    }
  }
  return { ok: false, error: redact(error?.message ?? error) }
}

const CHAIN_OBJECT = { type: 'object', additionalProperties: true, properties: {} }

/** 会话 id 双口径（session- 前缀 / 裸 uuid）——草稿按会话过滤时两形态都查再合并。 */
const sessionFormsOf = (sessionId) => (sessionId.startsWith('session-')
  ? [sessionId, sessionId.slice('session-'.length)]
  : [`session-${sessionId}`, sessionId])

/**
 * 注册链生命周期工具（预设引擎行调用；options 供测试注入）。
 * @param {object} ctx Cordis 上下文（ctx.tools.register）
 * @param {object} [options] {env, stateFile, sessionsFile, sqliteFile, fetch, clientFactory}
 * @returns {string[]} 已注册工具名
 */
export function registerChainTools(ctx, options = {}) {
  const env = options.env ?? process.env
  const sqliteFile = options.sqliteFile ?? localStoreFileOf(env)
  const stateOpts = { stateFile: options.stateFile, sessionsFile: options.sessionsFile, env }
  const makeClient = options.clientFactory ?? ((config) => createVulnHubClient({ ...config, fetch: options.fetch }))
  const registered = []

  /** 已连接客户端（会话级密钥优先，共享连接回落）；未连接 → 可读错误。 */
  const connectedClient = (sessionId) => {
    const credentials = resolveVulnHubCredentials(sessionId, stateOpts)
    if (credentials === null) {
      return { client: null, error: '未连接安全中台或本会话未绑定项目：先 pentest_vulnhub_connect（带 projectId 与 RoE 授权要素）再操作平台链。' }
    }
    return { client: makeClient({ baseUrl: credentials.baseUrl, key: credentials.key }), error: '' }
  }

  const getTool = defineTool({
    name: 'tsf_chain_get',
    description: 'Read ONE platform attack chain by id (GET /chains/{id}, read-only; needs a connected session — pentest_vulnhub_connect first). Returns the FULL platform chain view {ok,error,chain}: steps with linked vuln codes / ATT&CK tactic+technique / privilegeChange / verification / raw request+response packets, evidences, keyCommand/keyResult/judgmentBasis and status. Use it to inspect a chain before tsf_chain_patch or a blue-team detection review; local derived chains are pentest_chains (no connection needed). The key is never echoed.',
    parameters: {
      chainId: { type: 'string', required: true, description: 'Platform chain id (from pentest_vulnhub_pull/sync/push_chain results or the chains panel).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          status: { type: 'number' },
          chain: CHAIN_OBJECT,
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Chain ${value.chain?.code ?? value.chain?.id ?? ''} fetched (${Array.isArray(value.chain?.steps) ? value.chain.steps.length : 0} steps).`
          : `Chain get failed: ${value.error}`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const chainId = typeof args?.chainId === 'string' ? args.chainId.trim() : ''
      if (chainId === '') return { ok: false, error: 'chainId 必填（平台链 id）。', code: 'CHAIN_ID_REQUIRED' }
      const { client, error } = connectedClient(sessionOf(exec))
      if (client === null) return { ok: false, error, code: 'TSF_NOT_CONNECTED' }
      try {
        const chain = await client.getChain(chainId)
        return { ok: true, error: '', chain: chain ?? {} }
      } catch (caught) {
        return errorResult(caught)
      }
    },
  })

  const patchTool = defineTool({
    name: 'tsf_chain_patch',
    description: 'Patch CHAIN-LEVEL fields of one platform attack chain (PATCH /chains/{id}; needs a connected session). The platform UpdateChainDto accepts ONLY chain-level fields — name/goal/entryPoint/prerequisites/impact/description/severity/tags/keyCommand/keyResult/judgmentBasis; steps are NOT patchable here (step changes converge through pentest_vulnhub_push_chain / sync whole-chain POST dedup). The patch is converged by the same chainPatchOf whitelist as pentest: empty values are omitted (never wipe platform-side content), externalId is stripped (idempotency key untouched). After success the local replica reconciles on the next pull/sync (platform is authoritative). Returns {ok,error,chain,patch}.',
    parameters: {
      chainId: { type: 'string', required: true, description: 'Platform chain id to patch.' },
      name: { type: 'string', description: 'New chain name.' },
      goal: { type: 'string', description: 'New chain goal.' },
      entryPoint: { type: 'string', description: 'New entry point description.' },
      prerequisites: { type: 'string', description: 'New prerequisites.' },
      impact: { type: 'string', description: 'New impact statement.' },
      description: { type: 'string', description: 'New chain description.' },
      severity: { type: 'string', description: 'New severity: info/low/medium/high/critical.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'New tags array.' },
      keyCommand: { type: 'string', description: 'New key command (raw, never redacted).' },
      keyResult: { type: 'string', description: 'New key result (raw, never redacted).' },
      judgmentBasis: { type: 'string', description: 'New judgment basis.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          status: { type: 'number' },
          missing: { type: 'array' },
          chain: CHAIN_OBJECT,
          patch: CHAIN_OBJECT,
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Chain ${value.chain?.code ?? value.chain?.id ?? ''} patched (${Object.keys(value.patch ?? {}).length} chain-level field(s)).`
          : `Chain patch failed: ${value.error}`,
      }],
    },
    async execute(args, exec) {
      const chainId = typeof args?.chainId === 'string' ? args.chainId.trim() : ''
      if (chainId === '') return { ok: false, error: 'chainId 必填（平台链 id）。', code: 'CHAIN_ID_REQUIRED' }
      const patch = chainPatchOf(args ?? {})
      if (Object.keys(patch).length === 0) {
        return { ok: false, error: 'PATCH 无有效链级字段：平台 UpdateChainDto 只收 name/goal/entryPoint/prerequisites/impact/description/severity/tags/keyCommand/keyResult/judgmentBasis（steps 不可 PATCH，走 push_chain/sync 整链收敛；空值不发）。', code: 'CHAIN_PATCH_EMPTY' }
      }
      const { client, error } = connectedClient(sessionOf(exec))
      if (client === null) return { ok: false, error, code: 'TSF_NOT_CONNECTED' }
      try {
        const chain = await client.updateChain(chainId, patch)
        return { ok: true, error: '', chain: chain ?? {}, patch }
      } catch (caught) {
        return errorResult(caught)
      }
    },
  })

  const draftsTool = defineTool({
    name: 'tsf_chain_drafts',
    description: 'Query the LOCAL chain draft box (read-only, no connection needed): payloads the platform rejected with 400 (missing elements) or that never got a platform id are staged in u_tsf_drafts (kind=chain). Returns {ok,error,drafts,count} with fingerprint/kind/sessionId/payload/missing/lastError/attempts/updatedAt — fix the payload per missing[] and re-submit the SAME content via pentest_vulnhub_push_chain / sync (the draft clears on success). Defaults to the current session (both session- prefixed and bare uuid keys); pass sessionId="*" for all sessions.',
    parameters: {
      sessionId: { type: 'string', description: 'Session filter (optional; defaults to the current session; "*" = all sessions).' },
      limit: { type: 'number', description: 'Max drafts returned (default 50, cap 200; most recently updated first).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          drafts: { type: 'array', items: CHAIN_OBJECT },
          count: { type: 'number', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok ? `${value.count} chain draft(s).` : `Chain drafts query failed: ${value.error}`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const raw = typeof args?.sessionId === 'string' && args.sessionId.trim() !== '' ? args.sessionId.trim() : sessionOf(exec)
      const limitRaw = Number(args?.limit)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 200) : 50
      let drafts
      if (raw === undefined || raw === '*') {
        drafts = listDrafts(sqliteFile, { kind: 'chain' })
      } else {
        const merged = new Map()
        for (const form of sessionFormsOf(raw)) {
          for (const draft of listDrafts(sqliteFile, { kind: 'chain', sessionId: form })) {
            if (!merged.has(draft.fingerprint)) merged.set(draft.fingerprint, draft)
          }
        }
        drafts = [...merged.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      }
      const items = drafts.slice(0, limit)
      return { ok: true, error: '', drafts: items, count: items.length }
    },
  })

  const outboxTool = defineTool({
    name: 'tsf_chain_outbox',
    description: 'Query the LOCAL chain outbox (read-only, no connection needed): u_tsf_outbox rows of kind=chains queued for the 15s platform poller replay. Returns {ok,error,items,count,counts} — items carry key/kind/payload/status(pending|sent|failed)/attempts/createdAt/lastError; counts is the pending/sent/failed breakdown over ALL chain rows. Filter by status to inspect stuck submissions (failed rows stop auto-retry after 20 attempts; changing the payload re-queues). Network failures need NO manual re-push — the poller replays pending rows automatically.',
    parameters: {
      status: { type: 'string', description: 'Status filter: pending / sent / failed (optional; default all).' },
      limit: { type: 'number', description: 'Max rows returned (default 50, cap 200; queue order).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          items: { type: 'array', items: CHAIN_OBJECT },
          count: { type: 'number', required: true },
          counts: CHAIN_OBJECT,
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Chain outbox: ${value.count} row(s) shown · pending ${value.counts?.pending ?? 0} / sent ${value.counts?.sent ?? 0} / failed ${value.counts?.failed ?? 0}.`
          : `Chain outbox query failed: ${value.error}`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const status = typeof args?.status === 'string' && args.status.trim() !== '' ? args.status.trim() : undefined
      if (status !== undefined && !['pending', 'sent', 'failed'].includes(status)) {
        return { ok: false, error: `status 非法：${status}（取 pending/sent/failed）。`, code: 'OUTBOX_INVALID_STATUS', items: [], count: 0, counts: outboxCountsOf(sqliteFile) }
      }
      const limitRaw = Number(args?.limit)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 200) : 50
      // 单次读全部链行：counts 按链口径聚合（不含 findings 行），status/limit 在内存收敛。
      const rows = listOutbox(sqliteFile, { kind: 'chains' })
      const counts = { pending: 0, sent: 0, failed: 0 }
      for (const row of rows) if (row.status in counts) counts[row.status] += 1
      const filtered = status === undefined ? rows : rows.filter((row) => row.status === status)
      const items = filtered.slice(0, limit)
      return { ok: true, error: '', items, count: items.length, counts }
    },
  })

  for (const tool of [getTool, patchTool, draftsTool, outboxTool]) {
    ctx.tools.register(tool)
    registered.push(tool.name)
  }
  return registered
}