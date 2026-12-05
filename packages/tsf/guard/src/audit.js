/**
 * P3 审计日志：新 storage domain `tsf-guard` v1，**只增 JSONL** medium，0600 权限。
 *
 * 为什么是插件自有 JSONL 文件而非宿主 storage-domain KV：宿主 json 后端是整文档
 * 重写（KV set 替换记录），与「只增不可改」的审计语义冲突，且不保证 0600。本模块
 * 以 `fs.appendFileSync(flag:'a', mode:0o600)` 落产品目录（与 pentest 状态同根），
 * 域身份 {name:'tsf-guard', version:1} 作为首条 domain-header 记录写入；此后每条
 * 记录一行 JSON（seq 单调递增、跨重启续接），**绝不重写/截断/删除既有行**。
 *
 * 记录类型（kind）：domain-header / tool-result（工具执行摘要）/ guard-deny（授权判定
 * 与越界拒绝）/ appeal-granted / appeal-denied / appeal-unavailable（申诉审批）/
 * scope-deny（verify 发包越界，经 pentest 审计 sink）/ roe-update / audit-export（导出回执）。
 *
 * 红线：记录只含非密摘要；序列化前再兜底脱敏 vh_ Key（防上游误带）。导出产物是
 * 独立交付文件（不改审计日志本体），导出动作本身追加一条 audit-export 回执引用。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { GUARD_DOMAIN, productStateRoot } from '@deepseek-ai/dsh-tsf-pentest/guard-state'

/** 审计域身份（只增 JSONL medium 的域名与版本）。 */
export const AUDIT_DOMAIN = GUARD_DOMAIN

/** 审计文件位置：TSF_GUARD_AUDIT 显式覆盖 > 产品目录 guard/audit.jsonl。 */
export function defaultAuditFile(env = process.env) {
  const override = typeof env.TSF_GUARD_AUDIT === 'string' ? env.TSF_GUARD_AUDIT.trim() : ''
  if (override !== '') return path.resolve(override)
  return path.join(productStateRoot({ env }), 'guard', 'audit.jsonl')
}

/** 兜底脱敏：平台 API Key（vh_ 前缀）→ <REDACTED>（与 pentest 既有口径一致）。 */
const redactLine = (text) => text.replace(/\bvh_[A-Za-z0-9_-]+/g, '<REDACTED>')

/**
 * 创建只增审计存储。
 * @param {object} [options] {file?, env?}
 * @returns {{path:string, domain:object, append:Function, read:Function, export:Function, close:Function}}
 */
export function createAuditStore(options = {}) {
  const file = options.file ?? defaultAuditFile(options.env)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // seq 跨重启续接：按既有非空行数初始化（只增语义；坏行不重写，读取时跳过）。
  let seq = 0
  let fresh = true
  try {
    const existing = fs.readFileSync(file, 'utf8')
    const lines = existing.split('\n').filter((line) => line.trim() !== '')
    seq = lines.length
    fresh = lines.length === 0
  } catch { /* 缺失 → 新建 */ }

  /** 追加一行（唯一写路径；flag:'a' 只增，mode 0600）。绝不抛进调用方主路径。 */
  function append(record) {
    try {
      const body = record !== null && typeof record === 'object' && !Array.isArray(record) ? record : { kind: 'event' }
      const line = redactLine(JSON.stringify({ seq: seq++, at: new Date().toISOString(), ...body })) + '\n'
      fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600, flag: 'a' })
      try { fs.chmodSync(file, 0o600) } catch { /* Windows/受限文件系统：尽力而为 */ }
    } catch { /* 审计失败绝不影响工具执行主路径 */ }
  }

  if (fresh) append({ kind: 'domain-header', domain: AUDIT_DOMAIN.name, version: AUDIT_DOMAIN.version })

  /** 读全部记录（坏行/撕裂尾行跳过，不重写文件）。 */
  function read() {
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { return [] }
    const out = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        const record = JSON.parse(line)
        if (record !== null && typeof record === 'object') out.push(record)
      } catch { /* 撕裂尾行/坏行：跳过，保持只增不改 */ }
    }
    return out
  }

  /**
   * 导出审计（对接中台 audit 口径）：把记录写成独立 JSON 交付文件（不改日志本体），
   * 并向审计日志追加一条 audit-export 回执引用（路径/条数/sha256）。
   * @param {object} [opts] {outFile?, sessionId?, kind?, env?}
   * @returns {{ok:boolean, file:string|null, count:number, sha256:string|null, error:string}}
   */
  function exportAudit(opts = {}) {
    const records = read().filter((record) => {
      if (typeof opts.sessionId === 'string' && opts.sessionId !== '' && record.sessionId !== opts.sessionId) return false
      if (typeof opts.kind === 'string' && opts.kind !== '' && record.kind !== opts.kind) return false
      return true
    })
    const payload = {
      domain: AUDIT_DOMAIN.name,
      version: AUDIT_DOMAIN.version,
      exportedAt: new Date().toISOString(),
      count: records.length,
      records,
    }
    const text = `${JSON.stringify(payload, null, 2)}\n`
    const outFile = typeof opts.outFile === 'string' && opts.outFile.trim() !== ''
      ? path.resolve(opts.outFile.trim())
      : path.join(path.dirname(file), `audit-export-${Date.now()}.json`)
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true })
      fs.writeFileSync(outFile, text, { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      return { ok: false, file: null, count: records.length, sha256: null, error: String(error?.message ?? error) }
    }
    const sha256 = createHash('sha256').update(text).digest('hex')
    append({ kind: 'audit-export', file: outFile, count: records.length, sha256, sessionId: opts.sessionId ?? null })
    return { ok: true, file: outFile, count: records.length, sha256, error: '' }
  }

  /** 关闭（appendFileSync 每次开合，无悬挂句柄；no-op 供 ctx.effect 注销口径一致）。 */
  function close() { /* 无持久句柄 */ }

  return { path: file, domain: AUDIT_DOMAIN, append, read, export: exportAudit, close }
}
