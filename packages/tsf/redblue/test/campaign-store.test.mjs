// P4 战役实体单测：状态机 / 时间窗校验 / phase 归一 / CRUD / 降级。
// 跑法：node --no-warnings test/campaign-store.test.mjs
// 隔离：全部经 options.sqliteFile 显式临时库（不继承真实 env 覆盖键）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  ensureCampaignStore, createCampaign, listCampaigns, getCampaign, updateCampaign, transitionCampaign,
  CAMPAIGN_STATUSES, CAMPAIGN_TRANSITIONS, normalizePhase, phaseLabelOf, normalizeWindow,
} from '../src/campaign-store.js'
import { CAMPAIGNS_TABLE } from '@deepseek-ai/dsh-tsf-pentest/guard-state'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tsf-redblue-store-'))
const dbOf = (dir) => path.join(dir, 'pentest-sessions.db')

const INPUT = {
  projectId: 'proj-1',
  phase: 'TA0001',
  objective: '验证外网入口初始访问可行性',
  timeWindowStart: '2026-12-05T00:00:00Z',
  timeWindowEnd: '2026-12-12T00:00:00Z',
  roeRef: 'RoE-2026-12',
}

test('建库建表幂等（u_tsf_campaigns + projectId 索引；重复 ensure 不丢行）', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  const first = ensureCampaignStore({ sqliteFile })
  assert.equal(first.ok, true)
  assert.equal(first.created, true)
  const created = createCampaign(INPUT, { sqliteFile })
  assert.equal(created.ok, true)
  const second = ensureCampaignStore({ sqliteFile })
  assert.equal(second.ok, true)
  assert.equal(second.created, false)
  assert.equal(listCampaigns({}, { sqliteFile }).count, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('phase 归一：TA 编号（大小写）/ slug / 中文名 → 标准编号；非法 → null', () => {
  assert.equal(normalizePhase('ta0006'), 'TA0006')
  assert.equal(normalizePhase('initial-access'), 'TA0001')
  assert.equal(normalizePhase('lateral-movement'), 'TA0008')
  assert.equal(normalizePhase('命令与控制'), 'TA0011')
  assert.equal(normalizePhase('侦察'), 'TA0043')
  assert.equal(normalizePhase('TA9999'), null)
  assert.equal(normalizePhase('not-a-tactic'), null)
  assert.equal(normalizePhase(''), null)
  assert.equal(phaseLabelOf('TA0001'), 'TA0001 初始访问')
})

test('创建校验：projectId/phase/objective 必填；时间窗成对且 start<end', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  assert.equal(createCampaign({ ...INPUT, projectId: '' }, { sqliteFile }).code, 'CAMPAIGN_PROJECT_REQUIRED')
  assert.equal(createCampaign({ ...INPUT, phase: 'TA9999' }, { sqliteFile }).code, 'CAMPAIGN_INVALID_PHASE')
  assert.equal(createCampaign({ ...INPUT, objective: '  ' }, { sqliteFile }).code, 'CAMPAIGN_OBJECTIVE_REQUIRED')
  assert.equal(createCampaign({ ...INPUT, timeWindowEnd: '' }, { sqliteFile }).code, 'CAMPAIGN_WINDOW_INVALID')
  assert.equal(createCampaign({ ...INPUT, timeWindowStart: '2026-12-12T00:00:00Z' }, { sqliteFile }).code, 'CAMPAIGN_WINDOW_INVALID')
  assert.equal(createCampaign({ ...INPUT, timeWindowStart: 'not-a-date' }, { sqliteFile }).code, 'CAMPAIGN_WINDOW_INVALID')
  // 无时间窗合法（不施加时间约束）。
  const unbounded = createCampaign({ projectId: 'p', phase: 'TA0002', objective: '执行阶段演练' }, { sqliteFile })
  assert.equal(unbounded.ok, true)
  assert.equal(unbounded.campaign.timeWindowStart, null)
  assert.equal(unbounded.campaign.timeWindowEnd, null)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('创建成功：恒 draft / camp- id / ISO 时间窗规整 / createdAt=updatedAt', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  const { ok, campaign } = createCampaign({ ...INPUT, phase: 'initial-access', timeWindowStart: '2026-12-05T08:00:00+08:00' }, { sqliteFile })
  assert.equal(ok, true)
  assert.ok(campaign.id.startsWith('camp-'))
  assert.equal(campaign.phase, 'TA0001')
  assert.equal(campaign.status, 'draft')
  assert.equal(campaign.timeWindowStart, '2026-12-05T00:00:00.000Z')
  assert.equal(campaign.createdAt, campaign.updatedAt)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('list/get：项目/状态过滤；未知 id → CAMPAIGN_NOT_FOUND；无库降级空列表', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  const a = createCampaign(INPUT, { sqliteFile }).campaign
  const b = createCampaign({ ...INPUT, projectId: 'proj-2', phase: 'TA0008' }, { sqliteFile }).campaign
  transitionCampaign(a.id, 'active', { sqliteFile })
  assert.equal(listCampaigns({ projectId: 'proj-1' }, { sqliteFile }).count, 1)
  assert.equal(listCampaigns({ projectId: 'proj-1', status: 'active' }, { sqliteFile }).count, 1)
  assert.equal(listCampaigns({ status: 'draft' }, { sqliteFile }).count, 1)
  assert.equal(listCampaigns({ status: 'bogus' }, { sqliteFile }).code, 'CAMPAIGN_INVALID_STATUS')
  assert.equal(listCampaigns({}, { sqliteFile }).count, 2)
  assert.equal(getCampaign(b.id, { sqliteFile }).campaign.projectId, 'proj-2')
  assert.equal(getCampaign('camp-nope', { sqliteFile }).code, 'CAMPAIGN_NOT_FOUND')
  assert.equal(listCampaigns({}, { sqliteFile: path.join(dir, 'absent.db') }).count, 0)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('字段更新：objective/phase/roeRef；时间窗合并重校验；closed 不可改', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  const { campaign } = createCampaign(INPUT, { sqliteFile })
  const moved = updateCampaign(campaign.id, { objective: '改：验证钓鱼入口', phase: 'TA0006', timeWindowEnd: '2026-12-20T00:00:00Z' }, { sqliteFile })
  assert.equal(moved.ok, true)
  assert.equal(moved.campaign.objective, '改：验证钓鱼入口')
  assert.equal(moved.campaign.phase, 'TA0006')
  assert.equal(moved.campaign.timeWindowStart, '2026-12-05T00:00:00.000Z')
  assert.equal(moved.campaign.timeWindowEnd, '2026-12-20T00:00:00.000Z')
  // 只清一个 bound → 拒绝（成对校验）。
  assert.equal(updateCampaign(campaign.id, { timeWindowStart: '' }, { sqliteFile }).code, 'CAMPAIGN_WINDOW_INVALID')
  // 成对清除 → 无界。
  const cleared = updateCampaign(campaign.id, { timeWindowStart: '', timeWindowEnd: '' }, { sqliteFile })
  assert.equal(cleared.ok, true)
  assert.equal(cleared.campaign.timeWindowStart, null)
  // objective 不能清空。
  assert.equal(updateCampaign(campaign.id, { objective: '' }, { sqliteFile }).code, 'CAMPAIGN_OBJECTIVE_REQUIRED')
  // closed 终态不可改。
  transitionCampaign(campaign.id, 'closed', { sqliteFile })
  assert.equal(updateCampaign(campaign.id, { objective: 'x' }, { sqliteFile }).code, 'CAMPAIGN_CLOSED')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('状态机：合法边全通 / 非法边拒绝 / 同值幂等 / closed 终态', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  const { campaign } = createCampaign(INPUT, { sqliteFile })
  // draft → paused 非法。
  assert.equal(transitionCampaign(campaign.id, 'paused', { sqliteFile }).code, 'CAMPAIGN_TRANSITION_INVALID')
  // draft → active → paused → active → closed 全通。
  for (const [from, to] of [['draft', 'active'], ['active', 'paused'], ['paused', 'active'], ['active', 'closed']]) {
    const outcome = transitionCampaign(campaign.id, to, { sqliteFile })
    assert.equal(outcome.ok, true, `${from} → ${to}`)
    assert.equal(outcome.from, from)
    assert.equal(outcome.to, to)
  }
  // closed 终态：任何流转拒绝；同值幂等除外。
  assert.equal(transitionCampaign(campaign.id, 'active', { sqliteFile }).code, 'CAMPAIGN_TRANSITION_INVALID')
  const idempotent = transitionCampaign(campaign.id, 'closed', { sqliteFile })
  assert.equal(idempotent.ok, true)
  assert.equal(idempotent.from, 'closed')
  // 非法目标状态。
  assert.equal(transitionCampaign(campaign.id, 'bogus', { sqliteFile }).code, 'CAMPAIGN_INVALID_STATUS')
  // 状态机表与枚举一致（守门：改表忘改枚举会红）。
  assert.deepEqual(Object.keys(CAMPAIGN_TRANSITIONS).sort(), [...CAMPAIGN_STATUSES].sort())
  fs.rmSync(dir, { recursive: true, force: true })
})

test('normalizeWindow：半开区间口径 / 成对 / 可解析', () => {
  assert.deepEqual(normalizeWindow(undefined, undefined), { ok: true, error: '', start: null, end: null })
  assert.equal(normalizeWindow('2026-12-05T00:00:00Z', '').ok, false)
  assert.equal(normalizeWindow('2026-12-05T00:00:00Z', '2026-12-05T00:00:00Z').ok, false)
  const ok = normalizeWindow('2026-12-05T00:00:00Z', '2026-12-12T00:00:00Z')
  assert.equal(ok.ok, true)
  assert.equal(ok.start, '2026-12-05T00:00:00.000Z')
})

test('表名同源：guard-state CAMPAIGNS_TABLE 与建表一致（快照读取前提）', () => {
  const dir = tmp()
  const sqliteFile = dbOf(dir)
  ensureCampaignStore({ sqliteFile })
  createCampaign(INPUT, { sqliteFile })
  const db = new DatabaseSync(sqliteFile, { readOnly: true })
  const row = db.prepare("select name from sqlite_master where type='table' and name=?").get(CAMPAIGNS_TABLE)
  db.close()
  assert.ok(row !== undefined)
  fs.rmSync(dir, { recursive: true, force: true })
})