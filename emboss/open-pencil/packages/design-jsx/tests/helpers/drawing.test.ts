import { describe, expect, test } from 'bun:test'

import { facet, linearGradient, mesh } from '@open-pencil/design-jsx'
import { parseColor } from '@open-pencil/scene-graph/color'

const [WHITE, SKY, NAVY] = ['#ffffff', '#88bbff', '#112244']

describe('facet', () => {
  test('fills the triangles between points in the middle colour of their corners', () => {
    const [only, ...others] = facet(
      [
        [0, 0],
        [80, 0],
        [40, 70]
      ],
      [WHITE, WHITE, WHITE]
    )
    expect(others).toEqual([])
    expect(only.fill).toEqual(parseColor(WHITE))
    const corners = [
      [0, 0],
      [80, 0],
      [80, 60],
      [0, 60],
      [40, 30]
    ] as [number, number][]
    expect(facet(corners, [WHITE, SKY, NAVY, SKY, WHITE])).toHaveLength(4)
  })

  test('faces of its own take a colour each, and a covered edge reaches under the next piece', () => {
    const points = [
      [0, 0],
      [40, 0],
      [80, 0],
      [80, 40],
      [40, 40],
      [0, 40]
    ] as [number, number][]
    const faces = [
      [0, 1, 4, 5],
      [1, 2, 3, 4]
    ]
    const [left, right] = facet(points, [SKY, NAVY], { faces })
    expect(left.fill).toEqual(parseColor(SKY))
    expect(left.data).toBe('M0 0L40 0L60 20L40 40L0 40Z')
    expect(right.data).toBe('M40 0L80 0L80 40L40 40Z')
    const seenThrough = facet(points, ['#88bbff80', NAVY], { faces })
    expect(seenThrough[0].data).toBe('M0 0L40 0L40 40L0 40Z')
  })

  test('says what is wrong with its input', () => {
    expect(() =>
      facet(
        [
          [0, 0],
          [9, 0],
          [9, 9]
        ],
        [SKY]
      )
    ).toThrow('a colour for each point')
    const faces = [[0, 1, 7]]
    expect(() =>
      facet(
        [
          [0, 0],
          [9, 0],
          [9, 9]
        ],
        [SKY],
        { faces }
      )
    ).toThrow('by their index')
  })
})

describe('steps', () => {
  const stops: [string, number][] = [
    ['#000000', 0],
    ['#ffffff', 1]
  ]

  test('divide a gradient into flat bands', () => {
    const { gradientStops } = linearGradient(stops, { steps: 3 })
    expect(gradientStops?.map(({ color, position }) => [color.r, position])).toEqual([
      [0, 0],
      [0, 1 / 3],
      [0.5, 1 / 3],
      [0.5, 2 / 3],
      [1, 2 / 3],
      [1, 1]
    ])
  })

  test('one per stop holds each colour until the next', () => {
    const given: [string, number][] = [...stops.slice(0, 1), ['#ffffff', 0.3]]
    const { gradientStops } = linearGradient(given, { steps: true })
    expect(gradientStops?.map(({ position }) => position)).toEqual([0, 0.3, 0.3, 1])
  })

  test('refuse a number that is none', () => {
    expect(() => linearGradient(stops, { steps: 0 })).toThrow('expects steps')
  })
})

test('a straight mesh points its handles at the neighbours', () => {
  const colors = [WHITE, SKY, NAVY, SKY]
  const points = [
    [0, 0],
    [1, 0],
    [0, 1],
    [0.7, 0.4]
  ] as [number, number][]
  const { mesh: drawn } = mesh({ columns: 2, rows: 2, colors, points, straight: true })
  const [topLeft, topRight] = drawn.points
  expect(topLeft.right).toEqual({ x: 1 / 3, y: 0 })
  expect(topRight.left).toEqual({ x: -1 / 3, y: 0 })
  expect(topRight.bottom?.x).toBeCloseTo(-0.1)
  expect(topRight.bottom?.y).toBeCloseTo(0.4 / 3)
})
