/**
 * @deepseek-ai/dsh-tsf-redblue typert 契约**单一真源**（照 pentest P2-2 范式）。
 *
 * host（typert.host.js）与 client（client.jsx）都从本清单派生 invocations /
 * descriptors；test/typert-parity.test.mjs 以本清单为基准双侧守门（含构建产物
 * client.js 实际 $mount 的 contribution——忘重建也会红）。
 *
 * 字段约定与 pentest manifest 相同：method / params[].wire / params[].type /
 * result / resultNullable。**顺序即 host 清单顺序**，勿重排。
 * 本文件是纯数据 + 纯函数，不依赖 zod / node API，host 与浏览器工件都能 import。
 */

export const REDBLUE_TYPERT_MANIFEST = {
  package: '@deepseek-ai/dsh-tsf-redblue',
  service: 'redblueCampaigns',
  namespace: 'redblueCampaigns',
  methods: [
    {
      // 战役列表（工作区层；inputJson={projectId?,status?}，缺省全量）。
      method: 'campaigns',
      params: [{ wire: 'inputJson', type: 'CampaignQuery' }],
      result: 'CampaignListResult',
    },
    {
      // 阶段看板：campaign phase × 链归属（14 战术列 + 未归属链）。
      method: 'board',
      params: [{ wire: 'sessionId', type: 'SessionId' }],
      result: 'CampaignBoard',
    },
    {
      // ATT&CK 覆盖矩阵：链步骤 tactic/technique 聚合（已执行/已验证/未覆盖）。
      method: 'coverage',
      params: [{ wire: 'sessionId', type: 'SessionId' }],
      result: 'CoverageMatrix',
    },
  ],
}

/** invocation / descriptor 共用的 id：`<package>#<namespace>/<method>`。 */
export const invocationIdOf = (method, manifest = REDBLUE_TYPERT_MANIFEST) =>
  `${manifest.package}#${manifest.namespace}/${method}`

/** host model.members 的签名文案（全部 wire 参数都是 json string）。 */
export const methodSignatureOf = (entry) =>
  `${entry.method}(${entry.params.map((param) => `${param.wire}: string`).join(', ')}): Promise<${entry.result}${entry.resultNullable === true ? ' | null' : ''}>`

/** client descriptors 的纯数据规格（codec 由 client 工厂补运行时 zod）。 */
export const clientDescriptorSpecs = (manifest = REDBLUE_TYPERT_MANIFEST) => manifest.methods.map((entry) => ({
  id: invocationIdOf(entry.method, manifest),
  service: manifest.service,
  namespace: manifest.namespace,
  method: entry.method,
  parameters: entry.params.map((param) => ({ name: param.wire, wire: param.wire, source: 'json', type: param.type })),
  result: entry.result,
}))

export default REDBLUE_TYPERT_MANIFEST