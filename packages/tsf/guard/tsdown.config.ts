/**
 * The TSF guard compliance package is plain JavaScript built by its own esbuild
 * script (`pnpm --filter @deepseek-ai/dsh-tsf-guard run build`: the host entry
 * bundles zod inline and keeps @deepseek-ai/dsh-tsf-pentest/guard-state plus
 * @deepseek-ai/dsh-tools external for same-source runtime resolution). It carries
 * no TypeScript project, so it opts out of the repository tsdown workspace pass
 * on both faces — a falsey entry removes the package before entry resolution
 * (the same SKIP_WORKSPACE_BUILD mechanism packages/tsf/pentest uses).
 */
export default [{ entry: '' }]
