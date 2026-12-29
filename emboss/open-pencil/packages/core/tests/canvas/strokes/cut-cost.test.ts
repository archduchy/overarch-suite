import { afterAll, describe, expect, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph, type Stroke, type VectorNetwork } from '@open-pencil/scene-graph'
import { varyingStrokeOutline } from '@open-pencil/scene-graph/stroke-widths'
import { expectDefined } from '@open-pencil/test-support/assert'

import { makeBooleanOperationPath } from '#core/canvas/boolean'
import { outlineStrokeLayer } from '#core/canvas/outline-stroke'
import { cutsInTime } from '#core/canvas/strokes/cut-cost'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(10, 10), 'surface'))
afterAll(() => renderer.destroy())

const SIZE = 1000

/** A closed path that crosses itself all over, the same one every time. */
function tangle(segments: number): VectorNetwork {
  let seed = 7
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const handle = () => ({ x: next() * 200 - 100, y: next() * 200 - 100 })
  const vertices = Array.from({ length: segments }, () => ({ x: next() * SIZE, y: next() * SIZE }))
  return {
    vertices,
    segments: vertices.map((_, index) => ({
      start: index,
      end: (index + 1) % segments,
      tangentStart: handle(),
      tangentEnd: handle()
    })),
    regions: [{ windingRule: 'NONZERO', loops: [[...vertices.keys()]] }]
  }
}

/** A tangled layer in a union with a square, its stroke `wide` times its weight now and then. */
function tangled(segments: number, points: number, wide: number, weight: number) {
  const graph = new SceneGraph()
  const union = graph.createNode('BOOLEAN_OPERATION', graph.getPages()[0].id, {
    width: SIZE,
    height: SIZE,
    booleanOperation: 'UNION'
  })
  const stroke: Stroke = {
    type: 'SOLID',
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true,
    weight,
    align: 'INSIDE'
  }
  const node = graph.createNode('VECTOR', union.id, {
    width: SIZE,
    height: SIZE,
    fills: [],
    strokes: [stroke],
    vectorNetwork: tangle(segments),
    variableWidthPoints: Array.from({ length: points }, (_, index) => ({
      segmentId: Math.floor((index * segments) / points),
      position: ((index * segments) / points) % 1,
      ascent: (index % 2) * wide,
      descent: wide / 5
    }))
  })
  graph.createNode('RECTANGLE', union.id, { x: 300, y: 300, width: 300, height: 300 })
  return { graph, union, node, stroke }
}

function timed<T>(run: () => T): { result: T; ms: number } {
  const start = performance.now()
  const result = run()
  return { result, ms: performance.now() - start }
}

describe('what cutting a stroke of changing width costs', () => {
  test('lets ordinary and somewhat tangled strokes through', () => {
    for (const segments of [4, 60]) {
      const { node, stroke } = tangled(segments, 4, 1, 10)
      expect(cutsInTime(varyingStrokeOutline(node, stroke).sided)).toBe(true)
    }
  })

  test('turns down a tangle no computer cuts quickly, within a moment', () => {
    const { node, stroke } = tangled(100, 1000, 1000, 1000)
    const { sided } = varyingStrokeOutline(node, stroke)
    const { result, ms } = timed(() => cutsInTime(sided))
    expect(result).toBe(false)
    expect(ms).toBeLessThan(1000)
  })

  test('counts curves that meet, not only how many there are', () => {
    const square = (x: number, y: number, size: number) => [
      { type: 'M' as const, x, y },
      { type: 'L' as const, x: x + size, y: y + size },
      { type: 'Z' as const }
    ]
    const apart = Array.from({ length: 2000 }, (_, i) => square(i * 10, i * 10, 5)).flat()
    const together = Array.from({ length: 2000 }, () => square(0, 0, 5)).flat()
    expect(cutsInTime(apart)).toBe(true)
    expect(cutsInTime(together)).toBe(false)
  })

  test('takes fewer curves for a coarser outline, which still follows the stroke', () => {
    const { node, stroke } = tangled(60, 4, 1, 10)
    const exact = varyingStrokeOutline(node, stroke).sided.length
    expect(varyingStrokeOutline(node, stroke, 10).sided.length).toBeLessThan(exact * 0.8)
  })

  test('leaves such a stroke out of Outline stroke and booleans instead of stalling', () => {
    const { graph, union, node } = tangled(100, 1000, 1000, 1000)
    const outlined = timed(() => outlineStrokeLayer(renderer, node, graph))
    expect(outlined.result).toBeNull()
    const united = timed(() => makeBooleanOperationPath(renderer, union, graph))
    const bounds = expectDefined(united.result, 'union').getBounds()
    united.result?.delete()
    // The square, and nothing of a stroke that would reach far past the layer.
    expect([...bounds]).toEqual([300, 300, 600, 600])
    // Cutting it takes about a minute, so even a busy computer is far from both.
    expect(outlined.ms + united.ms).toBeLessThan(10_000)
  })
})
