import { describe, expect, test } from 'bun:test'

import { cubicPoint } from '#scene-graph/cubic'
import {
  deformNetwork,
  inkWidthPoints,
  smoothNoise,
  smoothPath,
  vertexPlaces,
  wobbledNetwork
} from '#scene-graph/drawing/index'
import { widthOnSegment } from '#scene-graph/stroke-widths/index'
import type { VariableWidthPoint, VectorNetwork } from '#scene-graph/types'

import { expectDefined } from '@open-pencil/test-support/assert'

/** Places along every segment of a network. */
function traced({ vertices, segments }: VectorNetwork, count = 8) {
  return segments.flatMap(({ start, end, tangentStart, tangentEnd }) => {
    const [a, b] = [vertices[start], vertices[end]]
    const leave = { x: a.x + tangentStart.x, y: a.y + tangentStart.y }
    const arrive = { x: b.x + tangentEnd.x, y: b.y + tangentEnd.y }
    return Array.from({ length: count }, (_, index) =>
      cubicPoint(a, leave, arrive, b, index / count)
    )
  })
}

const square = smoothPath(
  [
    { x: 0, y: 0, corner: true },
    { x: 100, y: 0, corner: true },
    { x: 100, y: 100, corner: true },
    { x: 0, y: 100, corner: true }
  ],
  true
)

/** How far a place is from the outline of the 100 by 100 square. */
const fromSquare = (x: number, y: number) =>
  Math.min(Math.abs(x), Math.abs(y), Math.abs(100 - x), Math.abs(100 - y))

const total = ({ ascent, descent }: Pick<VariableWidthPoint, 'ascent' | 'descent'>) =>
  ascent + descent

describe('smoothPath', () => {
  test('gives the circle its points lie on', () => {
    const points = [0, 50, 130, 200, 290].map((degrees) => ({
      x: 100 * Math.cos((degrees * Math.PI) / 180),
      y: 100 * Math.sin((degrees * Math.PI) / 180)
    }))
    const network = smoothPath(points, true)
    expect(network.vertices).toEqual(points)
    expect(network.regions).toHaveLength(1)
    for (const { x, y } of traced(network))
      expect(Math.abs(Math.hypot(x, y) - 100)).toBeLessThan(0.6)
  })

  test('two points and stretches between corners stay straight', () => {
    expect(
      smoothPath([
        { x: 0, y: 0 },
        { x: 9, y: 9 }
      ]).segments
    ).toEqual([{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }])
    for (const { x, y } of traced(square)) expect(Math.min(x, y, 100 - x, 100 - y)).toBe(0)
  })

  test('drops a point given twice and closes on a repeated first one', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 9 },
      { x: 0, y: 0 }
    ]
    const network = smoothPath(points, true)
    expect(network.vertices).toHaveLength(3)
    expect(network.segments).toHaveLength(3)
  })

  test('a path that turns straight back stays finite', () => {
    const network = smoothPath([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 0, y: 0 }
    ])
    for (const { x, y } of traced(network)) expect(Number.isFinite(x + y)).toBe(true)
  })
})

describe('deformNetwork', () => {
  test('what met still meets, and a region keeps its whole loop', () => {
    const { network, parts } = deformNetwork(square, ({ x, y }) => ({ x: x + y / 2, y }), 30)
    expect(network.regions[0].loops[0]).toEqual(parts.flat())
    expect(parts.every((made) => made.length === 4)).toBe(true)
    for (const [index, { end }] of network.segments.entries())
      expect(network.segments[(index + 1) % network.segments.length].start).toBe(end)
    for (const { x, y } of traced(network)) expect(fromSquare(x - y / 2, y)).toBeLessThan(0.01)
  })

  test('a wobble is the same for its seed, stays within its amount, and differs by seed', () => {
    const wobble = { amount: 5, size: 30, seed: 4 }
    const { network } = wobbledNetwork(square, wobble)
    expect(wobbledNetwork(square, wobble).network).toEqual(network)
    expect(wobbledNetwork(square, { ...wobble, seed: 5 }).network).not.toEqual(network)
    for (const { x, y } of network.vertices) expect(fromSquare(x, y)).toBeLessThanOrEqual(5)
    expect(smoothNoise(4, 1.25, 2)).toBeCloseTo(smoothNoise(4, 1.2501, 2), 2)
  })
})

describe('inkWidthPoints', () => {
  const widthAt = (points: VariableWidthPoint[], segment: number, position: number) =>
    total(expectDefined(widthOnSegment(square, points, segment, position), 'width'))

  test('is heavy away from the light and thin towards it', () => {
    const light = { from: -45, strength: 0.8, open: 0 }
    const points = inkWidthPoints(square, { weight: 4, light })
    // The top and left sides face the light, the right and bottom ones lie in the shadow.
    expect(widthAt(points, 0, 0.1)).toBeLessThan(0.7)
    expect(widthAt(points, 1, 0.5)).toBeGreaterThan(1.3)
    expect(widthAt(points, 2, 0.5)).toBeGreaterThan(1.3)
    const turned = inkWidthPoints(square, { weight: 4, light: { ...light, from: 135 } })
    expect(widthAt(turned, 1, 0.5)).toBeLessThan(0.7)
  })

  test('an open lit side has no line at all', () => {
    const points = inkWidthPoints(square, {
      weight: 4,
      light: { from: 0, strength: 0.5, open: 0.6 }
    })
    expect(widthAt(points, 0, 0.5)).toBeLessThan(0.02)
    expect(widthAt(points, 2, 0.5)).toBeGreaterThan(1)
  })

  test('ink gathers inside a corner only', () => {
    const points = inkWidthPoints(square, { weight: 4, corners: 2 })
    // The square runs clockwise, so its inside is on the right, which is the descent.
    const heaviest = points.toSorted((a, b) => total(b) - total(a))[0]
    expect(heaviest.descent).toBeGreaterThan(1.4)
    expect(heaviest.ascent).toBeCloseTo(0.5, 5)
  })

  test('an open line has pointed ends', () => {
    const line = smoothPath([
      { x: 0, y: 0 },
      { x: 200, y: 0 }
    ])
    const points = inkWidthPoints(line, { weight: 4, taper: { start: 0.3, end: 0 } })
    expect(points.map(total)[0]).toBe(0)
    expect(total(points[points.length - 1])).toBeCloseTo(1, 5)
  })
})

test('vertexPlaces says how far along its line each vertex lies', () => {
  const places = vertexPlaces(
    smoothPath([
      { x: 0, y: 0, corner: true },
      { x: 30, y: 0, corner: true },
      { x: 100, y: 0, corner: true }
    ])
  )
  expect([0, 1, 2].map((vertex) => places.get(vertex)?.position)).toEqual([0, 0.3, 1])
})
