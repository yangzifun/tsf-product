/**
 * The TSF red-blue package is plain JavaScript built by its own esbuild
 * scripts (`pnpm --filter @deepseek-ai/dsh-tsf-redblue run build`: host entries
 * bundle zod inline and keep @deepseek-ai/dsh-tsf-pentest/* plus
 * @deepseek-ai/dsh-tools external for same-source runtime resolution). It carries
 * no TypeScript project, so it opts out of the repository tsdown workspace pass
 * on both faces — a falsey entry removes the package before entry resolution
 * (the same SKIP_WORKSPACE_BUILD mechanism packages/tsf/pentest uses).
 */
export default [{ entry: '' }]