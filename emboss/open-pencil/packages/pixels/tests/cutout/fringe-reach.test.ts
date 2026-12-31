import { expect, test } from 'bun:test'

import { removeFringe } from '#pixels/cutout/fringe'
import { applyEdit } from '#pixels/edit'

import { drawn } from './scenes'

const W = 400
const H = 200
/** The solid part ends here; long thin strands go on to the right. */
const BODY = 100

const isStrand = (y: number) => y >= 20 && y < 180 && y % 12 < 2

/** Red with strands like hair. All of the edge, and so every strand, has a green tint. */
const hair = drawn(W, H, (x, y) => {
  const body = x < BODY && y >= 10 && y < 190
  if (!body && !(x < 360 && isStrand(y))) return [0, 0, 0, 0]
  return x >= BODY - 2 ? [80, 200, 40, 255] : [200, 40, 40, 255]
})

/** How green the strands still are, column by column from the body on. */
function greenAlong(width: number, reach: number): number[] {
  const clean = hair.clone()
  applyEdit(clean, removeFringe(hair, { width, reach }), 'redo')
  return Array.from({ length: 360 - BODY }, (_, i) => {
    let sum = 0
    let count = 0
    for (let y = 40; y < 160; y++) {
      if (!isStrand(y)) continue
      sum += clean.colorAt(BODY + i, y)[1]
      count++
    }
    return sum / count
  })
}

test('along strands the correction fades out instead of ending at a straight line', () => {
  for (const [width, reach] of [
    [3, 40],
    [8, 40],
    [3, 100]
  ]) {
    const green = greenAlong(width, reach)
    // Near the body all of the tint goes, far away all of it stays.
    expect(green[5]).toBe(40)
    expect(green[reach - 4]).toBe(40)
    expect(green.at(-1)).toBe(200)
    for (let i = 1; i < green.length; i++) {
      expect(Math.abs(green[i] - green[i - 1])).toBeLessThan(20)
    }
  }
})
