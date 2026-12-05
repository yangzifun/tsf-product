/**
 * P4 战役 agent 工具面（tsf_campaign_create/list/get/update/status）。
 *
 * 范式照 pentest vulnhub-tool：defineTool + ctx.tools.register；会话 id 取
 * exec.agent.session.id 等四口径；失败返回 {ok:false,error,code} 而不是抛。
 * 战役是**工作区层实体**（本地先行，中台零改动）：projectId 缺省从会话 Key
 * 绑定派生（guardSessionContext 同源读），显式参数可覆盖（指挥跨项目管理）。
 *
 * 状态机/时间窗校验唯一真源在 campaign-store；本模块只做参数收敛 + 审计留痕
 * （noteGuardAudit → P3 guard 的只增 JSONL sink，未 attach 时 no-op）。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { guardSessionContext, noteGuardAudit } from '@deepseek-ai/dsh-tsf-pentest/guard-state'
import {
  createCampaign, listCampaigns, getCampaign, updateCampaign, transitionCampaign,
  CAMPAIGN_STATUSES, normalizePhase, phaseLabelOf,
} from './campaign-store.js'

/** 会话 id 提取（与 pentest/guard 同口径）。 */
const sessionOf = (exec) => {
  const id = exec?.agent?.session?.id ?? exec?.sessionId ?? exec?.session?.id ?? exec?.agent?.sessionId
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** 战役变更留痕（非密摘要；sink 未 attach 时 no-op，绝不抛）。 */
function noteCampaignOp(op, sessionId, outcome, extra = {}) {
  try {
    noteGuardAudit({
      kind: 'campaign-op',
      op,
      sessionId: sessionId ?? null,
      ok: outcome.ok === true,
      ...(outcome.code !== undefined && outcome.code !== '' ? { code: outcome.code } : {}),
      ...extra,
    })
  } catch { /* 审计失败绝不影响主路径 */ }
}

const CAMPAIGN_OBJECT = { type: 'object', additionalProperties: true, properties: {} }

/**
 * 注册战役工具（预设引擎行调用；options 供测试注入 env/stateFile/sessionsFile/sqliteFile）。
 * @returns {string[]} 已注册工具名
 */
export function registerCampaignTools(ctx, options = {}) {
  const env = options.env ?? process.env
  const storeOpts = { env, sqliteFile: options.sqliteFile, homeDir: options.homeDir, stateDir: options.stateDir }
  const stateOpts = { stateFile: options.stateFile, sessionsFile: options.sessionsFile, env }
  const registered = []

  /** projectId 收敛：显式参数 > 会话 Key 绑定（同源 guardSessionContext）。 */
  const projectOf = (args, sessionId) => {
    const explicit = typeof args?.projectId === 'string' ? args.projectId.trim() : ''
    if (explicit !== '') return explicit
    const context = guardSessionContext(sessionId, stateOpts)
    return typeof context.projectId === 'string' && context.projectId !== '' ? context.projectId : ''
  }

  const createTool = defineTool({
    name: 'tsf_campaign_create',
    description: 'Create a LOCAL red-blue campaign (exercise) entity for the bound project — campaigns are workspace-level and local-first (the platform has NO campaign API; zero platform writes). Fields: phase is an ATT&CK enterprise tactic (TA0043 reconnaissance / TA0042 resource-development / TA0001 initial-access / TA0002 execution / TA0003 persistence / TA0004 privilege-escalation / TA0005 defense-evasion / TA0006 credential-access / TA0007 discovery / TA0008 lateral-movement / TA0009 collection / TA0011 command-and-control / TA0010 exfiltration / TA0040 impact; slug or Chinese label also accepted, stored as the TA code), objective is the verifiable exercise goal, timeWindowStart/End are an OPTIONAL paired ISO-8601 window [start, end) — while a campaign is active, network-execution tools OUTSIDE its window are denied by the compliance guard (P3 linkage), roeRef references the RoE authorization record. New campaigns start in status=draft; activate with tsf_campaign_status. projectId defaults to the session key binding (pass explicitly only to manage another project). Returns {ok,error,campaign}.',
    parameters: {
      projectId: { type: 'string', description: 'Owning project id (optional; defaults to the session key binding — connect with pentest_vulnhub_connect first when omitted).' },
      phase: { type: 'string', required: true, description: 'ATT&CK tactic for this campaign phase: TA code (e.g. TA0001), slug (initial-access) or Chinese label (初始访问).' },
      objective: { type: 'string', required: true, description: 'Verifiable exercise objective for this phase (non-empty).' },
      timeWindowStart: { type: 'string', description: 'Exercise window start, ISO 8601 (e.g. 2026-12-05T00:00:00Z). Must be paired with timeWindowEnd.' },
      timeWindowEnd: { type: 'string', description: 'Exercise window end, ISO 8601 (exclusive). Must be paired with timeWindowStart.' },
      roeRef: { type: 'string', description: 'Reference to the RoE authorization (authorizer/scope/timeWindow/contact record or document id).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          campaign: CAMPAIGN_OBJECT,
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Campaign ${value.campaign.id} created (draft, ${phaseLabelOf(value.campaign.phase)}, project ${value.campaign.projectId}). Activate with tsf_campaign_status when the exercise window opens.`
          : `Campaign create failed: ${value.error}`,
      }],
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const projectId = projectOf(args, sessionId)
      if (projectId === '') {
        const outcome = { ok: false, error: '未绑定项目：战役无法归属。先 pentest_vulnhub_connect（带 projectId 与 RoE 授权要素）连接绑定项目，或显式传 projectId。', code: 'CAMPAIGN_PROJECT_REQUIRED' }
        noteCampaignOp('create', sessionId, outcome, { projectId: null, campaignId: null, phase: normalizePhase(args?.phase) })
        return { ok: false, error: outcome.error, code: outcome.code }
      }
      const outcome = createCampaign({ ...args, projectId }, storeOpts)
      noteCampaignOp('create', sessionId, outcome, { projectId: projectId || null, campaignId: outcome.campaign?.id ?? null, phase: outcome.campaign?.phase ?? normalizePhase(args?.phase) })
      return { ok: outcome.ok, error: outcome.error ?? '', ...(outcome.code !== undefined ? { code: outcome.code } : {}), ...(outcome.campaign !== undefined ? { campaign: outcome.campaign } : {}) }
    },
  })

  const listTool = defineTool({
    name: 'tsf_campaign_list',
    description: 'List local red-blue campaigns (read-only, no connection needed). Defaults to the session bound project; pass projectId explicitly for another project, or status (draft/active/paused/closed) to filter. Returns {ok,error,campaigns,count} ordered by createdAt. Use it to find campaign ids before tsf_campaign_get/update/status and to check which exercise window is currently active.',
    parameters: {
      projectId: { type: 'string', description: 'Project filter (optional; defaults to the session key binding; empty session binding lists ALL projects).' },
      status: { type: 'string', description: 'Status filter: draft / active / paused / closed (optional).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          campaigns: { type: 'array', items: CAMPAIGN_OBJECT },
          count: { type: 'number', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok ? `${value.count} campaign(s).` : `Campaign list failed: ${value.error}`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const explicit = typeof args?.projectId === 'string' ? args.projectId.trim() : ''
      const projectId = explicit !== '' ? explicit : (guardSessionContext(sessionId, stateOpts).projectId ?? '')
      const outcome = listCampaigns({ projectId: projectId === '' ? undefined : projectId, status: args?.status }, storeOpts)
      return { ok: outcome.ok, error: outcome.error ?? '', ...(outcome.code !== undefined ? { code: outcome.code } : {}), campaigns: outcome.campaigns ?? [], count: outcome.count ?? 0 }
    },
  })

  const getTool = defineTool({
    name: 'tsf_campaign_get',
    description: 'Read one local campaign by id (read-only). Returns {ok,error,campaign} with phase/objective/timeWindowStart/timeWindowEnd/roeRef/status/createdAt/updatedAt. Unknown id returns ok:false with CAMPAIGN_NOT_FOUND — use tsf_campaign_list to find real ids, never invent them.',
    parameters: {
      id: { type: 'string', required: true, description: 'Campaign id (camp-…, from tsf_campaign_create/list).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          campaign: CAMPAIGN_OBJECT,
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Campaign ${value.campaign.id}: ${value.campaign.status} · ${phaseLabelOf(value.campaign.phase)} · ${value.campaign.objective}`
          : `Campaign get failed: ${value.error}`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const outcome = getCampaign(args?.id, storeOpts)
      return { ok: outcome.ok, error: outcome.error ?? '', ...(outcome.code !== undefined ? { code: outcome.code } : {}), ...(outcome.campaign !== undefined ? { campaign: outcome.campaign } : {}) }
    },
  })

  const updateTool = defineTool({
    name: 'tsf_campaign_update',
    description: 'Update local campaign FIELDS (objective/phase/timeWindowStart/timeWindowEnd/roeRef). Status changes go through tsf_campaign_status (state machine), not this tool. closed campaigns are immutable (terminal archive). The time window is re-validated as a PAIR after merging: pass both to move it, pass both as empty strings to clear it; a lone bound is rejected. Extending the window of an active campaign immediately re-authorizes network execution inside the new window (guard reads the same snapshot). Returns {ok,error,campaign}.',
    parameters: {
      id: { type: 'string', required: true, description: 'Campaign id (camp-…).' },
      objective: { type: 'string', description: 'New verifiable objective (non-empty when given).' },
      phase: { type: 'string', description: 'New ATT&CK tactic (TA code / slug / Chinese label).' },
      timeWindowStart: { type: 'string', description: 'New window start (ISO 8601); empty string clears — must clear the end too.' },
      timeWindowEnd: { type: 'string', description: 'New window end (ISO 8601, exclusive); empty string clears — must clear the start too.' },
      roeRef: { type: 'string', description: 'New RoE authorization reference; empty string clears.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          campaign: CAMPAIGN_OBJECT,
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok ? `Campaign ${value.campaign.id} updated.` : `Campaign update failed: ${value.error}`,
      }],
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const patch = {}
      for (const key of ['objective', 'phase', 'timeWindowStart', 'timeWindowEnd', 'roeRef']) {
        if (args?.[key] !== undefined) patch[key] = args[key]
      }
      const outcome = updateCampaign(args?.id, patch, storeOpts)
      noteCampaignOp('update', sessionId, outcome, { campaignId: args?.id ?? null, projectId: outcome.campaign?.projectId ?? null })
      return { ok: outcome.ok, error: outcome.error ?? '', ...(outcome.code !== undefined ? { code: outcome.code } : {}), ...(outcome.campaign !== undefined ? { campaign: outcome.campaign } : {}) }
    },
  })

  const statusTool = defineTool({
    name: 'tsf_campaign_status',
    description: 'Transition a local campaign through its state machine: draft→active/closed, active→paused/closed, paused→active/closed; closed is terminal. Same-value transitions are idempotent. ACTIVATING a campaign arms the exercise time-window guard: while active, network-execution tools (web_fetch/web_search/ego_*/pwsh-bash network commands) are DENIED outside [timeWindowStart,timeWindowEnd) — schedule activations/pauses/closures with the schedule tools (schedule_create) instead of polling. Invalid transitions return CAMPAIGN_TRANSITION_INVALID with the allowed targets. Returns {ok,error,campaign,from,to}.',
    parameters: {
      id: { type: 'string', required: true, description: 'Campaign id (camp-…).' },
      status: { type: 'string', required: true, description: 'Target status: draft / active / paused / closed (state machine enforced).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string', required: true },
          code: { type: 'string' },
          campaign: CAMPAIGN_OBJECT,
          from: { type: 'string' },
          to: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Campaign ${value.campaign.id}: ${value.from} → ${value.to}.`
          : `Campaign status failed: ${value.error}`,
      }],
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const outcome = transitionCampaign(args?.id, args?.status, storeOpts)
      noteCampaignOp('status', sessionId, outcome, { campaignId: args?.id ?? null, projectId: outcome.campaign?.projectId ?? null, from: outcome.from ?? null, to: outcome.to ?? null })
      return {
        ok: outcome.ok, error: outcome.error ?? '',
        ...(outcome.code !== undefined ? { code: outcome.code } : {}),
        ...(outcome.campaign !== undefined ? { campaign: outcome.campaign } : {}),
        ...(outcome.from !== undefined ? { from: outcome.from } : {}),
        ...(outcome.to !== undefined ? { to: outcome.to } : {}),
      }
    },
  })

  for (const tool of [createTool, listTool, getTool, updateTool, statusTool]) {
    ctx.tools.register(tool)
    registered.push(tool.name)
  }
  return registered
}

export { CAMPAIGN_STATUSES }