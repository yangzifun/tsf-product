/**
 * P3 危险操作命令模式（利用/持久化/横向/破坏性）——默认 ask（走 tools/pre-execute 审批）。
 *
 * 这些模式匹配 pwsh/bash 的 command 文本；命中即经 ctx.approval.request 询问用户
 * （approval/asked + approval/decided 审计对落会话日志），获批才执行。与范围门禁
 * 独立：即使目标在授权范围内，危险命令仍需人工确认（防误操作/防越权动作）。
 *
 * 模式是**保守的默认集**，可经行 config.dangerousCommandPatterns 覆盖/扩充。
 * 匹配大小写不敏感；只 ask 不 deny（用户拒绝才 deny），避免误杀正常运维。
 */

/** 默认危险命令模式（正则字符串，大小写不敏感）。分类：利用/持久化/横向/破坏性。 */
export const DEFAULT_DANGEROUS_PATTERNS = [
  // ── 利用（exploitation）─────────────────────────────────────────────────────
  '\\bsqlmap\\b', '\\bhydra\\b', '\\bmedusa\\b', '\\bncrack\\b', '\\bmsfconsole\\b', '\\bmsfvenom\\b',
  '\\bmetasploit\\b', '\\bmimikatz\\b', '\\bInvoke-Shellcode\\b', '\\bInvoke-Mimikatz\\b',
  '\\bbash\\s+-i\\s+>&\\s*/dev/tcp/', '\\bnc\\b[^|]*\\s-e\\s', '\\bncat\\b[^|]*\\s-e\\s',
  '\\bcertutil\\b[^|]*-urlcache', '\\bbitsadmin\\b[^|]*/transfer', '\\bInvoke-Expression\\b[^|]*\\bDownloadString',
  '\\biex\\b[^|]*\\bDownloadString', '\\bexploit\\b', '\\breverse[_-]?shell\\b',
  // ── 持久化（persistence）────────────────────────────────────────────────────
  '\\bschtasks\\b[^|]*/create', '\\bRegister-ScheduledTask\\b', '\\bNew-Service\\b', '\\bsc\\b[^|]*\\bcreate\\b',
  '\\breg\\b[^|]*\\badd\\b[^|]*\\\\(Run|RunOnce|Winlogon|Services)', '\\bcrontab\\b', '@reboot',
  '\\bNew-ItemProperty\\b[^|]*\\\\Run', '\\bWMI\\b[^|]*EventSubscription', '\\bSet-MpPreference\\b[^|]*-Disable',
  '\\bsystemctl\\b[^|]*\\benable\\b', '\\bchmod\\b[^|]*\\+s\\b', '\\bsetuid\\b',
  // ── 横向（lateral movement）─────────────────────────────────────────────────
  '\\bpsexec\\b', '\\bInvoke-WMIExec\\b', '\\bInvoke-SMBExec\\b', '\\bEnter-PSSession\\b',
  '\\bInvoke-Command\\b[^|]*-ComputerName', '\\bwmic\\b[^|]*/node:', '\\bnet\\b[^|]*\\buse\\b',
  '\\bsshpass\\b', '\\bcrackmapexec\\b', '\\bnxc\\b', '\\bevil-winrm\\b', '\\bInvoke-PsExec\\b',
  '\\bnet\\b[^|]*\\bgroup\\b[^|]*"Domain Admins"', '\\bAdd-LocalGroupMember\\b',
  // ── 破坏性（destructive）────────────────────────────────────────────────────
  '\\brm\\b[^|]*-rf\\s+/(\\s|$)', '\\brm\\b[^|]*-rf\\s+/(etc|usr|var|boot|bin|sbin|lib|home|root)\\b',
  '\\bRemove-Item\\b[^|]*-Recurse[^|]*-Force[^|]*[A-Z]:\\\\(Windows|System32|Users)\\b',
  '\\bformat\\b[^|]*[a-z]:', '\\bdd\\b[^|]*of=/dev/', '\\bmkfs\\b', '\\bcipher\\b[^|]*/w:',
  '\\bvssadmin\\b[^|]*delete\\b[^|]*shadows', '\\bwbadmin\\b[^|]*delete\\b', '\\bbcdedit\\b[^|]*/set',
  '\\bwevtutil\\b[^|]*\\bcl\\b', '\\bClear-EventLog\\b', '\\bStop-Computer\\b', '\\bRestart-Computer\\b',
  '\\bshutdown\\b[^|]*/[srf]', '\\btaskkill\\b[^|]*/f[^|]*system', '\\breg\\b[^|]*\\bdelete\\b[^|]*\\\\(Security|SAM|SYSTEM)',
  '\\bdiskpart\\b', '\\bFormat-Volume\\b', '\\bRemove-Partition\\b',
]

/** 编译模式列表为大小写不敏感 RegExp（非法正则跳过，绝不抛）。 */
export function compilePatterns(patterns) {
  const out = []
  for (const pattern of Array.isArray(patterns) ? patterns : []) {
    if (typeof pattern !== 'string' || pattern === '') continue
    try { out.push(new RegExp(pattern, 'i')) } catch { /* 非法正则：跳过 */ }
  }
  return out
}

/** command 是否命中任一危险模式。 */
export function matchesDangerous(command, compiled) {
  if (typeof command !== 'string' || command === '') return false
  return compiled.some((re) => re.test(command))
}

/** 命中的模式类别标签（审计用；取首个命中分类）。 */
export function dangerousCategoryOf(command, compiled) {
  if (typeof command !== 'string') return 'unknown'
  for (const re of compiled) {
    if (re.test(command)) return 'dangerous-command'
  }
  return 'unknown'
}
