import { describe, expect, test } from 'bun:test'

import { applyEdit } from '#pixels/edit'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'
import { deletePixels } from '#pixels/transform/lift'
import { invertMatrix, thenMatrix, type AffineMatrix } from '#pixels/transform/matrix'
import { Transform, placePixels, transformMask } from '#pixels/transform/transform'

import { differences, expectSamePixels, photo, photoGrid, plainGrid } from '../helpers'

const W = 700
const H = 500

const move = (x: number, y: number): AffineMatrix => [1, 0, 0, 1, x, y]
const around = (x: number, y: number, m: AffineMatrix) =>
  thenMatrix(thenMatrix(move(-x, -y), m), move(x, y))
const turn = (degrees: number): AffineMatrix => {
  const r = (degrees * Math.PI) / 180
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]
}

function run(grid: TileGrid, selection: Mask | null, matrix: AffineMatrix, hard = false) {
  const transform = new Transform(grid, selection)
  transform.preview(matrix, hard ? 'hard' : 'smooth')
  return transform.finish()
}

/** Where each pixel of a box should be after a whole-pixel matrix, worked out the plain way. */
function expected(px: Uint8ClampedArray, box: number[], to: (x: number, y: number) => number[]) {
  const [x0, y0, x1, y1] = box
  const out = px.slice()
  for (let y = y0; y < y1; y++) out.fill(0, (y * W + x0) * 4, (y * W + x1) * 4)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const [nx, ny] = to(x, y)
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      const o = (ny * W + nx) * 4
      const s = (y * W + x) * 4
      if (out[o + 3] === 0 || px[s + 3] === 255) out.set(px.subarray(s, s + 4), o)
      else {
        const a = px[s + 3] / 255
        const b = out[o + 3] / 255
        const all = a + b * (1 - a)
        for (let i = 0; i < 3; i++) {
          out[o + i] = px[s + i] * (a / all) + out[o + i] * ((b * (1 - a)) / all)
        }
        out[o + 3] = all >= 1 ? 255 : all * 255
      }
    }
  }
  return out
}

describe('exact', () => {
  const box = [100, 50, 380, 300]
  const selection = rectangleMask(W, H, { x0: 100, y0: 50, x1: 380, y1: 300 })
  const cases: [string, AffineMatrix, (x: number, y: number) => number[]][] = [
    ['move', move(37, -20), (x, y) => [x + 37, y - 20]],
    ['move out of the picture', move(500, 400), (x, y) => [x + 500, y + 400]],
    ['flip', around(240, 0, [-1, 0, 0, 1, 0, 0]), (x, y) => [479 - x, y]],
    ['turn right', around(240, 175, turn(90)), (x, y) => [414 - y, x - 65]],
    ['turn half', around(240, 175, turn(180)), (x, y) => [479 - x, 349 - y]]
  ]
  for (const [name, matrix, to] of cases) {
    test(name, () => {
      for (const clear of [false, true]) {
        const px = photo(W, H, clear)
        for (const hard of [false, true]) {
          const grid = TileGrid.fromRgba(px, W, H)
          const edit = run(grid, selection, matrix, hard)
          expect(differences(grid.toRgba(), expected(px, box, to))).toBe(0)
          applyEdit(grid, edit, 'undo')
          expect(differences(grid.toRgba(), px)).toBe(0)
        }
      }
    })
  }

  test('there and back in one go, and nothing moved, are no change at all', () => {
    const grid = photoGrid(W, H)
    const tiles = new Map(grid.tiles)
    const soft = ellipseMask(W, H, { x0: 100, y0: 100, x1: 400, y1: 300 })
    const transform = new Transform(grid, soft)
    transform.preview(around(200, 200, turn(33)))
    expect(transform.preview(move(0, 0)).size).toBeGreaterThan(0)
    expect(transform.finish().after.size).toBe(0)
    expect([...grid.tiles].every(([key, tile]) => tiles.get(key) === tile)).toBe(true)
  })
})

test('previews never add up, tell what changed, and cancel gives the exact bytes', () => {
  const px = photo(W, H)
  const grid = TileGrid.fromRgba(px, W, H)
  const selection = ellipseMask(W, H, { x0: 30, y0: 30, x1: 260, y1: 200 })
  const transform = new Transform(grid, selection)
  let shown = grid.toRgba()
  for (let i = 0; i < 6; i++) {
    const parts = transform.preview(around(150, 100, turn(i * 25)), i % 2 ? 'hard' : 'smooth')
    const now = grid.toRgba()
    let missed = 0
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4
        if (now[o] === shown[o] && now[o + 3] === shown[o + 3]) continue
        const part = parts.get((Math.floor(y / 256) + 32768) * 65536 + Math.floor(x / 256) + 32768)
        const inside = part && x % 256 >= part.x0 && x % 256 < part.x1
        if (!inside || y % 256 < part.y0 || y % 256 >= part.y1) missed++
      }
    }
    expect(missed).toBe(0)
    shown = now
  }
  const direct = TileGrid.fromRgba(px, W, H)
  run(direct, selection, around(150, 100, turn(125)), true)
  expectSamePixels(grid, direct)
  transform.cancel()
  expect(differences(grid.toRgba(), px)).toBe(0)
})

test('a plain box stays plain with sharp straight edges when scaled', () => {
  const grid = new TileGrid(W, H)
  applyEdit(grid, placePixels(grid, plainGrid(40, 20, [10, 200, 30, 255]), move(100, 100)), 'redo')
  run(grid, null, around(100, 100, [3.5, 0, 0, 2.25, 0, 0]))
  const px = grid.toRgba()
  let area = 0
  for (let i = 0; i < px.length; i += 4) {
    area += px[i + 3] / 255
    if (px[i + 3] > 0) expect([px[i], px[i + 1], px[i + 2]]).toEqual([10, 200, 30])
  }
  expect(area).toBe(140 * 45)
  expect([grid.colorAt(100, 100)[3], grid.colorAt(99, 100)[3]]).toEqual([255, 0])
  expect([grid.colorAt(239, 144)[3], grid.colorAt(240, 144)[3]]).toEqual([255, 0])
})

test('turning keeps the area and the colour, without a dark or bright rim', () => {
  const grid = new TileGrid(W, H)
  applyEdit(
    grid,
    placePixels(grid, plainGrid(200, 100, [250, 120, 5, 255]), move(250, 200)),
    'redo'
  )
  run(grid, null, around(350, 250, turn(30)))
  const px = grid.toRgba()
  let area = 0
  let wrong = 0
  for (let i = 0; i < px.length; i += 4) {
    area += px[i + 3] / 255
    if (px[i + 3] > 0 && (px[i] !== 250 || px[i + 1] !== 120 || px[i + 2] !== 5)) wrong++
  }
  expect(Math.abs(area - 20_000)).toBeLessThan(20)
  expect(wrong).toBe(0)
})

test('shrinking averages every pixel instead of skipping some', () => {
  const px = new Uint8ClampedArray(640 * 480 * 4)
  for (let i = 0; i < 640 * 480; i++) {
    const on = ((i % 640) + Math.floor(i / 640)) % 2 === 0
    px.set(on ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4)
  }
  for (const by of [2, 5, 8]) {
    const grid = TileGrid.fromRgba(px, 640, 480)
    run(grid, null, [1 / by, 0, 0, 1 / by, 0, 0])
    for (const [x, y] of [
      [0, 0],
      [17, 31],
      [40, 50]
    ]) {
      const [r, , , a] = grid.colorAt(x, y)
      expect(a).toBe(255)
      expect(Math.abs(r - 127.5)).toBeLessThan(by % 2 ? 12 : 2)
    }
    expect(grid.colorAt(640 / by, 5)[3]).toBe(0)
  }
})

test('see-through neighbours do not colour the edge', () => {
  const px = new Uint8ClampedArray(60 * 60 * 4)
  for (let i = 0; i < 3600; i++) px.set(i % 60 < 30 ? [255, 0, 0, 255] : [0, 0, 255, 0], i * 4)
  const grid = TileGrid.fromRgba(px, 60, 60)
  run(grid, null, move(5.5, 3.25))
  const row = Array.from({ length: 60 }, (_, x) => grid.colorAt(x, 30))
  for (const [r, , b, a] of row) if (a > 0) expect([r, b]).toEqual([255, 0])
  expect(row[5][3]).toBe(128)
  expect(row[35][3]).toBe(128)
})

test('hard scaling makes clean blocks of the same colours', () => {
  const grid = photoGrid(20, 20, false)
  const big = new TileGrid(100, 100)
  applyEdit(big, placePixels(big, grid, [5, 0, 0, 5, 0, 0], 'hard'), 'redo')
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 100; x++) {
      expect(big.colorAt(x, y)).toEqual(grid.colorAt(Math.floor(x / 5), Math.floor(y / 5)))
    }
  }
})

test('a copy leaves the original, a weak selection splits a pixel without losing any', () => {
  const grid = plainGrid(300, 300, [9, 9, 9, 200])
  const selection = rectangleMask(300, 300, { x0: 0, y0: 0, x1: 50, y1: 50 })
  const copy = new Transform(grid, selection, true)
  copy.preview(move(100, 0))
  copy.finish()
  expect(grid.colorAt(10, 10)).toEqual([9, 9, 9, 200])
  expect(grid.colorAt(110, 10)[3]).toBeGreaterThan(240)
  const other = plainGrid(300, 300, [9, 9, 9, 255])
  const half = Mask.fromRows(300, 300, { x0: 0, y0: 0, x1: 50, y1: 50 }, (_y, row) => {
    row.fill(100)
  })
  run(other, half, move(0, 400))
  expect(other.colorAt(10, 10)).toEqual([9, 9, 9, 155])
})

test('a squashed or impossible matrix does no harm', () => {
  const px = photo(100, 100)
  const grid = TileGrid.fromRgba(px, 100, 100)
  const transform = new Transform(grid)
  transform.preview([0, 0, 0, 1, 0, 0])
  expect(grid.tiles.size).toBe(0)
  expect(() => transform.preview([Number.NaN, 0, 0, 1, 0, 0])).toThrow(RangeError)
  transform.cancel()
  expect(differences(grid.toRgba(), px)).toBe(0)
  expect(invertMatrix([1, 2, 2, 4, 0, 0])).toBeNull()
})

test('the selection goes along with its pixels', () => {
  const mask = ellipseMask(W, H, { x0: 100, y0: 100, x1: 301, y1: 200 })
  const moved = transformMask(mask, move(50, -30))
  expect(moved.equals(ellipseMask(W, H, { x0: 150, y0: 70, x1: 351, y1: 170 }))).toBe(true)
  const wide = transformMask(mask, around(200, 150, turn(90)))
  expect(wide.bounds()).toEqual({ x0: 150, y0: 50, x1: 250, y1: 251 })
})

test('delete empties what is selected and thins out what is half selected', () => {
  const px = photo(W, H)
  const grid = TileGrid.fromRgba(px, W, H)
  const selection = ellipseMask(W, H, { x0: 100, y0: 100, x1: 600, y1: 450 })
  const edit = deletePixels(grid, selection)
  expect(differences(grid.toRgba(), px)).toBe(0)
  applyEdit(grid, edit, 'redo')
  const out = grid.toRgba()
  let wrong = 0
  for (let i = 0; i < W * H; i++) {
    const s = selection.at(i % W, Math.floor(i / W))
    const o = i * 4
    const same = out[o] === px[o] && out[o + 1] === px[o + 1] && out[o + 2] === px[o + 2]
    if (s === 255) wrong += out[o] || out[o + 1] || out[o + 2] || out[o + 3] ? 1 : 0
    else if (!same || out[o + 3] !== px[o + 3] - Math.round((px[o + 3] * s) / 255)) wrong++
  }
  expect(wrong).toBe(0)
  applyEdit(grid, edit, 'undo')
  expect(differences(grid.toRgba(), px)).toBe(0)
  applyEdit(grid, deletePixels(grid, null), 'redo')
  expect(grid.tiles.size).toBe(0)
})
