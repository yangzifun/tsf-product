// P4 typert 契约守门（照 pentest P2-2 单一真源范式）：
// 契约（方法名 / wire 参数名 / 结果类型名 / 顺序）只写在 src/typert-manifest.js。
//   ① host：src/typert.host.js 的 TYPERT.invocations / model.members ≡ manifest；
//   ② client：**构建产物 client.js** 在 vm 里真实 apply，捕获 $mount contribution，
//      descriptors ≡ manifest 派生规格（忘重建 client.js 也会红）；
//   ③ 两侧互核：同名方法 wire / 结果 typeSymbol 一致；
//   ④ manifest 每个方法在 src/client.jsx 有真实调用点（漏接线 → 面板无入口）。
// 跑法：node --no-warnings test/typert-parity.test.mjs（需先 build:host + build:client）
import assert from 'node:assert'
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import * as zod from 'zod'
import { TYPERT } from '../src/typert.host.js'
import { REDBLUE_TYPERT_MANIFEST, methodSignatureOf, clientDescriptorSpecs } from '../src/typert-manifest.js'

const FILE = fileURLToPath(new URL('../lib/client.js', import.meta.url))
const PKG = REDBLUE_TYPERT_MANIFEST.package
const symbolOf = (name) => `${PKG}#${name}`

// ── ① host 侧：TYPERT ≡ manifest ─────────────────────────────────────────────
assert.equal(TYPERT.package, PKG)
assert.equal(TYPERT.invocations.length, REDBLUE_TYPERT_MANIFEST.methods.length)
assert.equal(TYPERT.invocations.length, 3, '契约保持 3 方法（campaigns/board/coverage）')

REDBLUE_TYPERT_MANIFEST.methods.forEach((entry, index) => {
  const inv = TYPERT.invocations[index]
  assert.equal(inv.method, entry.method, `第 ${index} 条方法顺序不一致`)
  assert.equal(inv.id, `${PKG}#${REDBLUE_TYPERT_MANIFEST.namespace}/${entry.method}`)
  assert.equal(inv.service, REDBLUE_TYPERT_MANIFEST.service)
  assert.equal(inv.namespace, REDBLUE_TYPERT_MANIFEST.namespace)
  assert.equal(inv.invocation.kind, 'direct')
  assert.deepEqual(inv.parameters.map((p) => p.wire), entry.params.map((p) => p.wire))
  inv.parameters.forEach((param, pi) => {
    assert.equal(param.name, entry.params[pi].wire)
    assert.equal(param.source, 'json')
    assert.equal(param.codec.mode, 'strict')
    assert.equal(param.codec.typeSymbol, symbolOf(entry.params[pi].type))
    assert.equal(typeof param.codec.create, 'function')
  })
  assert.equal(inv.result.mode, 'strict')
  assert.equal(inv.result.typeSymbol, symbolOf(entry.result))
})
console.log(`  OK   host invocations ≡ manifest（${TYPERT.invocations.length} 方法）`)

const members = TYPERT.model.services[0].members
assert.deepEqual(members.map((x) => x.name), REDBLUE_TYPERT_MANIFEST.methods.map((x) => x.method))
REDBLUE_TYPERT_MANIFEST.methods.forEach((entry, index) => {
  assert.equal(members[index].signature, methodSignatureOf(entry))
  assert.ok(typeof members[index].summary === 'string' && members[index].summary !== '')
})
assert.equal(TYPERT.model.services[0].key, 'redblueCampaigns')
console.log('  OK   host model.members ≡ manifest（签名派生 + 摘要齐全）')

// ── ② client 侧：构建产物实际 $mount 的 contribution ≡ manifest ──────────────
class FakeComponent {
  constructor(props) { this.props = props ?? {}; this.state = {} }
  setState(next) { this.state = { ...this.state, ...(typeof next === 'function' ? next(this.state) : next) } }
}
const React = {
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false)
    const merged = { ...(props ?? {}) }
    if (flat.length > 0) merged.children = flat.length === 1 ? flat[0] : flat
    return { type, props: merged, children: flat }
  },
  useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
  useMemo(fn) { return fn() },
  useCallback(fn) { return fn },
  useRef(value) { return { current: value } },
  useEffect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanup() },
}
React.Component = FakeComponent
React.PureComponent = class extends FakeComponent {}
React.Children = {
  map: (children, fn) => (Array.isArray(children) ? children : []).map(fn),
  forEach: (children, fn) => { React.Children.map(children, fn) },
  toArray: (children) => React.Children.map(children, (c) => c),
  count: (children) => React.Children.map(children, (c) => c).length,
  only: (children) => children,
}
React.cloneElement = (element, props, ...children) => ({ ...element, props: { ...(element.props ?? {}), ...(props ?? {}) }, children })
React.version = '18.3.1-fake'
React.Fragment = Symbol.for('react.fragment')
React.createContext = (defaultValue) => ({ _currentValue: defaultValue, Provider: { $$typeof: Symbol.for('react.provider') }, Consumer: null })
React.forwardRef = (render) => ({ $$typeof: Symbol.for('react.forward_ref'), render })
React.memo = (type) => ({ $$typeof: Symbol.for('react.memo'), type })
React.isValidElement = () => false

const head = { children: [], appendChild(node) { this.children.push(node) } }
const doc = {
  head,
  documentElement: { nodeType: 1 },
  createElement() { return { dataset: {}, textContent: '', remove() {} } },
  addEventListener() {},
  removeEventListener() {},
}
let loaderConfig = null
const windowStub = {
  __ModuleLoader__: { load(config) { loaderConfig = config } },
  location: { search: '' },
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
}
vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), {
  window: windowStub,
  document: doc,
  console,
  Set, Map, Object, Array, String, Number, Math, JSON, Date, RegExp, Error, Promise,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
})
assert.ok(loaderConfig !== null)
assert.equal(loaderConfig.id, PKG)

let mounted = null
const sessionsStub = { list: { getSnapshot: () => ({ current: 'sess-parity', byId: { 'sess-parity': { agentPreset: 'tsf-redblue' } } }), subscribe: () => () => {} } }
const ctx = {
  effect: (run) => run(),
  get: (key) => {
    if (key === 'typert') return { $mount: async (contribution) => { mounted = contribution; return () => {} } }
    if (key === 'remote.redblueCampaigns') return { board: async () => ({ ok: true, value: null }), coverage: async () => ({ ok: true, value: null }), campaigns: async () => ({ ok: true, value: null }) }
    if (key === 'sessions') return sessionsStub
    return undefined
  },
  sessions: sessionsStub,
  slots: { inject: (name, factory) => factory(), register: () => () => {} },
}
const plugin = loaderConfig.factory((id) => {
  if (id === 'react') return React
  if (id === 'react-dom') return { createPortal: (c) => c, version: React.version }
  if (id === 'react/jsx-runtime') return { jsx: React.createElement, jsxs: React.createElement, Fragment: React.Fragment }
  if (id === 'zod') return zod // 真 zod：strictCodec 构造 typeSymbol/create()
  throw new Error(`未预期的 require: ${id}`)
})
plugin.apply(ctx)
await new Promise((resolve) => setTimeout(resolve, 60))
assert.ok(mounted !== null, 'client.js 没有向网关 $mount 任何 contribution')
assert.equal(mounted.package, PKG)

const specs = clientDescriptorSpecs()
const descriptors = mounted.descriptors
assert.equal(descriptors.length, specs.length)
for (const spec of specs) {
  const desc = descriptors.find((d) => d.method === spec.method)
  assert.ok(desc !== undefined, `client 缺方法 ${spec.method}`)
  assert.equal(desc.id, spec.id)
  assert.equal(desc.service, spec.service)
  assert.equal(desc.namespace, spec.namespace)
  assert.equal(desc.invocation.kind, 'direct')
  assert.deepEqual(desc.parameters.map((p) => p.wire), spec.parameters.map((p) => p.wire))
  desc.parameters.forEach((param, pi) => {
    assert.equal(param.name, spec.parameters[pi].name)
    assert.equal(param.source, 'json')
    assert.equal(param.codec?.typeSymbol, symbolOf(spec.parameters[pi].type))
  })
  assert.equal(desc.result?.mode, 'strict')
  assert.equal(desc.result?.typeSymbol, symbolOf(spec.result))
}
console.log(`  OK   client.js 实际 $mount contribution ≡ manifest（${descriptors.length} descriptors）`)

// ── ③ 两侧互核 ────────────────────────────────────────────────────────────────
for (const inv of TYPERT.invocations) {
  const desc = descriptors.find((d) => d.method === inv.method)
  assert.deepEqual(desc.parameters.map((p) => p.wire), inv.parameters.map((p) => p.wire))
  assert.equal(desc.result.typeSymbol, inv.result.typeSymbol)
}
console.log('  OK   host ↔ client 同名方法 wire/结果类型互核一致')

// ── ④ manifest 每个方法在 src/client.jsx 有真实调用点 ─────────────────────────
const CLIENT_SOURCE = fileURLToPath(new URL('../src/client.jsx', import.meta.url))
const clientSource = fs.readFileSync(CLIENT_SOURCE, 'utf8')
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const missing = []
for (const entry of REDBLUE_TYPERT_MANIFEST.methods) {
  const re = new RegExp(`[\\w$]\\.[\\w$.]*\\b${escapeRegExp(entry.method)}\\s*\\(`, 'g')
  if (re.exec(clientSource) === null) missing.push(entry.method)
}
if (missing.length > 0) console.log(`missingClientCall: ${missing.join(', ')}`)
assert.deepEqual(missing, [], `manifest 方法在 src/client.jsx 里没有调用点：${missing.join(', ')}`)
console.log('  OK   src/client.jsx 覆盖 manifest 全部方法的调用点')
console.log('typert-parity: OK（单一真源 src/typert-manifest.js，3 方法）')