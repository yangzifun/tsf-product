/**
 * P4 会话投影（ctx.sessionProjections 范式：apply 纯同步、stateVersion、plain JSON）。
 *
 * 战役是**工作区层实体**（sqlite 权威，跨会话共享），会话投影不承载权威数据——
 * 面板经 typert RPC 读存储（redblueCampaigns 服务）。本投影折叠 tsf_campaign_* /
 * tsf_chain_* 的**操作轨迹**（两阶段写入：tool/call 暂存 pending，tool/result 判定
 * 成功才物化；PTC 派发自带 isError），供会话侧观测「这条会话做过哪些战役/链操作」。
 *
 * 语义注意：工具的结构化失败（{ok:false} 不抛错）在事件流里与成功同形，
 * 操作轨迹只记「调用发生」，成败以存储权威为准（面板 RPC 数据不受此影响）。
 */
import { z } from 'zod'

/** 本引擎工具前缀（战役 + 链生命周期）。 */
export const REDBLUE_TOOL_PREFIXES = Object.freeze(['tsf_campaign_', 'tsf_chain_'])

/** 操作轨迹窗口容量（保最近 N 条；战役实体本体在存储，不随投影逐出）。 */
export const OPS_CAP = 50

const isRedblueTool = (name) => typeof name === 'string' && REDBLUE_TOOL_PREFIXES.some((prefix) => name.startsWith(prefix))

const opSchema = z.object({
  tool: z.string(),
  id: z.string().nullable(),
  status: z.string().nullable(),
  projectId: z.string().nullable(),
  phase: z.string().nullable(),
})

export const redblueProjectionSchema = z.object({
  ops: z.array(opSchema),
  counters: z.object({
    campaign: z.number().int().nonnegative(),
    chain: z.number().int().nonnegative(),
  }),
})

export const redblueFoldStateSchema = z.object({
  ops: z.array(opSchema),
  counters: z.object({
    campaign: z.number().int().nonnegative(),
    chain: z.number().int().nonnegative(),
  }),
  pending: z.record(z.string(), z.object({ tool: z.string(), args: z.unknown() })).optional(),
})

export const redblueMountedSchema = z.boolean()

export const redblueInitialState = {
  ops: [],
  counters: { campaign: 0, chain: 0 },
  pending: {},
}

/** 取出战役/链工具（tsf_campaign_ 与 tsf_chain_ 前缀）的调用参数：tool/call 的 JSON 串与 PTC 已解析值都认。 */
export function argsOf(event) {
  const kind = event?.type
  if (kind !== 'tool/call' && kind !== 'tool/ptc-dispatch') return undefined
  if (!isRedblueTool(event.data?.name)) return undefined
  const raw = event.data.arguments
  if (typeof raw === 'object' && raw !== null) return raw
  try {
    const parsed = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined
  } catch {
    return undefined
  }
}

const strOrNull = (value) => (typeof value === 'string' && value !== '' ? value : null)

/** 物化一条操作轨迹（保最近 OPS_CAP 条）。 */
function materialize(state, tool, args) {
  const op = {
    tool,
    id: strOrNull(args?.id) ?? strOrNull(args?.chainId),
    status: strOrNull(args?.status),
    projectId: strOrNull(args?.projectId),
    phase: strOrNull(args?.phase),
  }
  const ops = [...state.ops, op]
  const dropped = ops.length > OPS_CAP ? ops.length - OPS_CAP : 0
  const counterKey = tool.startsWith('tsf_campaign_') ? 'campaign' : 'chain'
  return {
    ...state,
    ops: dropped > 0 ? ops.slice(dropped) : ops,
    counters: { ...state.counters, [counterKey]: state.counters[counterKey] + 1 },
  }
}

/** 折叠（纯同步；未知事件原样返回）。 */
export function applyRedblueEvent(state, event) {
  // PTC 派发：自带 isError，被拒绝的调用不物化。
  if (event?.type === 'tool/ptc-dispatch') {
    if (event.data?.isError === true) return state
    const args = argsOf(event)
    if (args === undefined) return state
    return materialize(state, event.data.name, args)
  }

  // 非 PTC：tool/call 只暂存，结果在 tool/result 判定（两阶段写入，防幽灵操作）。
  if (event?.type === 'tool/call') {
    const name = event.data?.name
    if (!isRedblueTool(name)) return state
    const args = argsOf(event)
    if (args === undefined) return state
    const callId = typeof event.data?.callId === 'string' ? event.data.callId : ''
    return { ...state, pending: { ...(state.pending ?? {}), [callId]: { tool: name, args } } }
  }

  if (event?.type === 'tool/result') {
    const callId = typeof (event.data?.toolCallId ?? event.data?.callId) === 'string' ? (event.data?.toolCallId ?? event.data?.callId) : ''
    const staged = state.pending?.[callId]
    if (staged === undefined) return state
    const pending = { ...state.pending }
    delete pending[callId]
    const failed = (event.data?.error !== undefined && event.data?.error !== null)
      || String(event.data?.message?.content?.[0]?.text ?? '').includes('ToolCallError')
    if (failed) return { ...state, pending }
    return materialize({ ...state, pending }, staged.tool, staged.args)
  }

  return state
}

/** 挂载标记：request/header 工具目录或首个本引擎调用即证明挂载。 */
export function provesRedblueMounted(event) {
  if (event?.type === 'tool/call' || event?.type === 'tool/ptc-dispatch') return isRedblueTool(event.data?.name)
  if (event?.type !== 'request/header') return false
  const tools = event.data?.header?.tools
  return Array.isArray(tools) && tools.some((tool) => isRedblueTool(tool?.name))
}

export function applyRedblueMounted(mounted, event) {
  if (mounted) return mounted
  return provesRedblueMounted(event)
}

/** 对外视图（剥 pending；plain JSON）。 */
export function viewRedblueState(state) {
  return { ops: state.ops, counters: state.counters }
}