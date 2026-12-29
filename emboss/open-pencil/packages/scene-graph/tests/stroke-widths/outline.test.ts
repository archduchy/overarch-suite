import { describe, expect, test } from 'bun:test'

import type { VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'

import {
  contours,
  outlineCommands,
  polyline,
  reachFrom,
  STILL,
  widthPoint,
  winding
} from './helpers'

const UP = { x: 0, y: -1 }
const DOWN = { x: 0, y: 1 }

/** How wide a line 100 long is above and below at `x`. */
function sidesAt(
  points: VariableWidthPoint[],
  x: number,
  network = polyline([
    [0, 0],
    [100, 0]
  ])
) {
  const outline = contours(outlineCommands(network, points))
  return [reachFrom(outline, { x, y: 0 }, UP), reachFrom(outline, { x, y: 0 }, DOWN)]
}

describe('the widths of a straight path', () => {
  test('without points are the stroke’s own', () => {
    for (const side of sidesAt([], 50)) expect(side).toBeCloseTo(5, 2)
  })

  test('go straight between two points', () => {
    const wedge = [widthPoint(0, 1), widthPoint(1, 0)]
    for (const [x, reach] of [
      [10, 4.5],
      [50, 2.5],
      [90, 0.5]
    ]) {
      for (const side of sidesAt(wedge, x)) expect(side).toBeCloseTo(reach, 2)
    }
  })

  test('level off at the widest point and never leave the widths around them', () => {
    const eye = [widthPoint(0, 0), widthPoint(0.5, 1), widthPoint(1, 0)]
    // A parabola to a level top: 1 - (1 - 2x)².
    for (const [x, reach] of [
      [12.5, 5 * 0.4375],
      [25, 3.75],
      [50, 5],
      [75, 3.75]
    ]) {
      expect(sidesAt(eye, x)[0]).toBeCloseTo(reach, 2)
    }
  })

  test('stay as they are before the first point and after the last', () => {
    const points = [widthPoint(0.25, 0.5), widthPoint(0.75, 2)]
    expect(sidesAt(points, 5)[0]).toBeCloseTo(2.5, 2)
    expect(sidesAt(points, 95)[0]).toBeCloseTo(10, 2)
  })

  test('put the ascent above a path drawn left to right, whichever way it is walked', () => {
    const points = [{ position: 0.5, ascent: 1, descent: 0.2, segmentId: 0 }]
    const [up, down] = sidesAt(points, 50)
    expect(up).toBeCloseTo(10, 2)
    expect(down).toBeCloseTo(2, 2)
    // The second segment runs against the path, so its left is below.
    const against = polyline([
      [0, 0],
      [50, 0],
      [100, 0]
    ])
    against.segments[1] = { start: 2, end: 1, tangentStart: STILL, tangentEnd: STILL }
    const [above, below] = sidesAt([{ ...points[0], segmentId: 1 }], 75, against)
    expect(above).toBeCloseTo(2, 2)
    expect(below).toBeCloseTo(10, 2)
  })
})

/** Half a circle of radius 50 from (0, 0) over (50, -50) to (100, 0). */
function halfCircle(): VectorNetwork {
  const handle = 50 * 0.5522847498
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: 50, y: -50 },
      { x: 100, y: 0 }
    ],
    segments: [
      { start: 0, end: 1, tangentStart: { x: 0, y: -handle }, tangentEnd: { x: -handle, y: 0 } },
      { start: 1, end: 2, tangentStart: { x: handle, y: 0 }, tangentEnd: { x: 0, y: -handle } }
    ],
    regions: []
  }
}

describe('the widths of a curve', () => {
  test('are measured along its length and across its direction', () => {
    const outline = contours(
      outlineCommands(halfCircle(), [widthPoint(0, 2, 0), widthPoint(1, 0, 1)])
    )
    for (const [angle, width] of [
      [45, 7.5],
      [90, 5],
      [150, 10 / 6]
    ]) {
      const turn = (angle * Math.PI) / 180
      const out = { x: -Math.cos(turn), y: -Math.sin(turn) }
      const at = { x: 50 + out.x * 50, y: out.y * 50 }
      expect(reachFrom(outline, at, out)).toBeCloseTo(width, 1)
      expect(reachFrom(outline, at, { x: -out.x, y: -out.y })).toBeCloseTo(width, 1)
    }
  })

  test('take few curves to draw', () => {
    const commands = outlineCommands(halfCircle(), [widthPoint(0, 1), widthPoint(1, 0.2, 1)])
    expect(commands.length).toBeLessThan(40)
  })
})

describe('a closed path', () => {
  const square = polyline(
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100]
    ],
    true
  )

  test('is a band around it, joined at every corner', () => {
    const outline = contours(outlineCommands(square, [widthPoint(0.5, 1, 0)]))
    expect(outline).toHaveLength(2)
    expect(winding(outline, { x: 50, y: 50 })).toBe(0)
    expect(winding(outline, { x: -4.9, y: -4.9 })).not.toBe(0)
    expect(winding(outline, { x: -5.1, y: -5.1 })).toBe(0)
  })

  test('has a clean corner where a wide start meets a narrow end', () => {
    const wedge = [widthPoint(0, 1), widthPoint(1, 0, 3)]
    const inked = (join: 'MITER' | 'ROUND' | 'BEVEL', x: number, y: number) =>
      winding(contours(outlineCommands(square, wedge, { join })), { x, y }) !== 0
    for (const join of ['MITER', 'ROUND', 'BEVEL'] as const) {
      expect(inked(join, 0.5, -4.5)).toBe(true)
      expect(inked(join, 0.5, -5.1)).toBe(false)
    }
    // Only a round join leaves the corner, growing from no width to all of it.
    expect(inked('MITER', -0.1, -2)).toBe(false)
    expect(inked('BEVEL', -0.1, -2)).toBe(false)
    expect(inked('ROUND', -1.5, -1.5)).toBe(true)
    expect(inked('ROUND', -2, -2)).toBe(false)
  })

  test('changes width smoothly past the place where it starts', () => {
    const outline = contours(
      outlineCommands(square, [widthPoint(0.5, 2, 0), widthPoint(0.5, 0.5, 2)])
    )
    // The left side runs back up to the start; both ends of it lie as far from the points.
    const atTop = reachFrom(outline, { x: 99, y: 0 }, UP)
    expect(reachFrom(outline, { x: 1, y: 0 }, UP)).toBeCloseTo(atTop, 2)
    expect(reachFrom(outline, { x: 50, y: 0 }, UP)).toBeCloseTo(10, 2)
    expect(reachFrom(outline, { x: 50, y: 100 }, DOWN)).toBeCloseTo(2.5, 2)
  })
})

describe('joins and caps', () => {
  const corner = polyline([
    [0, 0],
    [100, 0],
    [100, 100]
  ])
  const even = [widthPoint(0, 1), widthPoint(1, 1, 1)]
  const filled = (style: Parameters<typeof outlineCommands>[2], x: number, y: number) =>
    winding(contours(outlineCommands(corner, even, style)), { x, y }) !== 0

  test('a corner is mitered, rounded or cut as the stroke says', () => {
    expect(filled({ join: 'MITER' }, 104.8, -4.8)).toBe(true)
    expect(filled({ join: 'MITER', miterLimit: 1.2 }, 104.8, -4.8)).toBe(false)
    expect(filled({ join: 'BEVEL' }, 103, -3)).toBe(false)
    expect(filled({ join: 'BEVEL' }, 102.4, -2.4)).toBe(true)
    expect(filled({ join: 'ROUND' }, 103.4, -3.4)).toBe(true)
    expect(filled({ join: 'ROUND' }, 103.7, -3.7)).toBe(false)
  })

  test('a vertex’s own join and cap win over the stroke’s', () => {
    const own = structuredClone(corner)
    own.vertices[1].strokeJoin = 'BEVEL'
    own.vertices[0].strokeCap = 'SQUARE'
    const outline = contours(outlineCommands(own, even))
    expect(winding(outline, { x: 104, y: -4 })).toBe(0)
    expect(winding(outline, { x: -4, y: 0 })).not.toBe(0)
  })

  test('caps are as wide as the end they close, and an arrow draws no head', () => {
    const wide = [widthPoint(0, 2), widthPoint(1, 1, 1)]
    const at = (cap: 'NONE' | 'ROUND' | 'SQUARE' | 'ARROW_LINES') =>
      reachFrom(contours(outlineCommands(corner, wide, { cap })), { x: 1, y: 0 }, { x: -1, y: 0 }) -
      1
    expect(at('NONE')).toBeCloseTo(0, 2)
    expect(at('ARROW_LINES')).toBeCloseTo(0, 2)
    expect(at('ROUND')).toBeCloseTo(10, 1)
    expect(at('SQUARE')).toBeCloseTo(10, 1)
  })

  test('rounded corners bend the stroke with the path', () => {
    const outline = contours(outlineCommands(corner, even, { cornerRadii: () => 40 }))
    expect(winding(outline, { x: 100, y: 0 })).toBe(0)
    const middle = 100 - 40 + 40 * Math.SQRT1_2
    expect(winding(outline, { x: middle, y: 100 - middle })).not.toBe(0)
  })
})

describe('values no editor sets', () => {
  const points = [
    [0, 0],
    [100, 0],
    [100, 100]
  ] satisfies [number, number][]

  test.each([
    ['missing segments', [widthPoint(0.5, 1, 7), widthPoint(0.5, 1, -1), widthPoint(0.5, 1, 0.5)]],
    ['numbers that are none', [widthPoint(Number.NaN, 1), widthPoint(0.5, Infinity)]]
  ])('%s leave the stroke its own width', (_, odd) => {
    expect(outlineCommands(polyline(points), odd)).toEqual(outlineCommands(polyline(points), []))
  })

  test('huge, negative, repeated and many points still draw finite numbers, quickly', () => {
    const odd = [
      widthPoint(0.5, 1e12),
      widthPoint(0.5, -3),
      widthPoint(0.5, 4),
      widthPoint(-8, 1),
      ...Array.from({ length: 100_000 }, (_, index) => widthPoint((index * 0.37) % 1, index % 7, 1))
    ]
    const started = performance.now()
    const commands = outlineCommands(halfCircle(), odd)
    expect(performance.now() - started).toBeLessThan(2000)
    for (const contour of contours(commands)) {
      expect(contour.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true)
    }
  })

  test('a path with broken segments draws the whole ones', () => {
    const broken = polyline(points)
    broken.segments.push({ start: 1, end: 9, tangentStart: STILL, tangentEnd: STILL })
    broken.segments.push({ start: 2, end: 2, tangentStart: STILL, tangentEnd: STILL })
    const outline = contours(outlineCommands(broken, [widthPoint(0.5, 2, 1)]))
    expect(reachFrom(outline, { x: 100, y: 50 }, { x: -1, y: 0 })).toBeCloseTo(10, 2)
  })

  test('a cusp and a handle without length draw finite numbers', () => {
    const cusp: VectorNetwork = {
      vertices: [STILL, { x: 100, y: 0 }],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 100, y: 100 }, tangentEnd: { x: -100, y: 100 } },
        { start: 0, end: 1, tangentStart: STILL, tangentEnd: { x: 0, y: -80 } }
      ],
      regions: []
    }
    for (const contour of contours(outlineCommands(cusp, [widthPoint(0.5, 3)]))) {
      expect(contour.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true)
    }
  })
})
