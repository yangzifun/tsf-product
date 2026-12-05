// Verify that an installed TSF client really ships the product capability.
// The dsh runtime lives inside resources/app.asar, so assertions read the archive through
// @electron/asar instead of walking the filesystem.
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

// @electron/asar is a devDependency of apps/desktop (pnpm keeps it out of the root linker),
// so resolve it from there and fall back to the virtual store layout.
function loadAsar() {
  const requireFromDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url))
  try {
    return requireFromDesktop(requireFromDesktop.resolve('@electron/asar'))
  }
  catch {
    const store = resolve(import.meta.dirname, '..', 'node_modules', '.pnpm')
    const dir = existsSync(store)
      ? readdirSync(store).filter(name => name.startsWith('@electron+asar@')).sort().pop()
      : undefined
    if (dir === undefined) throw new Error('cannot locate @electron/asar; run pnpm install first')
    return requireFromDesktop(join(store, dir, 'node_modules', '@electron', 'asar'))
  }
}

const asar = loadAsar()

const REQUIRED_PACKAGES = [
  '@deepseek-ai/dsh-tsf-pentest',
  '@deepseek-ai/dsh-tsf-guard',
  '@deepseek-ai/dsh-tsf-redblue',
  '@deepseek-ai/dsh-client-ui-brand-tsf',
]
const REQUIRED_PRESETS = ['tsf-pentest.patch.yml', 'tsf-redblue.patch.yml']

function findAsar(root) {
  const direct = join(root, 'resources', 'app.asar')
  if (existsSync(direct)) return direct
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const candidate = join(root, entry.name, 'resources', 'app.asar')
    if (existsSync(candidate)) return candidate
  }
  throw new Error(`no resources/app.asar under ${root}`)
}

/** Read one archived file, tolerating the leading-slash variations entry lists use. */
function readArchiveFile(archive, entry) {
  const candidates = [entry, entry.replace(/^[/\\]/, ''), `/${entry.replace(/^[/\\]/, '')}`]
  for (const candidate of candidates) {
    try {
      return asar.extractFile(archive, candidate)
    }
    catch { /* try the next spelling */ }
  }
  return undefined
}

function main() {
  const appDir = process.argv[2]
  if (!appDir) throw new Error('usage: verify-shipped-tsf.mjs <installed app directory>')
  const root = resolve(appDir)
  const archive = findAsar(root)
  console.log(`archive: ${archive}`)

  const entries = asar.listPackage(archive)
  const normalized = entries.map(entry => entry.split('\\').join('/'))

  const failures = []
  for (const pkg of REQUIRED_PACKAGES) {
    const marker = `/node_modules/${pkg}/`
    const hit = normalized.some(entry => entry.includes(marker))
    console.log(`${hit ? 'ok  ' : 'MISS'} package ${pkg}`)
    if (!hit) failures.push(`package not shipped: ${pkg}`)
  }

  for (const preset of REQUIRED_PRESETS) {
    const hit = normalized.some(entry => entry.endsWith(`/presets/${preset}`))
    console.log(`${hit ? 'ok  ' : 'MISS'} preset ${preset}`)
    if (!hit) failures.push(`preset not shipped: ${preset}`)
  }

  // The web-app patch files are pre-applied into the generated configuration at prepare time,
  // so assert the runtime manifest instead: it is what the installed host actually reads.
  const runtimeEntry = normalized.find(entry => entry.endsWith('/dsh/desktop-runtime.json'))
  if (runtimeEntry) {
    const bytes = readArchiveFile(archive, runtimeEntry)
    if (bytes === undefined) {
      failures.push('cannot read shipped desktop-runtime.json')
    }
    else {
      const text = bytes.toString('utf8')
      for (const pkg of ['dsh-tsf-pentest', 'dsh-tsf-guard', 'dsh-tsf-redblue', 'dsh-client-ui-brand-tsf']) {
        const shipped = text.includes(pkg)
        console.log(`${shipped ? 'ok  ' : 'MISS'} runtime manifest lists ${pkg}`)
        if (!shipped) failures.push(`runtime manifest does not list ${pkg}`)
      }
    }
  }
  else {
    failures.push('shipped desktop-runtime.json not found')
  }

  const pentestEntry = normalized.find(entry => entry.includes('/node_modules/@deepseek-ai/dsh-tsf-pentest/') && entry.endsWith('/package.json'))
  if (pentestEntry) {
    const bytes = readArchiveFile(archive, pentestEntry)
    if (bytes !== undefined) {
      const manifest = JSON.parse(bytes.toString('utf8'))
      console.log(`ok   shipped tsf-pentest version ${manifest.version}`)
    }
  }

  if (failures.length > 0) {
    console.error('\nshipped capability check failed:')
    for (const failure of failures) console.error(` - ${failure}`)
    process.exit(1)
  }
  console.log('\nshipped TSF capability verified')
}

main()