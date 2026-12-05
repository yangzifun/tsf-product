/**
 * P4 战役实体存储（本地先行，中台零改动）。
 *
 * 落点：pentest 同一工作区库（产品目录 TSF_HOME > APPDATA/TSF > ~/.tsf 的
 * pentest-sessions.db；DSH_PENTEST_DB 重定向同口径）新表 u_tsf_campaigns。
 * 表名/库路径经 @deepseek-ai/dsh-tsf-pentest/guard-state 同源解析——guard 读
 * 快照与本模块写入绝不因路径口径分叉读到两套状态。
 *
 * schema（任务口径）：
 *   u_tsf_campaigns(id, projectId, phase, objective, timeWindowStart, timeWindowEnd,
 *                   roeRef, status, createdAt, updatedAt)
 *   · phase：ATT&CK 企业战术枚举（TA0043…TA0040，与平台攻击矩阵同一真源
 *     ATTACK_TACTIC_ORDER）；入参兼容战术 slug/中文名，落库恒为 TA 编号。
 *   · status：draft / active / paused / closed；状态机见 CAMPAIGN_TRANSITIONS。
 *   · timeWindowStart/End：成对可选（ISO 8601）；[start, end) 半开区间。
 *
 * 约束（照 pentest sqlite-store 范式）：只用 node:sqlite DatabaseSync；
 * 任何存储异常都不允许逃出本模块（降级 {ok:false,error} / 空列表）；
 * 建表幂等（create table if not exists，绝不重建/清空已有表）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { CAMPAIGNS_TABLE, campaignStoreFileOf } from '@deepseek-ai/dsh-tsf-pentest/guard-state'
import { ATTACK_TACTIC_ORDER, ATTACK_TACTIC_LABEL } from '@deepseek-ai/dsh-tsf-pentest/chain-api'

/** 战役状态枚举（任务口径）。 */
export const CAMPAIGN_STATUSES = Object.freeze(['draft', 'active', 'paused', 'closed'])

/**
 * 状态机（唯一真源；工具面/测试共用）：
 *   draft  → active（启动）/ closed（放弃）
 *   active → paused（暂停）/ closed（结束）
 *   paused → active（恢复）/ closed（结束）
 *   closed → 终态，不可再流转（历史战役留档）。
 * 同值流转幂等（ok，from==to），不报错——调度器重复触发不产生副作用。
 */
export const CAMPAIGN_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['active', 'closed']),
  active: Object.freeze(['paused', 'closed']),
  paused: Object.freeze(['active', 'closed']),
  closed: Object.freeze([]),
})

/** ATT&CK 战术 slug → TA 编号（agent 入参兼容口径；落库恒为 TA 编号）。 */
export const PHASE_SLUGS = Object.freeze({
  reconnaissance: 'TA0043',
  'resource-development': 'TA0042',
  'initial-access': 'TA0001',
  execution: 'TA0002',
  persistence: 'TA0003',
  'privilege-escalation': 'TA0004',
  'defense-evasion': 'TA0005',
  'credential-access': 'TA0006',
  discovery: 'TA0007',
  'lateral-movement': 'TA0008',
  collection: 'TA0009',
  'command-and-control': 'TA0011',
  exfiltration: 'TA0010',
  impact: 'TA0040',
})

/** 中文名 → TA 编号（ATTACK_TACTIC_LABEL 反查；平台只给编号时补中文的同一张表）。 */
const PHASE_BY_LABEL = Object.freeze(Object.fromEntries(
  Object.entries(ATTACK_TACTIC_LABEL).map(([code, label]) => [label, code]),
))

/**
 * phase 归一：TA 编号（大小写不敏感）/ 战术 slug / 中文名 → 标准 TA 编号；非法 → null。
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizePhase(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return null
  const upper = text.toUpperCase()
  if (/^TA\d{4}$/.test(upper)) return ATTACK_TACTIC_ORDER.includes(upper) ? upper : null
  const slug = PHASE_SLUGS[text.toLowerCase()]
  if (slug !== undefined) return slug
  return PHASE_BY_LABEL[text] ?? null
}

/** phase → 展示文案（TA 编号 + 中文名；未知编号原样）。 */
export function phaseLabelOf(phase) {
  const label = ATTACK_TACTIC_LABEL[phase]
  return label === undefined ? String(phase ?? '') : `${phase} ${label}`
}

/**
 * 时间窗校验（成对可选；[start, end) 半开区间）。
 * @returns {{ok:boolean, error:string, start:string|null, end:string|null}}
 */
export function normalizeWindow(startRaw, endRaw) {
  const startText = typeof startRaw === 'string' ? startRaw.trim() : ''
  const endText = typeof endRaw === 'string' ? endRaw.trim() : ''
  if (startText === '' && endText === '') return { ok: true, error: '', start: null, end: null }
  if (startText === '' || endText === '') {
    return { ok: false, error: 'timeWindowStart/End 必须成对给出（ISO 8601，如 2026-12-05T00:00:00Z）；只清一个会留下无界窗口。', start: null, end: null }
  }
  const startMs = Date.parse(startText)
  const endMs = Date.parse(endText)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { ok: false, error: `时间窗不可解析：start=${startText} end=${endText}（要 ISO 8601 时间串）。`, start: null, end: null }
  }
  if (startMs >= endMs) {
    return { ok: false, error: '时间窗非法：timeWindowStart 必须早于 timeWindowEnd（[start, end) 半开区间）。', start: null, end: null }
  }
  return { ok: true, error: '', start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() }
}

/* ------------------------------------------------------------------ */
/* 库操作（照 pentest sqlite-store 范式：写连接建目录 + busy_timeout；    */
/* 读路径只读连接，无库/无表/坏行降级为空，绝不抛）                       */
/* ------------------------------------------------------------------ */

const fileOf = (options = {}) => (typeof options.sqliteFile === 'string' && options.sqliteFile !== '' ? options.sqliteFile : campaignStoreFileOf(options))

function hasTable(db, table) {
  return db.prepare("select name from sqlite_master where type = 'table' and name = ?").get(table) !== undefined
}

/** 建表（幂等；projectId 二级索引服务按项目取快照/看板）。 */
function ensureSchemaInDb(db) {
  db.exec(`create table if not exists "${CAMPAIGNS_TABLE}" (
    id text primary key,
    projectId text not null,
    phase text not null,
    objective text not null,
    timeWindowStart text,
    timeWindowEnd text,
    roeRef text,
    status text not null default 'draft',
    createdAt text not null,
    updatedAt text not null
  )`)
  db.exec(`create index if not exists "${CAMPAIGNS_TABLE}_project" on "${CAMPAIGNS_TABLE}" (projectId)`)
}

function openWriter(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try { db.exec('pragma busy_timeout = 3000') } catch { /* 旧版 sqlite 没有该 pragma 也不影响 */ }
  return db
}

const textOrNull = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** 库行 → 战役对象（坏行 → null）。 */
function campaignFromRow(row) {
  if (row === null || typeof row !== 'object') return null
  const id = typeof row.id === 'string' ? row.id : ''
  const projectId = typeof row.projectId === 'string' ? row.projectId : ''
  if (id === '' || projectId === '') return null
  return {
    id,
    projectId,
    phase: typeof row.phase === 'string' ? row.phase : '',
    objective: typeof row.objective === 'string' ? row.objective : '',
    timeWindowStart: textOrNull(row.timeWindowStart),
    timeWindowEnd: textOrNull(row.timeWindowEnd),
    roeRef: textOrNull(row.roeRef),
    status: CAMPAIGN_STATUSES.includes(row.status) ? row.status : 'draft',
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
  }
}

const SELECT_COLUMNS = 'id, projectId, phase, objective, timeWindowStart, timeWindowEnd, roeRef, status, createdAt, updatedAt'

const fail = (error, code = '') => ({ ok: false, error, ...(code === '' ? {} : { code }) })

/**
 * 启动期建库建表（宿主行 apply 调用；幂等，失败只降级 ok:false 不搞挂宿主启动）。
 * @returns {{ok:boolean, created:boolean, sqliteFile:string, error:string}}
 */
export function ensureCampaignStore(options = {}) {
  let file
  try { file = fileOf(options) } catch (error) {
    return { ok: false, created: false, sqliteFile: '', error: String(error?.message ?? error) }
  }
  const created = !fs.existsSync(file)
  let db
  try {
    db = openWriter(file)
    ensureSchemaInDb(db)
    return { ok: true, created, sqliteFile: file, error: '' }
  } catch (error) {
    return { ok: false, created, sqliteFile: file, error: `战役库就绪失败（降级，不影响宿主启动）：${String(error?.message ?? error)}` }
  } finally {
    try { db?.close() } catch { /* 已关闭 */ }
  }
}

/**
 * 创建战役（status 恒 draft；启动走 transitionCampaign）。
 * @param {{projectId:string, phase:string, objective:string, timeWindowStart?:string, timeWindowEnd?:string, roeRef?:string}} input
 * @returns {{ok:boolean, error:string, code?:string, campaign?:object}}
 */
export function createCampaign(input = {}, options = {}) {
  try {
    const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : ''
    if (projectId === '') return fail('projectId 必填：战役按项目归属（会话已绑定项目时可省略，由工具面从会话 Key 派生）。', 'CAMPAIGN_PROJECT_REQUIRED')
    const phase = normalizePhase(input.phase)
    if (phase === null) return fail(`phase 非法：${String(input.phase ?? '')}。取 ATT&CK 企业战术编号（${ATTACK_TACTIC_ORDER.join('/')}）或对应 slug/中文名。`, 'CAMPAIGN_INVALID_PHASE')
    const objective = typeof input.objective === 'string' ? input.objective.trim() : ''
    if (objective === '') return fail('objective 必填：写清本战役阶段目标（可验收的演练目的）。', 'CAMPAIGN_OBJECTIVE_REQUIRED')
    const window = normalizeWindow(input.timeWindowStart, input.timeWindowEnd)
    if (!window.ok) return fail(window.error, 'CAMPAIGN_WINDOW_INVALID')
    const now = new Date().toISOString()
    const campaign = {
      id: `camp-${randomUUID()}`,
      projectId,
      phase,
      objective,
      timeWindowStart: window.start,
      timeWindowEnd: window.end,
      roeRef: textOrNull(input.roeRef),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    }
    const file = fileOf(options)
    let db
    try {
      db = openWriter(file)
      ensureSchemaInDb(db)
      db.prepare(`insert into "${CAMPAIGNS_TABLE}" (${SELECT_COLUMNS}) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(campaign.id, campaign.projectId, campaign.phase, campaign.objective, campaign.timeWindowStart, campaign.timeWindowEnd, campaign.roeRef, campaign.status, campaign.createdAt, campaign.updatedAt)
      return { ok: true, error: '', campaign }
    } finally {
      try { db?.close() } catch { /* 已关闭 */ }
    }
  } catch (error) {
    return fail(`战役写入失败：${String(error?.message ?? error)}`, 'CAMPAIGN_STORE_FAILED')
  }
}

/**
 * 列战役（按项目/状态过滤；createdAt 升序）。无库/无表 → 空列表（不抛）。
 * @param {{projectId?:string, status?:string}} [filter]
 */
export function listCampaigns(filter = {}, options = {}) {
  let file
  try { file = fileOf(options) } catch { return { ok: true, error: '', campaigns: [], count: 0 } }
  if (typeof file !== 'string' || file === '' || !fs.existsSync(file)) return { ok: true, error: '', campaigns: [], count: 0 }
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true })
    if (!hasTable(db, CAMPAIGNS_TABLE)) return { ok: true, error: '', campaigns: [], count: 0 }
    const clauses = []
    const params = []
    const projectId = typeof filter.projectId === 'string' ? filter.projectId.trim() : ''
    const status = typeof filter.status === 'string' ? filter.status.trim() : ''
    if (projectId !== '') { clauses.push('projectId = ?'); params.push(projectId) }
    if (status !== '') {
      if (!CAMPAIGN_STATUSES.includes(status)) return fail(`status 非法：${status}（取 ${CAMPAIGN_STATUSES.join('/')}）。`, 'CAMPAIGN_INVALID_STATUS')
      clauses.push('status = ?'); params.push(status)
    }
    const where = clauses.length === 0 ? '' : ` where ${clauses.join(' and ')}`
    const campaigns = []
    for (const row of db.prepare(`select ${SELECT_COLUMNS} from "${CAMPAIGNS_TABLE}"${where} order by createdAt asc, rowid asc`).all(...params)) {
      const campaign = campaignFromRow(row)
      if (campaign !== null) campaigns.push(campaign)
    }
    return { ok: true, error: '', campaigns, count: campaigns.length }
  } catch {
    return { ok: true, error: '', campaigns: [], count: 0 }
  } finally {
    try { db?.close() } catch { /* 已关闭 */ }
  }
}

/** 按 id 取单条战役（不存在 → ok:false + CAMPAIGN_NOT_FOUND；不抛）。 */
export function getCampaign(id, options = {}) {
  const key = typeof id === 'string' ? id.trim() : ''
  if (key === '') return fail('id 必填（tsf_campaign_create/list 返回的真实战役 id）。', 'CAMPAIGN_NOT_FOUND')
  let file
  try { file = fileOf(options) } catch { return fail('战役库不可用。', 'CAMPAIGN_STORE_FAILED') }
  if (typeof file !== 'string' || file === '' || !fs.existsSync(file)) return fail(`战役不存在：${key}`, 'CAMPAIGN_NOT_FOUND')
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true })
    if (!hasTable(db, CAMPAIGNS_TABLE)) return fail(`战役不存在：${key}`, 'CAMPAIGN_NOT_FOUND')
    const row = db.prepare(`select ${SELECT_COLUMNS} from "${CAMPAIGNS_TABLE}" where id = ?`).get(key)
    const campaign = row === undefined ? null : campaignFromRow(row)
    if (campaign === null) return fail(`战役不存在：${key}`, 'CAMPAIGN_NOT_FOUND')
    return { ok: true, error: '', campaign }
  } catch {
    return fail(`战役读取失败：${key}`, 'CAMPAIGN_STORE_FAILED')
  } finally {
    try { db?.close() } catch { /* 已关闭 */ }
  }
}

/**
 * 字段更新（objective/phase/timeWindowStart/timeWindowEnd/roeRef；status 走状态机工具）。
 * closed 终态不可改；时间窗任一键给出即按「合并后整对」重校验（显式空串成对清除）。
 * @param {string} id
 * @param {{objective?:string, phase?:string, timeWindowStart?:string, timeWindowEnd?:string, roeRef?:string}} patch
 */
export function updateCampaign(id, patch = {}, options = {}) {
  try {
    const found = getCampaign(id, options)
    if (!found.ok) return found
    const current = found.campaign
    if (current.status === 'closed') return fail(`战役 ${current.id} 已 closed（终态留档），不可再修改。`, 'CAMPAIGN_CLOSED')
    const next = { ...current }
    if (patch.objective !== undefined) {
      const objective = typeof patch.objective === 'string' ? patch.objective.trim() : ''
      if (objective === '') return fail('objective 不能清空（写清阶段目标）。', 'CAMPAIGN_OBJECTIVE_REQUIRED')
      next.objective = objective
    }
    if (patch.phase !== undefined) {
      const phase = normalizePhase(patch.phase)
      if (phase === null) return fail(`phase 非法：${String(patch.phase)}（ATT&CK 战术编号/slug/中文名）。`, 'CAMPAIGN_INVALID_PHASE')
      next.phase = phase
    }
    if (patch.roeRef !== undefined) next.roeRef = textOrNull(patch.roeRef)
    if (patch.timeWindowStart !== undefined || patch.timeWindowEnd !== undefined) {
      // 合并口径：给出的键覆盖，未给出的沿用现值；显式空串清除（须成对清除）。
      const start = patch.timeWindowStart !== undefined ? patch.timeWindowStart : (current.timeWindowStart ?? '')
      const end = patch.timeWindowEnd !== undefined ? patch.timeWindowEnd : (current.timeWindowEnd ?? '')
      const window = normalizeWindow(start, end)
      if (!window.ok) return fail(window.error, 'CAMPAIGN_WINDOW_INVALID')
      next.timeWindowStart = window.start
      next.timeWindowEnd = window.end
    }
    next.updatedAt = new Date().toISOString()
    const file = fileOf(options)
    let db
    try {
      db = openWriter(file)
      ensureSchemaInDb(db)
      db.prepare(`update "${CAMPAIGNS_TABLE}" set objective = ?, phase = ?, timeWindowStart = ?, timeWindowEnd = ?, roeRef = ?, updatedAt = ? where id = ?`)
        .run(next.objective, next.phase, next.timeWindowStart, next.timeWindowEnd, next.roeRef, next.updatedAt, next.id)
      return { ok: true, error: '', campaign: next }
    } finally {
      try { db?.close() } catch { /* 已关闭 */ }
    }
  } catch (error) {
    return fail(`战役更新失败：${String(error?.message ?? error)}`, 'CAMPAIGN_STORE_FAILED')
  }
}

/**
 * 状态流转（状态机唯一入口；同值幂等）。
 * @param {string} id
 * @param {string} status 目标状态（draft/active/paused/closed）
 * @returns {{ok:boolean, error:string, code?:string, campaign?:object, from?:string, to?:string}}
 */
export function transitionCampaign(id, status, options = {}) {
  try {
    const target = typeof status === 'string' ? status.trim().toLowerCase() : ''
    if (!CAMPAIGN_STATUSES.includes(target)) return fail(`status 非法：${String(status)}（取 ${CAMPAIGN_STATUSES.join('/')}）。`, 'CAMPAIGN_INVALID_STATUS')
    const found = getCampaign(id, options)
    if (!found.ok) return found
    const current = found.campaign
    if (current.status === target) return { ok: true, error: '', campaign: current, from: current.status, to: target }
    const allowed = CAMPAIGN_TRANSITIONS[current.status] ?? []
    if (!allowed.includes(target)) {
      return fail(`状态机拒绝：${current.status} → ${target} 不是合法流转（${current.status} 只允许 → ${allowed.length === 0 ? '无（终态）' : allowed.join('/')}）。`, 'CAMPAIGN_TRANSITION_INVALID')
    }
    const next = { ...current, status: target, updatedAt: new Date().toISOString() }
    const file = fileOf(options)
    let db
    try {
      db = openWriter(file)
      ensureSchemaInDb(db)
      db.prepare(`update "${CAMPAIGNS_TABLE}" set status = ?, updatedAt = ? where id = ?`).run(next.status, next.updatedAt, next.id)
      return { ok: true, error: '', campaign: next, from: current.status, to: target }
    } finally {
      try { db?.close() } catch { /* 已关闭 */ }
    }
  } catch (error) {
    return fail(`战役状态流转失败：${String(error?.message ?? error)}`, 'CAMPAIGN_STORE_FAILED')
  }
}