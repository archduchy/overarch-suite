import { afterAll, describe, expect, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import {
  SceneGraph,
  type SceneNode,
  type Stroke,
  type VariableWidthPoint
} from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { profileWidthPoints, widthNetwork } from '@open-pencil/scene-graph/stroke-widths'
import { expectDefined } from '@open-pencil/test-support/assert'

const SIZE = 200
const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface'))
afterAll(() => renderer.destroy())

const STROKE: Stroke = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  weight: 20,
  align: 'CENTER',
  cap: 'NONE',
  join: 'MITER'
}
const LINE = 'M0 0 L100 0'
const SQUARE = 'M0 0 L100 0 L100 100 L0 100 Z'

/** One layer at (50, 50) and what it paints: `inked(x, y)` in its own axes. */
function drawn(
  type: SceneNode['type'],
  props: Partial<SceneNode>,
  stroke: Partial<Stroke> = {},
  path = LINE
) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const node = graph.createNode(type, page, {
    x: 50,
    y: 50,
    width: 100,
    height: path === LINE && (type === 'VECTOR' || type === 'LINE') ? 0 : 100,
    fills: [],
    ...(type === 'VECTOR' ? { vectorNetwork: parseSVGPath(path, 'NONZERO') } : {}),
    strokes: [{ ...STROKE, ...stroke }],
    ...props
  })
  function inked() {
    renderer.pageId = page
    const canvas = renderer.surface.getCanvas()
    canvas.clear(ck.TRANSPARENT)
    renderer.renderSceneToCanvas(canvas, graph, page)
    renderer.surface.flush()
    const image = renderer.surface.makeImageSnapshot()
    const pixels = expectDefined(
      image.readPixels(0, 0, {
        width: SIZE,
        height: SIZE,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      }),
      'pixels'
    )
    image.delete()
    return (x: number, y: number) =>
      pixels[(Math.floor(y + 50) * SIZE + Math.floor(x + 50)) * 4 + 3] > 128
  }
  return { graph, node, inked }
}

const point = (
  segmentId: number,
  position: number,
  ascent: number,
  descent: number
): VariableWidthPoint => ({ segmentId, position, ascent, descent })
const WEDGE = [point(0, 0, 0.5, 0.5), point(0, 1, 0, 0)]

describe('strokes of changing width', () => {
  test('narrow from one width point to the next, on both sides of the path', () => {
    const at = drawn('VECTOR', { variableWidthPoints: WEDGE }).inked()
    expect([at(5, -8), at(5, 7), at(5, 12)]).toEqual([true, true, false])
    expect([at(50, -4), at(50, 3), at(50, -8), at(50, 7)]).toEqual([true, true, false, false])
    expect(at(95, -3)).toBe(false)
  })

  test('widen each side by itself, the ascent on the left of the path', () => {
    const variableWidthPoints = [point(0, 0, 2, 0), point(0, 1, 2, 0)]
    const at = drawn('VECTOR', { variableWidthPoints }).inked()
    expect([at(50, -35), at(50, -2), at(50, 3)]).toEqual([true, true, false])
  })

  test('draw a line of the pen or the line tool the same', () => {
    const { graph, node, inked } = drawn('LINE', {})
    const uniform = inked()
    // A line's stroke lies on its upper side.
    expect([uniform(90, -15), uniform(90, 4)]).toEqual([true, false])
    const network = expectDefined(widthNetwork(node), 'network')
    graph.updateNode(node.id, { variableWidthPoints: profileWidthPoints(network, 'WEDGE') })
    const at = inked()
    expect([at(5, -15), at(5, -5)]).toEqual([true, true])
    expect([at(90, -15), at(90, -10)]).toEqual([false, true])
    graph.updateNode(node.id, { variableWidthPoints: [] })
    expect(inked()(90, -15)).toBe(true)
  })

  test('keep to the side of a closed path they are aligned to', () => {
    const variableWidthPoints = [point(0, 0.5, 0.5, 0.5), point(2, 0.5, 0.1, 0.1)]
    const inside = drawn('VECTOR', { variableWidthPoints }, { align: 'INSIDE' }, SQUARE).inked()
    expect([inside(50, -3), inside(50, 15), inside(50, 24)]).toEqual([false, true, false])
    expect([inside(50, 98), inside(50, 90)]).toEqual([true, false])
    const outside = drawn('VECTOR', { variableWidthPoints }, { align: 'OUTSIDE' }, SQUARE).inked()
    expect([outside(50, -15), outside(50, 3), outside(50, -24)]).toEqual([true, false, false])
  })

  test('draw a rectangle, ellipse, polygon, and star as the path they are', () => {
    const shapes: [SceneNode['type'], Partial<SceneNode>][] = [
      ['RECTANGLE', {}],
      ['ELLIPSE', {}],
      ['POLYGON', { pointCount: 5 }],
      ['STAR', { pointCount: 5, starInnerRadius: 0.5 }]
    ]
    for (const [type, props] of shapes) {
      const network = expectDefined(widthNetwork(drawn(type, props).node), type)
      const variableWidthPoints = profileWidthPoints(network, 'WEDGE')
      for (const align of ['CENTER', 'INSIDE', 'OUTSIDE'] as const) {
        const shape = drawn(type, { ...props, variableWidthPoints }, { align }).inked()
        const path = { variableWidthPoints, vectorNetwork: network }
        const vector = drawn('VECTOR', path, { align }, SQUARE).inked()
        const even = drawn(type, props, { align }).inked()
        const count = (other: (x: number, y: number) => boolean) => {
          let differing = 0
          for (let y = -45; y < 145; y++) {
            for (let x = -45; x < 145; x++) if (shape(x, y) !== other(x, y)) differing++
          }
          return differing
        }
        expect([type, align, count(vector) < 40, count(even) > 500]).toEqual([
          type,
          align,
          true,
          true
        ])
      }
    }
  })

  test('narrow a rectangle clockwise from its top left corner', () => {
    const network = expectDefined(widthNetwork(drawn('RECTANGLE', {}).node), 'path')
    const inked = drawn('RECTANGLE', { variableWidthPoints: profileWidthPoints(network, 'WEDGE') })
    const at = inked.inked()
    expect([at(10, -8), at(10, 8), at(10, 95), at(-2, 10)]).toEqual([true, true, false, false])
    const shadowed = drawn('RECTANGLE', {
      variableWidthPoints: profileWidthPoints(network, 'WEDGE'),
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 30 },
          radius: 0,
          spread: 0,
          visible: true
        }
      ]
    }).inked()
    expect([shadowed(50, 25), shadowed(50, 132), shadowed(50, 137)]).toEqual([true, true, false])
  })

  test('leave rounded corners, arcs, and sides of their own weight at one width', () => {
    const points = { variableWidthPoints: [point(0, 0, 3, 3)] }
    const rounded = drawn('RECTANGLE', { ...points, cornerRadius: 10 }).inked()
    expect([rounded(50, -8), rounded(50, -15)]).toEqual([true, false])
  })

  test('leave dashes at one width', () => {
    const at = drawn('VECTOR', { variableWidthPoints: WEDGE }, { dashPattern: [200, 1] }).inked()
    expect(at(95, -8)).toBe(true)
  })

  test('draw what a broken document says without failing', () => {
    for (const variableWidthPoints of [
      [point(7, 0, 1, 1)],
      [point(-1, 0, 1, 1), point(0.5, 0, 1, 1)],
      [point(0, Number.NaN, 1, 1), point(0, 0.5, Infinity, 1)],
      [point(0, 0.5, 1e300, 1e300), point(0, 0.5, 0, 0), point(0, 0.5, 1, 1)],
      [point(0, -5, -3, 0.5), point(0, 9, 0.5, 0.5)]
    ]) {
      for (const align of ['CENTER', 'INSIDE', 'OUTSIDE'] as const) {
        for (const path of [LINE, SQUARE]) {
          expect(() =>
            drawn('VECTOR', { variableWidthPoints }, { align }, path).inked()
          ).not.toThrow()
        }
      }
    }
  })

  test('cast their shadow in their own shape', () => {
    const at = drawn('VECTOR', {
      variableWidthPoints: WEDGE,
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 40 },
          radius: 0,
          spread: 0,
          visible: true
        }
      ]
    }).inked()
    expect([at(5, 47), at(50, 43), at(50, 47), at(95, 44)]).toEqual([true, true, false, false])
  })
})
