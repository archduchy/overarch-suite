import { describe, expect, test } from 'bun:test'

import type { Fill } from '@open-pencil/scene-graph'
import type { OkHCLControls } from '@open-pencil/vue/controls/color-model'

import { morePaintKinds, paintKind, shownPaintKinds } from '@/app/editor/simple/kinds'
import { okhclAtOpacity, paintColor, withPaintColor } from '@/app/editor/simple/paint'

const RED = { r: 1, g: 0, b: 0, a: 1 }
const BLUE = { r: 0, g: 0, b: 1 }

/** A fill as the row's opacity field leaves it: its own opacity, over an opaque color. */
const half: Fill = { type: 'SOLID', color: RED, opacity: 0.5, visible: true }

describe('the opacity in the simple color picker', () => {
  test('is the one the row says', () => {
    expect(paintColor(half)).toEqual({ ...RED, a: 0.5 })
  })

  test('stays when only the color is chosen', () => {
    const next = withPaintColor(half, { ...BLUE, a: 0.5 })
    expect(next).toEqual({ ...half, color: { ...BLUE, a: 1 } })
    // The rounding of a color area or a hex is not a new opacity.
    expect(withPaintColor({ ...half, opacity: 1 / 3 }, { ...BLUE, a: 0.3333 }).opacity).toBe(1 / 3)
  })

  test('becomes the paint’s, once, when it is chosen', () => {
    const next = withPaintColor(half, { ...RED, a: 0.25 })
    expect(next).toEqual({ ...half, color: RED, opacity: 0.25 })
    // A color that had been see-through itself is not counted a second time.
    const both = { ...half, color: { ...RED, a: 0.5 } }
    expect(withPaintColor(both, { ...RED, a: 0.25 })).toEqual({
      ...both,
      color: RED,
      opacity: 0.25
    })
  })

  test('leaves a see-through color alone while the opacity stays', () => {
    const both = { ...half, color: { ...RED, a: 0.5 } }
    expect(withPaintColor(both, { ...BLUE, a: 0.5 }).color.a).toBe(0.5)
  })

  test('goes along with a change in OkHCL', () => {
    const patches: unknown[] = []
    const controls: OkHCLControls = {
      fieldFormat: 'okhcl',
      fieldOptions: [],
      okhcl: { h: 10, c: 0.1, l: 0.5, a: 1 },
      setFieldFormat: (format) => patches.push(format),
      updateOkHCL: (patch) => patches.push(patch)
    }
    const shown = okhclAtOpacity(controls, 0.5)
    expect(shown?.okhcl?.a).toBe(0.5)
    shown?.updateOkHCL({ h: 20 })
    shown?.updateOkHCL({ a: 0.75 })
    expect(patches).toEqual([{ a: 0.5, h: 20 }, { a: 0.75 }])
    expect(okhclAtOpacity(null, 0.5)).toBeNull()
  })
})

describe('the kinds of paint in the simple picker', () => {
  test('are three, with the rest behind More', () => {
    expect(shownPaintKinds('color')).toEqual(['color', 'gradient', 'picture'])
    expect(morePaintKinds('color')).toEqual(['video', 'pattern', 'shader', 'mesh'])
  })

  test('show the paint’s own kind, whatever it is', () => {
    for (const kind of morePaintKinds('color')) {
      expect(shownPaintKinds(kind)).toContain(kind)
      expect(morePaintKinds(kind)).not.toContain(kind)
      expect([...shownPaintKinds(kind), ...morePaintKinds(kind)]).toHaveLength(7)
    }
    expect(paintKind('IMAGE')).toBe('picture')
    expect(paintKind('PATTERN')).toBe('pattern')
  })
})
