import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { BLACK, WHITE } from '@open-pencil/scene-graph/constants'

import { contrastCategoryOf, paintContrast } from '#vue/controls/color-model/contrast'

const solid = (color: typeof BLACK) => ({
  type: 'SOLID' as const,
  color,
  opacity: 1,
  visible: true
})

describe('contrast check', () => {
  test('measures against the frame behind the layer, else the page', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const frame = graph.createNode('FRAME', page, {
      width: 100,
      height: 100,
      fills: [solid(BLACK)]
    })
    const inside = graph.createNode('RECTANGLE', frame.id, { width: 10, height: 10 })
    const loose = graph.createNode('RECTANGLE', page, { x: 500, width: 10, height: 10 })

    expect(paintContrast(graph, inside.id, WHITE, 1, WHITE)).toBeCloseTo(21)
    expect(paintContrast(graph, loose.id, WHITE, 1, WHITE)).toBeCloseTo(1)
  })

  test('large text starts at 24px, or 18.66px bold', () => {
    const text = (fontSize: number, fontWeight: number) =>
      contrastCategoryOf({ type: 'TEXT', fontSize, fontWeight })
    expect([text(16, 400), text(24, 400), text(19, 700)]).toEqual(['normal', 'large', 'large'])
  })
})
