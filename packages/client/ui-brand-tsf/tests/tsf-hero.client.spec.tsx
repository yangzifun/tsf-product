// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { TsfHero } from '../src/client/hero/TsfHero.tsx'

afterEach(() => {
  cleanup()
})

describe('TSF home hero frame', () => {
  it('paints the static shield artwork only on the blank home and keeps the content mounted', () => {
    const view = render(<TsfHero hero={true}><p>conversation body</p></TsfHero>)
    const artwork = view.container.querySelector('svg[data-tsf-hero]')
    expect(artwork).not.toBeNull()
    expect(artwork?.getAttribute('aria-hidden')).toBe('true')
    // The decoration is static SVG: no canvas, no animation resources, no model requests.
    expect(view.container.querySelector('canvas')).toBeNull()
    expect(view.getByText('conversation body')).toBeTruthy()

    view.rerender(<TsfHero hero={false}><p>conversation body</p></TsfHero>)
    expect(view.container.querySelector('svg[data-tsf-hero]')).toBeNull()
    expect(view.getByText('conversation body')).toBeTruthy()
  })
})
