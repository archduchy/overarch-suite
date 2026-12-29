import { describe, expect, test } from 'bun:test'

import type { Fill, VectorNetwork, VectorSegment } from '@open-pencil/scene-graph'
import { loopPoints } from '@open-pencil/scene-graph/outline'
import { validateVectorNetwork } from '@open-pencil/scene-graph/vector-network'
import { expectDefined } from '@open-pencil/test-support/assert'

import { cutAcross, cutAtVertex, cutSegmentAt } from '#core/vector/cut'
import { signedArea } from '#core/vector/regions/polygon'

const zero = { x: 0, y: 0 }
const RED: Fill = {
  type: 'SOLID',
  color: { r: 1, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  blendMode: 'NORMAL'
}

function line(start: number, end: number): VectorSegment {
  return { start, end, tangentStart: { ...zero }, tangentEnd: { ...zero } }
}

function polygon(points: [number, number][]): VectorNetwork {
  return {
    vertices: points.map(([x, y]) => ({ x, y })),
    segments: points.map((_, i) => line(i, (i + 1) % points.length)),
    regions: [{ windingRule: 'NONZERO', loops: [points.map((_, i) => i)] }]
  }
}

const square = () =>
  polygon([
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100]
  ])

/** A square with a square hole in it, wound the other way. */
function frame(windingRule: 'NONZERO' | 'EVENODD'): VectorNetwork {
  return {
    vertices: [
      ...square().vertices,
      { x: 40, y: 40 },
      { x: 40, y: 60 },
      { x: 60, y: 60 },
      { x: 60, y: 40 }
    ],
    segments: [...square().segments, line(4, 5), line(5, 6), line(6, 7), line(7, 4)],
    regions: [
      {
        windingRule,
        loops: [
          [0, 1, 2, 3],
          [4, 5, 6, 7]
        ]
      }
    ]
  }
}

/** A circle of radius 50 round (50, 50), as four curves. */
function circle(): VectorNetwork {
  const k = 27.614237
  return {
    vertices: [
      { x: 50, y: 0 },
      { x: 100, y: 50 },
      { x: 50, y: 100 },
      { x: 0, y: 50 }
    ],
    segments: [
      { start: 0, end: 1, tangentStart: { x: k, y: 0 }, tangentEnd: { x: 0, y: -k } },
      { start: 1, end: 2, tangentStart: { x: 0, y: k }, tangentEnd: { x: k, y: 0 } },
      { start: 2, end: 3, tangentStart: { x: -k, y: 0 }, tangentEnd: { x: 0, y: k } },
      { start: 3, end: 0, tangentStart: { x: 0, y: -k }, tangentEnd: { x: -k, y: 0 } }
    ],
    regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2, 3]] }]
  }
}

function areas(network: VectorNetwork): number[] {
  return network.regions.map((region) =>
    Math.round(
      Math.abs(
        region.loops.reduce((sum, loop) => sum + signedArea(loopPoints(network, loop, 0.01)), 0)
      )
    )
  )
}

function cut(network: VectorNetwork, from: [number, number], to: [number, number]) {
  const result = expectDefined(
    cutAcross(network, { x: from[0], y: from[1] }, { x: to[0], y: to[1] }),
    'cut'
  )
  expect(validateVectorNetwork(result.network)).toEqual([])
  return result
}

describe('cutting at a point', () => {
  test('a closed path opens there and stops filling', () => {
    const result = expectDefined(cutAtVertex(square(), 1), 'cut')
    expect(result.points).toEqual([1, 4])
    expect(result.network.vertices[4]).toMatchObject({ x: 100, y: 0 })
    expect(result.network.segments.map(({ start, end }) => [start, end])).toEqual([
      [0, 1],
      [4, 2],
      [2, 3],
      [3, 0]
    ])
    expect(result.network.regions).toEqual([])
  })

  test('curves and other regions, with their fills, stay as they are', () => {
    const own = circle()
    const other = square()
    const network: VectorNetwork = {
      vertices: [...own.vertices, ...other.vertices],
      segments: [
        ...own.segments,
        ...other.segments.map((s) => ({ ...s, start: s.start + 4, end: s.end + 4 }))
      ],
      regions: [
        ...own.regions,
        { windingRule: 'NONZERO', loops: [[4, 5, 6, 7]], fills: [RED], fillStyleId: 'S:1' }
      ]
    }
    const result = expectDefined(cutAtVertex(network, 0), 'cut')
    expect(result.network.segments[0].tangentStart).toEqual(own.segments[0].tangentStart)
    expect(result.network.regions).toEqual([network.regions[1]])
  })

  test('the end of an open path has nothing to cut', () => {
    const open: VectorNetwork = { ...square(), segments: [line(0, 1), line(1, 2)], regions: [] }
    expect(cutAtVertex(open, 0)).toBeNull()
    expect(cutAtVertex(open, 1)?.points).toHaveLength(2)
  })

  test('a click along a segment splits it into two ends', () => {
    const result = expectDefined(cutSegmentAt(square(), 0, 0.25), 'cut')
    expect(result.network.vertices).toHaveLength(6)
    expect(result.points.map((i) => result.network.vertices[i].x)).toEqual([25, 25])
    expect(result.network.regions).toEqual([])
  })
})

describe('cutting across', () => {
  test('a filled square comes apart into two closed pieces', () => {
    const result = cut(square(), [30, -10], [30, 110])
    expect(areas(result.network).sort((a, b) => a - b)).toEqual([3000, 7000])
    expect(result.network.vertices).toHaveLength(8)
    expect(result.network.segments).toHaveLength(8)
    expect(result.points).toHaveLength(4)
  })

  test('each piece keeps the region fill and its style', () => {
    const network = square()
    network.regions[0] = { ...network.regions[0], fills: [RED], fillStyleId: 'S:1' }
    const result = cut(network, [-10, 50], [110, 50])
    expect(result.network.regions.map(({ fills, fillStyleId }) => [fills, fillStyleId])).toEqual([
      [[RED], 'S:1'],
      [[RED], 'S:1']
    ])
  })

  test('a line through two corners uses the points already there', () => {
    const result = cut(square(), [-10, -10], [110, 110])
    expect(areas(result.network)).toEqual([5000, 5000])
    expect(result.network.vertices).toHaveLength(6)
  })

  test('a drag that does not leave the area cuts nothing', () => {
    expect(cutAcross(square(), { x: 50, y: -10 }, { x: 50, y: 50 })).toBeNull()
    expect(cutAcross(square(), { x: 50, y: 20 }, { x: 50, y: 80 })).toBeNull()
    expect(cutAcross(square(), { x: 150, y: -10 }, { x: 150, y: 110 })).toBeNull()
  })

  test('a line along an edge or only touching a corner cuts nothing', () => {
    expect(cutAcross(square(), { x: -10, y: 0 }, { x: 110, y: 0 })).toBeNull()
    expect(cutAcross(square(), { x: 110, y: 100 }, { x: -10, y: 100 })).toBeNull()
    expect(cutAcross(square(), { x: 100, y: 110 }, { x: 100, y: -10 })).toBeNull()
    expect(cutAcross(square(), { x: 50, y: -50 }, { x: 150, y: 50 })).toBeNull()
  })

  test.each(['NONZERO', 'EVENODD'] as const)('a cut through a hole splits both, %s', (rule) => {
    const result = cut(frame(rule), [50, -10], [50, 110])
    expect(areas(result.network)).toEqual([4800, 4800])
    expect(result.network.regions.map(({ loops }) => loops.length)).toEqual([1, 1])
  })

  test('a cut beside a hole leaves it in its piece', () => {
    const result = cut(frame('NONZERO'), [20, -10], [20, 110])
    expect(areas(result.network).sort((a, b) => a - b)).toEqual([2000, 7600])
  })

  test('a cut into the hole opens the ring in one place', () => {
    const result = cut(frame('NONZERO'), [50, -10], [50, 50])
    expect(areas(result.network)).toEqual([9600])
    expect(result.network.regions[0].loops).toHaveLength(1)
  })

  test('curves keep their shape', () => {
    const result = cut(circle(), [20, -10], [20, 110])
    const whole = areas(circle())[0]
    const [a, b] = areas(result.network)
    expect(Math.abs(a + b - whole)).toBeLessThanOrEqual(1)
    // The circular segment beyond a chord 30 from the centre.
    expect(Math.min(a, b)).toBeCloseTo(2500 * Math.acos(0.6) - 30 * 40, -1)
  })

  test('a W shape comes apart into every piece the line leaves', () => {
    const comb = polygon([
      [0, 0],
      [100, 0],
      [100, 100],
      [80, 100],
      [80, 20],
      [60, 20],
      [60, 100],
      [0, 100]
    ])
    const result = cut(comb, [-10, 50], [110, 50])
    expect(areas(result.network).sort((a, b) => a - b)).toEqual([1000, 3000, 4400])
  })

  test('regions sharing an edge both come apart along the line', () => {
    const network: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 50, y: 100 },
        { x: 0, y: 100 }
      ],
      segments: [
        line(0, 1),
        line(1, 2),
        line(2, 3),
        line(3, 4),
        line(4, 5),
        line(5, 0),
        line(1, 4)
      ],
      regions: [
        { windingRule: 'NONZERO', loops: [[0, 6, 4, 5]] },
        { windingRule: 'NONZERO', loops: [[1, 2, 3, 6]] }
      ]
    }
    expect(areas(cut(network, [-10, 30], [110, 30]).network).sort((a, b) => a - b)).toEqual([
      1500, 1500, 3500, 3500
    ])
    // Cutting one of them leaves the other whole and still closed.
    const one = cut(network, [-10, 30], [70, 30])
    expect(areas(one.network).sort((a, b) => a - b)).toEqual([1500, 3500, 5000])
  })

  test('an open path is cut where the drag crosses it, and nowhere else', () => {
    const zigzag: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 100 },
        { x: 100, y: 0 }
      ],
      segments: [line(0, 1), line(1, 2)],
      regions: []
    }
    const both = cut(zigzag, [0, 50], [100, 50])
    expect(both.network.segments).toHaveLength(4)
    expect(both.network.vertices).toHaveLength(7)
    const one = cut(zigzag, [0, 50], [50, 50])
    expect(one.network.segments).toHaveLength(3)
    expect(cutAcross(zigzag, { x: 0, y: 100 }, { x: 100, y: 100 })).toBeNull()
    const corner = cut(zigzag, [50, 0], [50, 200])
    expect(corner.network.vertices).toHaveLength(4)
    expect(corner.network.segments).toHaveLength(2)
  })
})
