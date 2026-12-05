// P3 guard 单测：越界 deny / 范围内放行 / 白名单 / 未连接 deny / RoE 缺失拒绝 /
// 危险命令 ask / 申诉放行（审批+审计）/ 只读本地不拦。
// 跑法：node --no-warnings test/guard.test.mjs（需先 pnpm install 建 workspace link）。
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../src/index.js'
import { classifyTool, extractTargetHosts, hostInScope, ipInRange, domainMatches, normalizeHost } from '@deepseek-ai/dsh-tsf-pentest/guard-state'
import { DEFAULT_DANGEROUS_PATTERNS, compilePatterns, matchesDangerous } from '../src/dangerous.js'

const SESSION = 'session-guard-test'
const PROJECT = 'proj-1'

let tmp
let savedEnv
let auditFile

/** 写 pentest 状态（会话密钥 + RoE + targets 快照），设置 env 隔离。 */
function setupState({ connected = true, roe = true, targets = true, whitelist } = {}) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsf-guard-'))
  const stateFile = path.join(tmp, 'vulnhub.json')
  const sessionsFile = path.join(tmp, 'vulnhub-sessions.json')
  auditFile = path.join(tmp, 'guard', 'audit.jsonl')
  const roeObj = roe ? { authorizer: 'ACME 安全部', scope: '内网测试段', timeWindow: '2026-12-05/2026-12-12', contact: 'sec@acme.test' } : { authorizer: 'ACME' }
  const sessions = {}
  if (connected) {
    sessions[SESSION] = { baseUrl: 'http://10.0.1.113/api/v1', key: 'vh_testkey000000', keyId: 'k1', keyName: `TSF-${SESSION}`, projectId: PROJECT, roe: roeObj }
  }
  fs.writeFileSync(sessionsFile, JSON.stringify(sessions), 'utf8')
  const state = { baseUrl: 'http://10.0.1.113/api/v1' }
  if (targets) {
    state.targets = { [PROJECT]: { targets: [{ name: '靶机', domains: ['target.example.com'], ipRanges: ['10.0.1.0/24'] }], fetchedAt: new Date().toISOString() } }
  }
  fs.writeFileSync(stateFile, JSON.stringify(state), 'utf8')
  savedEnv = { ...process.env }
  process.env.DSH_VULNHUB_STATE = stateFile
  process.env.DSH_VULNHUB_SESSIONS = sessionsFile
  process.env.TSF_HOME = tmp
  process.env.TSF_GUARD_AUDIT = auditFile
  process.env.DSH_VULNHUB_AUTOSYNC = '0'
  return { stateFile, sessionsFile, whitelist }
}

/** 最小 mock ctx：捕获 guard/pre-execute/result/register，effect 立即求值收 disposer。 */
function mockCtx({ preset = 'tsf-pentest', approvalOutcome = 'allowed-once', hasApproval = true } = {}) {
  const captured = { guard: null, pre: null, result: null, tools: [], disposers: [], approvalCalls: [] }
  const ctx = {
    effect(factory) { const d = factory(); if (typeof d === 'function') captured.disposers.push(d); return d },
    get(name) {
      if (name === 'agentPresets') return { presetForSession: () => preset }
      if (name === 'approval') return hasApproval ? { request: async (req) => { captured.approvalCalls.push(req); return approvalOutcome } } : undefined
      return undefined
    },
    tools: {
      guard(fn) { captured.guard = fn; return () => { captured.guard = null } },
      register(def) { captured.tools.push(def); return () => {} },
    },
    on(event, fn) {
      if (event === 'tools/pre-execute') captured.pre = fn
      if (event === 'tools/result') captured.result = fn
      return () => {}
    },
  }
  return { ctx, captured }
}

const execOf = (name, args, callId = 'c1') => ({ name, arguments: args, callId, agent: { session: { id: SESSION } }, signal: undefined })
const next = () => Promise.resolve({ kind: 'allow' })

beforeEach(() => { setupState() })
afterEach(() => {
  process.env = savedEnv
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ }
})

test('纯函数：host 规整 / 域名匹配 / IPv4 CIDR', () => {
  assert.equal(normalizeHost('Target.Example.com:8080'), 'target.example.com')
  assert.equal(normalizeHost('[::1]:443'), '::1')
  assert.ok(domainMatches('a.target.example.com', 'target.example.com'))
  assert.ok(domainMatches('target.example.com', '*.example.com'))
  assert.ok(!domainMatches('evil.com', 'target.example.com'))
  assert.ok(ipInRange('10.0.1.55', '10.0.1.0/24'))
  assert.ok(!ipInRange('10.0.2.55', '10.0.1.0/24'))
  assert.ok(ipInRange('10.0.1.9', '10.0.1.5-10.0.1.10'))
  assert.ok(hostInScope('10.0.1.55', { ipRanges: ['10.0.1.0/24'] }))
  assert.ok(hostInScope('sub.target.example.com', { domains: ['target.example.com'] }))
  assert.ok(!hostInScope('evil.com', { domains: ['target.example.com'] }))
})

test('工具分类：网络执行 / 平台提交 / 只读本地', () => {
  assert.equal(classifyTool('web_fetch', { url: 'http://x' }), 'network')
  assert.equal(classifyTool('web_search', { queries: ['x'] }), 'network')
  assert.equal(classifyTool('ego_navigate', { url: 'http://x' }), 'network')
  assert.equal(classifyTool('pwsh', { command: 'curl http://x' }), 'network')
  assert.equal(classifyTool('pwsh', { command: 'Get-ChildItem' }), 'local')
  assert.equal(classifyTool('bash', { command: 'ls -la' }), 'local')
  assert.equal(classifyTool('pentest_vulnhub_push_vuln', {}), 'write')
  assert.equal(classifyTool('pentest_state', {}), 'local')
  assert.equal(classifyTool('read', {}), 'local')
  assert.deepEqual([...extractTargetHosts('web_fetch', { url: 'https://a.target.example.com/path' })], ['a.target.example.com'])
  assert.deepEqual([...extractTargetHosts('pwsh', { command: 'nmap 10.0.1.5' })], ['10.0.1.5'])
})

test('危险命令模式命中（利用/持久化/横向/破坏性）', () => {
  const compiled = compilePatterns(DEFAULT_DANGEROUS_PATTERNS)
  assert.ok(matchesDangerous('sqlmap -u http://target.example.com/?id=1', compiled))
  assert.ok(matchesDangerous('schtasks /create /tn evil /tr c:\\x.exe /sc onlogon', compiled))
  assert.ok(matchesDangerous('psexec \\\\remote cmd', compiled))
  assert.ok(matchesDangerous('vssadmin delete shadows /all /quiet', compiled))
  assert.ok(!matchesDangerous('Get-ChildItem C:\\work', compiled))
})

test('范围内放行：web_fetch 命中 targets 域名 → guard 不拒', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, { whitelist: [] })
  const denial = captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' }))
  assert.equal(denial, undefined)
})

test('越界 deny + 审计：web_fetch 外域 → guard 拒绝 OUT_OF_SCOPE', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, { whitelist: [], appeal: false })
  const denial = captured.guard(execOf('web_fetch', { url: 'https://evil.com/x' }))
  assert.ok(denial)
  assert.equal(denial.info.code, 'TSF_GUARD_OUT_OF_SCOPE')
  const records = JSON.parse('[' + fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => l).join(',') + ']')
  assert.ok(records.some((r) => r.kind === 'guard-deny' && r.code === 'TSF_GUARD_OUT_OF_SCOPE'))
})

test('IP 网段范围：10.0.1.x 放行 / 10.0.2.x 越界', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, { whitelist: [], appeal: false })
  assert.equal(captured.guard(execOf('pwsh', { command: 'curl http://10.0.1.55/' })), undefined)
  const denial = captured.guard(execOf('pwsh', { command: 'curl http://10.0.2.55/' }))
  assert.equal(denial?.info?.code, 'TSF_GUARD_OUT_OF_SCOPE')
})

test('关联域白名单：外域在白名单 → 放行', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, { whitelist: ['cdn.related.com'], appeal: false })
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://cdn.related.com/asset' })), undefined)
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://evil.com/x' }))?.info?.code, 'TSF_GUARD_OUT_OF_SCOPE')
})

test('未连接 deny：无会话密钥 → 网络执行类 NO_CONNECTION', () => {
  setupState({ connected: false })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  const denial = captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' }))
  assert.equal(denial?.info?.code, 'TSF_GUARD_NO_CONNECTION')
})

test('RoE 缺失拒绝：已连接但四要素不全 → 网络执行类 ROE_MISSING', () => {
  setupState({ roe: false })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  const denial = captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' }))
  assert.equal(denial?.info?.code, 'TSF_GUARD_ROE_MISSING')
})

test('平台提交类不硬拒（保留免登录本地工作流）：未连接 push_vuln 放行，仅留审计', () => {
  setupState({ connected: false })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  // 提交类由 pentest 自身连接/全本地逻辑治理；guard 不硬拒（避免误杀本地副本+发件箱）。
  assert.equal(captured.guard(execOf('pentest_vulnhub_push_vuln', {})), undefined)
  assert.equal(captured.guard(execOf('pentest_vulnhub_sync', {})), undefined)
  // 但网络执行类未连接仍拒。
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' }))?.info?.code, 'TSF_GUARD_NO_CONNECTION')
})

test('范围未知拒绝：已连接已授权但无 targets 快照 → NO_SCOPE', () => {
  setupState({ targets: false })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  const denial = captured.guard(execOf('web_fetch', { url: 'https://a.target.example.com/x' }))
  assert.equal(denial?.info?.code, 'TSF_GUARD_NO_SCOPE')
})

test('只读本地工具不拦：未连接也放行 pentest_state / read', () => {
  setupState({ connected: false })
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.equal(captured.guard(execOf('pentest_state', {})), undefined)
  assert.equal(captured.guard(execOf('read', { file_path: 'x' })), undefined)
  assert.equal(captured.guard(execOf('pwsh', { command: 'Get-ChildItem' })), undefined)
})

test('非 tsf 预设会话不生效：standard 会话越界也放行', () => {
  const { ctx, captured } = mockCtx({ preset: 'standard' })
  apply(ctx, { appeal: false })
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://evil.com/x' })), undefined)
})

test('申诉放行：越界 pre-execute 走审批，获批 → guard 对该 callId 放行 + 审计', async () => {
  const { ctx, captured } = mockCtx({ approvalOutcome: 'allowed-once' })
  apply(ctx, { whitelist: [], appeal: true })
  const exec = execOf('web_fetch', { url: 'https://evil.com/x' }, 'appeal-1')
  const decision = await captured.pre(exec, next)
  assert.equal(decision.kind, 'allow')
  assert.equal(captured.approvalCalls.length, 1)
  // guard 对该 callId 放行（消费一次性凭据）。
  assert.equal(captured.guard(exec), undefined)
  // 再次调用（新 callId）无凭据 → 仍拒。
  assert.equal(captured.guard(execOf('web_fetch', { url: 'https://evil.com/x' }, 'appeal-2'))?.info?.code, 'TSF_GUARD_OUT_OF_SCOPE')
  const records = fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.ok(records.some((r) => r.kind === 'appeal-granted'))
})

test('申诉被拒：审批 rejected → pre-execute deny + 审计', async () => {
  const { ctx, captured } = mockCtx({ approvalOutcome: 'rejected' })
  apply(ctx, { appeal: true })
  const decision = await captured.pre(execOf('web_fetch', { url: 'https://evil.com/x' }), next)
  assert.equal(decision.kind, 'deny')
  assert.equal(decision.info.code, 'TSF_GUARD_APPEAL_DENIED')
  const records = fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.ok(records.some((r) => r.kind === 'appeal-denied' && r.outcome === 'rejected'))
})

test('申诉无审批通道 → fail closed deny', async () => {
  const { ctx, captured } = mockCtx({ hasApproval: false })
  apply(ctx, { appeal: true })
  const decision = await captured.pre(execOf('web_fetch', { url: 'https://evil.com/x' }), next)
  assert.equal(decision.kind, 'deny')
})

test('危险命令 ask：pwsh sqlmap → 审批获批 allow / 拒绝 deny', async () => {
  const allow = mockCtx({ approvalOutcome: 'allowed-once' })
  apply(allow.ctx, { askDangerous: true })
  const exec = execOf('pwsh', { command: 'sqlmap -u http://a.target.example.com/?id=1' }, 'd1')
  const decision = await allow.captured.pre(exec, next)
  assert.equal(decision.kind, 'allow')
  assert.equal(allow.captured.approvalCalls.length, 1)
  // 危险审批不豁免范围/授权：guard 仍独立校验（此例在范围内 → 放行）。
  assert.equal(allow.captured.guard(exec), undefined)

  const deny = mockCtx({ approvalOutcome: 'rejected' })
  apply(deny.ctx, { askDangerous: true })
  const d2 = await deny.captured.pre(execOf('pwsh', { command: 'sqlmap -u http://a.target.example.com/?id=1' }, 'd2'), next)
  assert.equal(d2.kind, 'deny')
  assert.equal(d2.info.code, 'TSF_GUARD_DANGEROUS_DENIED')
})

test('危险命令审批不豁免授权：未连接时危险命令获批后 guard 仍 NO_CONNECTION', async () => {
  setupState({ connected: false })
  const { ctx, captured } = mockCtx({ approvalOutcome: 'allowed-once' })
  apply(ctx, { askDangerous: true })
  // 未连接 → 危险命令 pwsh（network 类）pre-execute 危险审批获批 allow，
  // 但 guard 独立校验连接 → NO_CONNECTION（危险审批不记 guard 凭据）。
  const exec = execOf('pwsh', { command: 'sqlmap -u http://10.0.1.55/' }, 'd3')
  const decision = await captured.pre(exec, next)
  assert.equal(decision.kind, 'allow')
  assert.equal(captured.guard(exec)?.info?.code, 'TSF_GUARD_NO_CONNECTION')
})

test('审计导出工具已注册（tsf_guard_audit_export）', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.ok(captured.tools.some((t) => t.name === 'tsf_guard_audit_export'))
})

test('effect 双 disposer：卸载移除 guard/监听/导出工具', () => {
  const { ctx, captured } = mockCtx()
  apply(ctx, {})
  assert.ok(captured.disposers.length >= 4)
  for (const d of captured.disposers) d()
  assert.equal(captured.guard, null)
})
