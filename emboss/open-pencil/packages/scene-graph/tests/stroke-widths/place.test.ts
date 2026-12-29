import { describe, expect, test } from 'bun:test'

import type { VectorNetwork } from '@open-pencil/scene-graph'
import {
  anchoringWidthPoints,
  movedWidthPoint,
  segmentsAlongPath
} from '@open-pencil/scene-graph/stroke-widths'

import { polyline, widthPoint } from './helpers'

/** Two paths: (0,0)-(100,0)-(200,0), its second segment drawn backward, and a lone line below. */
const TWO: VectorNetwork = {
  ...polyline([
    [0, 0],
    [100, 0],
    [200, 0]
  ]),
  vertices: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 200, y: 0 },
    { x: 0, y: 50 },
    { x: 200, y: 50 }
  ],
  segments: [
    [0, 1],
    [2, 1],
    [3, 4]
  ].map(([start, end]) => ({
    start,
    end,
    tangentStart: { x: 0, y: 0 },
    tangentEnd: { x: 0, y: 0 }
  }))
}

describe('places of width points', () => {
  test('a moved point keeps each side on its side, on its own path only', () => {
    const point = { segmentId: 0, position: 0.5, ascent: 1, descent: 0.25 }
    expect(movedWidthPoint(TWO, point, 0, 0.9)).toEqual({ ...point, position: 0.9 })
    // The second segment runs against the first, so its left is the first one's right.
    expect(movedWidthPoint(TWO, point, 1, 0.2)).toEqual({
      segmentId: 1,
      position: 0.2,
      ascent: 0.25,
      descent: 1
    })
    expect(movedWidthPoint(TWO, point, 2, 0.5)).toBeNull()
    expect([...segmentsAlongPath(TWO, 1)].sort()).toEqual([0, 1])
    expect(segmentsAlongPath(TWO, 9)).toEqual([])
  })

  test('the first point of a path holds the width of both its ends', () => {
    expect(anchoringWidthPoints(TWO, [], 0, 0.5)).toEqual([
      { segmentId: 0, position: 0, ascent: 0.5, descent: 0.5 },
      { segmentId: 1, position: 0, ascent: 0.5, descent: 0.5 }
    ])
    expect(anchoringWidthPoints(TWO, [], 0, 0)).toHaveLength(1)
    expect(anchoringWidthPoints(TWO, [widthPoint(0.5, 1, 1)], 0, 0.5)).toEqual([])
    expect(anchoringWidthPoints(TWO, [widthPoint(0.5, 1, 1)], 2, 0.5)).toHaveLength(2)
    expect(anchoringWidthPoints(TWO, [], 9, 0.5)).toEqual([])
  })

  test('the first point of a closed path holds the width half way round', () => {
    const square = polyline(
      [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100]
      ],
      true
    )
    expect(anchoringWidthPoints(square, [], 0, 0.5)).toEqual([
      { segmentId: 2, position: 0.5, ascent: 0.5, descent: 0.5 }
    ])
  })
})
