import { describe, expect, test } from 'bun:test'

import { featherMask, smoothMask } from '#pixels/mask/feather'
import { borderMask, growMask } from '#pixels/mask/grow'
import { Mask } from '#pixels/mask/mask'
import { outlineOf, type Outline } from '#pixels/mask/outline'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'

import { differences, numbers } from '../helpers'

const W = 900
const H = 700

const area = (mask: Mask) => mask.dense().reduce((sum, v) => sum + v, 0) / 255
const square = rectangleMask(W, H, { x0: 200, y0: 200, x1: 400, y1: 400 })

function specks(width: number, height: number, percent: number, seed = 5): Mask {
  const next = numbers(seed)
  const px = Uint8Array.from({ length: width * height }, () => (next() % 100 < percent ? 255 : 0))
  return Mask.fromDense(px, width, height)
}

describe('grow, shrink and border', () => {
  test('areas of a grown and a shrunk square', () => {
    const round = 200 * 200 + 4 * 200 * 10 + Math.PI * 100
    expect(Math.abs(area(growMask(square, 10)) - round)).toBeLessThan(45)
    expect(area(growMask(square, -10))).toBe(180 * 180)
    expect(growMask(square, -101).empty).toBe(true)
    expect(growMask(square, 0)).toBe(square)
  })

  test('distances are exact: the same as measuring to every selected pixel', () => {
    const w = 90
    const h = 70
    const mask = specks(w, h, 1)
    const dots: [number, number][] = []
    for (let i = 0; i < w * h; i++)
      if (mask.at(i % w, Math.floor(i / w))) dots.push([i % w, Math.floor(i / w)])
    expect(dots.length).toBeGreaterThan(20)
    for (const by of [0.5, 1, 3.3, 12]) {
      const slow = Uint8Array.from({ length: w * h }, (_, i) => {
        let near = Infinity
        for (const [x, y] of dots)
          near = Math.min(near, Math.hypot((i % w) - x, Math.floor(i / w) - y))
        return Math.round(255 * Math.min(1, Math.max(0, by + 1 - near)))
      })
      expect(differences(growMask(mask, by).dense(), slow)).toBe(0)
    }
  })

  test('the border of the picture is no edge', () => {
    const left = rectangleMask(W, H, { x0: 0, y0: 0, x1: 300, y1: H })
    expect(area(growMask(left, -20))).toBe(280 * H)
    expect(growMask(Mask.all(W, H), -20).equals(Mask.all(W, H))).toBe(true)
    expect(area(borderMask(left, 10))).toBe(10 * H)
  })

  test('a border lies half inside and half outside', () => {
    const line = borderMask(square, 10)
    expect([line.at(194, 300), line.at(195, 300), line.at(204, 300), line.at(205, 300)]).toEqual([
      0, 255, 255, 0
    ])
    expect(line.at(300, 300)).toBe(0)
    expect(borderMask(square, 0).empty).toBe(true)
  })
})

describe('feather and smooth', () => {
  test('a feathered edge follows the bell curve', () => {
    const soft = featherMask(square, 12)
    expect(Math.abs(area(soft) - 40000)).toBeLessThan(200)
    expect(soft.at(300, 300)).toBe(255)
    // How much of a bell curve lies before a place, by adding it up.
    const share = (far: number) => {
      let sum = 0
      for (let t = -8 * 12; t < far; t += 0.05) sum += Math.exp(-(t * t) / 288) * 0.05
      return (255 * sum) / (12 * Math.sqrt(2 * Math.PI))
    }
    for (let x = 160; x < 240; x++) {
      expect(Math.abs(soft.at(x, 300) - share(x + 0.5 - 200))).toBeLessThan(4)
    }
    expect(featherMask(square, 0)).toBe(square)
  })

  test('across and down are treated alike, small and large, and nothing is cut off', () => {
    for (const radius of [0.5, 1, 3, 40]) {
      const soft = featherMask(
        rectangleMask(600, 600, { x0: 250, y0: 250, x1: 350, y1: 350 }),
        radius
      )
      let off = 0
      for (let y = 0; y < 600; y++) {
        for (let x = 0; x < y; x++) off = Math.max(off, Math.abs(soft.at(x, y) - soft.at(y, x)))
      }
      expect(off).toBeLessThanOrEqual(1)
      expect(Math.abs(area(soft) - 10000)).toBeLessThan(150)
    }
  })

  test('a selection that reaches the border of the picture stays full there', () => {
    expect(featherMask(Mask.all(300, 300), 20).equals(Mask.all(300, 300))).toBe(true)
    const left = featherMask(rectangleMask(W, H, { x0: 0, y0: 0, x1: 300, y1: H }), 20)
    expect(left.at(0, 0)).toBe(255)
    expect(left.at(0, H - 1)).toBe(255)
  })

  test('smoothing drops specks, closes pinholes, rounds corners and keeps edges sharp', () => {
    const rough = square.combine(specks(W, H, 1), 'add').combine(specks(W, H, 1, 9), 'subtract')
    const clean = smoothMask(rough, 6)
    expect(clean.at(600, 500)).toBe(0)
    expect(clean.at(300, 300)).toBe(255)
    expect(Math.abs(area(clean) - 40000)).toBeLessThan(400)
    const plain = smoothMask(square, 6)
    expect(plain.at(200, 200)).toBe(0)
    expect(plain.at(198, 300)).toBe(0)
    expect(plain.at(201, 300)).toBe(255)
  })
})

/** Fills an outline again, to compare it with where it came from. */
function fillOutline({ points, starts }: Outline, width: number, height: number): Uint8Array {
  const turns = new Int8Array((width + 1) * height)
  for (let line = 0; line + 1 < starts.length; line++) {
    for (let i = starts[line]; i < starts[line + 1]; i++) {
      const j = i + 1 === starts[line + 1] ? starts[line] : i + 1
      const x = points[i * 2]
      const [y0, y1] = [points[i * 2 + 1], points[j * 2 + 1]]
      if (points[j * 2] !== x && y0 !== y1) throw new Error('A slanted side')
      for (let y = Math.min(y0, y1); y < Math.max(y0, y1); y++)
        turns[y * (width + 1) + x] += y1 > y0 ? -1 : 1
    }
  }
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    let inside = 0
    for (let x = 0; x < width; x++) {
      inside += turns[y * (width + 1) + x]
      out[y * width + x] = inside === 1 ? 255 : 0
    }
  }
  return out
}

describe('outline', () => {
  test('a square has four corners, clockwise, and a hole runs the other way', () => {
    expect(outlineOf(square)).toEqual({
      points: Int32Array.of(200, 200, 400, 200, 400, 400, 200, 400),
      starts: Int32Array.of(0, 4)
    })
    const hole = rectangleMask(W, H, { x0: 250, y0: 250, x1: 300, y1: 300 })
    const ring = outlineOf(square.combine(hole, 'subtract'))
    expect(ring.starts).toEqual(Int32Array.of(0, 4, 8))
    expect(differences(fillOutline(ring, W, H), square.combine(hole, 'subtract').dense())).toBe(0)
    expect(outlineOf(new Mask(W, H)).starts).toEqual(Int32Array.of(0))
  })

  test('filling the outline gives the selection back, however ragged', () => {
    for (const percent of [5, 50, 90]) {
      const mask = specks(200, 150, percent)
      expect(differences(fillOutline(outlineOf(mask), 200, 150), mask.dense())).toBe(0)
    }
    const soft = ellipseMask(W, H, { x0: 0, y0: 0, x1: W, y1: H })
    const hard = soft.dense().map((v) => (v >= 128 ? 255 : 0))
    expect(differences(fillOutline(outlineOf(soft), W, H), hard)).toBe(0)
  })
})
