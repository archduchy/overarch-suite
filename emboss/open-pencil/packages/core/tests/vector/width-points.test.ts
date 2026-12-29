import { describe, expect, test } from 'bun:test'

import { remapWidthPoints, splitSegmentAt } from '@open-pencil/core/vector'
import type { VariableWidthPoint } from '@open-pencil/scene-graph'
import { cloneVectorNetwork } from '@open-pencil/scene-graph/copy'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'

const PATH = parseSVGPath('M0 0 L100 0 L200 0 L300 0', 'NONZERO')
const at = (segmentId: number, position: number, side = 0.5): VariableWidthPoint => ({
  segmentId,
  position,
  ascent: side,
  descent: side
})

describe('width points on an edited path', () => {
  test('stay where they are while points only move', () => {
    const moved = cloneVectorNetwork(PATH)
    moved.vertices[1].y = 80
    const points = [at(0, 0.5), at(2, 1)]
    expect(remapWidthPoints(PATH, moved, points)).toEqual(points)
  })

  test('go along when a segment is split', () => {
    const { network: split } = splitSegmentAt(PATH, 1, 0.5)
    const points = remapWidthPoints(PATH, split, [at(0, 0.5, 1), at(1, 0.25, 2), at(2, 1, 3)])
    const places = points.map(({ segmentId, position, ascent }) => {
      const { start, end } = split.segments[segmentId]
      const from = split.vertices[start].x
      return [ascent, Math.round(from + (split.vertices[end].x - from) * position)]
    })
    expect(places).toEqual([
      [1, 50],
      [2, 125],
      [3, 300]
    ])
  })

  test('are dropped with their segment, naming no segment that is gone', () => {
    const shorter = parseSVGPath('M0 0 L100 0', 'NONZERO')
    const left = remapWidthPoints(PATH, shorter, [at(0, 0.5, 1), at(2, 0.5, 2)])
    expect(left.every(({ segmentId }) => segmentId === 0)).toBe(true)
    expect(left).toContainEqual(at(0, 0.5, 1))
    expect(left.some(({ position, ascent }) => position < 1 && ascent === 2)).toBe(false)
    expect(remapWidthPoints(PATH, { vertices: [], segments: [], regions: [] }, [at(0, 0)])).toEqual(
      []
    )
  })
})
