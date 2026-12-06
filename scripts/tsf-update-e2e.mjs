// End-to-end check of the updater path shipped by the product, without needing a signed channel.
//
// Uses the repository's Electron binary to run a tiny harness that imports the electron-updater
// copy packaged inside the installed client (resources/app.asar/node_modules/electron-updater),
// points it at a locally served generic feed that advertises a newer version, and records the
// updater events. A pass means the shipped updater detects the feed, downloads the advertised
// artifact and verifies its sha512 - everything short of the interactive "restart to install".
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

function argument(name) {
  const prefix = `--${name}=`
  const hit = process.argv.find(value => value.startsWith(prefix))
  return hit === undefined ? undefined : hit.slice(prefix.length)
}

const installDir = argument('install-dir')
const installer = argument('installer')
const electronExe = argument('electron-exe')
if (!installDir || !installer || !electronExe) {
  console.error('usage: tsf-update-e2e.mjs --install-dir=<dir> --installer=<exe> --electron-exe=<path>')
  process.exit(2)
}

const root = await mkdtemp(join(tmpdir(), 'tsf-update-e2e-'))
const feedDir = join(root, 'feed')
const harnessDir = join(root, 'harness')
const resultFile = join(root, 'result.json')
await mkdir(feedDir, { recursive: true })
await mkdir(harnessDir, { recursive: true })

// The feed advertises a newer version but serves the installer we already built; the updater
// only needs the artifact to exist and match its checksum for this check.
const advertisedVersion = '0.2.2-rc.6'
const advertisedName = `tsf-${advertisedVersion}-win-x64-unsigned.exe`
const feedInstaller = join(feedDir, advertisedName)
await copyFile(installer, feedInstaller)
const bytes = await readFile(feedInstaller)
const sha512 = createHash('sha512').update(bytes).digest('base64')
const size = (await stat(feedInstaller)).size
await writeFile(join(feedDir, 'stable.yml'), [
  `version: ${advertisedVersion}`,
  'files:',
  `  - url: ${advertisedName}`,
  `    sha512: ${sha512}`,
  `    size: ${size}`,
  `path: ${advertisedName}`,
  `sha512: ${sha512}`,
  `releaseDate: '${new Date().toISOString()}'`,
  '',
].join('\n'))

await writeFile(join(harnessDir, 'package.json'), JSON.stringify({
  name: 'tsf-updater-harness', version: '0.2.2-rc.5', main: 'main.js',
}, undefined, 2))
await writeFile(join(harnessDir, 'main.js'), `const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const events = []
let finished = false
function record(name, payload) {
  events.push({ name, payload: payload ?? null, at: new Date().toISOString() })
}
function finish(code) {
  if (finished) return
  finished = true
  try { fs.writeFileSync(process.env.TSF_E2E_RESULT, JSON.stringify({ events, code })) } catch (error) { console.error(error) }
  app.exit(code)
}
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
process.on('uncaughtException', error => { record('uncaught', String(error && (error.message || error))); finish(9) })
app.whenReady().then(() => {
  let updaterModule
  try {
    updaterModule = require(path.join(process.env.TSF_INSTALL_DIR, 'resources', 'app.asar', 'node_modules', 'electron-updater'))
  } catch (error) {
    record('require-failed', String(error && error.message))
    finish(3)
    return
  }
  const { autoUpdater } = updaterModule
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = true
  autoUpdater.channel = 'stable'
  // The harness is not a packaged app; without this electron-updater skips the check silently.
  autoUpdater.forceDevUpdateConfig = true
  autoUpdater.logger = null
  autoUpdater.on('checking-for-update', () => record('checking-for-update'))
  autoUpdater.on('update-available', info => record('update-available', { version: info && info.version }))
  autoUpdater.on('update-not-available', info => { record('update-not-available', { version: info && info.version }); finish(4) })
  autoUpdater.on('download-progress', progress => record('download-progress', { percent: Math.round(progress.percent) }))
  autoUpdater.on('update-downloaded', info => {
    record('update-downloaded', { version: info && info.version, file: info && info.downloadedFile })
    finish(0)
  })
  autoUpdater.on('error', error => { record('error', String(error && (error.message || error))); finish(5) })
  try {
    record('module-ready', { exports: Object.keys(updaterModule || {}) })
    autoUpdater.checkForUpdates().catch(error => { record('check-failed', String(error && (error.message || error))); finish(6) })
  } catch (error) {
    record('setup-failed', String(error && (error.message || error)))
    finish(7)
  }
  setTimeout(() => { record('timeout'); finish(8) }, 120000)
})
`)

const server = createServer(async (req, res) => {
  const name = (req.url ?? '/').replace(/^\//, '').split('?')[0]
  const target = join(feedDir, name)
  try {
    const info = await stat(target)
    res.writeHead(200, {
      'content-type': name.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream',
      'content-length': info.size,
    })
    createReadStream(target).pipe(res)
  }
  catch {
    res.writeHead(404).end('not found')
  }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const port = server.address().port
const feedUrl = `http://127.0.0.1:${port}/`
console.log(`feed served at ${feedUrl} (advertised ${advertisedVersion})`)

// electron-updater reads this when forceDevUpdateConfig is set, which is how a non-packaged
// harness reaches the same provider path the installed app uses.
await writeFile(join(harnessDir, 'dev-app-update.yml'), [
  'provider: generic',
  `url: ${feedUrl}`,
  'channel: stable',
  'updaterCacheDirName: tsf-update-e2e',
  '',
].join('\n'))
const child = spawn(electronExe, ['--no-sandbox', '--disable-gpu', harnessDir], {
  env: {
    ...process.env,
    TSF_INSTALL_DIR: resolve(installDir),
    TSF_E2E_FEED: feedUrl,
    TSF_E2E_RESULT: resultFile,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let childLog = ''
child.stdout.on('data', chunk => { childLog += chunk })
child.stderr.on('data', chunk => { childLog += chunk })

const exited = new Promise(done => child.once('close', code => done(code)))
const killed = setTimeout(() => child.kill('SIGKILL'), 240000)
const code = await exited
clearTimeout(killed)
server.close()

let result
try { result = JSON.parse(await readFile(resultFile, 'utf8')) }
catch { result = undefined }
console.log(`harness exit ${code}`)
if (result) {
  for (const event of result.events) console.log(`event ${event.name} ${JSON.stringify(event.payload)}`)
}
if (!result) {
  console.error('harness produced no result file')
  if (childLog) console.error(childLog.slice(-4000))
  process.exit(1)
}

const downloaded = result.events.find(event => event.name === 'update-downloaded')
const available = result.events.find(event => event.name === 'update-available')
if (result.code !== 0 || !available || !downloaded) {
  console.error('updater flow did not reach update-downloaded')
  if (childLog) console.error(childLog.slice(-4000))
  process.exit(1)
}
if (available.payload?.version !== advertisedVersion || downloaded.payload?.version !== advertisedVersion) {
  console.error(`unexpected advertised version: ${JSON.stringify(available.payload)} / ${JSON.stringify(downloaded.payload)}`)
  process.exit(1)
}
const downloadedFile = downloaded.payload?.file
if (!downloadedFile) {
  console.error('update-downloaded carries no file path')
  process.exit(1)
}
const downloadedSha = createHash('sha512').update(await readFile(downloadedFile)).digest('base64')
if (downloadedSha !== sha512) {
  console.error(`downloaded artifact checksum mismatch: ${downloadedSha} != ${sha512}`)
  process.exit(1)
}
console.log(`downloaded ${downloadedFile} (${(await stat(downloadedFile)).size} bytes, sha512 verified)`)
console.log('TSF update path verified end to end (detect -> download -> checksum)')