/**
 * P4 预设引擎行入口（@deepseek-ai/dsh-tsf-redblue/redblue，会话面）。
 *
 * 挂载面（外部契约，预设/面板依赖）：
 *   - inject: ['tools']（sessionProjections/systemPrompt 机会性 ctx.inject，缺席降级）
 *   - 会话工具面 5+4：tsf_campaign_create/list/get/update/status（战役状态机/时间窗）
 *     + tsf_chain_get/patch/drafts/outbox（链生命周期补口，薄委托 pentest chain-api）
 *   - 2 个会话投影：`redblue`（操作轨迹，stateVersion 1）/ `redblueMounted`（stateVersion 1）
 *   - 1 个系统提示段落 `redblue:protocol`（order 51）
 *
 * 宿主面（包根 lib/index.js）负责：战役库就绪 + redblueCampaigns typert 服务 +
 * 时间窗 guard（tsf-* 门控）——工作区层能力不随会话挂载/卸载消失。
 * 存储/凭证/ATT&CK 口径全部经 pentest 子路径出口同源消费（外置运行时 import，
 * splitting chunk 单例），本包不复制第二套实现。
 */
import { registerCampaignTools } from './campaign-tools.js'
import { registerChainTools } from './chain-tools.js'
import {
  redblueProjectionSchema,
  redblueFoldStateSchema,
  redblueInitialState,
  redblueMountedSchema,
  applyRedblueEvent,
  applyRedblueMounted,
  viewRedblueState,
} from './projection.js'
import { REDBLUE_INSTRUCTIONS, REDBLUE_SECTION_NAME, REDBLUE_SECTION_ORDER } from './instructions.js'

export const name = 'redblue'
export const inject = ['tools']

export function apply(ctx) {
  registerCampaignTools(ctx)
  registerChainTools(ctx)

  ctx.inject(['sessionProjections'], (projectionCtx) => {
    projectionCtx.sessionProjections.register({
      key: 'redblue',
      schema: redblueProjectionSchema,
      stateSchema: redblueFoldStateSchema,
      init: () => redblueInitialState,
      apply: applyRedblueEvent,
      view: viewRedblueState,
      wire: {
        viewSchema: redblueProjectionSchema,
        view: viewRedblueState,
      },
      stateVersion: 1,
    })
    projectionCtx.sessionProjections.register({
      key: 'redblueMounted',
      schema: redblueMountedSchema,
      stateSchema: redblueMountedSchema,
      init: () => false,
      apply: applyRedblueMounted,
      view: (mounted) => mounted,
      wire: {
        viewSchema: redblueMountedSchema,
        view: (mounted) => mounted,
      },
      stateVersion: 1,
    })
  })

  ctx.inject(['systemPrompt'], (scope) => {
    scope.systemPrompt.section({
      name: REDBLUE_SECTION_NAME,
      order: REDBLUE_SECTION_ORDER,
      text: () => REDBLUE_INSTRUCTIONS,
    })
  })
}

export { redblueProjectionSchema, redblueFoldStateSchema } from './projection.js'
export { CAMPAIGN_STATUSES, CAMPAIGN_TRANSITIONS, normalizePhase, phaseLabelOf } from './campaign-store.js'
export { aggregateCoverage, attributeChains } from './coverage.js'