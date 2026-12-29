import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  drawnWidthProfile,
  hasPlainOutline,
  profileWidthPoints,
  widthNetwork
} from '@open-pencil/scene-graph/stroke-widths'

function shape(type: SceneNode['type'], props: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const node = graph.createNode(type, page, { width: 100, height: 60, ...props })
  return { graph, node }
}

const starts = (node: SceneNode) => {
  const network = widthNetwork(node)
  return network?.segments.map(({ start }) => {
    const { x, y } = network.vertices[start]
    return [Math.round(x), Math.round(y)]
  })
}

describe('the path a shape’s width points lie on', () => {
  test('starts where Figma starts each shape and goes clockwise', () => {
    expect(starts(shape('RECTANGLE').node)).toEqual([
      [0, 0],
      [100, 0],
      [100, 60],
      [0, 60]
    ])
    expect(starts(shape('ELLIPSE').node)).toEqual([
      [100, 30],
      [50, 60],
      [0, 30],
      [50, 0]
    ])
    const polygon = starts(shape('POLYGON', { pointCount: 3 }).node)
    expect(polygon?.[0]).toEqual([50, 0])
    expect(polygon?.[1][0]).toBeGreaterThan(50)
    expect(starts(shape('STAR', { pointCount: 5 }).node)).toHaveLength(10)
  })

  test('is missing for rounded corners, arcs, rings, and sides with their own weights', () => {
    const even: [SceneNode['type'], Partial<SceneNode>][] = [
      ['RECTANGLE', { cornerRadius: 8 }],
      ['RECTANGLE', { independentCorners: true, bottomLeftRadius: 4 }],
      ['RECTANGLE', { independentStrokeWeights: true }],
      ['ELLIPSE', { arcData: { startingAngle: 0, endingAngle: 3, innerRadius: 0 } }],
      ['ELLIPSE', { arcData: { startingAngle: 0, endingAngle: 2 * Math.PI, innerRadius: 0.5 } }],
      ['STAR', { cornerRadius: 3 }],
      ['FRAME', {}],
      ['TEXT', {}]
    ]
    for (const [type, props] of even) {
      const { node } = shape(type, props)
      expect([type, hasPlainOutline(node), widthNetwork(node)]).toEqual([type, false, null])
    }
    // A radius left on the layer from before its corners were set one by one is not drawn.
    expect(hasPlainOutline(shape('RECTANGLE', { independentCorners: true }).node)).toBe(true)
  })

  test('keeps a profile when the shape gets more or fewer corners, there and back', () => {
    const { graph, node } = shape('POLYGON', { pointCount: 6 })
    const network = widthNetwork(node)
    if (!network) throw new Error('no path')
    graph.updateNode(node.id, { variableWidthPoints: profileWidthPoints(network, 'QUARTER_TAPER') })
    const profile = () => {
      const now = widthNetwork(node)
      return now && drawnWidthProfile(now, node.variableWidthPoints).profile
    }
    for (const pointCount of [3, 40, 6]) {
      graph.updateNode(node.id, { pointCount })
      expect(profile()).toBe('QUARTER_TAPER')
    }
    const own = [{ segmentId: 0, position: 0, ascent: 2, descent: 2 }]
    graph.updateNode(node.id, { pointCount: 5, variableWidthPoints: own })
    expect(node.variableWidthPoints).toEqual(own)
  })
})
