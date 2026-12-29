import { expect, test } from 'bun:test'

import { routeConnectorBySides } from '#scene-graph/connectors/route'
import type { ConnectorRouteEnd } from '#scene-graph/connectors/sides'
import type { Rect } from '#scene-graph/primitives'

const COUNT = 200

function endAt(x: number, y: number): ConnectorRouteEnd {
  const box = { x, y, width: 50, height: 50 }
  return { box, point: { x: 0, y: 0 }, magnet: 'AUTO', cap: 'NONE', outline: 0 }
}

/** Small layers on a diagonal, each with lines of its own on the grid. */
const diagonal = Array.from({ length: COUNT }, (_, i): Rect => {
  return { x: 200 + i * 60, y: 200 + i * 60, width: 20, height: 20 }
})
const far = 60 * COUNT + 400
/** One more along the top, which the usual route runs through. */
const middle: Rect = { x: far / 2, y: 0, width: 200, height: 40 }
const walls: Rect[] = [
  { x: far - 100, y: far - 100, width: 250, height: 20 },
  { x: far - 100, y: far + 130, width: 250, height: 20 },
  { x: far - 100, y: far - 100, width: 20, height: 250 },
  { x: far + 130, y: far - 100, width: 20, height: 250 }
]

function route(obstacles: Rect[]) {
  const from = performance.now()
  const controls = { points: [], curve: null }
  const ends = [endAt(0, 0), endAt(far, far)] as const
  const found = routeConnectorBySides('ELBOWED', ...ends, 2, controls, obstacles)
  return { ...found, took: performance.now() - from }
}

test('an elbow among many layers still goes around them', () => {
  expect(route([...diagonal, middle]).around).toBe(true)
})

test('an elbow to an end that is walled in gives up after a fixed amount of searching', () => {
  const usual = route([])
  const { around, pieces, took } = route([...diagonal, middle, ...walls])
  expect(around).toBe(false)
  expect(pieces).toEqual(usual.pieces)
  // Every place on the grid took more than ten seconds.
  expect(took).toBeLessThan(2000)
})
