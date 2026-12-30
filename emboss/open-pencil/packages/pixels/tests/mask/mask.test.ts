import { describe, expect, test } from 'bun:test'

import { FULL_MASK_TILE, Mask } from '#pixels/mask/mask'
import { ellipseMask, polygonMask, rectangleMask } from '#pixels/mask/shapes'
import { shrinkMask } from '#pixels/mask/shrink'
import { colorRangeMask, wandMask } from '#pixels/mask/wand'
import { TileGrid } from '#pixels/tiles'

import { differences, numbers, plainGrid } from '../helpers'

const W = 900
const H = 700

const area = (mask: Mask) => mask.dense().reduce((sum, v) => sum + v, 0) / 255

describe('shapes', () => {
  test('rectangle, invert, bounds and shared full tiles', () => {
    const box = { x0: 100, y0: 50, x1: 800, y1: 650 }
    const r = rectangleMask(W, H, box)
    expect(area(r)).toBe(700 * 600)
    expect(r.bounds()).toEqual(box)
    expect(area(r.invert())).toBe(W * H - 420000)
    expect([...r.tiles.values()].filter((tile) => tile === FULL_MASK_TILE).length).toBeGreaterThan(
      0
    )
    expect(r.combine(r, 'subtract').empty).toBe(true)
    expect(area(r.combine(r.invert(), 'add'))).toBe(W * H)
    expect(new Mask(W, H).bounds()).toBeNull()
  })

  test('add, subtract and overlap agree with the plain formulas', () => {
    const a = ellipseMask(W, H, { x0: 50, y0: 60, x1: 600, y1: 500 })
    const b = ellipseMask(W, H, { x0: 300, y0: 200, x1: 890, y1: 690 })
    const da = a.dense()
    const db = b.dense()
    const add = a.combine(b, 'add').dense()
    const cut = a.combine(b, 'subtract').dense()
    const both = a.combine(b, 'intersect').dense()
    let wrong = 0
    for (let i = 0; i < da.length; i++) {
      if (db[i] === 0 && (add[i] !== da[i] || cut[i] !== da[i] || both[i] !== 0)) wrong++
      if (db[i] === 255 && (add[i] !== 255 || cut[i] !== 0 || both[i] !== da[i])) wrong++
      if (add[i] < Math.max(da[i], db[i]) || both[i] > Math.min(da[i], db[i])) wrong++
    }
    expect(wrong).toBe(0)
    expect(a.combine(b, 'replace')).toBe(b)
  })

  test('an ellipse has the right area and a soft edge', () => {
    const e = ellipseMask(W, H, { x0: 100, y0: 100, x1: 500, y1: 400 })
    expect(Math.abs(area(e) - Math.PI * 200 * 150)).toBeLessThan(60)
    expect(e.at(300, 250)).toBe(255)
    expect(e.dense().some((v) => v > 0 && v < 255)).toBe(true)
  })

  test('a lasso crosses itself even-odd, and can have a hard edge', () => {
    const square = [
      { x: 10, y: 10 },
      { x: 110, y: 10 },
      { x: 110, y: 110 },
      { x: 10, y: 110 }
    ]
    expect(area(polygonMask(W, H, square))).toBe(10000)
    expect(area(polygonMask(W, H, [...square, ...square]))).toBe(0)
    const corner = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 100 }
    ]
    const hard = polygonMask(W, H, corner, false).dense()
    expect(hard.every((v) => v === 0 || v === 255)).toBe(true)
    expect(Math.abs(area(polygonMask(W, H, corner)) - 5000)).toBeLessThan(20)
  })

  test('halved for a level: every pixel is the mean of its four', () => {
    const e = ellipseMask(801, 603, { x0: 30, y0: 20, x1: 790, y1: 600 })
    const small = shrinkMask(e, 1)
    expect([small.width, small.height]).toEqual([400, 301])
    let wrong = 0
    for (let y = 0; y < 301; y++) {
      for (let x = 0; x < 400; x++) {
        const four =
          e.at(2 * x, 2 * y) +
          e.at(2 * x + 1, 2 * y) +
          e.at(2 * x, 2 * y + 1) +
          e.at(2 * x + 1, 2 * y + 1)
        if (small.at(x, y) !== (four + 2) >> 2) wrong++
      }
    }
    expect(wrong).toBe(0)
    expect(shrinkMask(e, 0)).toBe(e)
    expect(shrinkMask(e, 3).width).toBe(100)
  })
})

describe('selecting by colour', () => {
  /** White, a black bar from top to bottom, and a light grey corner. */
  function picture(): TileGrid {
    const px = new Uint8ClampedArray(W * H * 4).fill(255)
    const set = (x: number, y: number, v: number) =>
      px.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3)
    for (let y = 0; y < H; y++) for (let x = 300; x < 310; x++) set(x, y, 0)
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) set(x, y, 235)
    return TileGrid.fromRgba(px, W, H)
  }

  test('the wand: joined area, whole picture, tolerance', () => {
    const grid = picture()
    const hard = { soft: false }
    expect(area(wandMask(grid, 200, 200, { tolerance: 0, ...hard }))).toBe(300 * H - 10000)
    expect(area(wandMask(grid, 200, 200, { tolerance: 19, ...hard }))).toBe(300 * H - 10000)
    expect(area(wandMask(grid, 200, 200, { tolerance: 20, ...hard }))).toBe(300 * H)
    const all = { tolerance: 20, contiguous: false, ...hard }
    expect(area(wandMask(grid, 200, 200, all))).toBe(890 * H)
    expect(wandMask(new TileGrid(W, H), 5, 5, { tolerance: 0 }).at(899, 699)).toBe(255)
    expect(wandMask(grid, -1, 5, { tolerance: 0 }).empty).toBe(true)
    expect(wandMask(grid, 5, H, { tolerance: 0 }).empty).toBe(true)
  })

  test('the wand finds the same area as a slow search through a maze', () => {
    const side = 300
    const next = numbers(3)
    const px = new Uint8ClampedArray(side * side * 4).fill(255)
    for (let i = 0; i < side * side; i++) if (next() % 100 < 38) px.fill(0, i * 4, i * 4 + 3)
    px.fill(255, (150 * side + 150) * 4, (150 * side + 150) * 4 + 4)
    const slow = new Uint8Array(side * side)
    const list = [150 * side + 150]
    for (let i = list.pop(); i !== undefined; i = list.pop()) {
      if (slow[i] || px[i * 4] !== 255) continue
      slow[i] = 255
      if (i % side > 0) list.push(i - 1)
      if (i % side < side - 1) list.push(i + 1)
      if (i >= side) list.push(i - side)
      if (i < side * (side - 1)) list.push(i + side)
    }
    const found = wandMask(TileGrid.fromRgba(px, side, side), 150, 150, {
      tolerance: 0,
      soft: false
    })
    expect(area(found)).toBeGreaterThan(1000)
    expect(differences(found.dense(), slow)).toBe(0)
  })

  test('see-through pixels are one colour, whatever colour they hide', () => {
    const px = new Uint8ClampedArray(100 * 100 * 4)
    for (let i = 0; i < 5000; i++) px[i * 4] = 200
    const grid = TileGrid.fromRgba(px, 100, 100)
    expect(area(wandMask(grid, 50, 80, { tolerance: 0 }))).toBe(10000)
  })

  test('a soft wand only softens the edge by a pixel', () => {
    const soft = wandMask(picture(), 200, 200, { tolerance: 20 })
    expect([soft.at(298, 300), soft.at(299, 300), soft.at(300, 300), soft.at(301, 300)]).toEqual([
      255, 192, 64, 0
    ])
    expect(soft.at(0, 0)).toBe(255)
  })

  test('a colour range fades out with distance and takes several colours', () => {
    const px = new Uint8ClampedArray(256 * 4)
    for (let x = 0; x < 256; x++) px.set([x, x, x, 255], x * 4)
    const ramp = TileGrid.fromRgba(px, 256, 1)
    const one = colorRangeMask(ramp, [[100, 100, 100]], 40)
    expect([one.at(100, 0), one.at(120, 0), one.at(130, 0), one.at(140, 0)]).toEqual([
      255, 255, 128, 0
    ])
    const two = colorRangeMask(
      ramp,
      [
        [100, 100, 100],
        [200, 200, 200]
      ],
      40
    )
    expect([two.at(80, 0), two.at(150, 0), two.at(200, 0)]).toEqual([255, 0, 255])
    const exact = colorRangeMask(ramp, [[7, 7, 7]], 0)
    expect(area(exact)).toBe(1)
    const half = colorRangeMask(plainGrid(10, 10, [9, 9, 9, 128]), [[9, 9, 9]], 10)
    expect(half.at(5, 5)).toBe(128)
    expect(colorRangeMask(ramp, [], 40).empty).toBe(true)
  })
})
