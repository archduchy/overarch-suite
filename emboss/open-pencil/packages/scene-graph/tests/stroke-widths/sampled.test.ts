import { describe, expect, test } from 'bun:test'

import type { VariableWidthPoint } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import {
  MAX_WIDTH_POINTS,
  profileWidthPoints,
  sampledWidthPoints,
  widthOnSegment
} from '@open-pencil/scene-graph/stroke-widths'

const path = (data: string) => parseSVGPath(data, 'NONZERO')
const line = path('M0 0 L100 0')
const across = (points: VariableWidthPoint[], network: ReturnType<typeof path>, at: number[]) =>
  at.map((position) => {
    const sides = widthOnSegment(network, points, 0, position)
    return sides && [Number(sides.ascent.toFixed(2)), Number(sides.descent.toFixed(2))]
  })
const lopsided = [
  { segmentId: 0, position: 0, ascent: 2, descent: 0 },
  { segmentId: 0, position: 1, ascent: 0, descent: 1 }
]

describe('widths measured from another path', () => {
  test('are those of the nearest place, with few points', () => {
    const next = path('M0 10 L100 10')
    const points = sampledWidthPoints(line, next, lopsided)
    expect(points.length).toBeLessThanOrEqual(4)
    expect(across(points, next, [0, 0.5, 1])).toEqual([
      [2, 0],
      [1, 0.5],
      [0, 1]
    ])
  })

  test('stay on their side of a path that runs the other way', () => {
    const next = path('M100 0 L0 0')
    expect(across(sampledWidthPoints(line, next, lopsided), next, [0, 1])).toEqual([
      [1, 0],
      [0, 2]
    ])
  })

  test('leave out what lies out of reach, and paths with nothing near', () => {
    const next = path('M0 0 L100 0 M0 500 L100 500')
    const points = sampledWidthPoints(line, next, lopsided, 1)
    expect(new Set(points.map(({ segmentId }) => segmentId))).toEqual(new Set([0]))
    expect(sampledWidthPoints(line, path('M0 500 L9 500'), lopsided, 1)).toEqual([])
    expect(sampledWidthPoints(line, next, [])).toEqual([])
  })

  test('keep the step where a closed path meets its start', () => {
    const square = path('M0 0 L100 0 L100 100 L0 100 Z')
    const wedge = profileWidthPoints(square, 'WEDGE')
    const next = path('M-5 -5 L105 -5 L105 105 L-5 105 Z')
    const points = sampledWidthPoints(square, next, wedge)
    expect(widthOnSegment(next, points, 0, 0)?.ascent).toBeCloseTo(0.5, 1)
    expect(widthOnSegment(next, points, 3, 1)?.ascent).toBeCloseTo(0, 1)
  })

  test('never make more points than a layer may have', () => {
    const steps = Array.from({ length: 1500 }, (_, index) => `L${index} ${(index % 2) * 40}`)
    const zigzag = path(`M0 0 ${steps.join(' ')}`)
    const points = Array.from({ length: 1000 }, (_, index) => ({
      segmentId: index,
      position: 0.5,
      ascent: index % 3,
      descent: 1
    }))
    const sampled = sampledWidthPoints(zigzag, zigzag, points)
    expect(sampled.length).toBeGreaterThan(0)
    expect(sampled.length).toBeLessThanOrEqual(MAX_WIDTH_POINTS)
  })
})
