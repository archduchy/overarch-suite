import { describe, expect, test } from 'bun:test'

import { BucketQueue } from '#pixels/cutout/bucket-queue'
import { EdgeLasso, slantStairs, type LassoSettings } from '#pixels/cutout/edge-lasso'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask, polygonMask, rectangleMask } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'

import { numbers, plainGrid } from '../helpers'
import { disagreement, scene } from './scenes'

const W = 420
const H = 300
const box = rectangleMask(W, H, { x0: 200, y0: 100, x1: 300, y1: 180 })
const disc = ellipseMask(W, H, { x0: 110, y0: 50, x1: 330, y1: 250 })

/** Follows a disc by hand: up to five pixels beside its edge. */
function follow(grid: TileGrid, settings: Partial<LassoSettings> = {}): EdgeLasso {
  const next = numbers(4)
  const lasso = new EdgeLasso(grid, settings)
  for (let i = 0; i < 90; i++) {
    const turn = (i / 90) * 2 * Math.PI
    const off = (next() % 11) - 5
    const x = 220 + (110 + off) * Math.cos(turn)
    const y = 150 + (100 + off) * Math.sin(turn)
    if (i === 0) lasso.press(x, y)
    else lasso.move(x, y)
  }
  lasso.press(329, 143)
  return lasso
}

describe('edge lasso', () => {
  test('four rough clicks give a box exactly', () => {
    const lasso = new EdgeLasso(scene(box, [200, 40, 40], [40, 60, 90]), { soft: false })
    for (const [x, y] of [
      [203, 97],
      [297, 103],
      [304, 184],
      [198, 177]
    ]) {
      lasso.press(x, y)
    }
    expect(lasso.close().equals(box)).toBe(true)
  })

  test('a disc in a grainy picture, followed by hand', () => {
    const grid = scene(disc, [170, 90, 60], [70, 110, 80], 6, 40)
    const lasso = follow(grid)
    expect(lasso.points.length).toBeGreaterThan(4)
    expect(disagreement(lasso.close(), disc)).toBeLessThan(0.002)
  })

  test('the same moves give the same line', () => {
    const grid = scene(disc, [170, 90, 60], [70, 110, 80], 6, 40)
    expect(follow(grid).line()).toEqual(follow(grid).line())
  })

  test('without an edge the points stay where they were set, and can be taken back', () => {
    const lasso = new EdgeLasso(plainGrid(W, H, [9, 9, 9, 255]), { interval: 0 })
    lasso.move(5, 5)
    expect(lasso.line()).toEqual([])
    lasso.press(10, 10)
    lasso.press(60.4, 9.8)
    lasso.press(60, 70)
    expect(lasso.points).toEqual([
      { x: 10, y: 10 },
      { x: 60, y: 10 },
      { x: 60, y: 70 }
    ])
    lasso.back()
    expect(lasso.points.length).toBe(2)
    expect(lasso.line()).toHaveLength(1 + 50)
    lasso.press(60, 70)
    lasso.press(10, 70)
    const picked = lasso.close()
    expect(picked.at(35, 40)).toBe(255)
    expect(picked.at(100, 40)).toBe(0)
  })

  test('the line is one step after another and goes through every point', () => {
    const lasso = follow(scene(disc, [170, 90, 60], [70, 110, 80]), { interval: 40 })
    const line = lasso.line()
    for (let i = 1; i < line.length; i++) {
      expect(Math.abs(line[i].x - line[i - 1].x) + Math.abs(line[i].y - line[i - 1].y)).toBe(1)
    }
    for (const p of lasso.points) expect(line).toContainEqual(p)
  })

  test('nothing to close, a tiny picture, and a pointer far outside', () => {
    expect(new EdgeLasso(new TileGrid(9, 9)).close().empty).toBe(true)
    const lasso = new EdgeLasso(plainGrid(1, 1, [1, 2, 3, 255]), { soft: false })
    for (const [x, y] of [
      [-90, -90],
      [90, -90],
      [90, 90],
      [-90, 90]
    ]) {
      lasso.press(x, y)
    }
    expect(lasso.close().equals(Mask.all(1, 1))).toBe(true)
  })

  test('a jump too far to search gives a line all the same', () => {
    const lasso = new EdgeLasso(plainGrid(1500, 1200, [9, 9, 9, 255]), { interval: 0 })
    lasso.press(100, 100)
    lasso.press(1400, 1100)
    const line = lasso.line()
    expect([line[0], line[line.length - 1]]).toEqual([
      { x: 100, y: 100 },
      { x: 1400, y: 1100 }
    ])
    for (const { x, y } of line) {
      expect(Math.abs((x - 100) / 1.3 - (y - 100))).toBeLessThan(2)
    }
  })

  test('stairs become slanted lines', () => {
    const stairs = [0, 1, 2, 3, 4, 5].flatMap((i) => [
      { x: 10 + i, y: 10 + i },
      { x: 11 + i, y: 10 + i }
    ])
    const outline = slantStairs([...stairs, { x: 16, y: 16 }, { x: 10, y: 16 }])
    expect(outline[1]).toEqual({ x: 11, y: 10.5 })
    // The line runs from side middle to side middle and cuts an eighth off each step.
    const mask = polygonMask(30, 30, outline)
    expect([mask.at(12, 13), mask.at(13, 13), mask.at(14, 13), mask.at(15, 13)]).toEqual([
      255, 223, 32, 0
    ])
  })
})

test('the queue gives the cheapest first', () => {
  const next = numbers(9)
  const queue = new BucketQueue(50)
  const waiting: number[] = []
  let last = 0
  for (let i = 0; i < 6000; i++) {
    if (waiting.length < 3 || next() % 3 > 0) {
      const cost = last + (next() % 51)
      queue.push(cost, cost)
      waiting.push(cost)
      continue
    }
    waiting.sort((a, b) => a - b)
    last = waiting.shift() ?? 0
    expect(queue.pop()).toBe(last)
    expect(queue.cost).toBe(last)
  }
  while (waiting.length > 0) {
    waiting.sort((a, b) => a - b)
    expect(queue.pop()).toBe(waiting.shift() ?? 0)
  }
  expect(queue.pop()).toBe(-1)
})
