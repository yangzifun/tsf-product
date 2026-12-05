// P4 覆盖聚合单测：已执行/已验证/未覆盖三态口径 + 阶段看板链归属（纯函数）。
// 跑法：node --no-warnings test/coverage.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateCoverage, attributeChains, tacticCodeOf, techniqueCodeOf, stepVerified, chainVerified, chainTacticCodes,
} from '../src/coverage.js'
import { ATTACK_TACTIC_ORDER } from '@deepseek-ai/dsh-tsf-pentest/chain-api'

const step = (over = {}) => ({
  attackTactic: 'TA0001 初始访问',
  attackTechnique: 'T1190 利用面向公众应用',
  verification: '',
  responsePacket: '',
  ...over,
})

const chain = (over = {}) => ({
  id: 'chain-1',
  name: '外网入口链',
  externalId: 'tsf:s:chain:auto',
  platformChainCode: 'C-01',
  platformStatus: 'draft',
  platformStatusLabel: '推理',
  attackTactics: ['TA0001 初始访问'],
  attackTechniques: ['T1190'],
  steps: [step()],
  source: 'local',
  ...over,
})

test('编号解析：TA/T 编号（含子技术）；无编号 → null', () => {
  assert.equal(tacticCodeOf('TA0006 凭据访问'), 'TA0006')
  assert.equal(tacticCodeOf('ta0011'), 'TA0011')
  assert.equal(tacticCodeOf('凭据访问'), null)
  assert.equal(techniqueCodeOf('T1003.001 OS 凭据转储'), 'T1003.001')
  assert.equal(techniqueCodeOf('T1003'), 'T1003')
  assert.equal(techniqueCodeOf('无编号'), null)
})

test('已验证口径：verification+实证 / 整链 validated/delivered；口头 verification 不算', () => {
  assert.equal(stepVerified(step({ verification: '看到回显' }), chain()), false) // 无实证
  assert.equal(stepVerified(step({ verification: '看到回显', responsePacket: 'HTTP/1.1 200' }), chain()), true)
  assert.equal(stepVerified(step({ verification: '看到回显', evidenceIds: ['ev-1'] }), chain()), true)
  assert.equal(stepVerified(step({ verification: '看到回显', evidences: [{ id: 'e' }] }), chain()), true)
  assert.equal(stepVerified(step(), chain({ platformStatus: 'validated' })), true) // 整链已验证
  assert.equal(stepVerified(step(), chain({ platformStatus: 'delivered' })), true)
  assert.equal(stepVerified(step(), chain({ platformStatus: 'draft' })), false)
  assert.equal(chainVerified(chain({ platformStatus: 'VALIDATED' })), true)
})

test('矩阵：14 战术行恒在；已执行/已验证计数；未覆盖战术灰行', () => {
  const chains = [
    chain(), // TA0001/T1190 已执行未验证
    chain({
      id: 'chain-2', platformChainCode: 'C-02', platformStatus: 'validated',
      attackTactics: ['TA0006 凭据访问'],
      steps: [step({ attackTactic: 'TA0006 凭据访问', attackTechnique: 'T1003.001', verification: '哈希已获取' })],
    }),
  ]
  const { matrix, totals, chainCount, stepCount } = aggregateCoverage(chains)
  assert.equal(matrix.length, ATTACK_TACTIC_ORDER.length)
  assert.deepEqual(matrix.map((row) => row.tactic), ATTACK_TACTIC_ORDER)
  const initial = matrix.find((row) => row.tactic === 'TA0001')
  assert.equal(initial.covered, true)
  assert.equal(initial.executed, 1)
  assert.equal(initial.verified, 0)
  assert.equal(initial.techniques[0].technique, 'T1190')
  assert.deepEqual(initial.techniques[0].chains, ['C-01'])
  const credential = matrix.find((row) => row.tactic === 'TA0006')
  assert.equal(credential.verified, 1) // 整链 validated
  assert.equal(credential.techniques[0].technique, 'T1003.001')
  const recon = matrix.find((row) => row.tactic === 'TA0043')
  assert.equal(recon.covered, false)
  assert.equal(recon.executed, 0)
  assert.deepEqual(recon.techniques, [])
  assert.equal(totals.tacticsCovered, 2)
  assert.equal(totals.tacticsUncovered, 12)
  assert.equal(totals.stepsExecuted, 2)
  assert.equal(totals.stepsVerified, 1)
  assert.equal(chainCount, 2)
  assert.equal(stepCount, 2)
})

test('矩阵：无技术编号的步骤归（未标技术编号）桶；未知战术不计入', () => {
  const { matrix } = aggregateCoverage([chain({
    steps: [step({ attackTechnique: '' }), step({ attackTactic: 'TA9999 未知' })],
  })])
  const initial = matrix.find((row) => row.tactic === 'TA0001')
  assert.equal(initial.executed, 1)
  assert.equal(initial.techniques[0].technique, '')
  assert.equal(initial.techniques[0].label, '（未标技术编号）')
})

test('空链集：全战术未覆盖，计数全零（面板空态不抛）', () => {
  const { matrix, totals } = aggregateCoverage([])
  assert.equal(totals.tacticsCovered, 0)
  assert.equal(totals.stepsExecuted, 0)
  assert.ok(matrix.every((row) => !row.covered))
})

test('链归属：战术集合含战役 phase 即归属；一链可挂多战役；未匹配进 unassigned', () => {
  const campaigns = [
    { id: 'camp-a', projectId: 'p', phase: 'TA0001', objective: '入口', status: 'active', timeWindowStart: null, timeWindowEnd: null, roeRef: null, createdAt: '', updatedAt: '' },
    { id: 'camp-b', projectId: 'p', phase: 'TA0006', objective: '凭据', status: 'draft', timeWindowStart: null, timeWindowEnd: null, roeRef: null, createdAt: '', updatedAt: '' },
  ]
  const chains = [
    chain(), // TA0001 → camp-a
    chain({ id: 'chain-2', attackTactics: ['TA0001 初始访问', 'TA0006 凭据访问'], steps: [step(), step({ attackTactic: 'TA0006' })] }), // 双归属
    chain({ id: 'chain-3', attackTactics: ['TA0008 横向移动'], steps: [step({ attackTactic: 'TA0008' })] }), // 未归属
  ]
  const board = attributeChains(campaigns, chains)
  assert.equal(board.phases.length, ATTACK_TACTIC_ORDER.length)
  const initial = board.phases.find((phase) => phase.phase === 'TA0001')
  assert.equal(initial.campaignCount, 1)
  assert.equal(initial.campaigns[0].chainCount, 2)
  assert.equal(initial.campaigns[0].phaseLabel, '初始访问')
  const credential = board.phases.find((phase) => phase.phase === 'TA0006')
  assert.equal(credential.campaigns[0].chainCount, 1)
  assert.equal(board.unassigned.length, 1)
  assert.equal(board.unassigned[0].id, 'chain-3')
  assert.equal(board.totals.campaigns, 2)
  assert.equal(board.totals.activeCampaigns, 1)
  assert.equal(board.totals.chains, 3)
  assert.equal(board.totals.assignedChains, 2)
  // 卡片瘦视图不带报文原文。
  assert.ok(!('requestPacket' in board.unassigned[0]))
})

test('链战术集合：链级聚合 + 步骤标注双来源（chainTacticCodes）', () => {
  const codes = chainTacticCodes(chain({ attackTactics: [], steps: [step({ attackTactic: 'TA0008 横向移动' })] }))
  assert.ok(codes.has('TA0008'))
  assert.equal(codes.size, 1)
})