import React from 'react'
// typert 契约单一真源（纯数据，esbuild 打进工件）：host lib/typert.host.js 的
// invocations 与下面的 descriptors 都从这一份派生（照 pentest P2-2 范式）。
import { REDBLUE_TYPERT_MANIFEST } from './typert-manifest.js'
import zhLocale from '../locale/zh.json'
import enLocale from '../locale/en.json'

// 客户端 typert codec 要带 schema：宿主 zod 在不在模块白名单里运行时探测，
// 探测不到退回空清单（面板显示通道提示），语义与 pentest 客户端一致。
let zod = undefined
try { zod = require('zod') } catch { zod = undefined }

const { useCallback, useState } = React
const h = React.createElement

// ── UI locale（有意子集：导航 + 三态文案；其余中文硬编码，产品口径）──────────
const UI_LOCALE_NS = 'tsfRedblue'
let uiTranslate = null
function uiText(key, fallback) {
  if (uiTranslate !== null) {
    try {
      const value = uiTranslate(key)
      if (typeof value === 'string' && value !== '' && value !== key) return value
    } catch { /* locale 服务异常：回落中文 */ }
  }
  return fallback
}

// ── 注册门控（复制 pentest client 的 markup 改前缀；不 require 宿主 client 包）──
// 判定只看预设 id：tsf-* 前缀（tsf-pentest / tsf-redblue 及后续 TSF 系变体都命中）；
// 子会话继承父预设 ⇒ 同一个 id 命中（parentId 向上兜底覆盖投影未就绪的瞬间）。
const TSF_PRESET_PREFIX = 'tsf-'

function currentSessionOf(snapshot) {
  if (snapshot === undefined || snapshot === null) return undefined
  if (snapshot.current !== undefined) return snapshot.current
  const entry = Object.entries(snapshot.byId ?? {})
    .find(([, row]) => (row?.retainedBy?.mainView ?? 0) > 0)
  return entry === undefined ? undefined : entry[0]
}

function presetOf(row) {
  const projected = row?.projectionValues?.agentPreset
  if (typeof projected === 'string') return projected
  return row?.agentPreset
}

function isTsfSession(snapshot, sessionId) {
  let cursor = sessionId
  const seen = new Set()
  while (cursor !== undefined && cursor !== null && !seen.has(cursor)) {
    seen.add(cursor)
    const row = snapshot?.byId?.[cursor]
    if (row === undefined || row === null) return false
    const preset = presetOf(row)
    if (typeof preset === 'string' && preset.startsWith(TSF_PRESET_PREFIX)) return true
    cursor = row.parentId
  }
  return false
}

// 当前会话 id（视图在模块作用域，拿不到 apply 闭包）。
const liveSession = { id: null }

// ── typert 存储通道（redblueCampaigns 只读服务；照 pentest mountStorageChannel）──
const channel = { tried: false, api: null, error: '' }

function unwrapRemote(result) {
  if (result === null || result === undefined) return null
  if (typeof result === 'object' && 'ok' in result) return result.ok === true ? (result.value ?? null) : null
  return result
}

const strictCodec = (name) => {
  if (zod === undefined || zod.z === undefined) return undefined
  const schema = zod.z.any()
  return {
    mode: 'strict',
    typeSymbol: `@deepseek-ai/dsh-tsf-redblue#${name}`,
    schema,
    create: () => schema,
  }
}
const jsonParam = (name, typeName) => ({ name, wire: name, source: 'json', codec: strictCodec(typeName) })
const remoteDescriptor = (method, parameters, resultName) => ({
  id: `@deepseek-ai/dsh-tsf-redblue#redblueCampaigns/${method}`,
  service: 'redblueCampaigns',
  namespace: 'redblueCampaigns',
  method,
  invocation: { kind: 'direct' },
  parameters,
  result: strictCodec(resultName),
})

const CLIENT_TYPERT = {
  package: REDBLUE_TYPERT_MANIFEST.package,
  descriptors: REDBLUE_TYPERT_MANIFEST.methods.map((entry) => remoteDescriptor(
    entry.method,
    entry.params.map((param) => jsonParam(param.wire, param.type)),
    entry.result,
  )),
}

function mountChannel(ctx) {
  if (channel.tried) return
  channel.tried = true
  let waited = 0
  const findGateway = () => {
    for (const key of ['remote', 'typert', 'typertRegistry', 'clientTypert', 'remoteAccess']) {
      try {
        const candidate = ctx.get?.(key)
        if (candidate !== undefined && candidate !== null && typeof candidate.$mount === 'function') return candidate
      } catch { /* 该键不可用，继续试下一个 */ }
    }
    return undefined
  }
  const startMount = (remote) => {
    try {
      Promise.resolve(remote.$mount(CLIENT_TYPERT))
        .then((dispose) => {
          if (typeof dispose === 'function' && typeof ctx.effect === 'function') {
            ctx.effect(() => () => dispose(), '@deepseek-ai/dsh-tsf-redblue: remote contribution')
          }
          let attempts = 0
          const poll = () => {
            attempts += 1
            const api = ctx.get?.('remote.redblueCampaigns') ?? ctx.get?.('remote.@deepseek-ai/dsh-tsf-redblue')?.redblueCampaigns
            if (api !== undefined && api !== null && typeof api.board === 'function') {
              channel.api = api
              channel.error = ''
              return
            }
            if (attempts >= 12) {
              channel.error = '挂载成功但 12 次轮询仍取不到 remote.redblueCampaigns（host 未提供该服务？）'
              return
            }
            setTimeout(poll, 400)
          }
          poll()
        })
        .catch((error) => { channel.error = `$mount 失败: ${error?.message ?? error}` })
    } catch (error) { channel.error = `$mount 抛错: ${error?.message ?? error}` }
  }
  const waitForGateway = () => {
    const found = findGateway()
    if (found !== undefined) { startMount(found); return }
    waited += 400
    if (waited >= 15000) {
      channel.error = `等了 ${Math.round(waited / 1000)}s 仍没找到网关客户端服务（redblueCampaigns 通道未挂载）`
      return
    }
    setTimeout(waitForGateway, 400)
  }
  waitForGateway()
}

// ── 战役状态/时间窗展示口径 ──────────────────────────────────────────────────
const STATUS_LABEL = { draft: '草稿', active: '进行中', paused: '已暂停', closed: '已结束' }
const STATUS_TONE = {
  draft: 'var(--tsf-rb-tone-neutral, #57606a)',
  active: 'var(--tsf-rb-success, #237804)',
  paused: 'var(--tsf-rb-warn, #ad6800)',
  closed: 'var(--tsf-rb-tone-muted, #6e7781)',
}

/** active 战役的当前时间窗判定（与 guard-state campaignWindowVerdict 同口径 [start,end)）。 */
function windowStateOf(campaign, nowMs) {
  if (campaign?.status !== 'active') return null
  const start = Date.parse(campaign.timeWindowStart ?? '')
  const end = Date.parse(campaign.timeWindowEnd ?? '')
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { key: 'unbounded', label: '未设时间窗' }
  if (nowMs < start) return { key: 'before', label: '窗口未开始' }
  if (nowMs >= end) return { key: 'after', label: '窗口已结束' }
  return { key: 'inside', label: '窗口内' }
}

const fmtWindow = (campaign) => {
  if (!campaign?.timeWindowStart || !campaign?.timeWindowEnd) return '时间窗未设'
  return `${String(campaign.timeWindowStart).replace('T', ' ').replace(/\.\d+Z$/, 'Z')} ~ ${String(campaign.timeWindowEnd).replace('T', ' ').replace(/\.\d+Z$/, 'Z')}`
}

// ── 渲染边界（照 pentest withBoundary：单面板崩溃不拖垮会话视图）──────────────
class PanelBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    if (this.state.error !== null) {
      return h('div', { className: 'dxh-rb-empty' }, `战役面板渲染失败：${this.state.error?.message ?? String(this.state.error)}`)
    }
    return this.props.children ?? null
  }
}
function withBoundary(Inner) {
  return function Guarded(props) {
    return h(PanelBoundary, null, h(Inner, props))
  }
}

// ── 战役面板（阶段看板 × 链归属 + ATT&CK 覆盖矩阵）────────────────────────────
function CampaignPanel() {
  const [view, setView] = useState({ loading: true, board: null, coverage: null, overview: null, error: '', channelError: '' })
  const [tick, setTick] = useState(0)
  const sessionId = liveSession.id

  const load = useCallback(async () => {
    const api = channel.api
    if (api === null || api === undefined) {
      setView({ loading: false, board: null, coverage: null, overview: null, error: '', channelError: channel.error || '存储通道未挂载：宿主 redblueCampaigns 服务不可用（TSF_REDBLUE_TYPERT=0 或宿主未接线）。' })
      return
    }
    if (typeof sessionId !== 'string' || sessionId === '') {
      setView({ loading: false, board: null, coverage: null, overview: null, error: '当前会话不可用：切到一条 TSF 会话再查看战役。', channelError: '' })
      return
    }
    setView((prev) => ({ ...prev, loading: true }))
    try {
      const [boardRaw, coverageRaw, overviewRaw] = await Promise.all([
        api.board(sessionId),
        api.coverage(sessionId),
        api.campaigns(JSON.stringify({})),
      ])
      const board = unwrapRemote(boardRaw)
      const coverage = unwrapRemote(coverageRaw)
      const overview = unwrapRemote(overviewRaw)
      setView({
        loading: false,
        board,
        coverage,
        overview,
        error: board === null || coverage === null ? '战役数据读取失败（存储通道返回 ok:false）。点「刷新」重试。' : '',
        channelError: '',
      })
    } catch (error) {
      setView((prev) => ({ ...prev, loading: false, error: `战役数据读取异常：${error?.message ?? error}` }))
    }
  }, [sessionId, tick])

  React.useEffect(() => { load() }, [load])
  // 15s 自动刷新（与平台轮询器同节奏；时间窗状态随时间变化）。测试 harness 桩掉 interval。
  React.useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 15000)
    return () => clearInterval(timer)
  }, [])

  const refresh = () => setTick((value) => value + 1)

  if (view.loading && view.board === null) {
    return h('div', { className: 'dxh-rb-root' }, h('div', { className: 'dxh-rb-empty' }, '战役数据加载中…'))
  }
  if (view.channelError !== '') {
    return h('div', { className: 'dxh-rb-root' },
      h('div', { className: 'dxh-rb-notice is-warn' }, view.channelError),
      h('button', { type: 'button', className: 'dxh-rb-btn', onClick: refresh }, '重试挂载'))
  }

  const board = view.board
  const coverage = view.coverage
  const overview = view.overview
  const nowMs = Date.now()
  const totals = board?.totals ?? { campaigns: 0, activeCampaigns: 0, chains: 0, assignedChains: 0, unassignedChains: 0 }
  const overviewCounts = { draft: 0, active: 0, paused: 0, closed: 0 }
  for (const campaign of Array.isArray(overview?.campaigns) ? overview.campaigns : []) {
    if (campaign?.status in overviewCounts) overviewCounts[campaign.status] += 1
  }

  return h('div', { className: 'dxh-rb-root' },
    // 头部：项目归属 + 工作区战役状态摘要 + 刷新
    h('div', { className: 'dxh-rb-head' },
      h('span', { className: 'dxh-rb-title' }, uiText('nav.campaigns', '战役')),
      h('span', { className: 'dxh-rb-sub' }, board?.projectId ? `项目 ${board.projectId}` : '未绑定项目（全量视图）'),
      h('span', { className: 'dxh-rb-chips' },
        ['draft', 'active', 'paused', 'closed'].map((status) => h('span', {
          key: status,
          className: 'dxh-rb-chip',
          style: { color: STATUS_TONE[status], borderColor: 'currentColor' },
          title: `工作区全部战役（跨项目）：${STATUS_LABEL[status]}`,
        }, `${STATUS_LABEL[status]} ${overviewCounts[status]}`))),
      h('span', { className: 'dxh-rb-sub' }, `链 ${totals.chains} · 已归属 ${totals.assignedChains} · 未归属 ${totals.unassignedChains}`),
      h('button', { type: 'button', className: 'dxh-rb-btn', onClick: refresh, disabled: view.loading }, view.loading ? '刷新中…' : '刷新')),

    view.error !== '' ? h('div', { className: 'dxh-rb-notice is-error' }, view.error) : null,
    typeof board?.hint === 'string' && board.hint !== '' ? h('div', { className: 'dxh-rb-notice' }, board.hint) : null,

    // 阶段看板：14 ATT&CK 战术列 × 战役卡片 × 归属链
    h('div', { className: 'dxh-rb-section-label' }, uiText('title.board', '阶段看板'), h('span', { className: 'dxh-rb-hint' }, 'campaign phase × 链归属（链战术集合含战役 phase 即归属；本地派生，中台零改动）')),
    h('div', { className: 'dxh-rb-board' },
      (board?.phases ?? []).map((phase) => h('div', { key: phase.phase, className: 'dxh-rb-col' },
        h('div', { className: 'dxh-rb-col-head' },
          h('span', { className: 'dxh-rb-col-title', title: phase.phase }, phase.label),
          h('span', { className: 'dxh-rb-col-count' }, `${phase.campaignCount} 战役 · ${phase.chainCount} 链`)),
        phase.campaigns.length === 0
          ? h('div', { className: 'dxh-rb-col-empty' }, '—')
          : phase.campaigns.map((campaign) => {
            const windowState = windowStateOf(campaign, nowMs)
            return h('div', { key: campaign.id, className: 'dxh-rb-card', style: { borderLeftColor: STATUS_TONE[campaign.status] ?? STATUS_TONE.draft } },
              h('div', { className: 'dxh-rb-card-head' },
                h('span', { className: 'dxh-rb-card-id', title: campaign.id }, campaign.id.slice(0, 13)),
                h('span', { className: 'dxh-rb-chip', style: { color: STATUS_TONE[campaign.status] ?? STATUS_TONE.draft, borderColor: 'currentColor' } }, STATUS_LABEL[campaign.status] ?? campaign.status)),
              h('div', { className: 'dxh-rb-card-objective', title: campaign.objective }, campaign.objective),
              h('div', { className: 'dxh-rb-card-meta' }, fmtWindow(campaign)),
              windowState === null ? null : h('div', {
                className: `dxh-rb-card-meta dxh-rb-window is-${windowState.key}`,
              }, windowState.label),
              typeof campaign.roeRef === 'string' && campaign.roeRef !== '' ? h('div', { className: 'dxh-rb-card-meta', title: campaign.roeRef }, `RoE: ${campaign.roeRef}`) : null,
              campaign.chains.length === 0 ? null : h('div', { className: 'dxh-rb-card-chains' },
                campaign.chains.map((chain) => h('span', {
                  key: chain.id || chain.externalId,
                  className: 'dxh-rb-chainchip',
                  title: `${chain.name}（${chain.stepCount} 步）`,
                }, chain.platformChainCode !== '' ? chain.platformChainCode : (chain.id || '本地链'))))
          )})))),

    // 未归属链
    (board?.unassigned ?? []).length === 0 ? null : h('div', { className: 'dxh-rb-unassigned' },
      h('span', { className: 'dxh-rb-section-label' }, '未归属链'),
      h('span', { className: 'dxh-rb-hint' }, '战术不匹配任何战役 phase（或尚无战役）——建战役/调整 phase 后自动归属'),
      h('div', { className: 'dxh-rb-card-chains' },
        board.unassigned.map((chain) => h('span', {
          key: chain.id || chain.externalId,
          className: 'dxh-rb-chainchip',
          title: `${chain.name} · ${chain.attackTactics.join(' / ') || '无战术标注'}`,
        }, `${chain.platformChainCode !== '' ? chain.platformChainCode : (chain.id || '本地链')} · ${chain.attackTactics.length} 战术`)))),

    // ATT&CK 覆盖矩阵
    h('div', { className: 'dxh-rb-section-label' }, uiText('title.coverage', 'ATT&CK 覆盖矩阵'),
      h('span', { className: 'dxh-rb-hint' }, coverage ? `战术 ${coverage.totals.tacticsCovered}/${coverage.totals.tacticsTotal} 覆盖 · 步骤已执行 ${coverage.totals.stepsExecuted} / 已验证 ${coverage.totals.stepsVerified} · 技术已执行 ${coverage.totals.techniquesExecuted} / 已验证 ${coverage.totals.techniquesVerified}` : '')),
    h('div', { className: 'dxh-rb-legend' },
      h('span', { className: 'dxh-rb-chip is-verified' }, uiText('status.verified', '已验证')),
      h('span', { className: 'dxh-rb-chip is-executed' }, uiText('status.executed', '已执行')),
      h('span', { className: 'dxh-rb-chip is-uncovered' }, uiText('status.uncovered', '未覆盖')),
      h('span', { className: 'dxh-rb-hint' }, '已验证=步骤 verification+实证（响应报文/步骤证据）或整链平台 validated/delivered')),
    h('div', { className: 'dxh-rb-matrix' },
      h('div', { className: 'dxh-rb-matrix-head' },
        h('span', { className: 'dxh-rb-matrix-tactic' }, '战术'),
        h('span', { className: 'dxh-rb-matrix-state' }, '覆盖'),
        h('span', { className: 'dxh-rb-matrix-techs' }, '技术（编号 · 已执行/已验证 · 链）')),
      (coverage?.matrix ?? []).map((row) => h('div', { key: row.tactic, className: `dxh-rb-matrix-row${row.covered ? '' : ' is-uncovered'}` },
        h('span', { className: 'dxh-rb-matrix-tactic', title: row.tactic }, `${row.label}`),
        h('span', { className: 'dxh-rb-matrix-state' },
          row.covered
            ? h('span', { className: `dxh-rb-chip ${row.verified > 0 ? 'is-verified' : 'is-executed'}` }, row.verified > 0 ? `${uiText('status.verified', '已验证')} ${row.verified}/${row.executed}` : `${uiText('status.executed', '已执行')} ${row.executed}`)
            : h('span', { className: 'dxh-rb-chip is-uncovered' }, uiText('status.uncovered', '未覆盖'))),
        h('span', { className: 'dxh-rb-matrix-techs' },
          row.techniques.length === 0 ? h('span', { className: 'dxh-rb-hint' }, '—') : row.techniques.map((tech) => h('span', {
            key: tech.technique || '(none)',
            className: `dxh-rb-techchip${tech.verified > 0 ? ' is-verified' : ''}`,
            title: `${tech.label} · 链 ${tech.chains.join(', ') || '—'}`,
          }, `${tech.technique || '未标编号'} · ${tech.executed}/${tech.verified}`)))))))
}

// ── 样式（主题 token --dsw-alias-*；自有前缀 dxh-rb-*，深浅色由宿主 token 驱动）──
const CSS = `
.dxh-rb-root{display:flex;flex-direction:column;gap:10px;padding:14px 18px;min-height:0;height:100%;box-sizing:border-box;color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-base,transparent);font-size:13px;line-height:1.55;overflow:auto;
  --tsf-rb-success:#237804;--tsf-rb-warn:#ad6800;--tsf-rb-danger:#cf1322;--tsf-rb-accent:#0958d9;
  --tsf-rb-tone-neutral:#57606a;--tsf-rb-tone-muted:#6e7781}
.dxh-rb-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dxh-rb-title{font-size:15px;font-weight:600}
.dxh-rb-sub{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dxh-rb-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b8fa3);font-weight:400}
.dxh-rb-chips{display:flex;gap:6px;flex-wrap:wrap}
.dxh-rb-chip{display:inline-block;font-size:11px;font-weight:600;padding:1px 8px;border:1px solid currentColor;border-radius:999px;white-space:nowrap}
.dxh-rb-chip.is-verified{color:var(--tsf-rb-success,#237804)}
.dxh-rb-chip.is-executed{color:var(--tsf-rb-warn,#ad6800)}
.dxh-rb-chip.is-uncovered{color:var(--tsf-rb-tone-muted,#6e7781)}
.dxh-rb-btn{border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35));background:transparent;color:inherit;font:inherit;font-size:12px;padding:3px 12px;border-radius:6px;cursor:pointer;margin-left:auto}
.dxh-rb-btn:disabled{opacity:.5;cursor:default}
.dxh-rb-notice{padding:6px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dxh-rb-notice.is-warn{border-color:rgba(250,173,20,.45);color:var(--tsf-rb-warn,#ad6800)}
.dxh-rb-notice.is-error{border-color:rgba(255,77,79,.45);color:var(--tsf-rb-danger,#cf1322)}
.dxh-rb-empty{padding:28px 8px;color:var(--dsw-alias-label-tertiary,#8b8fa3)}
.dxh-rb-section-label{display:flex;align-items:baseline;gap:8px;font-size:12px;font-weight:600;letter-spacing:.04em;margin-top:4px}
.dxh-rb-board{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;align-items:flex-start}
.dxh-rb-col{flex:0 0 190px;min-width:190px;display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:9px;padding:8px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.03))}
.dxh-rb-col-head{display:flex;flex-direction:column;gap:2px}
.dxh-rb-col-title{font-size:12px;font-weight:600}
.dxh-rb-col-count{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b8fa3)}
.dxh-rb-col-empty{font-size:12px;color:var(--dsw-alias-label-tertiary,#8b8fa3);text-align:center;padding:6px 0}
.dxh-rb-card{display:flex;flex-direction:column;gap:4px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));border-left:3px solid #8b8fa3;border-radius:8px;padding:6px 8px;background:var(--dsw-alias-bg-base,transparent)}
.dxh-rb-card-head{display:flex;align-items:center;justify-content:space-between;gap:6px}
.dxh-rb-card-id{font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--dsw-alias-label-tertiary,#8b8fa3)}
.dxh-rb-card-objective{font-size:12px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.dxh-rb-card-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);overflow-wrap:anywhere}
.dxh-rb-window.is-inside{color:var(--tsf-rb-success,#237804)}
.dxh-rb-window.is-before,.dxh-rb-window.is-after{color:var(--tsf-rb-danger,#cf1322);font-weight:600}
.dxh-rb-window.is-unbounded{color:var(--tsf-rb-warn,#ad6800)}
.dxh-rb-card-chains{display:flex;gap:4px;flex-wrap:wrap}
.dxh-rb-chainchip{font-size:10px;padding:1px 6px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:999px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap}
.dxh-rb-unassigned{display:flex;flex-direction:column;gap:4px}
.dxh-rb-legend{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dxh-rb-matrix{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:9px;overflow:hidden}
.dxh-rb-matrix-head,.dxh-rb-matrix-row{display:grid;grid-template-columns:110px 130px 1fr;gap:8px;padding:5px 10px;align-items:center}
.dxh-rb-matrix-head{font-size:11px;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary,#8b8fa3);background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.05));border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22))}
.dxh-rb-matrix-row{border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.12))}
.dxh-rb-matrix-row:last-child{border-bottom:0}
.dxh-rb-matrix-row.is-uncovered{opacity:.62}
.dxh-rb-matrix-tactic{font-size:12px;font-weight:600}
.dxh-rb-matrix-techs{display:flex;gap:4px;flex-wrap:wrap}
.dxh-rb-techchip{font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:1px 6px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:6px;color:var(--tsf-rb-warn,#ad6800);white-space:nowrap}
.dxh-rb-techchip.is-verified{color:var(--tsf-rb-success,#237804);border-color:currentColor}
`

// 挂载失败后「重试挂载」要用同一个 ctx；apply 时记下来。
let hostCtx = null

export default {
  // 只硬依赖 slots：sessions 在部分界面还没就绪，硬依赖会让整个客户端插件不激活。
  inject: ['slots'],
  apply(ctx) {
    hostCtx = ctx
    const diag = { at: new Date().toISOString(), version: '0.2.2-rc.5', seats: [], errors: [] }
    try { window.__tsfRedblueDiag = diag } catch { /* 非浏览器环境（测试）忽略 */ }
    const probe = (seat, run) => {
      try {
        const dispose = run()
        diag.seats.push({ seat, ok: true })
        return dispose
      } catch (error) {
        diag.errors.push({ seat, error: String(error?.message ?? error) })
        return undefined
      }
    }
    probe('locale', () => {
      const locale = ctx.locale ?? (typeof ctx.get === 'function' ? ctx.get('locale') : undefined)
      if (locale === undefined || locale === null || typeof locale.register !== 'function' || typeof locale.bind !== 'function') return undefined
      return ctx.effect(() => {
        const dispose = locale.register(UI_LOCALE_NS, { zh: zhLocale.ui, en: enLocale.ui })
        uiTranslate = locale.bind(UI_LOCALE_NS)
        return () => {
          uiTranslate = null
          if (typeof dispose === 'function') dispose()
        }
      }, 'tsf-redblue: locale dictionary')
    })
    mountChannel(ctx)
    ctx.effect(() => {
      const style = document.createElement('style')
      style.dataset.plugin = '@deepseek-ai/dsh-tsf-redblue'
      style.textContent = CSS
      document.head.appendChild(style)
      return () => { style.remove() }
    }, 'tsf-redblue: panel styles')

    // 「战役」视图：conversation.view slot order 9（tsf-* 门控；排在 pentest
    // 洞察 5 / 漏洞 6 / 攻击链路 7 / 设置 8 之后）。会话切换跟随重注册。
    ctx.slots.inject('conversation.view', () => {
      let disposeEntries = []
      let sessionId
      let sessionTsf

      const disposeAll = () => {
        for (const off of disposeEntries) {
          try { off?.() } catch { /* 单个视图 dispose 失败不影响另一个 */ }
        }
        disposeEntries = []
      }

      const sync = () => {
        const sessions = ctx.get?.('sessions') ?? ctx.sessions
        if (sessions?.list === undefined) return
        const snapshot = sessions.list.getSnapshot()
        const current = currentSessionOf(snapshot)
        const tsf = current === undefined ? undefined : isTsfSession(snapshot, current)
        liveSession.id = current ?? null
        if (current === sessionId && tsf === sessionTsf) return
        disposeAll()
        sessionId = current
        sessionTsf = tsf
        if (current === undefined || tsf !== true) return
        disposeEntries = [
          ctx.slots.register({
            name: 'conversation.view',
            id: 'redblue-campaigns',
            order: 9,
            label: () => uiText('nav.campaigns', '战役'),
          }, withBoundary(CampaignPanel)),
        ]
      }

      sync()
      const sessions = ctx.get?.('sessions') ?? ctx.sessions
      const offList = typeof sessions?.list?.subscribe === 'function' ? sessions.list.subscribe(sync) : () => {}
      return () => {
        offList()
        disposeAll()
      }
    })
  },
}