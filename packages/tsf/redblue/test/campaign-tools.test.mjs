// P4 战役工具契约单测：5 工具注册 / 参数收敛 / projectId 会话派生 / 状态机透传 /
// 输出形状（ok/error 恒有）/ 审计留痕（sink attach 时）。
// 跑法：node --no-warnings test/campaign-tools.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { registerCampaignTools } from '../src/campaign-tools.js'
import { attachGuardAudit } from '@deepseek-ai/dsh-tsf-pentest/guard-state'

const SESSION = 'session-camp-tools'
const PROJECT = 'proj-camp'

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsf-redblue-tools-'))
  const sqliteFile = path.join(dir, 'pentest-sessions.db')
  const stateFile = path.join(dir, 'vulnhub.json')
  const sessionsFile = path.join(dir, 'vulnhub-sessions.json')
  fs.writeFileSync(stateFile, JSON.stringify({ baseUrl: 'http://10.0.1.113/api/v1' }), 'utf8')
  fs.writeFileSync(sessionsFile, JSON.stringify({
    [SESSION]: { baseUrl: 'http://10.0.1.113/api/v1', key: 'vh_testkey000000', keyId: 'k1', keyName: `TSF-${SESSION}`, projectId: PROJECT },
  }), 'utf8')
  const captured = { tools: [] }
  const ctx = { tools: { register(def) { captured.tools.push(def); return () => {} } } }
  const options = { sqliteFile, stateFile, sessionsFile, env: {} }
  const registered = registerCampaignTools(ctx, options)
  const byName = Object.fromEntries(captured.tools.map((tool) => [tool.name, tool]))
  const exec = { agent: { session: { id: SESSION } } }
  return { dir, sqliteFile, byName, registered, exec, options }
}

const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true })

test('注册 5 个战役工具（契约名单）', () => {
  const { dir, registered, byName } = setup()
  assert.deepEqual(registered.sort(), ['tsf_campaign_create', 'tsf_campaign_get', 'tsf_campaign_list', 'tsf_campaign_status', 'tsf_campaign_update'])
  for (const tool of Object.values(byName)) {
    assert.equal(typeof tool.execute, 'function')
    assert.ok(tool.description.length > 40)
    assert.equal(tool.output.schema.type, 'object')
  }
  cleanup(dir)
})

test('create：projectId 缺省从会话 Key 派生；显式覆盖；未绑定可读错误', async () => {
  const { dir, byName, exec } = setup()
  const derived = await byName.tsf_campaign_create.execute({ phase: 'TA0001', objective: '初始访问演练' }, exec)
  assert.equal(derived.ok, true)
  assert.equal(derived.campaign.projectId, PROJECT)
  assert.equal(derived.campaign.status, 'draft')
  const explicit = await byName.tsf_campaign_create.execute({ projectId: 'proj-other', phase: 'TA0008', objective: '横向移动演练' }, exec)
  assert.equal(explicit.campaign.projectId, 'proj-other')
  // 无会话绑定（exec 无 session）且无显式 projectId → 可读错误。
  const unbound = await byName.tsf_campaign_create.execute({ phase: 'TA0002', objective: 'x' }, {})
  assert.equal(unbound.ok, false)
  assert.equal(unbound.code, 'CAMPAIGN_PROJECT_REQUIRED')
  assert.ok(unbound.error.includes('pentest_vulnhub_connect'))
  cleanup(dir)
})

test('create 校验透传：非法 phase / 单 bound 时间窗 → {ok:false,code}（不抛）', async () => {
  const { dir, byName, exec } = setup()
  const badPhase = await byName.tsf_campaign_create.execute({ phase: 'TA9999', objective: 'x' }, exec)
  assert.equal(badPhase.ok, false)
  assert.equal(badPhase.code, 'CAMPAIGN_INVALID_PHASE')
  const badWindow = await byName.tsf_campaign_create.execute({ phase: 'TA0001', objective: 'x', timeWindowStart: '2026-12-05T00:00:00Z' }, exec)
  assert.equal(badWindow.code, 'CAMPAIGN_WINDOW_INVALID')
  cleanup(dir)
})

test('list/get：会话项目缺省过滤；status 过滤；未知 id 不抛', async () => {
  const { dir, byName, exec } = setup()
  const created = await byName.tsf_campaign_create.execute({ phase: 'TA0001', objective: '初始访问演练' }, exec)
  await byName.tsf_campaign_create.execute({ projectId: 'proj-other', phase: 'TA0002', objective: '执行演练' }, exec)
  const list = await byName.tsf_campaign_list.execute({}, exec)
  assert.equal(list.ok, true)
  assert.equal(list.count, 1) // 缺省只列会话绑定项目
  const all = await byName.tsf_campaign_list.execute({ projectId: 'proj-other' }, exec)
  assert.equal(all.count, 1)
  const got = await byName.tsf_campaign_get.execute({ id: created.campaign.id }, exec)
  assert.equal(got.campaign.id, created.campaign.id)
  const missing = await byName.tsf_campaign_get.execute({ id: 'camp-nope' }, exec)
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'CAMPAIGN_NOT_FOUND')
  cleanup(dir)
})

test('update/status：字段更新与状态机分离；非法流转带 code；同值幂等', async () => {
  const { dir, byName, exec } = setup()
  const created = await byName.tsf_campaign_create.execute({ phase: 'TA0001', objective: '初始访问演练' }, exec)
  const id = created.campaign.id
  const updated = await byName.tsf_campaign_update.execute({ id, objective: '改目标', timeWindowStart: '2026-12-05T00:00:00Z', timeWindowEnd: '2026-12-12T00:00:00Z' }, exec)
  assert.equal(updated.ok, true)
  assert.equal(updated.campaign.objective, '改目标')
  assert.equal(updated.campaign.timeWindowEnd, '2026-12-12T00:00:00.000Z')
  const badTransition = await byName.tsf_campaign_status.execute({ id, status: 'paused' }, exec)
  assert.equal(badTransition.ok, false)
  assert.equal(badTransition.code, 'CAMPAIGN_TRANSITION_INVALID')
  const activated = await byName.tsf_campaign_status.execute({ id, status: 'active' }, exec)
  assert.equal(activated.ok, true)
  assert.equal(activated.from, 'draft')
  assert.equal(activated.to, 'active')
  const again = await byName.tsf_campaign_status.execute({ id, status: 'active' }, exec)
  assert.equal(again.ok, true)
  assert.equal(again.from, 'active')
  cleanup(dir)
})

test('审计留痕：sink attach 时 create/status 落 campaign-op（非密摘要）', async () => {
  const { dir, byName, exec } = setup()
  const records = []
  const detach = attachGuardAudit((record) => records.push(record))
  try {
    const created = await byName.tsf_campaign_create.execute({ phase: 'TA0001', objective: '初始访问演练' }, exec)
    await byName.tsf_campaign_status.execute({ id: created.campaign.id, status: 'active' }, exec)
    const ops = records.filter((record) => record.kind === 'campaign-op')
    assert.equal(ops.length, 2)
    assert.equal(ops[0].op, 'create')
    assert.equal(ops[0].sessionId, SESSION)
    assert.equal(ops[0].campaignId, created.campaign.id)
    assert.equal(ops[1].op, 'status')
    assert.equal(ops[1].to, 'active')
    // 凭证卫生：审计记录绝不带 Key。
    assert.ok(!JSON.stringify(records).includes('vh_testkey'))
  } finally {
    detach()
    cleanup(dir)
  }
})