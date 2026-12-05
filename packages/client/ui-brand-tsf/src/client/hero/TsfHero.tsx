/** Home frame layer: a static TSF shield-and-network constellation below the Conversation content. */
import type { ReactNode } from 'react'
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import css from './TsfHero.module.css'

/** Frame owner state and the wrapped content. */
export type TsfHeroProps = HeroFrameOwnerProps & { children: ReactNode }

/**
 * Wrap the Conversation scroll body; while the home is shown, paint the static TSF artwork below the content.
 * @param props - the home state and the wrapped scroll body.
 * @returns a layout-neutral frame around the children.
 */
export function TsfHero({ hero, children }: TsfHeroProps) {
  return (
    <div className={css.layer}>
      {hero && (
        <svg
          className={css.artwork}
          data-tsf-hero=""
          aria-hidden="true"
          viewBox="0 0 800 600"
          preserveAspectRatio="xMidYMid slice"
        >
          <g fill="none" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
            <path d="M260 130h280v190c0 105-70 155-140 190-70-35-140-85-140-190z" />
            <path d="M400 210 330 300h140zM330 300l35 90M470 300l-35 90M365 390h70M365 390l35 80M435 390l-35 80" />
          </g>
          <g fill="none" stroke="currentColor" strokeWidth="5">
            <circle cx="400" cy="210" r="16" /><circle cx="330" cy="300" r="14" /><circle cx="470" cy="300" r="14" />
            <circle cx="365" cy="390" r="14" /><circle cx="435" cy="390" r="14" /><circle cx="400" cy="470" r="16" />
          </g>
        </svg>
      )}
      {children}
    </div>
  )
}
