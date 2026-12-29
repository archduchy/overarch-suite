import { describe, expect, test } from 'bun:test'

import type { Fill } from '@open-pencil/scene-graph'
import type { OkHCLControls } from '@open-pencil/vue/controls/color-model'

import {
  drawnOpacity,
  okhclAtOpacity,
  paintColor,
  solidPaint,
  withDrawnOpacity,
  withPaintColor
} from '@/app/editor/simple/paint'

const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLUE = { r: 0, g: 0, b: 1 }

/** The fill the full editor's picker leaves on a text at 50%, which a text draws at 25%. */
const faded: Fill = { type: 'SOLID', color: { ...RED, a: 0.5 }, opacity: 0.5, visible: true }

/** How a text draws the paint: the color's own opacity and the paint's together. */
const drawn = (fill: Fill) => fill.color.a * fill.opacity

describe('a text whose color is see-through itself', () => {
  test('shows the opacity it is drawn at', () => {
    expect(paintColor(faded, true)).toEqual({ ...RED, a: 0.25 })
    expect(drawnOpacity(faded, true)).toBe(0.25)
    // A shape draws the paint's opacity alone.
    expect(drawnOpacity(faded, false)).toBe(0.5)
  })

  test('keeps that opacity when a color is chosen, in the one place its row shows', () => {
    const next = withPaintColor(faded, { ...BLUE, a: 0.25 }, true)
    expect(next).toEqual({ ...faded, color: { ...BLUE, a: 1 }, opacity: 0.25 })
  })

  test('is as opaque as the number that is chosen', () => {
    expect(drawn(withPaintColor(faded, { ...RED, a: 1 }, true))).toBe(1)
    expect(drawn({ ...faded, ...withDrawnOpacity(faded, 1, true) })).toBe(1)
    expect(withDrawnOpacity(faded, 0.5, false)).toEqual({ opacity: 0.5 })
  })

  test('can be brought back when it is not seen at all', () => {
    const unseen: Fill = { ...faded, color: { ...RED, a: 0 }, opacity: 1 }
    const shown = paintColor(unseen, true)
    expect(shown.a).toBe(0)
    expect(drawn(withPaintColor(unseen, { ...shown, a: 1 }, true))).toBe(1)
  })

  test('is drawn at the opacity chosen in OkHCL, which is written to both', () => {
    const patches: { a?: number }[] = []
    const controls: OkHCLControls = {
      fieldFormat: 'okhcl',
      fieldOptions: [],
      okhcl: { h: 10, c: 0.1, l: 0.5, a: 1 },
      setFieldFormat: () => undefined,
      updateOkHCL: (patch) => patches.push(patch)
    }
    const shown = okhclAtOpacity(controls, 0.25, true)
    expect(shown?.okhcl?.a).toBe(0.25)
    shown?.updateOkHCL({ h: 20 })
    shown?.updateOkHCL({ a: 0.81 })
    expect(patches.map(({ a = Number.NaN }) => a * a)).toEqual([0.25, 0.81].map(closeTo))
  })
})

const closeTo = (value: number) => expect.closeTo(value, 6)

test('a gradient that fades in becomes a color that can be seen', () => {
  const gradient: Fill = {
    type: 'GRADIENT_LINEAR',
    color: RED,
    opacity: 1,
    visible: true,
    gradientStops: [
      { color: { ...BLUE, a: 0 }, position: 0 },
      { color: { ...BLUE, a: 1 }, position: 1 }
    ]
  }
  expect(solidPaint(gradient)).toMatchObject({
    type: 'SOLID',
    color: { ...BLUE, a: 1 },
    opacity: 1
  })
})
