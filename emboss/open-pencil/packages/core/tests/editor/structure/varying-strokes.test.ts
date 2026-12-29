import { afterEach, describe, expect, test } from 'bun:test'

import { createEditorWithRenderer, disposeFlattenEditors } from '#core-tests/helpers/flatten'

import type { SceneNode, Stroke, VariableWidthPoint } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  drawnWidthProfile,
  profileWidthPoints,
  widthNetwork,
  widthOnSegment,
  type DrawnWidthProfile
} from '@open-pencil/scene-graph/stroke-widths'
import { expectDefined } from '@open-pencil/test-support/assert'

import { worldNodeVisualBounds } from '#core/canvas/renderer/visual-bounds'

afterEach(disposeFlattenEditors)

import { nearestPointOnNetwork } from '#core/vector/curve-math'

const STROKE: Stroke = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  weight: 20,
  align: 'CENTER'
}
/** Twice the weight wide above the start of the path, nothing at its end. */
const POINTS: VariableWidthPoint[] = [
  { segmentId: 0, position: 0, ascent: 2, descent: 0 },
  { segmentId: 0, position: 1, ascent: 0, descent: 0 }
]

/** A line drawn from (50, 100) to (150, 100) whose stroke narrows, selected. */
async function narrowing(props: Partial<SceneNode> = {}, path = 'M0 0 L100 0') {
  const { editor } = await createEditorWithRenderer()
  const { id } = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    name: 'Path',
    x: 50,
    y: 100,
    width: 100,
    height: 0,
    fills: [],
    vectorNetwork: parseSVGPath(path, 'NONZERO'),
    variableWidthPoints: POINTS,
    strokes: [STROKE],
    ...props
  })
  editor.select([id])
  const only = () => {
    const [selected] = editor.state.selectedIds
    return expectDefined(editor.graph.getNode(selected), 'layer')
  }
  return { editor, id, only }
}

describe('layers whose stroke changes width', () => {
  test('are outlined as wide as they are drawn', async () => {
    const { editor, only } = await narrowing()
    editor.outlineStrokeSelected()
    const { name, type, x, y, width, height, vectorNetwork, variableWidthPoints } = only()
    expect([name, type]).toEqual(['Path (Stroke)', 'VECTOR'])
    expect([x, y, width, height].map(Math.round)).toEqual([50, 60, 100, 40])
    expect(variableWidthPoints).toEqual([])
    const atEnd = vectorNetwork?.vertices.filter((vertex) => vertex.x > 99.5) ?? []
    expect(atEnd.length).toBeGreaterThan(0)
    expect(atEnd.every((vertex) => vertex.y > 38)).toBe(true)
  })

  test('are measured and picked as wide as they get', async () => {
    const { editor, id, only } = await narrowing()
    const bounds = worldNodeVisualBounds(editor.graph, only())
    expect(bounds.minY).toBeLessThanOrEqual(60)
    const page = editor.state.currentPageId
    expect(editor.graph.hitTest(55, 68, page)?.id).toBe(id)
    expect(editor.graph.hitTest(145, 68, page)).toBeNull()
  })

  test('keep their widths when flattened, on the side they were', async () => {
    const plain = await narrowing()
    plain.editor.flattenSelected()
    expect(plain.only().variableWidthPoints).toEqual(POINTS)
    const { editor, only } = await narrowing({ flipY: true })
    editor.flattenSelected()
    expect(only().flipY).toBe(false)
    expect(only().variableWidthPoints).toEqual(
      POINTS.map((point) => ({ ...point, ascent: point.descent, descent: point.ascent }))
    )
  })

  test('keep them on a simplified path and on an offset one', async () => {
    const wavy = 'M0 0 L20 1 L40 0 L60 1 L80 0 L100 0'
    const points = [POINTS[0], { segmentId: 4, position: 1, ascent: 0, descent: 0 }]
    const simplified = await narrowing({ variableWidthPoints: points, height: 1 }, wavy)
    const simplify = expectDefined(
      simplified.editor.startPathAdjustment([simplified.only()], 'simplify')
    )
    simplify.update({ amount: 100 })
    const { vectorNetwork, variableWidthPoints } = simplified.only()
    const count = vectorNetwork?.segments.length ?? 0
    expect(count).toBeLessThan(5)
    expect(variableWidthPoints.at(0)).toMatchObject({ position: 0, ascent: 2, descent: 0 })
    expect(variableWidthPoints.every(({ segmentId }) => segmentId < count)).toBe(true)
    simplify.cancel()
    expect(simplified.only().variableWidthPoints).toEqual(points)

    const square = 'M0 0 L100 0 L100 100 L0 100 Z'
    const { editor, only } = await narrowing({ height: 100 }, square)
    const offset = expectDefined(editor.startPathAdjustment([only()], 'offset'))
    offset.update({ amount: 5 })
    expect(only().variableWidthPoints).toEqual(POINTS)
  })

  const SHAPES: [SceneNode['type'], Partial<SceneNode>][] = [
    ['RECTANGLE', {}],
    ['ELLIPSE', {}],
    ['POLYGON', { pointCount: 5 }],
    ['STAR', { pointCount: 5 }]
  ]
  /** A 100 px shape that narrows around its outline, selected. */
  async function shape(type: SceneNode['type'], props: Partial<SceneNode> = {}) {
    const { editor } = await createEditorWithRenderer()
    const node = editor.graph.createNode(type, editor.state.currentPageId, {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      strokes: [{ ...STROKE, weight: 20 }],
      ...props
    })
    const network = expectDefined(widthNetwork(node), 'path')
    editor.graph.updateNode(node.id, { variableWidthPoints: profileWidthPoints(network, 'WEDGE') })
    editor.select([node.id])
    const only = () =>
      expectDefined(editor.graph.getNode([...editor.state.selectedIds][0]), 'layer')
    const profile = () => {
      const now = only()
      const own = expectDefined(widthNetwork(now), 'path')
      return [now.type, drawnWidthProfile(own, now.variableWidthPoints)]
    }
    return { editor, only, profile }
  }
  const WEDGE: DrawnWidthProfile = { profile: 'WEDGE', flipped: false }

  test.each(SHAPES)('keep the profile of a flattened or offset %s', async (type, props) => {
    const flattened = await shape(type, props)
    flattened.editor.flattenSelected()
    expect(flattened.profile()).toEqual(['VECTOR', WEDGE])
    for (const amount of [8, -8]) {
      const { editor, only, profile } = await shape(type, props)
      const offset = expectDefined(editor.startPathAdjustment([only()], 'offset'))
      offset.update({ amount })
      expect(profile()).toEqual(['VECTOR', WEDGE])
      offset.cancel()
      expect(profile()).toEqual([type, WEDGE])
    }
  })

  test.each(SHAPES)('outline a %s as wide as it is drawn', async (type, props) => {
    const { editor, only } = await shape(type, props)
    const bounds = worldNodeVisualBounds(editor.graph, only())
    editor.outlineStrokeSelected()
    const { type: made, x, y, width, height } = only()
    expect(made).toBe('VECTOR')
    expect(x).toBeGreaterThanOrEqual(bounds.minX - 0.1)
    expect(y).toBeGreaterThanOrEqual(bounds.minY - 0.1)
    expect(x + width).toBeLessThanOrEqual(bounds.maxX + 0.1)
    expect(y + height).toBeLessThanOrEqual(bounds.maxY + 0.1)
    // It ends without width where it starts, so its last side adds nothing outside the shape.
    if (type === 'RECTANGLE') expect(x).toBeGreaterThan(40)
  })

  test('are picked where a shape is wide and not where it is narrow', async () => {
    const { editor, only } = await shape('RECTANGLE', { fills: [] })
    const page = editor.state.currentPageId
    expect(editor.graph.hitTest(60, 43, page)?.id).toBe(only().id)
    expect(editor.graph.hitTest(43, 70, page)).toBeNull()
  })

  test('take the width of the nearest place when an open path becomes an outline', async () => {
    const { editor, only } = await narrowing()
    const offset = expectDefined(editor.startPathAdjustment([only()], 'offset'))
    offset.update({ amount: 10 })
    const { vectorNetwork, variableWidthPoints } = only()
    const network = expectDefined(vectorNetwork, 'network')
    const widths = network.segments.map((segment, index) => {
      const x = (network.vertices[segment.start].x + network.vertices[segment.end].x) / 2
      const sides = expectDefined(widthOnSegment(network, variableWidthPoints, index, 0.5), 'width')
      return { x, across: sides.ascent + sides.descent }
    })
    for (const { x, across } of widths) expect(across).toBeCloseTo(2 - x / 50, 0)
    expect(widths.length).toBeGreaterThanOrEqual(4)
  })

  test('go along with each shape of several flattened together', async () => {
    const { editor, only } = await shape('RECTANGLE')
    const first = only().id
    const plain = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
      x: 300,
      y: 50,
      width: 50,
      height: 50,
      strokes: [STROKE]
    })
    editor.select([first, plain.id])
    editor.flattenSelected()
    const { vectorNetwork, variableWidthPoints } = only()
    const network = expectDefined(vectorNetwork, 'network')
    expect(network.segments).toHaveLength(8)
    const wide = network.segments.map((_, index) =>
      Number(widthOnSegment(network, variableWidthPoints, index, 0)?.ascent.toFixed(3))
    )
    expect(wide).toEqual([0.5, 0.375, 0.25, 0.125, 0.5, 0.5, 0.5, 0.5])
  })

  test('stay on what the shape builder leaves of an outline', async () => {
    const { editor, only } = await shape('RECTANGLE')
    const first = only().id
    const other = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
      x: 120,
      y: 70,
      width: 60,
      height: 60
    })
    editor.select([first, other.id])
    expect(editor.shapeBuilderBegin(130, 100)).toBe(true)
    expect(editor.shapeBuilderEnd(true)).toBe(true)
    const rest = expectDefined(
      [...editor.state.selectedIds]
        .flatMap((id) => editor.graph.getNode(id) ?? [])
        .find(({ x }) => Math.round(x) === 50),
      'rest'
    )
    const network = expectDefined(rest.vectorNetwork, 'network')
    // The two sides at the top left corner, where the widest and the narrowest place meet.
    const at = ({ x, y }: Vector) => {
      const near = expectDefined(
        nearestPointOnNetwork(x, y, network, 1),
        'the outline the shape had'
      )
      const { segmentIndex, t } = near
      const sides = widthOnSegment(network, rest.variableWidthPoints, segmentIndex, t)
      return sides?.ascent
    }
    expect(at({ x: 2, y: 0 })).toBeCloseTo(0.5, 1)
    expect(at({ x: 98, y: 0 })).toBeCloseTo(0.38, 1)
    expect(at({ x: 0, y: 98 })).toBeCloseTo(0.13, 1)
    expect(at({ x: 0, y: 2 })).toBeCloseTo(0, 1)
  })
})
