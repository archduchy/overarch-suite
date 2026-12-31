import { describe, expect, test } from 'bun:test'

import { QuickSelection } from '#pixels/cutout/quick-selection'
import { FULL_MASK_TILE, Mask, type MaskTile } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'

import { differences, plainGrid } from '../helpers'
import { disagreement, scene } from './scenes'

const W = 420
const H = 300
const disc = ellipseMask(W, H, { x0: 110, y0: 50, x1: 330, y1: 250 })
const box = rectangleMask(W, H, { x0: 200, y0: 100, x1: 300, y1: 180 })

/** Brushes back and forth over the disc, well inside. */
function brushed(quick: QuickSelection, flushOften = false): Mask {
  for (const y of [110, 150, 190]) {
    for (let x = 145; x <= 295; x += 10) {
      quick.add(x, y)
      if (flushOften) quick.flush()
    }
  }
  quick.flush()
  return quick.mask
}

describe('quick selection', () => {
  test('stops exactly at a hard edge, across the border of a tile', () => {
    const grid = scene(box, [200, 40, 40], [40, 60, 90])
    const quick = new QuickSelection(grid, { soft: false, spread: 60 })
    quick.add(250, 140)
    quick.flush()
    expect(quick.mask.equals(box)).toBe(true)
  })

  test('finds a grainy thing with a slope of light over it', () => {
    const grid = scene(disc, [170, 90, 60], [70, 110, 80], 6, 40)
    expect(disagreement(brushed(new QuickSelection(grid)), disc)).toBeLessThan(0.004)
  })

  test('on plain ground it runs as far as the spread, round', () => {
    const quick = new QuickSelection(plainGrid(W, H, [9, 9, 9, 255]), {
      size: 20,
      spread: 30,
      soft: false
    })
    quick.add(200, 150)
    quick.flush()
    const area = quick.mask.dense().reduce((sum, v) => sum + v, 0) / 255
    expect(Math.abs(area - Math.PI * 40 * 40)).toBeLessThan(60)
    expect(quick.mask.at(239, 150)).toBe(255)
    expect(quick.mask.at(241, 150)).toBe(0)
  })

  test('the ground under the rim of the brush is not taken', () => {
    const grid = scene(box, [200, 40, 40], [40, 60, 90])
    const quick = new QuickSelection(grid, { soft: false, size: 40, spread: 100 })
    // The middle is 12 pixels inside; the brush reaches 8 pixels over the edge.
    quick.add(212, 140)
    quick.flush()
    expect(quick.mask.equals(box)).toBe(true)
  })

  test('see-through is one colour, whatever hides there', () => {
    const small = rectangleMask(200, 150, { x0: 90, y0: 50, x1: 150, y1: 90 })
    const px = scene(small, [200, 40, 40], [0, 0, 0]).toRgba()
    const inside = small.dense()
    for (let i = 0; i < inside.length; i++) {
      if (inside[i] > 0) continue
      px[i * 4] = i & 255
      px[i * 4 + 3] = 0
    }
    const grid = TileGrid.fromRgba(px, 200, 150)
    const quick = new QuickSelection(grid, { soft: false, spread: 240 })
    quick.add(20, 20)
    quick.flush()
    expect(quick.mask.equals(small.invert())).toBe(true)
  })

  test('adds to a selection or takes away from it, and leaves the old one alone', () => {
    const grid = scene(box, [200, 40, 40], [40, 60, 90])
    const all = Mask.all(W, H)
    const less = new QuickSelection(grid, { how: 'subtract', soft: false, spread: 100 }, all)
    less.add(250, 140)
    less.flush()
    expect(less.mask.equals(box.invert())).toBe(true)
    expect(all.equals(Mask.all(W, H)) && FULL_MASK_TILE.every((v) => v === 255)).toBe(true)
    const far = rectangleMask(W, H, { x0: 0, y0: 0, x1: 30, y1: 30 })
    const more = new QuickSelection(grid, { soft: false, spread: 100 }, far)
    more.add(250, 140)
    more.flush()
    expect(more.mask.equals(box.combine(far, 'add'))).toBe(true)
  })

  test('shown after every step or once at the end: the same', () => {
    const grid = scene(disc, [170, 90, 60], [70, 110, 80], 10, 40)
    const often = brushed(new QuickSelection(grid), true)
    const once = brushed(new QuickSelection(grid))
    expect(often.empty).toBe(false)
    expect(often.equals(once)).toBe(true)
  })

  test('flush names every tile that changed; tiles given out are never written into', () => {
    const grid = scene(disc, [170, 90, 60], [70, 110, 80], 6, 40)
    for (const soft of [true, false]) {
      const quick = new QuickSelection(grid, { soft })
      for (let x = 150; x < 300; x += 15) {
        const old = new Map(quick.mask.tiles)
        const values = quick.mask.dense()
        quick.add(x, 150)
        const named = new Set(quick.flush())
        const kept = new Mask(W, H)
        for (const [key, tile] of old) kept.tiles.set(key, tile)
        expect(differences(kept.dense(), values)).toBe(0)
        for (const key of grid.allKeys()) {
          if (!named.has(key)) expect(quick.mask.tiles.get(key)).toBe(old.get(key) as MaskTile)
        }
      }
    }
  })

  test('one pixel, an empty picture, and beside the picture', () => {
    const dot = new QuickSelection(plainGrid(1, 1, [1, 2, 3, 255]), { soft: false })
    dot.add(0.5, 0.5)
    dot.flush()
    expect(dot.mask.at(0, 0)).toBe(255)
    const clear = new QuickSelection(new TileGrid(40, 40), { soft: false, spread: 100 })
    clear.add(20, 20)
    clear.flush()
    expect(clear.mask.equals(Mask.all(40, 40))).toBe(true)
    const beside = new QuickSelection(new TileGrid(40, 40))
    beside.add(-500, -500)
    expect(beside.flush()).toEqual([])
    expect(beside.mask.empty).toBe(true)
  })

  test('keeps no more of a long way than what lies over the picture', () => {
    const ground = plainGrid(40, 40, [1, 2, 3, 255])
    const quick = new QuickSelection(ground, { size: 1, spread: 0, soft: false })
    quick.add(-50_000, 20)
    expect(quick.waiting).toBe(false)
    quick.add(50_000, 20)
    expect(quick.waiting).toBe(true)
    quick.flush()
    expect([quick.mask.at(0, 20), quick.mask.at(39, 20)]).toEqual([255, 255])
    quick.add(50_000, 900)
    expect(quick.waiting).toBe(false)
  })
})

test('the same selection, however little time each frame has', () => {
  const picture = scene(
    ellipseMask(400, 300, { x0: 40, y0: 30, x1: 360, y1: 270 }),
    [180, 90, 60],
    [60, 110, 150],
    5,
    30
  )
  const points = [
    [120, 150],
    [180, 130],
    [260, 170]
  ]
  const atOnce = new QuickSelection(picture, { size: 90 })
  for (const [x, y] of points) atOnce.add(x, y)
  atOnce.flush()
  expect(atOnce.waiting).toBe(false)
  expect(atOnce.mask.tiles.size).toBeGreaterThan(0)

  const slices = new QuickSelection(picture, { size: 90 })
  let rested = 0
  for (const [x, y] of points) {
    slices.add(x, y)
    slices.flush(0)
    if (slices.waiting) rested++
  }
  expect(rested).toBe(3)
  const shown = new Set<number>()
  while (slices.waiting) for (const key of slices.flush(0)) shown.add(key)
  expect(shown.size).toBeGreaterThan(0)
  expect(slices.mask.equals(atOnce.mask)).toBe(true)
})
