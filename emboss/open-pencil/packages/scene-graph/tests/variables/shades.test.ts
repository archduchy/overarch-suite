import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { colorToHex8, parseColor, rgbaToOkHCL } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import {
  formatVariableFormula,
  parseVariableFormula,
  VariableFormulaError
} from '@open-pencil/scene-graph/variables'

function shades() {
  const graph = new SceneGraph()
  const { id, defaultModeId } = graph.createCollection('Piece')
  const piece = graph.createVariable('piece', 'COLOR', id, parseColor('#C0392B'))
  const shade = graph.createVariable('shade', 'COLOR', id, parseColor('#000000'))
  const give = (source: string) => {
    const { value } = parseVariableFormula(graph, shade.id, defaultModeId, source)
    shade.valuesByMode[defaultModeId] = value
    return graph.resolveVariable(shade.id) as Color
  }
  return { graph, piece, shade, give, mode: defaultModeId }
}

const lightness = (color: Color) => rgbaToOkHCL(color).l

describe('formulas that shade a color', () => {
  test('darken and lighten by a share of the way to black and white', () => {
    const { give } = shades()
    const own = lightness(parseColor('#C0392B'))
    expect(lightness(give('darken({piece}, 40)'))).toBeCloseTo(own * 0.6, 2)
    expect(lightness(give('lighten({piece}, 40)'))).toBeCloseTo(own + (1 - own) * 0.4, 2)
    expect(colorToHex8(give('darken({piece}, 0)'))).toBe('#C0392B')
    expect(colorToHex8(give('lighten({piece}, 100)'))).toBe('#FFFFFF')
  })

  test('follow the color they are made from', () => {
    const { graph, piece, shade, give, mode } = shades()
    const before = give('darken({piece}, 40)')
    piece.valuesByMode[mode] = parseColor('#2B6CC0')
    const after = graph.resolveVariable(shade.id) as Color
    expect(after).not.toEqual(before)
    expect(after.b).toBeGreaterThan(after.r)
  })

  test('mix, dull, and fade', () => {
    const { give } = shades()
    expect(colorToHex8(give('mix(#FF0000, #0000FF, 100)'))).toBe('#0000FF')
    const gray = give('saturate({piece}, -100)')
    expect(gray.r).toBeCloseTo(gray.g, 3)
    expect(gray.g).toBeCloseTo(gray.b, 3)
    expect(give('fade({piece}, 25)').a).toBeCloseTo(0.75)
    // Half of a color that is not there leaves the other's color, half as strong.
    const half = give('mix(#FF0000, #0000FF00, 50)')
    expect(half.a).toBeCloseTo(0.5)
    expect(half.r).toBeCloseTo(1, 3)
  })

  test('read back as they were written, one inside another', () => {
    const { graph, shade, give, mode } = shades()
    const source = 'mix(darken({piece}, 40), #FFFFFF, 2 * 5)'
    give(source)
    expect(formatVariableFormula(graph, shade.valuesByMode[mode])).toBe(source)
  })

  test('say what they need', () => {
    const { give } = shades()
    expect(() => give('darken({piece})')).toThrow(VariableFormulaError)
    expect(() => give('darken(4, {piece})')).toThrow('needs a color, then a number of percent')
  })
})
