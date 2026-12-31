import { describe, expect, test } from 'bun:test'

import {
  addCorner,
  addLine,
  closeLine,
  cornerAt,
  insertCorner,
  linesProblem,
  moveCorner,
  nudgePicked,
  openLines,
  removePicked,
  simplified,
  startOver,
  stretchAt,
  takeBack
} from '@/app/editor/picture-mode/lines'
import type { OpenLines } from '@/app/editor/picture-mode/state'

const box = (from: number, to: number) => [
  { x: from, y: from },
  { x: to, y: from },
  { x: to, y: to },
  { x: from, y: to }
]

const both = (inner = box(20, 40), outer = box(10, 50)): OpenLines =>
  addLine(addLine(openLines(), inner), outer)

describe('the two lines of a cut-out', () => {
  test('corners set one by one close to a line, and the other line comes next', () => {
    let work = openLines()
    for (const corner of box(20, 40)) work = addCorner(work, corner)
    expect(work.open).toHaveLength(4)
    work = closeLine(work)
    expect(work.open).toEqual([])
    expect(work.lines.inner).toEqual([box(20, 40)])
    expect(work.side).toBe('outer')
  })

  test('too few corners make no line', () => {
    const work = closeLine(addCorner(addCorner(openLines(), { x: 1, y: 1 }), { x: 5, y: 1 }))
    expect(work.lines.inner).toEqual([])
    expect(work.past).toEqual([])
  })

  test('say what is missing before they can cut anything out', () => {
    expect(linesProblem(openLines().lines)).toBe('inner')
    expect(linesProblem(addLine(openLines(), box(20, 40)).lines)).toBe('outer')
    expect(linesProblem(both().lines)).toBeNull()
    expect(linesProblem(both(box(10, 50), box(20, 40)).lines)).toBe('order')
    expect(linesProblem(both(box(20, 60), box(10, 50)).lines)).toBe('order')
  })

  test('a whole drag of a corner is one change to take back', () => {
    const work = both()
    const corner = { side: 'inner', line: 0, corner: 0 } as const
    let moved = moveCorner(work, corner, { x: 22, y: 22 })
    moved = moveCorner(moved, corner, { x: 25, y: 26 }, { first: false })
    expect(moved.lines.inner[0][0]).toEqual({ x: 25, y: 26 })
    expect(takeBack(moved)?.lines).toEqual(work.lines)
  })

  test('the arrow keys move the picked corner', () => {
    const picked = { side: 'outer', line: 0, corner: 1 } as const
    const work = nudgePicked({ ...both(), picked }, 0, 10)
    expect(work.lines.outer[0][1]).toEqual({ x: 50, y: 20 })
    expect(work.picked).toEqual(picked)
  })

  test('the nearest corner is found, and a press on a line gives it a new one', () => {
    const work = both()
    expect(cornerAt(work, { x: 39, y: 21 }, 3)).toEqual({ side: 'inner', line: 0, corner: 1 })
    expect(cornerAt(work, { x: 30, y: 21 }, 3)).toBeNull()
    const stretch = stretchAt(work, { x: 30, y: 21 }, 3)
    expect(stretch).toEqual({ side: 'inner', line: 0, corner: 0 })
    if (!stretch) return
    const next = insertCorner(work, stretch, { x: 30, y: 15 })
    expect(next.lines.inner[0]).toHaveLength(5)
    expect(next.lines.inner[0][1]).toEqual({ x: 30, y: 15 })
    expect(next.picked).toEqual({ side: 'inner', line: 0, corner: 1 })
  })

  test('a line goes with the corner that leaves too few', () => {
    const picked = { side: 'inner', line: 0, corner: 0 } as const
    const less = removePicked({ ...both(), picked })
    expect(less.lines.inner[0]).toHaveLength(3)
    expect(removePicked({ ...less, picked }).lines.inner).toEqual([])
  })

  test('starting over can be taken back, and nothing comes before the first change', () => {
    const work = both()
    const over = startOver(work)
    expect(over.lines).toEqual({ inner: [], outer: [] })
    expect(takeBack(over)?.lines).toEqual(work.lines)
    expect(takeBack(openLines())).toBeNull()
  })

  test('a drawn line keeps its shape with fewer corners', () => {
    const drawn = Array.from({ length: 101 }, (_, i) => ({ x: i, y: i <= 50 ? 0 : i - 50 }))
    expect(simplified(drawn, 0.5)).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 50 }
    ])
  })
})
