import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { widthPointChanges } from '@open-pencil/scene-graph/stroke-widths'

import { polyline, widthPoint } from './helpers'

test('width points take the arrow heads and the saved outline of a stroke away', () => {
  const graph = new SceneGraph()
  const network = polyline([
    [0, 0],
    [100, 0]
  ])
  network.vertices[1].strokeCap = 'ARROW_LINES'
  const node = graph.createNode('VECTOR', graph.getPages()[0].id, {
    vectorNetwork: network,
    strokeCap: 'ARROW_LINES',
    strokeGeometry: [{ windingRule: 'NONZERO', commandsBlob: new Uint8Array([0]) }],
    strokes: [
      {
        type: 'SOLID',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        weight: 4,
        align: 'CENTER',
        cap: 'ARROW_LINES'
      }
    ]
  })
  const points = [widthPoint(0, 1), widthPoint(1, 0)]
  const changes = widthPointChanges(node, points)
  expect(changes).toMatchObject({
    variableWidthPoints: points,
    strokeGeometry: [],
    strokeCap: 'NONE',
    strokes: [{ cap: 'NONE' }]
  })
  expect(changes.vectorNetwork?.vertices[1].strokeCap).toBeUndefined()
  // The layer's own path is left alone, as undo needs it.
  expect(node.vectorNetwork?.vertices[1].strokeCap).toBe('ARROW_LINES')
  expect(widthPointChanges(node, [])).toEqual({ variableWidthPoints: [], strokeGeometry: [] })
})
