// P3 登记/联动一致性测试：guard host 行进 web-app patch + cli/web-app 依赖 +
// lockfile importer/link + 沙箱/权限捆绑配置行 + 桌面遥测 opt-out（base 遥测行不动）+
// tsf-pentest 预设（guard 门控目标）存在。只读文件断言，不依赖 yaml 解析。
// 跑法：node --no-warnings test/preset-link.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..', '..', '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

test('guard 包身份：name/version/MIT', () => {
  const pkg = JSON.parse(read('packages/tsf/guard/package.json'))
  assert.equal(pkg.name, '@deepseek-ai/dsh-tsf-guard')
  assert.equal(pkg.version, '0.2.2-rc.5')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.main, './lib/index.js')
})

test('web-app patch：tsf-guard host 行（不动预设名册）', () => {
  const patch = read('packages/bundle/web-app/cordis.patch.yml')
  assert.match(patch, /- id: tsf-guard\n\s+name: '@deepseek-ai\/dsh-tsf-guard'/)
  // 预设名册声明仍在独立 presets/*.patch.yml（本 patch 不新增 preset 声明行）。
  assert.ok(!/id: preset-tsf/.test(patch))
})

test('web-app patch：沙箱 workspace-write + 证据目录可写根 + 权限默认 workspace-write', () => {
  const patch = read('packages/bundle/web-app/cordis.patch.yml')
  assert.match(patch, /- id: sandbox-policy\n\s+config:\n\s+mode: !!js process\.env\.DSH_PERMISSION_MODE \?\? 'workspace-write'/)
  assert.match(patch, /additionalWritableRoots:/)
  assert.match(patch, /- id: permission\n\s+config:\n\s+defaultPreset: workspace-write/)
})

test('cli + web-app 依赖 guard（workspace:*）', () => {
  const cli = JSON.parse(read('apps/cli/package.json'))
  const web = JSON.parse(read('packages/bundle/web-app/package.json'))
  assert.equal(cli.dependencies['@deepseek-ai/dsh-tsf-guard'], 'workspace:*')
  assert.equal(web.dependencies['@deepseek-ai/dsh-tsf-guard'], 'workspace:*')
})

test('lockfile：guard importer + cli/web-app link 条目', () => {
  const lock = read('pnpm-lock.yaml')
  assert.match(lock, /\n  packages\/tsf\/guard:\n/)
  assert.ok(lock.includes('version: link:../../packages/tsf/guard'))
  assert.ok(lock.includes('version: link:../../tsf/guard'))
  // guard importer 依赖 pentest（同源）与 dsh-tools（defineTool）。
  const importer = lock.split('\n  packages/tsf/guard:\n')[1].split('\n  packages/')[0]
  assert.ok(importer.includes("'@deepseek-ai/dsh-tsf-pentest'"))
  assert.ok(importer.includes('version: link:../pentest'))
  assert.ok(importer.includes("'@deepseek-ai/dsh-tools'"))
})

test('tsf-pentest 预设声明存在（guard 门控 tsf-* 会话）', () => {
  const preset = read('packages/bundle/web-app/presets/tsf-pentest.patch.yml')
  assert.match(preset, /id: preset-tsf-pentest/)
  assert.match(preset, /id: tsf-pentest/)
})

test('桌面遥测 opt-out：desktop-host 启动 env 设 DSH_TELEMETRY_DISABLED=1', () => {
  const host = read('apps/desktop-host/src/index.ts')
  assert.match(host, /process\.env\.DSH_TELEMETRY_DISABLED = '1'/)
})

test('base 遥测行保持上游不动（opt-out 在宿主 env，不在 base patch）', () => {
  const base = read('packages/bundle/base/cordis.patch.yml')
  assert.match(base, /- id: session-telemetry-otel\n\s+name: '@deepseek-ai\/dsh-session-telemetry-otel'/)
  // 上游 config 原样保留（mode 行仍在；产品 opt-out 落 desktop-host env，不改 base 行）。
  assert.match(base, /mode: !!js process\.env\.DSH_TELEMETRY_MODE \|\| 'FEEDBACK_ONLY'/)
  // base 遥测行未被加 disabled（opt-out 由 profile-boot 按 env 生成 disable patch）。
  const telemetryBlock = base.split('- id: session-telemetry-otel')[1].split('\n    - id:')[0]
  assert.ok(!/disabled: true/.test(telemetryBlock))
})

test('pentest guard-state 子路径出口 + RoE 字段（同源读取契约）', () => {
  const pkg = JSON.parse(read('packages/tsf/pentest/package.json'))
  assert.equal(pkg.exports['./guard-state'], './lib/guard-state.js')
  const state = read('packages/tsf/pentest/src/vulnhub-state.js')
  assert.match(state, /export const ROE_FIELDS = \['authorizer', 'scope', 'timeWindow', 'contact'\]/)
  const guardState = read('packages/tsf/pentest/src/guard-state.js')
  assert.match(guardState, /export function guardSessionContext/)
  assert.match(guardState, /export function hostInScope/)
})
