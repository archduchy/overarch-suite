import { expect, test } from 'bun:test'

import { nodeChangeToProps } from '#fig/node-change/index'

test('width points from a file are read as they are drawn', () => {
  const point = { segmentId: 2, position: 0.5, ascent: 0.5, descent: 1 }
  const read = (...variableWidthPoints: object[]) =>
    nodeChangeToProps({ type: 'VECTOR', variableWidthPoints }, []).variableWidthPoints

  expect(read(point)).toEqual([point])
  expect(read({ ...point, position: 1.0000001, ascent: -0.1, descent: 1001 })).toEqual([
    { segmentId: 2, position: 1, ascent: 0, descent: 1000 }
  ])
  expect(read({ ...point, segmentId: -1 }, { ...point, ascent: Number.NaN })).toEqual([])
  expect(read(...Array.from({ length: 1002 }, () => point))).toHaveLength(1000)
})
