/** TSF occupants: the sidebar brand slots and the static home hero frame, registered unconditionally. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { TsfHero } from './hero/TsfHero.tsx'
import { TsfBrandMark, TsfBrandName } from './Brand.tsx'

/** Required service: the UI slot registry. */
export const inject = ['slots']

/**
 * Fill the TSF sidebar artwork and frame the blank home with the static shield decoration.
 * The product owns its brand in every build profile, so no registration is profile-gated.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
    name: 'conversation.hero.frame',
    id: 'tsf-hero',
  }, TsfHero))
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.inject('sidebar.brand.name', function* () {
      yield ctx.slots.register({ name: 'sidebar.brand.mark' }, TsfBrandMark)
      yield ctx.slots.register({ name: 'sidebar.brand.name' }, TsfBrandName)
    }))
}
