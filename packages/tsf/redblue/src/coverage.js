/**
 * P4 ATT&CK 覆盖聚合（纯函数；面板覆盖矩阵 + 阶段看板链归属的单一真源）。
 *
 * 口径与平台攻击矩阵对齐：战术/技术编号解析、标准顺序、中文名全部复用 pentest
 * vulnhub-map 的既有真源（ATTACK_TACTIC_ORDER / ATTACK_TACTIC_LABEL），不另造枚举。
 *
 * 覆盖三态（任务口径）：
 *   · 已执行（executed）：≥1 条链步骤标注该战术/技术（链=执行单元，步骤即执行记录）；
 *   · 已验证（verified）：覆盖步骤中 ≥1 步有验证证据——步骤 verification 非空且
 *     （responsePacket 非空 或 evidenceIds/evidences 非空），或整链平台状态
 *     validated/delivered（平台已验证链的步骤全部计为已验证）；
 *   · 未覆盖（uncovered）：该战术无任何链步骤（矩阵行灰显）。
 *
 * 链归属（campaign phase × 链）：链的战术集合（链级 attackTactics + 步骤 attackTactic）
 * 含战役 phase 编号 → 归属该战役；不匹配任何战役 phase 的链进「未归属」列。
 * 中台零改动：归属是本地派生关系，平台链 DTO 无 campaign 字段。
 */
import { ATTACK_TACTIC_ORDER, ATTACK_TACTIC_LABEL } from '@deepseek-ai/dsh-tsf-pentest/chain-api'

const TACTIC_ID_RE = /\b(TA\d{4})\b/i
const TECHNIQUE_ID_RE = /\b(T\d{4}(?:\.\d{3})?)\b/i

/** 文本 → ATT&CK 战术编号（大写；无编号 → null）。 */
export function tacticCodeOf(value) {
  const match = TACTIC_ID_RE.exec(String(value ?? ''))
  return match === null ? null : match[1].toUpperCase()
}

/** 文本 → ATT&CK 技术编号（含子技术；无编号 → null）。 */
export function techniqueCodeOf(value) {
  const match = TECHNIQUE_ID_RE.exec(String(value ?? ''))
  return match === null ? null : match[1].toUpperCase()
}

const nonEmptyText = (value) => typeof value === 'string' && value.trim() !== ''
const nonEmptyArray = (value) => Array.isArray(value) && value.length > 0

/** 整链平台状态已验证（validated/delivered）→ 其步骤全部计为已验证。 */
export function chainVerified(chain) {
  const status = typeof chain?.platformStatus === 'string' ? chain.platformStatus.trim().toLowerCase() : ''
  return status === 'validated' || status === 'delivered'
}

/**
 * 单步是否「已验证」：verification 非空 + 实证（响应报文/步骤证据）；
 * 或整链平台已验证。只有 verification 文案没有实证不算（防口头验证）。
 */
export function stepVerified(step, chain) {
  if (chainVerified(chain)) return true
  if (!nonEmptyText(step?.verification)) return false
  return nonEmptyText(step?.responsePacket) || nonEmptyArray(step?.evidenceIds) || nonEmptyArray(step?.evidences)
}

/** 链的战术编号集合（链级聚合 + 步骤标注；去重）。 */
export function chainTacticCodes(chain) {
  const codes = new Set()
  for (const text of Array.isArray(chain?.attackTactics) ? chain.attackTactics : []) {
    const code = tacticCodeOf(text)
    if (code !== null) codes.add(code)
  }
  for (const step of Array.isArray(chain?.steps) ? chain.steps : []) {
    const code = tacticCodeOf(step?.attackTactic)
    if (code !== null) codes.add(code)
  }
  return codes
}

/** 链 → 看板卡片瘦视图（不带报文/证据原文——面板列表只读摘要）。 */
export function chainSlimOf(chain) {
  return {
    id: String(chain?.id ?? ''),
    name: String(chain?.name ?? ''),
    externalId: String(chain?.externalId ?? ''),
    platformChainCode: String(chain?.platformChainCode ?? ''),
    platformStatus: String(chain?.platformStatus ?? ''),
    platformStatusLabel: String(chain?.platformStatusLabel ?? ''),
    attackTactics: Array.isArray(chain?.attackTactics) ? chain.attackTactics : [],
    attackTechniques: Array.isArray(chain?.attackTechniques) ? chain.attackTechniques : [],
    stepCount: Array.isArray(chain?.steps) ? chain.steps.length : 0,
    source: String(chain?.source ?? 'local'),
  }
}

/**
 * 覆盖矩阵聚合：14 战术行 × 观测到的技术列；每格 已执行/已验证 计数 + 链编号。
 * @param {Array<object>} chains deriveLocalChains 的链视图（含平台链）
 * @returns {{matrix:Array, totals:object, chainCount:number, stepCount:number}}
 */
export function aggregateCoverage(chains) {
  const list = Array.isArray(chains) ? chains : []
  /** tactic → {steps, verified, techniques: Map(code → {label, steps, verified, chains:Set})} */
  const byTactic = new Map()
  let stepCount = 0
  for (const chain of list) {
    const code = nonEmptyText(chain?.platformChainCode) ? chain.platformChainCode : String(chain?.id ?? '')
    const verifiedChain = chainVerified(chain)
    for (const step of Array.isArray(chain?.steps) ? chain.steps : []) {
      stepCount += 1
      const tactic = tacticCodeOf(step?.attackTactic)
      if (tactic === null || !ATTACK_TACTIC_ORDER.includes(tactic)) continue
      const verified = verifiedChain || stepVerified(step, chain)
      let bucket = byTactic.get(tactic)
      if (bucket === undefined) {
        bucket = { steps: 0, verified: 0, techniques: new Map() }
        byTactic.set(tactic, bucket)
      }
      bucket.steps += 1
      if (verified) bucket.verified += 1
      const technique = techniqueCodeOf(step?.attackTechnique) ?? ''
      let tech = bucket.techniques.get(technique)
      if (tech === undefined) {
        const text = nonEmptyText(step?.attackTechnique) ? String(step.attackTechnique).replace(/\s+/g, ' ').trim() : ''
        tech = { label: technique === '' ? '（未标技术编号）' : (text.length > technique.length ? text : technique), steps: 0, verified: 0, chains: new Set() }
        bucket.techniques.set(technique, tech)
      }
      tech.steps += 1
      if (verified) tech.verified += 1
      if (code !== '') tech.chains.add(code)
    }
  }
  const matrix = ATTACK_TACTIC_ORDER.map((tactic) => {
    const bucket = byTactic.get(tactic)
    const techniques = bucket === undefined ? [] : [...bucket.techniques.entries()]
      .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))
      .map(([technique, tech]) => ({
        technique,
        label: tech.label,
        executed: tech.steps,
        verified: tech.verified,
        chains: [...tech.chains],
      }))
    return {
      tactic,
      label: ATTACK_TACTIC_LABEL[tactic] ?? tactic,
      covered: bucket !== undefined,
      executed: bucket?.steps ?? 0,
      verified: bucket?.verified ?? 0,
      techniques,
    }
  })
  const totals = {
    tacticsTotal: ATTACK_TACTIC_ORDER.length,
    tacticsCovered: matrix.filter((row) => row.covered).length,
    tacticsUncovered: matrix.filter((row) => !row.covered).length,
    stepsExecuted: matrix.reduce((sum, row) => sum + row.executed, 0),
    stepsVerified: matrix.reduce((sum, row) => sum + row.verified, 0),
    techniquesExecuted: matrix.reduce((sum, row) => sum + row.techniques.length, 0),
    techniquesVerified: matrix.reduce((sum, row) => sum + row.techniques.filter((tech) => tech.verified > 0).length, 0),
  }
  return { matrix, totals, chainCount: list.length, stepCount }
}

/**
 * 阶段看板：campaign phase × 链归属。14 战术列恒在（空列显示 0）；
 * 每战役卡片挂归属链（战术集合含战役 phase）；未匹配任何战役的链进 unassigned。
 * @param {Array<object>} campaigns 战役行（全状态；closed 也展示供留档核对）
 * @param {Array<object>} chains 链视图
 */
export function attributeChains(campaigns, chains) {
  const campaignList = Array.isArray(campaigns) ? campaigns : []
  const chainList = Array.isArray(chains) ? chains : []
  const codesOfChain = chainList.map((chain) => chainTacticCodes(chain))
  const assigned = new Set()
  const phases = ATTACK_TACTIC_ORDER.map((tactic) => {
    const phaseCampaigns = campaignList
      .filter((campaign) => campaign?.phase === tactic)
      .map((campaign) => {
        const matched = []
        chainList.forEach((chain, index) => {
          if (!codesOfChain[index].has(tactic)) return
          matched.push(chainSlimOf(chain))
          assigned.add(index)
        })
        return { ...campaign, phaseLabel: ATTACK_TACTIC_LABEL[tactic] ?? tactic, chains: matched, chainCount: matched.length }
      })
    return {
      phase: tactic,
      label: ATTACK_TACTIC_LABEL[tactic] ?? tactic,
      campaigns: phaseCampaigns,
      campaignCount: phaseCampaigns.length,
      chainCount: phaseCampaigns.reduce((sum, campaign) => sum + campaign.chainCount, 0),
    }
  })
  const unassigned = chainList.filter((_, index) => !assigned.has(index)).map(chainSlimOf)
  return {
    phases,
    unassigned,
    totals: {
      campaigns: campaignList.length,
      activeCampaigns: campaignList.filter((campaign) => campaign?.status === 'active').length,
      chains: chainList.length,
      assignedChains: assigned.size,
      unassignedChains: unassigned.length,
    },
  }
}