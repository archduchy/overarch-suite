import { describe, expect, test } from 'bun:test'

import { growthInsets, growthStart } from '@/app/shell/grow/rect'

const surface = { top: 100, right: 500, bottom: 400, left: 200 }

describe('what a surface grows out of', () => {
  test('the pressed control where it lies behind the surface', () => {
    const button = { top: 120, right: 330, bottom: 150, left: 250 }
    expect(growthStart(surface, button)).toEqual(button)
  })

  test('the nearest edge when the control lies outside', () => {
    const above = { top: 20, right: 330, bottom: 50, left: 250 }
    expect(growthStart(surface, above)).toEqual({ top: 100, right: 330, bottom: 102, left: 250 })
    const farRight = { top: 120, right: 900, bottom: 150, left: 800 }
    expect(growthStart(surface, farRight)).toEqual({ top: 120, right: 500, bottom: 150, left: 498 })
  })

  test('a flat bar across the middle when nothing was pressed', () => {
    expect(growthStart(surface, null)).toEqual({ top: 245, right: 500, bottom: 255, left: 200 })
  })

  test('is told as insets that never reach outside the surface', () => {
    const insets = growthInsets(surface, growthStart(surface, null))
    expect(insets).toEqual({
      '--grow-top': '145px',
      '--grow-right': '0px',
      '--grow-bottom': '145px',
      '--grow-left': '0px'
    })
  })
})
