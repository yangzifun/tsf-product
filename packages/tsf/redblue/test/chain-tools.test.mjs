// P4 链生命周期补口单测：4 工具契约 / 薄委托（fake client）/ PATCH 白名单收敛 /
// 草稿与发件箱本地查询（kind 过滤 + 会话双口径）/ 未连接可读错误 / Key 掩码。
// 跑法：node --no-warnings test/chain-tools.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { registerChainTools } from '../src/chain-tools.js'
import { VulnHubApiError } from '@deepseek-ai/dsh-tsf-pentest/chain-api'
// 种子数据走 pentest 既有存储实现（草稿/发件箱的写入方；redblue 只读查询）。
import { saveDraft, enqueueOutbox } from '../../pentest/src/sqlite-store.js'

const SESSION = 'session-chain-tools'
const PROJECT = 'proj-chain'

function setup({ connected = true, client } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsf-redblue-chain-'))
  const sqliteFile = path.join(dir, 'pentest-sessions.db')
  const stateFile = path.join(dir, 'vulnhub.json')
  const sessionsFile = path.join(dir, 'vulnhub-sessions.json')
  fs.writeFileSync(stateFile, JSON.stringify({ baseUrl: 'http://10.0.1.113/api/v1' }), 'utf8')
  fs.writeFileSync(sessionsFile, JSON.stringify(connected ? {
    [SESSION]: { baseUrl: 'http://10.0.1.113/api/v1', key: 'vh_testkey000000', keyId: 'k1', keyName: `TSF-${SESSION}`, projectId: PROJECT },
  } : {}), 'utf8')
  const captured = { tools: [] }
  const ctx = { tools: { register(def) { captured.tools.push(def); return () => {} } } }
  const calls = []
  const fakeClient = client ?? {
    async getChain(chainId) { calls.push(['getChain', chainId]); return { id: chainId, code: 'C-01', name: '链', steps: [{ order: 1 }] } },
    async updateChain(chainId, patch) { calls.push(['updateChain', chainId, patch]); return { id: chainId, code: 'C-01', ...patch } },
  }
  const registered = registerChainTools(ctx, {
    sqliteFile, stateFile, sessionsFile, env: {},
    clientFactory: (config) => { calls.push(['client', config.baseUrl]); return fakeClient },
  })
  const byName = Object.fromEntries(captured.tools.map((tool) => [tool.name, tool]))
  const exec = { agent: { session: { id: SESSION } } }
  return { dir, sqliteFile, byName, registered, exec, calls }
}

const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true })

test('注册 4 个链生命周期工具（契约名单）', () => {
  const { dir, registered } = setup()
  assert.deepEqual(registered.sort(), ['tsf_chain_drafts', 'tsf_chain_get', 'tsf_chain_outbox', 'tsf_chain_patch'])
  cleanup(dir)
})

test('tsf_chain_get：薄委托 client.getChain；未连接/缺 id 可读错误', async () => {
  const { dir, byName, exec, calls } = setup()
  const got = await byName.tsf_chain_get.execute({ chainId: 'chain-abc' }, exec)
  assert.equal(got.ok, true)
  assert.equal(got.chain.code, 'C-01')
  assert.ok(calls.some(([method, id]) => method === 'getChain' && id === 'chain-abc'))
  // 缺必填 chainId：dsh-tools defineTool 的参数校验先于 execute（宿主标准 INVALID_ARGS）。
  await assert.rejects(() => byName.tsf_chain_get.execute({}, exec), (error) => error.code === 'INVALID_ARGS')
  cleanup(dir)

  const offline = setup({ connected: false })
  const denied = await offline.byName.tsf_chain_get.execute({ chainId: 'chain-abc' }, offline.exec)
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'TSF_NOT_CONNECTED')
  assert.ok(denied.error.includes('pentest_vulnhub_connect'))
  cleanup(offline.dir)
})

test('tsf_chain_get：平台错误 code/status 透传 + Key 掩码', async () => {
  const { dir, byName, exec } = setup({
    client: { async getChain() { throw new VulnHubApiError('链不存在 vh_testkey000000', { status: 404, code: 'CHAIN_NOT_FOUND' }) } },
  })
  const failed = await byName.tsf_chain_get.execute({ chainId: 'chain-x' }, exec)
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'CHAIN_NOT_FOUND')
  assert.equal(failed.status, 404)
  assert.ok(!failed.error.includes('vh_testkey'))
  assert.ok(failed.error.includes('<REDACTED>'))
  cleanup(dir)
})

test('tsf_chain_patch：chainPatchOf 白名单收敛（空值不发 / steps、externalId 剥离）', async () => {
  const { dir, byName, exec, calls } = setup()
  const patched = await byName.tsf_chain_patch.execute({
    chainId: 'chain-abc', name: '新链名', goal: '', description: '新描述',
    steps: [{ order: 1 }], externalId: 'tsf:evil', severity: 'high',
  }, exec)
  assert.equal(patched.ok, true)
  assert.deepEqual(patched.patch, { name: '新链名', description: '新描述', severity: 'high' })
  const call = calls.find(([method]) => method === 'updateChain')
  assert.deepEqual(call[2], { name: '新链名', description: '新描述', severity: 'high' })
  // 全空补丁 → 本地拒绝（零请求）。
  const empty = await byName.tsf_chain_patch.execute({ chainId: 'chain-abc', goal: '' }, exec)
  assert.equal(empty.ok, false)
  assert.equal(empty.code, 'CHAIN_PATCH_EMPTY')
  cleanup(dir)
})

test('tsf_chain_drafts：kind=chain 过滤 + 会话双口径 + * 全量 + limit', async () => {
  const { dir, sqliteFile, byName, exec } = setup()
  saveDraft(sqliteFile, { fingerprint: 'fp-chain-1', kind: 'chain', sessionId: SESSION, payload: { name: '链草稿' }, missing: ['steps'] })
  saveDraft(sqliteFile, { fingerprint: 'fp-chain-2', kind: 'chain', sessionId: 'bare-uuid', payload: { name: '另一会话链草稿' } })
  saveDraft(sqliteFile, { fingerprint: 'fp-vuln-1', kind: 'vuln', sessionId: SESSION, payload: { title: '漏洞草稿' } })
  const mine = await byName.tsf_chain_drafts.execute({}, exec)
  assert.equal(mine.ok, true)
  assert.equal(mine.count, 1)
  assert.equal(mine.drafts[0].fingerprint, 'fp-chain-1')
  assert.deepEqual(mine.drafts[0].missing, ['steps'])
  // 裸 uuid 会话键：session- 前缀形态也能查到（双口径合并）。
  const bare = await byName.tsf_chain_drafts.execute({ sessionId: 'session-bare-uuid' }, exec)
  assert.equal(bare.count, 1)
  assert.equal(bare.drafts[0].fingerprint, 'fp-chain-2')
  const all = await byName.tsf_chain_drafts.execute({ sessionId: '*' }, exec)
  assert.equal(all.count, 2) // vuln 草稿不在链草稿面
  const limited = await byName.tsf_chain_drafts.execute({ sessionId: '*', limit: 1 }, exec)
  assert.equal(limited.count, 1)
  cleanup(dir)
})

test('tsf_chain_outbox：kind=chains 过滤 + status 过滤 + counts  breakdown', async () => {
  const { dir, sqliteFile, byName, exec } = setup()
  enqueueOutbox(sqliteFile, [
    { kind: 'chains', key: `${SESSION}:chain-1`, payload: { name: '链 1' } },
    { kind: 'chains', key: `${SESSION}:chain-2`, payload: { name: '链 2' } },
    { kind: 'findings', key: `${SESSION}:vuln-1`, payload: { title: '漏洞 1' } },
  ])
  const all = await byName.tsf_chain_outbox.execute({}, exec)
  assert.equal(all.ok, true)
  assert.equal(all.count, 2) // findings 行不在链发件箱面
  assert.equal(all.counts.pending, 2)
  const pending = await byName.tsf_chain_outbox.execute({ status: 'pending' }, exec)
  assert.equal(pending.count, 2)
  const failed = await byName.tsf_chain_outbox.execute({ status: 'failed' }, exec)
  assert.equal(failed.count, 0)
  const bogus = await byName.tsf_chain_outbox.execute({ status: 'bogus' }, exec)
  assert.equal(bogus.ok, false)
  assert.equal(bogus.code, 'OUTBOX_INVALID_STATUS')
  cleanup(dir)
})

test('免连接：草稿/发件箱查询未连接仍可用（纯本地只读）', async () => {
  const { dir, byName } = setup({ connected: false })
  const drafts = await byName.tsf_chain_drafts.execute({ sessionId: '*' }, {})
  assert.equal(drafts.ok, true)
  const outbox = await byName.tsf_chain_outbox.execute({}, {})
  assert.equal(outbox.ok, true)
  cleanup(dir)
})