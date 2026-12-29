import { describe, expect, test } from 'bun:test'

import { createAPI, solidFill } from '#core-tests/helpers/figma-api'

import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'

import { graphOf } from '#core/figma-api/graph'

function path(data: string) {
  const api = createAPI()
  const vector = api.createVector()
  vector.strokes = [solidFill({ r: 0, g: 0, b: 0, a: 1 })]
  graphOf(api).updateNode(vector.id, { vectorNetwork: parseSVGPath(data, 'NONZERO') })
  const points = () => graphOf(api).getNode(vector.id)?.variableWidthPoints
  return { api, vector, points }
}

describe('variableWidthStrokeProperties', () => {
  test('sets and reads a profile, and null or UNIFORM takes it away', () => {
    const { vector, points } = path('M0 0 L100 0 L200 0')
    expect(vector.variableWidthStrokeProperties).toEqual({ widthProfile: 'UNIFORM' })
    vector.variableWidthStrokeProperties = { widthProfile: 'EYE' }
    expect(vector.variableWidthStrokeProperties).toEqual({ widthProfile: 'EYE' })
    expect(points()).toHaveLength(3)
    vector.variableWidthStrokeProperties = null
    expect(points()).toEqual([])
  })

  test('sets widths of its own along the whole stroke', () => {
    const { vector, points } = path('M0 0 L100 0 L200 0')
    const variableWidthPoints = [
      { position: 0.25, width: 2 },
      { position: 1, width: 0.5 }
    ]
    vector.variableWidthStrokeProperties = { widthProfile: 'CUSTOM', variableWidthPoints }
    expect(points()).toEqual([
      { segmentId: 0, position: 0.5, ascent: 1, descent: 1 },
      { segmentId: 1, position: 1, ascent: 0.25, descent: 0.25 }
    ])
    expect(vector.variableWidthStrokeProperties).toEqual({
      widthProfile: 'CUSTOM',
      variableWidthPoints
    })
  })

  test('works on lines and shapes, and refuses rounded ones and a path that branches', () => {
    const { api, vector } = path('M0 0 L100 0')
    const line = api.createLine()
    line.variableWidthStrokeProperties = { widthProfile: 'WEDGE' }
    expect(line.variableWidthStrokeProperties).toEqual({ widthProfile: 'WEDGE' })
    const rect = api.createRectangle()
    for (const shape of [rect, api.createEllipse(), api.createPolygon(), api.createStar()]) {
      expect(shape.variableWidthStrokeProperties?.widthProfile).toBe('UNIFORM')
      shape.variableWidthStrokeProperties = { widthProfile: 'TAPER' }
      expect(shape.variableWidthStrokeProperties?.widthProfile).toBe('TAPER')
    }
    rect.cornerRadius = 8
    const widths = () => rect.variableWidthStrokeProperties
    expect(widths()).toBeNull()
    expect(() => {
      rect.variableWidthStrokeProperties = { widthProfile: 'WEDGE' }
    }).toThrow('rounded corners')
    rect.variableWidthStrokeProperties = null
    rect.cornerRadius = 0
    expect(widths()).toEqual({ widthProfile: 'UNIFORM' })
    const still = { x: 0, y: 0 }
    const to = (end: number) => ({ start: 0, end, tangentStart: still, tangentEnd: still })
    graphOf(api).updateNode(vector.id, {
      vectorNetwork: {
        vertices: [still, { x: 9, y: 0 }, { x: 0, y: 9 }, { x: 9, y: 9 }],
        segments: [to(1), to(2), to(3)],
        regions: []
      }
    })
    expect(() => {
      vector.variableWidthStrokeProperties = { widthProfile: 'WEDGE' }
    }).toThrow('branch')
  })

  test.each([
    { widthProfile: 'BULGE' },
    { widthProfile: 'CUSTOM' },
    { widthProfile: 'CUSTOM', variableWidthPoints: [{ position: 2, width: 1 }] },
    { widthProfile: 'CUSTOM', variableWidthPoints: [{ position: 0, width: Number.NaN }] },
    { widthProfile: 'CUSTOM', variableWidthPoints: [{ position: 0, width: -1 }] }
  ])('refuses %o', (value) => {
    const { vector, points } = path('M0 0 L100 0')
    expect(() => Reflect.set(vector, 'variableWidthStrokeProperties', value)).toThrow()
    expect(points()).toEqual([])
  })
})
