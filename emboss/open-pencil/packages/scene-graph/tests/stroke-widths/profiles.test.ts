import { describe, expect, test } from 'bun:test'

import {
  canVaryWidth,
  drawnWidthProfile,
  flippedWidthPoints,
  profileWidthPoints,
  refittedWidthPoints,
  strokeVaries,
  widthOnSegment,
  WIDTH_PROFILES
} from '@open-pencil/scene-graph/stroke-widths'

import { polyline, widthPoint } from './helpers'

const path = polyline([
  [0, 0],
  [30, 0],
  [30, 70]
])
const DIRECTED = WIDTH_PROFILES.filter((profile) =>
  ['WEDGE', 'TAPER', 'QUARTER_TAPER'].includes(profile)
)

describe('width profiles', () => {
  test('are recognised from the points they set', () => {
    for (const profile of WIDTH_PROFILES) {
      const points = profileWidthPoints(path, profile)
      expect(drawnWidthProfile(path, points)).toEqual({ profile, flipped: false })
    }
  })

  test('a flipped one is the same profile from end to start', () => {
    for (const profile of DIRECTED) {
      const flipped = flippedWidthPoints(path, profileWidthPoints(path, profile))
      expect(drawnWidthProfile(path, flipped)).toEqual({ profile, flipped: true })
      expect(drawnWidthProfile(path, profileWidthPoints(path, profile, true))).toEqual({
        profile,
        flipped: true
      })
    }
  })

  test('are measured along the whole path, not along each segment', () => {
    const eye = profileWidthPoints(path, 'EYE')
    expect(eye.map(({ segmentId }) => segmentId)).toEqual([0, 1, 1])
    expect(eye[1].position).toBeCloseTo(20 / 70, 6)
  })

  test('any other widths are custom', () => {
    expect(drawnWidthProfile(path, [widthPoint(0.5, 2)]).profile).toBe('CUSTOM')
    const uneven = profileWidthPoints(path, 'WEDGE').map((point) => ({ ...point, descent: 0 }))
    expect(drawnWidthProfile(path, uneven).profile).toBe('CUSTOM')
    expect(drawnWidthProfile(path, [widthPoint(0.5, 2, 9)]).profile).toBe('UNIFORM')
  })

  test('go on paths without a junction of three segments', () => {
    expect(canVaryWidth(path)).toBe(true)
    const branching = polyline([
      [0, 0],
      [30, 0],
      [30, 70],
      [60, 0]
    ])
    branching.segments[2].start = 1
    expect(canVaryWidth(branching)).toBe(false)
    expect(canVaryWidth({ segments: [] })).toBe(false)
  })
})

describe('the width at a place on a path', () => {
  test('is as the segment runs', () => {
    const points = [{ position: 0.5, ascent: 2, descent: 1, segmentId: 0 }]
    expect(widthOnSegment(path, points, 1, 0.2)).toEqual({ ascent: 2, descent: 1 })
    const against = structuredClone(path)
    against.segments[1] = { ...against.segments[1], start: 2, end: 1 }
    expect(widthOnSegment(against, points, 1, 0.2)).toEqual({ ascent: 1, descent: 2 })
    expect(widthOnSegment(path, points, 5, 0.2)).toBeNull()
  })
})

describe('a path drawn anew', () => {
  test('keeps its points as far along as they were', () => {
    const points = profileWidthPoints(path, 'EYE')
    const simpler = polyline([
      [0, 0],
      [10, 40],
      [20, 50],
      [30, 70]
    ])
    const kept = refittedWidthPoints(path, simpler, points)
    expect(drawnWidthProfile(simpler, kept).profile).toBe('EYE')
    expect(refittedWidthPoints(path, polyline([]), points)).toEqual([])
  })
})

describe('whether a stroke changes width', () => {
  const layer = {
    type: 'VECTOR' as const,
    vectorNetwork: path,
    variableWidthPoints: [widthPoint(0, 1)]
  }

  test('takes a vector, line, or plain shape with points and no dashes', () => {
    expect(strokeVaries(layer, {})).toBe(true)
    expect(strokeVaries({ ...layer, type: 'LINE', vectorNetwork: null }, {})).toBe(true)
    expect(strokeVaries({ ...layer, type: 'RECTANGLE' }, {})).toBe(true)
    expect(strokeVaries({ ...layer, type: 'RECTANGLE', cornerRadius: 4 }, {})).toBe(false)
    expect(strokeVaries({ ...layer, type: 'FRAME' }, {})).toBe(false)
    expect(strokeVaries({ ...layer, variableWidthPoints: [] }, {})).toBe(false)
    expect(strokeVaries(layer, { dashPattern: [4, 4] })).toBe(false)
  })
})
