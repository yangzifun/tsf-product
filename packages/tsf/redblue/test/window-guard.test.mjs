// P4 演练时间窗 guard 联动单测（与 P3 guard-state 同源扩展）：
// campaign active 且 now ∉ timeWindow → 网络执行类拒绝；窗口内/无 active 战役/
// 非 tsf 会话/只读本地工具 → 无意见（P3 既有口径不变）；拒绝落共享审计 sink。
// 跑法：node --no-warnings test/window-guard.test.mjs（需 pentest lib 已构建）
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, WINDOW_DENY_CODE } from '../src/index.js'
import { createCampaign, transitionCampaign } from '../src/campaign-store.js'
import {
  attachGuardAudit, campaignWindowVerdict, readCampaignSnapshot, campaignStoreFileOf,
} from '@deepseek-ai/dsh-tsf-pentest/guard-state'

const SESSION = 'session-window-test'
const PROJECT = 'proj-window'

let tmp
let savedEnv
let sqliteFile

/** 写 pentest 状态（会话密钥 + targets 快照）+ 战役库，env 隔离（照 guard.test 范式）。 */
function setupState() {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsf-redblue-window-'))
  sqliteFile = path.join(tmp, 'pentest-sessions.db')
  const stateFile = path.join(tmp, 'vulnhub.json')
  const sessionsFile = path.join(tmp, 'vulnhub-sessions.json')
  fs.writeFileSync(sessionsFile, JSON.stringify({
    [SESSION]: {
      baseUrl: 'http://10.0.1.113/api/v1', key: 'vh_testkey000000', keyId: 'k1', keyName: `TSF-${SESSION}`, projectId: PROJECT,
      roe: { authorizer: 'ACME 安全部', scope: '内网测试段', timeWindow: '2026-12-05/2026-12-12', contact: 'sec@acme.test' },
    },
  }), 'utf8')
  fs.writeFileSync(stateFile, JSON.stringify({
    baseUrl: 'http://10.0.1.113/api/v1',
    targets: { [PROJECT]: { targets: [{ name: '靶机', domains: ['target.example.com'], ipRanges: ['10.0.1.0/24'] }], fetchedAt: new Date().toISOString() } },
  }), 'utf8')
  savedEnv = { ...process.env }
  process.env.DSH_VULNHUB_STATE = stateFile
  process.env.DSH_VULNHUB_SESSIONS = sessionsFile
  process.env.DSH_PENTEST_DB = sqliteFile
  process.env.TSF_HOME = tmp
  process.env.DSH_VULNHUB_AUTOSYNC = '0'
}

/** 最小 mock ctx（照 guard.test：捕获 guard，effect 立即求值收 disposer）。 */
function mockCtx({ preset = 'tsf-redblue' } = {}) {
  const captured = { guard: null, disposers: [], services: {} }
  const ctx = {
    effect(factory) { const d = factory(); if (typeof d === 'function') captured.disposers.push(d); return d },
    get(name) {
      if (name === 'agentPresets') return { presetForSession: () => preset }
      return undefined
    },
    provide(name) { captured.services[name] = null },
    set(name, value) { captured.services[name] = value },
    tools: {
      guard(fn) { captured.guard = fn; return () => { captured.guard = null } },
      register() { return () => {} },
    },
    on() { return () => {} },
    inject() {},
  }
  return { ctx, captured }
}

const execOf = (name, args, callId = 'c1') => ({ name, arguments: args, callId, agent: { session: { id: SESSION } } })

/** 建战役并流转到指定状态（时间窗相对当前时间）。 */
function seedCampaign({ status = 'active', startOffsetMs = -3600_000, endOffsetMs = 3600_000, window = true } = {}) {
  const now = Date.now()
  const input = { projectId: PROJECT, phase: 'TA0001', objective: '时间窗演练' }
  if (window) {
    input.timeWindowStart = new Date(now + startOffsetMs).toISOString()
    input.timeWindowEnd = new Date(now + endOffsetMs).toISOString()
  }
  const created = createCampaign(input, { sqliteFile })
  assert.equal(created.ok, true)
  if (status !== 'draft') {
    if (status === 'paused' || status === 'closed') {
      transitionCampaign(created.campaign.id, 'active', { sqliteFile })
      transitionCampaign(created.campaign.id, status === 'paused' ? 'paused' : 'closed', { sqliteFile })
    } else {
      transitionCampaign(created.campaign.id, status, { sqliteFile })
    }
  }
  return created.campaign
}

beforeEach(() => { setupState() })
afterEach(() => {
  process.env = savedEnv
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ }
})

test('同源路径：campaignStoreFileOf 尊重 DSH_PENTEST_DB（与 pentest 副本库同文件）', () => {
  assert.equal(campaignStoreFileOf(), sqliteFile)
})

test('active 战役窗口内：网络执行类无意见（P3 口径不变）', () => {
  seedCampaign({ status: 'active' })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' })), undefined)
  assert.equal(captured.guard(execOf('pwsh', { command: 'curl http://10.0.1.55/' })), undefined)
})

test('active 战役窗口外：网络执行类拒绝 + 共享审计留痕（code/campaignIds）', () => {
  const campaign = seedCampaign({ status: 'active', startOffsetMs: -7200_000, endOffsetMs: -3600_000 })
  const records = []
  const detach = attachGuardAudit((record) => records.push(record))
  try {
    const { ctx, captured } = mockCtx()
    apply(ctx, {})
    const denial = captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' }))
    assert.ok(denial)
    assert.equal(denial.info.code, WINDOW_DENY_CODE)
    assert.ok(denial.reason.includes(campaign.id))
    const audited = records.find((record) => record.kind === 'guard-deny' && record.code === WINDOW_DENY_CODE)
    assert.ok(audited)
    assert.equal(audited.projectId, PROJECT)
    assert.deepEqual(audited.campaignIds, [campaign.id])
    assert.ok(!JSON.stringify(records).includes('vh_testkey'))
  } finally {
    detach()
  }
})

test('窗口未开始同样拒绝（[start,end) 半开区间；end 当刻已出窗）', () => {
  seedCampaign({ status: 'active', startOffsetMs: 3600_000, endOffsetMs: 7200_000 })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/' }))?.info?.code, WINDOW_DENY_CODE)
  // 边界纯函数：now == end → 出窗；now == start → 在窗。
  const campaign = { id: 'c', status: 'active', timeWindowStart: '2026-12-05T00:00:00Z', timeWindowEnd: '2026-12-12T00:00:00Z' }
  const start = Date.parse(campaign.timeWindowStart)
  const end = Date.parse(campaign.timeWindowEnd)
  assert.equal(campaignWindowVerdict([campaign], start), null)
  assert.ok(campaignWindowVerdict([campaign], end))
  assert.ok(campaignWindowVerdict([campaign], end - 1) === null)
})

test('draft/paused/closed 战役不施加时间约束（只有 active 门禁）', () => {
  for (const status of ['draft', 'paused', 'closed']) {
    seedCampaign({ status, startOffsetMs: -7200_000, endOffsetMs: -3600_000 })
  }
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/' })), undefined)
})

test('无时间窗的 active 战役不约束；无战役 → 无意见', () => {
  seedCampaign({ status: 'active', window: false })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/' })), undefined)
  assert.equal(campaignWindowVerdict([]), null)
  assert.equal(campaignWindowVerdict([{ id: 'x', status: 'active' }]), null)
})

test('多 active 战役保守 fail-closed：任一窗口排除当前时间即拒绝', () => {
  seedCampaign({ status: 'active' }) // 窗口内
  const outside = seedCampaign({ status: 'active', startOffsetMs: -7200_000, endOffsetMs: -3600_000 })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  const denial = captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/' }))
  assert.equal(denial?.info?.code, WINDOW_DENY_CODE)
  assert.ok(denial.reason.includes(outside.id))
})

test('门控：非 tsf 会话 / 只读本地工具 / 平台提交类 → 无意见', () => {
  seedCampaign({ status: 'active', startOffsetMs: -7200_000, endOffsetMs: -3600_000 })
  const nonTsf = mockCtx({ preset: 'standard' })
  apply(nonTsf.ctx, {})
  assert.equal(nonTsf.captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/' })), undefined)
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.equal(captured.guard(execOf('read', { file_path: 'x' })), undefined)
  assert.equal(captured.guard(execOf('pwsh', { command: 'Get-ChildItem' })), undefined)
  assert.equal(captured.guard(execOf('pentest_vulnhub_push_vuln', {})), undefined)
})

test('windowGuard:false 配置关闭时间窗判定（P3 门禁不受影响）', () => {
  seedCampaign({ status: 'active', startOffsetMs: -7200_000, endOffsetMs: -3600_000 })
  const { ctx, captured } = mockCtx()
  apply(ctx, { windowGuard: false })
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/' })), undefined)
})

test('快照读取：readCampaignSnapshot 按项目过滤；坏库降级 []（绝不抛）', () => {
  const campaign = seedCampaign({ status: 'active' })
  createCampaign({ projectId: 'proj-other', phase: 'TA0002', objective: '别的项目' }, { sqliteFile })
  const snapshot = readCampaignSnapshot(PROJECT)
  assert.equal(snapshot.length, 1)
  assert.equal(snapshot[0].id, campaign.id)
  assert.deepEqual(readCampaignSnapshot('proj-absent'), [])
  assert.deepEqual(readCampaignSnapshot(PROJECT, { sqliteFile: path.join(tmp, 'nope.db') }), [])
  assert.deepEqual(readCampaignSnapshot(''), [])
})

test('宿主服务：apply 提供 redblueCampaigns（typert 面板数据源）+ disposer 收齐', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.ok(captured.services.redblueCampaigns)
  assert.equal(typeof captured.services.redblueCampaigns.board, 'function')
  assert.equal(typeof captured.services.redblueCampaigns.coverage, 'function')
  assert.equal(typeof captured.services.redblueCampaigns.campaigns, 'function')
  assert.ok(captured.disposers.length >= 1)
  for (const dispose of captured.disposers) dispose()
  assert.equal(captured.guard, null)
})