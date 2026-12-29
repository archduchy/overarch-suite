import { describe, expect, test } from 'bun:test'

import type { VectorNetwork } from '@open-pencil/scene-graph'

import { contours, outlineCommands, polyline, widthPoint, winding } from './helpers'

/** Half of a stroke 40 wide: how far its end reaches to each side of the path. */
const HALF = 20

const direction = (degrees: number) => {
  const turn = (degrees * Math.PI) / 180
  return { x: Math.cos(turn), y: Math.sin(turn) }
}

/** A triangle whose sides from the origin, 200 long, go right and `degrees` down from there. */
function triangle(degrees: number, reversed: boolean): VectorNetwork {
  const { x, y } = direction(degrees)
  const ends: [number, number][] = [
    [200, 0],
    [200 * x, 200 * y]
  ]
  return polyline([[0, 0], ...(reversed ? ends.toReversed() : ends)], true)
}

/** A wedge along a triangle, widest where the path starts, or `flipped`, where it ends. */
const wedge = (flipped: boolean) => [
  widthPoint(0, flipped ? 0 : 1, 0),
  widthPoint(1, flipped ? 1 : 0, 2)
]

const cases = [false, true].flatMap((reversed) =>
  [false, true].flatMap((flipped) =>
    (['MITER', 'BEVEL', 'ROUND'] as const).flatMap((join) =>
      [false, true].map((bothSides) => ({ reversed, flipped, join, bothSides }))
    )
  )
)

/**
 * Whether the inner half of the wide end is inked at `part` of its reach, just off its face, where
 * a wedge along a triangle starts beside its own end.
 */
function innerEnd(degrees: number, part: number, options: (typeof cases)[number]): boolean {
  const { reversed, flipped, join, bothSides } = options
  // Aligned inside or outside, a stroke is drawn twice as wide and cut off along the path.
  const reach = bothSides ? 2 * HALF : HALF
  const outline = contours(
    outlineCommands(
      triangle(degrees, reversed),
      wedge(flipped),
      { weight: 2 * HALF, join },
      { bothSides }
    )
  )
  // The wide side is the one to the right, or the other, which mirrors into it.
  const wideRight = reversed === flipped
  const [along, inward] = wideRight
    ? [direction(0), direction(90)]
    : [direction(degrees), direction(degrees - 90)]
  const at = { x: along.x + inward.x * reach * part, y: along.y + inward.y * reach * part }
  return winding(outline, at) !== 0
}

describe('the inner side of a corner', () => {
  test.each([20, 45, 60, 75])(
    'keeps a wide end from sticking out past a narrow side at %d°',
    (degrees) => {
      for (const options of cases) {
        const inked = [0.5, 0.7, 0.95].map((part) => innerEnd(degrees, part, options))
        expect({ ...options, inked }).toEqual({ ...options, inked: [false, false, false] })
      }
    }
  )

  test.each([90, 125])('keeps the whole end where it stays inside the path, at %d°', (degrees) => {
    for (const options of cases) {
      const inked = [0.2, 0.5, 0.95].map((part) => innerEnd(degrees, part, options))
      expect({ ...options, inked }).toEqual({ ...options, inked: [true, true, true] })
    }
  })

  test('follows a curved side beside it', () => {
    const curved = triangle(45, false)
    curved.segments[2].tangentEnd = { x: 0, y: 60 }
    curved.segments[2].tangentStart = { x: -60, y: 0 }
    const outline = contours(outlineCommands(curved, wedge(false), { weight: 40 }))
    // The closing side leaves the corner straight down and bulges out to the left of the chord.
    expect(winding(outline, { x: 3, y: 10 })).not.toBe(0)
    expect(winding(outline, { x: 12, y: 15 })).not.toBe(0)
    expect(winding(outline, { x: -1.5, y: 10 })).toBe(0)
  })

  test('is cut where a path narrow at a corner widens at once', () => {
    const { x, y } = direction(40)
    const path = polyline([
      [200 * x, 200 * y],
      [0, 0],
      [200, 0]
    ])
    const points = [widthPoint(0, 0.1, 0), widthPoint(1, 0.1, 0), widthPoint(0.01, 4, 1)]
    const outline = contours(outlineCommands(path, points))
    expect(winding(outline, { x: 4, y: 16 })).toBe(0)
    expect(winding(outline, { x: 12, y: 19 })).toBe(0)
    expect(winding(outline, { x: 30, y: 16 })).not.toBe(0)
    expect(winding(outline, { x: 4, y: -16 })).not.toBe(0)
  })

  test.each([20, 45, 90, 125])('leaves an even stroke whole at %d°', (degrees) => {
    const network = triangle(degrees, false)
    const outline = contours(outlineCommands(network, [widthPoint(0.5, 1)], { weight: 40 }))
    const { x, y } = direction(degrees)
    for (let along = 1; along < 200; along += 7) {
      for (const off of [-19.5, -10, 0.5, 10, 19.5]) {
        expect(winding(outline, { x: along, y: off })).not.toBe(0)
        expect(winding(outline, { x: along * x - off * y, y: along * y + off * x })).not.toBe(0)
      }
    }
  })
})
