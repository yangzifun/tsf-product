// P4 预设声明一致性 + 登记守门（照 pentest preset-sync / guard preset-link 范式）：
//   ① 规范快照（preset/tsf-redblue/agent.cordis.yml）vs 名册激活声明
//     （web-app presets/tsf-redblue.patch.yml，order 2）plugins 逐字段一致；
//   ② 名册政策：registry default 仍 tsf-pentest；web-app manifest 发布/挂载声明文件；
//   ③ 本包 cordis.patch.yml：宿主归属行 name == 包根名；声明占位行 disabled；
//   ④ 核心行复用 tsf-pentest（除 persona 外逐行一致）+ redblue 引擎行指向本包；
//   ⑤ 登记：cli/web-app/sdk-runtime 依赖 workspace:* + lockfile importer/link。
// 跑法：node --no-warnings test/preset-sync.test.mjs
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const repo = path.resolve(root, '..', '..', '..')
const webApp = path.resolve(repo, 'packages', 'bundle', 'web-app')

const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (data) => data })
const schema = yaml.DEFAULT_SCHEMA.extend([jsType])
const load = (file) => yaml.load(fs.readFileSync(file, 'utf8'), { schema })

let failed = 0
const check = (label, ok, detail) => {
  if (ok) { console.log(`  OK   ${label}`); return }
  failed += 1
  console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${detail}`}`)
}

// ① 规范快照 vs 名册激活声明。
const mirror = load(path.join(root, 'preset', 'tsf-redblue', 'agent.cordis.yml'))
const rosterPatch = load(path.join(webApp, 'presets', 'tsf-redblue.patch.yml'))
const declaration = rosterPatch.find((patch) => Array.isArray(patch.insert))
  ?.insert.find((row) => row.id === 'preset-tsf-redblue')
check('名册存在 preset-tsf-redblue 声明行', declaration !== undefined)
check('声明行 name 是 @deepseek-ai/dsh-agent-preset', declaration?.name === '@deepseek-ai/dsh-agent-preset')
check('声明 config.id === tsf-redblue', declaration?.config?.id === 'tsf-redblue')
check('声明 order === 2（产品名册第二位）', declaration?.config?.order === 2)
try {
  assert.deepStrictEqual(declaration.config.plugins, mirror)
  check('plugins 列表与规范快照逐字段一致', true)
} catch (error) {
  check('plugins 列表与规范快照逐字段一致', false, String(error.message).split('\n').slice(0, 6).join(' | '))
}

// ② 名册政策：default 仍 tsf-pentest；manifest 发布/挂载声明文件。
const webPatch = load(path.join(webApp, 'cordis.patch.yml'))
const registry = webPatch.flatMap((p) => Array.isArray(p.insert) ? p.insert : []).find((r) => r.id === 'agent-preset-registry')
check('agent-preset-registry default 仍 tsf-pentest（redblue 是可选名册项）', registry?.config?.default === 'tsf-pentest')
const manifest = JSON.parse(fs.readFileSync(path.join(webApp, 'package.json'), 'utf8'))
check('web-app dsh.bundle.patch 数组含 tsf-redblue 声明文件', manifest.dsh.bundle.patch.includes('./presets/tsf-redblue.patch.yml'))
check('web-app files 发布 tsf-redblue 声明文件', manifest.files.includes('presets/tsf-redblue.patch.yml'))

// ③ 本包 patch：宿主归属行 + disabled 占位行。
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const ownPatch = load(path.join(root, 'cordis.patch.yml'))
const rows = ownPatch.find((p) => Array.isArray(p.insert))?.insert ?? []
const ui = rows.find((r) => r.id === 'tsf-redblue-ui')
check('宿主归属行 name == 包根名', ui?.name === pkg.name, `${ui?.name} vs ${pkg.name}`)
const placeholder = rows.find((r) => r.id === 'tsf-redblue-preset')
check('预设声明占位行 disabled（激活声明只在名册一处）', placeholder?.disabled === true)

// ④ 核心行复用 tsf-pentest + redblue 引擎行。
const pentestRoster = load(path.join(webApp, 'presets', 'tsf-pentest.patch.yml'))
const pentestPlugins = pentestRoster.find((p) => Array.isArray(p.insert))?.insert.find((r) => r.id === 'preset-tsf-pentest')?.config?.plugins ?? []
check('redblue plugins = pentest 核心行 + redblue 引擎行', mirror.length === pentestPlugins.length + 1)
let coreDrift = []
for (let i = 0; i < pentestPlugins.length; i += 1) {
  const expected = pentestPlugins[i]
  const actual = mirror[i]
  if (expected.id === 'persona') {
    if (actual?.id !== 'persona' || actual?.config?.prefix === expected?.config?.prefix) coreDrift.push('persona（应替换）')
    if (actual?.config?.text !== actual?.config?.prefix) coreDrift.push('persona text 锚点')
    continue
  }
  try { assert.deepStrictEqual(actual, expected) } catch { coreDrift.push(expected.id) }
}
check('除 persona 外核心行与 tsf-pentest 逐字段一致（复用不漂移）', coreDrift.length === 0, coreDrift.join(', '))
const redblueRow = mirror.find((r) => r.id === 'redblue')
check('redblue 引擎行 name 指向本包 /redblue 子路径', redblueRow?.name === `${pkg.name}/redblue`)
check('pentest 引擎行仍在（继承渗透工具面）', mirror.some((r) => r.name === '@deepseek-ai/dsh-tsf-pentest/pentest'))
const persona = mirror.find((r) => r.id === 'persona')?.config?.prefix ?? ''
check('persona 含红蓝编排要素（战役/Team 任务板/蓝队证据/调度）', ['tsf_campaign_', 'team_task_create', '蓝队', 'schedule_create'].every((token) => persona.includes(token)))

// ⑤ 登记：依赖 + lockfile（照 guard preset-link 口径）。
const cli = JSON.parse(fs.readFileSync(path.join(repo, 'apps', 'cli', 'package.json'), 'utf8'))
const sdkRuntime = JSON.parse(fs.readFileSync(path.join(repo, 'python', 'sdk-runtime', 'package.json'), 'utf8'))
check('cli 依赖 redblue（workspace:*）', cli.dependencies[pkg.name] === 'workspace:*')
check('web-app 依赖 redblue（workspace:*）', manifest.dependencies[pkg.name] === 'workspace:*')
check('sdk-runtime 依赖 redblue（runtime closure：预设插件必须在部署根）', sdkRuntime.dependencies[pkg.name] === 'workspace:*')
const lock = fs.readFileSync(path.join(repo, 'pnpm-lock.yaml'), 'utf8')
check('lockfile 含 redblue importer', /\n  packages\/tsf\/redblue:\n/.test(lock))
check('lockfile cli/web-app link 条目', lock.includes('version: link:../../packages/tsf/redblue') && lock.includes('version: link:../../tsf/redblue'))
const importer = lock.split('\n  packages/tsf/redblue:\n')[1]?.split('\n  packages/')[0] ?? ''
check('redblue importer 依赖 pentest（同源）与 dsh-tools（defineTool）', importer.includes("'@deepseek-ai/dsh-tsf-pentest'") && importer.includes('version: link:../pentest') && importer.includes("'@deepseek-ai/dsh-tools'"))
// official-bundles：web 模板叠 redblue 层（照 pentest 范式）。
const bundles = fs.readFileSync(path.join(repo, 'packages', 'util', 'official-bundles', 'src', 'bundles.ts'), 'utf8')
check('official-bundles web 模板含 redblue 层', bundles.includes("'@deepseek-ai/dsh-tsf-pentest', '@deepseek-ai/dsh-tsf-redblue'"))

console.log(failed === 0 ? 'preset-sync: OK（声明一致性 + 名册政策 + 登记）' : `preset-sync: ${failed} 项失败`)
process.exit(failed === 0 ? 0 : 1)