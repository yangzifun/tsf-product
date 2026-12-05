// P3 审计单测：只增 JSONL / domain-header tsf-guard v1 / 0600 / seq 跨重启续接 /
// 导出回执 / 兜底脱敏 / 只增不可改（前缀不变）。
// 跑法：node --no-warnings test/audit.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAuditStore, AUDIT_DOMAIN, defaultAuditFile } from '../src/audit.js'

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsf-audit-'))
  return { dir, file: path.join(dir, 'guard', 'audit.jsonl') }
}
const readLines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '')
const parseLines = (file) => readLines(file).map((l) => JSON.parse(l))

test('domain 身份 tsf-guard v1 + 首条 domain-header', () => {
  const { dir, file } = tmpFile()
  const store = createAuditStore({ file })
  assert.equal(AUDIT_DOMAIN.name, 'tsf-guard')
  assert.equal(AUDIT_DOMAIN.version, 1)
  const records = parseLines(file)
  assert.equal(records[0].kind, 'domain-header')
  assert.equal(records[0].domain, 'tsf-guard')
  assert.equal(records[0].version, 1)
  assert.equal(records[0].seq, 0)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('只增：追加保留既有行（前缀不变），seq 单调', () => {
  const { dir, file } = tmpFile()
  const store = createAuditStore({ file })
  store.append({ kind: 'tool-result', tool: 'web_fetch', sessionId: 's1' })
  store.append({ kind: 'guard-deny', tool: 'web_fetch', code: 'TSF_GUARD_OUT_OF_SCOPE' })
  const before = readLines(file)
  store.append({ kind: 'appeal-granted', tool: 'web_fetch' })
  const after = readLines(file)
  assert.equal(after.length, before.length + 1)
  // 既有行逐字节不变（只增不可改）。
  for (let i = 0; i < before.length; i += 1) assert.equal(after[i], before[i])
  const seqs = parseLines(file).map((r) => r.seq)
  assert.deepEqual(seqs, [0, 1, 2, 3])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('0600 权限（POSIX 严格；Windows 尽力而为）', () => {
  const { dir, file } = tmpFile()
  createAuditStore({ file })
  const mode = fs.statSync(file).mode & 0o777
  if (process.platform !== 'win32') assert.equal(mode, 0o600)
  else assert.ok(mode === 0o600 || mode === 0o666 || mode === 0o644)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('seq 跨重启续接 + 不重复 domain-header', () => {
  const { dir, file } = tmpFile()
  const a = createAuditStore({ file })
  a.append({ kind: 'tool-result', tool: 'x' })
  a.append({ kind: 'tool-result', tool: 'y' })
  // 重开（模拟重启）：seq 续接，不再写 header。
  const b = createAuditStore({ file })
  b.append({ kind: 'tool-result', tool: 'z' })
  const records = parseLines(file)
  assert.equal(records.filter((r) => r.kind === 'domain-header').length, 1)
  assert.deepEqual(records.map((r) => r.seq), [0, 1, 2, 3])
  assert.equal(records.at(-1).tool, 'z')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('兜底脱敏：vh_ Key 不进审计文件', () => {
  const { dir, file } = tmpFile()
  const store = createAuditStore({ file })
  store.append({ kind: 'tool-result', note: 'key=vh_secretABC123 leaked' })
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(!text.includes('vh_secretABC123'))
  assert.ok(text.includes('<REDACTED>'))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('导出：独立 JSON 交付文件 + audit-export 回执（sha256/条数）+ 日志本体只增', () => {
  const { dir, file } = tmpFile()
  const store = createAuditStore({ file })
  store.append({ kind: 'guard-deny', sessionId: 's1', code: 'TSF_GUARD_OUT_OF_SCOPE' })
  store.append({ kind: 'tool-result', sessionId: 's2', tool: 'web_fetch' })
  const linesBefore = readLines(file).length
  const outFile = path.join(dir, 'export.json')
  const result = store.export({ outFile, sessionId: 's1' })
  assert.equal(result.ok, true)
  assert.equal(result.count, 1)
  assert.ok(result.sha256)
  const exported = JSON.parse(fs.readFileSync(outFile, 'utf8'))
  assert.equal(exported.domain, 'tsf-guard')
  assert.equal(exported.count, 1)
  assert.equal(exported.records[0].sessionId, 's1')
  // 日志本体只增（导出回执追加一行，既有行不动）。
  const linesAfter = readLines(file)
  assert.equal(linesAfter.length, linesBefore + 1)
  const receipt = parseLines(file).at(-1)
  assert.equal(receipt.kind, 'audit-export')
  assert.equal(receipt.sha256, result.sha256)
  assert.equal(receipt.count, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('坏行/撕裂尾行跳过，不重写文件', () => {
  const { dir, file } = tmpFile()
  const store = createAuditStore({ file })
  store.append({ kind: 'tool-result', tool: 'x' })
  // 人为追加一条坏行（模拟崩溃撕裂尾行）。
  fs.appendFileSync(file, '{"seq":99,"kind":"torn"\n', 'utf8')
  const records = store.read()
  assert.ok(records.some((r) => r.tool === 'x'))
  assert.ok(!records.some((r) => r.seq === 99))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('defaultAuditFile：TSF_GUARD_AUDIT 覆盖 > 产品目录 guard/audit.jsonl', () => {
  const override = defaultAuditFile({ TSF_GUARD_AUDIT: path.join(os.tmpdir(), 'custom-audit.jsonl') })
  assert.equal(override, path.resolve(path.join(os.tmpdir(), 'custom-audit.jsonl')))
  const product = defaultAuditFile({ TSF_HOME: path.join(os.tmpdir(), 'tsfhome') })
  assert.equal(product, path.join(path.resolve(path.join(os.tmpdir(), 'tsfhome')), 'guard', 'audit.jsonl'))
})
