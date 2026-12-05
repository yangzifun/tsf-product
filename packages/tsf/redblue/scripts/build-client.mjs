// 把 src/client.jsx（ESM，import react）打包成 DSH __ModuleLoader__ 客户端工件。
// react/react-dom/zod 外置 → 由宿主模块表 require 提供（不重复装 React；zod 运行时
// 探测宿主白名单，探测不到退回空清单的语义与 pentest 同口径）。
// 面板自绘 markup（无 antd 依赖）：主题 token --dsw-alias-*，自有前缀 dxh-rb-*。
// 用法：node scripts/build-client.mjs [entry] [out]
import esbuild from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const entry = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'src', 'client.jsx')
const out = process.argv[3] ? path.resolve(process.argv[3]) : path.join(root, 'lib', 'client.js')

const result = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2020'],
  external: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', 'zod'],
  write: false,
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.js': 'jsx' },
  charset: 'utf8',
  minifyWhitespace: true,
  minifySyntax: true,
  minifyIdentifiers: false,
  minify: false,
})

const code = result.outputFiles[0].text
const banner = `window.__ModuleLoader__.load({\n  id: '@deepseek-ai/dsh-tsf-redblue',\n  factory(require) {\n    var module = { exports: {} };\n`
const footer = `\n    return module.exports.default !== undefined ? module.exports.default : module.exports;\n  }\n});\n`
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, banner + code + footer, 'utf8')
console.log(`built ${path.relative(root, out)} (${(code.length / 1024).toFixed(0)} kB bundle)`)