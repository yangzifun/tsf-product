// 产品内置布局（照 pentest/guard 范式）：把 host 三个入口（src/index.js、
// src/redblue.js 预设引擎行、src/typert.host.js）及依赖打成自包含工件 lib/。
// zod 内联（Config/typert schema 校验）；node:* 内置外置；
// @deepseek-ai/dsh-tsf-pentest/*（guard-state 同源快照 + chain-api 薄委托）与
// @deepseek-ai/dsh-tools **外置运行时 import**——与 pentest 宿主半共享 ESM 单例
// （splitting chunk），凭证/存储/ATT&CK 口径绝不打包分叉。
// 产物由 package.json main/exports 指向；真源在 src/（测试按源码跑）。
// 用法：node scripts/build-host.mjs
import esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const outdir = path.join(root, 'lib')

const result = await esbuild.build({
  entryPoints: [
    path.join(root, 'src', 'index.js'),
    path.join(root, 'src', 'redblue.js'),
    path.join(root, 'src', 'typert.host.js'),
  ],
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  external: [
    'node:*',
    '@deepseek-ai/dsh-tsf-pentest',
    '@deepseek-ai/dsh-tsf-pentest/*',
    '@deepseek-ai/dsh-tools',
  ],
  outdir,
  write: false,
  logLevel: 'warning',
  charset: 'utf8',
  minifyWhitespace: true,
  minifySyntax: true,
  minifyIdentifiers: false,
  banner: { js: '// 生成工件：node scripts/build-host.mjs 重建；真源在 src/，请勿直接编辑本目录文件。' },
})

// 清掉上次构建的残留 chunk（splitting 的 chunk 名随内容哈希变化）。
fs.rmSync(outdir, { recursive: true, force: true })
let total = 0
for (const file of result.outputFiles) {
  const abs = path.resolve(file.path)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, file.text, 'utf8')
  total += file.text.length
}
console.log(`built lib/ host artifacts (${result.outputFiles.length} files, ${(total / 1024).toFixed(0)} kB total)`)