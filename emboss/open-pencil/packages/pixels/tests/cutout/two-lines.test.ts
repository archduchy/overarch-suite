import { describe, expect, test } from 'bun:test'

import { layerMask } from '#pixels/cutout/layer-mask'
import { LayerStack } from '#pixels/cutout/stack'
import { TwoLineCutout, readTwoLines, type ClosedLine } from '#pixels/cutout/two-lines'
import { applyEdit } from '#pixels/edit'
import { featherMask } from '#pixels/mask/feather'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'

import { differences, expectSamePixels, photoGrid, plainGrid } from '../helpers'
import { averageGap, drawn, hairy, oval, scene, type Color } from './scenes'

const W = 420
const H = 300
const disc = ellipseMask(W, H, { x0: 110, y0: 50, x1: 330, y1: 250 })
const inner = [oval(220, 150, 95, 85)]
const outer = [oval(220, 150, 125, 115)]
const gap = ellipseMask(W, H, { x0: 95, y0: 35, x1: 345, y1: 265 }).combine(
  ellipseMask(W, H, { x0: 125, y0: 65, x1: 315, y1: 235 }),
  'subtract'
)
const RED: Color = [200, 80, 40]
const BLUE: Color = [30, 60, 140]

const square = (x0: number, y0: number, x1: number, y1: number): ClosedLine => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 }
]

/** The grid with cleaned colours; the old one stays. */
function cleaned(grid: TileGrid, cutout: TwoLineCutout): TileGrid {
  const out = grid.clone()
  applyEdit(out, cutout.whole().colors, 'redo')
  return out
}

describe('cutting out between two lines', () => {
  test('one row, worked out by hand', () => {
    const row = [10, 20, 200, 160, 80, 40, 20, 20]
    const grid = drawn(8, 1, (x) => [row[x], 100, 0, 255])
    const { mask, colors } = new TwoLineCutout(grid, {
      inner: [square(2, 0, 3, 1)],
      outer: [square(1, 0, 6, 1)]
    }).whole()
    // The object's red is 200. The background's is 10 left and 20 right (the average of 20 and 20),
    // and 15 for pixel 3, which is three pixels from both. Its share: (200 - 160) / (200 - 15).
    expect([...mask.dense()]).toEqual([0, 13, 255, 200, 85, 28, 0, 0])
    const now = grid.clone()
    applyEdit(now, colors, 'redo')
    expect([3, 4, 5].map((x) => now.colorAt(x, 0))).toEqual([
      [200, 100, 0, 255],
      [200, 100, 0, 255],
      [200, 100, 0, 255]
    ])
  })

  test('a blurred edge comes out right, and its colours are clean', () => {
    const real = featherMask(disc, 4)
    const grid = scene(real, RED, BLUE)
    const cutout = new TwoLineCutout(grid, { inner, outer })
    const { mask } = cutout.whole()
    expect(averageGap(mask, real, gap)).toBeLessThan(0.5)
    const values = mask.dense()
    const px = cleaned(grid, cutout).toRgba()
    let most = 0
    for (let i = 0; i < values.length; i++) {
      if (values[i] < 64) continue
      for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(px[i * 4 + c] - RED[c]))
    }
    expect(most).toBeLessThanOrEqual(4)
  })

  test('hairs with grain and a slope of light', () => {
    const real = hairy(W, H)
    const grid = scene(real, [50, 35, 25], [170, 190, 210], 4, 30)
    const lines = { inner: [oval(220, 150, 74, 64)], outer: [oval(220, 150, 125, 125)] }
    const { mask } = new TwoLineCutout(grid, lines).whole()
    const between = ellipseMask(W, H, { x0: 95, y0: 25, x1: 345, y1: 275 }).combine(
      ellipseMask(W, H, { x0: 146, y0: 86, x1: 294, y1: 214 }),
      'subtract'
    )
    expect(averageGap(mask, real, between)).toBeLessThan(1.5)
  })

  test('put back over the old background, the picture looks as before', () => {
    const grid = scene(featherMask(disc, 4), RED, BLUE)
    const cutout = new TwoLineCutout(grid, { inner, outer })
    const stack = new LayerStack(W, H, [
      { content: plainGrid(W, H, [...BLUE, 255]) },
      { content: cleaned(grid, cutout), mask: layerMask(cutout.whole().mask) }
    ])
    const now = stack.picture().toRgba()
    const old = grid.toRgba()
    expect(now.every((value, i) => Math.abs(value - old[i]) <= 3)).toBe(true)
  })

  test('a tile alone has the values of the whole, also where only one line is near', () => {
    const real = featherMask(ellipseMask(700, 620, { x0: 90, y0: 80, x1: 610, y1: 550 }), 5)
    const grid = scene(real, RED, BLUE, 5, 30)
    const lines = { inner: [oval(350, 315, 200, 180)], outer: [oval(350, 315, 335, 300)] }
    const { mask, colors } = new TwoLineCutout(grid, lines).whole()
    const again = new Mask(700, 620)
    const pixels = grid.clone()
    for (const key of [...grid.allKeys()].reverse()) {
      const tile = new TwoLineCutout(grid, lines).tile(key)
      if (tile.mask) again.put(key, tile.mask.slice())
      applyEdit(pixels, tile.colors, 'redo')
    }
    expect(again.equals(mask)).toBe(true)
    const whole = grid.clone()
    applyEdit(whole, colors, 'redo')
    expectSamePixels(pixels, whole)
  })

  test('undo gives the old bytes and tiles back; what went in stays as it was', () => {
    const grid = scene(featherMask(disc, 4), RED, BLUE, 5)
    const before = grid.toRgba()
    const tiles = new Map(grid.tiles)
    const { colors } = new TwoLineCutout(grid, { inner, outer }).whole()
    expect(differences(grid.toRgba(), before)).toBe(0)
    applyEdit(grid, colors, 'redo')
    expect(differences(grid.toRgba(), before)).toBeGreaterThan(1000)
    applyEdit(grid, colors, 'undo')
    for (const [key, tile] of tiles) expect(grid.tiles.get(key)).toBe(tile)
  })

  test('only the tiles that it names decide about the colours along the lines', () => {
    const grid = scene(featherMask(disc, 4), RED, BLUE, 5)
    const cutout = new TwoLineCutout(grid, { inner, outer })
    const less = new TileGrid(W, H)
    for (const key of cutout.needs) {
      const tile = grid.tiles.get(key)
      if (tile) less.tiles.set(key, tile)
    }
    expect(new TwoLineCutout(less, { inner, outer }).whole().mask.equals(cutout.whole().mask)).toBe(
      true
    )
  })

  test('a hole needs a line of each kind', () => {
    const ring = featherMask(
      disc.combine(ellipseMask(W, H, { x0: 180, y0: 110, x1: 260, y1: 190 }), 'subtract'),
      3
    )
    const { mask } = new TwoLineCutout(scene(ring, RED, BLUE), {
      inner: [...inner, oval(220, 150, 55, 55)],
      outer: [...outer, oval(220, 150, 25, 25)]
    }).whole()
    expect(averageGap(mask, ring, Mask.all(W, H))).toBeLessThan(0.3)
  })

  test('the same colour on both sides: from line to line, evenly', () => {
    const { mask } = new TwoLineCutout(plainGrid(W, H, [90, 90, 90, 255]), { inner, outer }).whole()
    expect(mask.at(220 + 110, 150)).toBeGreaterThan(115)
    expect(mask.at(220 + 110, 150)).toBeLessThan(140)
    for (let x = 316; x < 344; x++) expect(mask.at(x, 150)).toBeLessThan(mask.at(x - 1, 150))
  })

  test('colours given by hand win over those along the lines', () => {
    const grid = scene(featherMask(disc, 4), RED, BLUE)
    const lines = { inner, outer, innerColor: BLUE, outerColor: RED }
    const { mask } = new TwoLineCutout(grid, lines).whole()
    expect(mask.at(330, 150)).toBeGreaterThan(110)
    expect(mask.at(318, 150)).toBeLessThan(10)
    expect(mask.at(340, 150)).toBeGreaterThan(245)
  })

  test('where the background is see-through already, the object stays whole', () => {
    const grid = drawn(W, H, (x, y) => [...RED, disc.at(x, y)])
    const { mask, colors } = new TwoLineCutout(grid, { inner, outer }).whole()
    expect(colors.after.size).toBe(0)
    for (let x = 0; x < W; x++) {
      if (disc.at(x, 150) > 0) expect(mask.at(x, 150)).toBe(255)
    }
  })

  test('no lines, an empty picture, one pixel, and a line round the whole picture', () => {
    expect(new TwoLineCutout(photoGrid(W, H), {}).whole().mask.empty).toBe(true)
    expect(new TwoLineCutout(photoGrid(W, H), { outer }).whole().mask.empty).toBe(true)
    const clear = new TwoLineCutout(new TileGrid(W, H), { inner, outer }).whole()
    expect(clear.colors.after.size).toBe(0)
    expect([clear.mask.at(220, 150), clear.mask.at(330, 150)]).toEqual([255, 0])
    const all = square(-5, -5, 6, 6)
    const dot = new TwoLineCutout(photoGrid(1, 1, false), { inner: [all], outer: [all] }).whole()
    expect(dot.mask.equals(Mask.all(1, 1))).toBe(true)
    const none = new TwoLineCutout(new TileGrid(0, 0), { inner: [all], outer: [all] }).whole()
    expect(none.mask.empty).toBe(true)
  })

  test('nonsense is refused', () => {
    const grid = photoGrid(W, H)
    expect(() => new TwoLineCutout(grid, { inner: outer, outer: inner })).toThrow(RangeError)
    expect(() => new TwoLineCutout(grid, { inner })).toThrow(RangeError)
    expect(() => readTwoLines({ inner: [[{ x: Number.NaN, y: 0 }]] })).toThrow(RangeError)
    expect(() => readTwoLines({ inner: [[{ x: Infinity, y: 0 }]] })).toThrow(RangeError)
    expect(() => readTwoLines({ outerColor: [0, 0, 999] })).toThrow(RangeError)
    const lines = readTwoLines({ inner, outer, innerColor: [1, 2, 3] })
    const stored = JSON.stringify(lines)
    expect(readTwoLines(JSON.parse(stored))).toEqual(lines)
  })
})
