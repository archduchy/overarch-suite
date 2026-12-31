import { describe, expect, test } from 'bun:test'

import { averageColor, bleedEdges } from '#pixels/color/bleed'
import { spreadColors } from '#pixels/color/spread'
import { removeFringe } from '#pixels/cutout/fringe'
import { layerMask, shownMask } from '#pixels/cutout/layer-mask'
import { BLACK_MATTE, WHITE_MATTE, colorToAlpha, removeMatte } from '#pixels/cutout/matte'
import { contentBox, cropMask, cropPixels } from '#pixels/cutout/trim'
import { applyEdit, type TileEdit } from '#pixels/edit'
import { featherMask } from '#pixels/mask/feather'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import { TileGrid, keyOf, type Tile } from '#pixels/tiles'

import { differences, expectSamePixels, photoGrid, plainGrid } from '../helpers'
import { drawn, type Color } from './scenes'

const W = 420
const H = 300
const disc = ellipseMask(W, H, { x0: 110, y0: 50, x1: 330, y1: 250 })
const soft = featherMask(disc, 2).dense()
const RED: Color = [200, 60, 30]

/** The grid after an edit; the old one stays. */
function after(grid: TileGrid, edit: TileEdit): TileGrid {
  const out = grid.clone()
  applyEdit(out, edit, 'redo')
  return out
}

/** A red disc with soft alpha whose edge colours were mixed with a matte. */
const matted = (matte: Color) =>
  drawn(W, H, (x, y) => {
    const a = soft[y * W + x]
    const at = (c: number) => (RED[c] * a + matte[c] * (255 - a)) / 255
    return [at(0), at(1), at(2), a]
  })

/** The largest distance to red among pixels with at least this alpha. */
function worst(grid: TileGrid, least: number): number {
  const px = grid.toRgba()
  let most = 0
  for (let o = 0; o < px.length; o += 4) {
    if (px[o + 3] < least) continue
    for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(px[o + c] - RED[c]))
  }
  return most
}

const alphas = (grid: TileGrid) => grid.toRgba().filter((_, i) => i % 4 === 3)

/** Working on tiles one by one, last first, gives the same as all at once. */
function expectTileByTile(grid: TileGrid, run: (keys?: Iterable<number>) => TileEdit): void {
  const again = grid.clone()
  for (const key of [...grid.allKeys()].reverse()) applyEdit(again, run([key]), 'redo')
  expectSamePixels(again, after(grid, run()))
}

describe('mattes', () => {
  test('white, black or green comes out of soft edges; alpha stays', () => {
    for (const matte of [WHITE_MATTE, BLACK_MATTE, [20, 220, 40] as const]) {
      const grid = matted(matte)
      expect(worst(grid, 100)).toBeGreaterThan(30)
      const clean = after(grid, removeMatte(grid, matte))
      expect(worst(clean, 100)).toBeLessThanOrEqual(2)
      expect(worst(clean, 13)).toBeLessThanOrEqual(10)
      expect(differences(alphas(clean), alphas(grid))).toBe(0)
      expectTileByTile(grid, (keys) => removeMatte(grid, matte, null, keys))
    }
  })

  test('by hand, only where it is selected, and invisible colours stay', () => {
    const grid = TileGrid.fromRgba(
      Uint8ClampedArray.of(179, 128, 153, 102, 178, 128, 153, 102, 9, 8, 7, 0, 5, 5, 5, 255),
      4,
      1
    )
    const picked = Mask.fromDense(Uint8Array.of(255, 0, 255, 255), 4, 1)
    // 255 * 0.6 = 153 of white lies in each channel, and 0.4 of the true colour.
    expect([...after(grid, removeMatte(grid, WHITE_MATTE, picked)).toRgba()]).toEqual([
      65, 0, 0, 102, 178, 128, 153, 102, 9, 8, 7, 0, 5, 5, 5, 255
    ])
    expect(() => removeMatte(grid, [0, 0, 300])).toThrow(RangeError)
  })

  test('a colour becomes see-through and the picture over it looks as before', () => {
    const grid = photoGrid(W, H, false)
    for (const ground of [BLACK_MATTE, WHITE_MATTE, [90, 160, 30] as const]) {
      const clear = after(grid, colorToAlpha(grid, ground)).toRgba()
      const old = grid.toRgba()
      let most = 0
      for (let i = 0; i < clear.length; i++) {
        if (i % 4 === 3) continue
        const a = clear[i - (i % 4) + 3]
        const back = (clear[i] * a + ground[i % 4] * (255 - a)) / 255
        most = Math.max(most, Math.abs(back - old[i]))
      }
      expect(most).toBeLessThanOrEqual(0.51)
      expectTileByTile(grid, (keys) => colorToAlpha(grid, ground, null, keys))
    }
    const glow = plainGrid(1, 1, [128, 64, 0, 255])
    expect(after(glow, colorToAlpha(glow, BLACK_MATTE)).colorAt(0, 0)).toEqual([255, 128, 0, 128])
    const black = plainGrid(1, 1, [0, 0, 0, 255])
    expect(after(black, colorToAlpha(black, BLACK_MATTE)).colorAt(0, 0)[3]).toBe(0)
  })
})

describe('fringes', () => {
  /** A disc with a green line, three pixels wide, along its inside. */
  const inner = ellipseMask(W, H, { x0: 114, y0: 54, x1: 326, y1: 246 }).dense()
  const outer = disc.dense()
  const lined = drawn(W, H, (x, y) => {
    const at = y * W + x
    return inner[at] === 255 ? [...RED, outer[at]] : [40, 220, 60, outer[at]]
  })

  test('the line takes over the colour of the inside; alpha stays', () => {
    const clean = after(lined, removeFringe(lined, { width: 6 }))
    expect(worst(lined, 1)).toBeGreaterThan(150)
    expect(worst(clean, 1)).toBe(0)
    expect(differences(alphas(clean), alphas(lined))).toBe(0)
    const half = after(lined, removeFringe(lined, { width: 6, amount: 0.5 }))
    expect(half.colorAt(111, 150).slice(0, 3)).toEqual([120, 140, 45])
  })

  test('a tile alone, and the inside is not touched', () => {
    const grid = photoGrid(W, H, false)
    const mask = shownMask(layerMask(disc))
    expectTileByTile(grid, (keys) => removeFringe(grid, { width: 3, reach: 9 }, null, mask, keys))
    const clean = after(grid, removeFringe(grid, { width: 3, reach: 9 }, null, mask))
    for (let x = 150; x < 290; x++) expect(clean.colorAt(x, 150)).toEqual(grid.colorAt(x, 150))
    expect(differences(clean.toRgba(), grid.toRgba())).toBeGreaterThan(500)
    // The picture is opaque, so without the mask there is no edge.
    expect(removeFringe(grid, { width: 3 }).after.size).toBe(0)
  })

  test('without an inside nothing changes', () => {
    const grid = photoGrid(20, 20)
    expect(removeFringe(grid, { width: 5 }).after.size).toBe(0)
    expect(removeFringe(new TileGrid(20, 20)).after.size).toBe(0)
  })
})

/** Rings of colour over a whole picture, looking at every pixel for every ring. */
function slowSpread(px: Uint8ClampedArray, width: number, steps: number): Uint8ClampedArray {
  const height = px.length / 4 / width
  const out = px.slice()
  let known = Array.from({ length: width * height }, (_, i) => px[i * 4 + 3] > 0)
  for (let step = 0; step < steps; step++) {
    const next = known.slice()
    const from = out.slice()
    for (let i = 0; i < known.length; i++) {
      if (known[i]) continue
      const sum = [0, 0, 0]
      let all = 0
      for (let d = 0; d < 9; d++) {
        const x = (i % width) + (d % 3) - 1
        const y = Math.floor(i / width) + Math.floor(d / 3) - 1
        if (x < 0 || y < 0 || x >= width || y >= height || !known[y * width + x]) continue
        const o = (y * width + x) * 4
        const weight = step === 0 ? from[o + 3] : 1
        for (let c = 0; c < 3; c++) sum[c] += from[o + c] * weight
        all += weight
      }
      if (all === 0) continue
      next[i] = true
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(sum[c] / all)
    }
    known = next
  }
  return out
}

/** Makes a picture smaller by averaging the four plain values, as a careless engine does. */
function careless(px: Uint8ClampedArray, width: number, by: number): number[][] {
  const height = px.length / 4 / width
  const out: number[][] = []
  for (let y = 0; y + by <= height; y += by) {
    for (let x = 0; x + by <= width; x += by) {
      const sum = [0, 0, 0, 0]
      for (let dy = 0; dy < by; dy++) {
        for (let dx = 0; dx < by; dx++) {
          for (let c = 0; c < 4; c++) sum[c] += px[((y + dy) * width + x + dx) * 4 + c]
        }
      }
      out.push(sum.map((v) => v / by / by))
    }
  }
  return out
}

describe('colours under see-through edges', () => {
  const cut = drawn(W, H, (x, y) => {
    const a = soft[y * W + x]
    return a === 0 ? [0, 0, 0, 0] : [...RED, a]
  })

  test('made smaller without care, no edge gets darker', () => {
    const dark = careless(cut.toRgba(), W, 4).filter((p) => p[3] > 0 && p[0] < 190)
    expect(dark.length).toBeGreaterThan(50)
    const filled = after(cut, bleedEdges(cut, { distance: 8 }))
    for (const by of [2, 4, 8]) {
      for (const p of careless(filled.toRgba(), W, by)) expect(p.slice(0, 3)).toEqual([...RED])
    }
    expect(differences(alphas(filled), alphas(cut))).toBe(0)
  })

  test('the same as a slow second way; visible pixels stay as they are', () => {
    const w = 300
    const px = photoGrid(w, 60).toRgba()
    for (let i = 0; i < w * 60; i++) {
      const inside = Math.hypot((i % w) - 240, Math.floor(i / w) - 30) < 18
      if (!inside) px[i * 4 + 3] = 0
    }
    const grid = TileGrid.fromRgba(px, w, 60)
    for (const distance of [1, 2, 25]) {
      const filled = after(grid, bleedEdges(grid, { distance, rest: 'keep' }))
      expect(differences(filled.toRgba(), slowSpread(px, w, distance))).toBe(0)
    }
    expectTileByTile(grid, (keys) => bleedEdges(grid, { distance: 25 }, null, keys))
  })

  test('far out lies the average, in one shared tile', () => {
    const grid = new TileGrid(1024, 1024)
    grid.tiles.set(keyOf(0, 0), firstTile(photoGrid(256, 256)))
    const edit = bleedEdges(grid, { distance: 4 })
    const filled = after(grid, edit)
    const average = averageColor(grid) ?? [0, 0, 0]
    expect(filled.colorAt(900, 900)).toEqual([...average, 0])
    expect(filled.tiles.get(keyOf(3, 3))).toBe(filled.tiles.get(keyOf(2, 3)))
    applyEdit(filled, edit, 'undo')
    expect(filled.tiles.size).toBe(1)
  })

  test('weak pixels too when asked, and only in the selection', () => {
    const grid = TileGrid.fromRgba(
      Uint8ClampedArray.of(100, 100, 100, 255, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0),
      4,
      1
    )
    const row = (settings: Parameters<typeof bleedEdges>[1], picked: Mask | null = null) => [
      ...after(grid, bleedEdges(grid, settings, picked)).toRgba()
    ]
    const strong = row({ solid: 10, distance: 2, rest: 'keep' })
    expect(strong).toEqual([100, 100, 100, 255, 100, 100, 100, 9, 100, 100, 100, 0, 0, 0, 0, 0])
    const last = Mask.fromDense(Uint8Array.of(0, 0, 0, 255), 4, 1)
    expect(row({ solid: 10, distance: 3 }, last).slice(4)).toEqual([
      0, 0, 0, 9, 0, 0, 0, 0, 100, 100, 100, 0
    ])
  })

  test('nothing to do: opaque, empty, one pixel', () => {
    expect(bleedEdges(photoGrid(W, H, false)).after.size).toBe(0)
    expect(bleedEdges(new TileGrid(W, H)).after.size).toBe(0)
    expect(bleedEdges(plainGrid(1, 1, [1, 2, 3, 4])).after.size).toBe(0)
    const nothing = new Uint32Array(0)
    spreadColors(nothing, new Uint8Array(0), 0, 5)
    expect(nothing.length).toBe(0)
  })
})

const firstTile = (grid: TileGrid): Tile => {
  const tile = grid.tiles.get(keyOf(0, 0))
  if (!tile) throw new Error('No tile')
  return tile
}

describe('trimming', () => {
  test('to what can be seen, with a margin, and cut exactly', () => {
    const box = rectangleMask(700, 600, { x0: 250, y0: 260, x1: 520, y1: 300 })
    const values = box.dense()
    const px = photoGrid(700, 600, false).toRgba()
    for (let i = 0; i < values.length; i++) px[i * 4 + 3] = values[i]
    const grid = TileGrid.fromRgba(px, 700, 600)
    expect(contentBox(grid)).toEqual({ x0: 250, y0: 260, x1: 520, y1: 300 })
    expect(contentBox(grid, { margin: 255 })).toEqual({ x0: 0, y0: 5, x1: 700, y1: 555 })
    const cut = cropPixels(grid, { x0: 249, y0: 255, x1: 530, y1: 310 })
    expect([cut.width, cut.height]).toEqual([281, 55])
    for (let y = 0; y < 55; y++) {
      for (let x = 0; x < 281; x += 7) {
        expect(cut.colorAt(x, y)).toEqual(grid.colorAt(x + 249, y + 255))
      }
    }
    expect(cropMask(box, { x0: 250, y0: 260, x1: 520, y1: 300 }).equals(Mask.all(270, 40))).toBe(
      true
    )
  })

  test('by a colour, with some tolerance, and by weak alpha', () => {
    const grid = drawn(300, 20, (x, y) => {
      if (x === 270 && y === 3) return [0, 0, 0, 255]
      if (x === 5 && y === 9) return [250, 255, 255, 255]
      return y === 19 ? [0, 0, 0, 0] : [255, 255, 255, 255]
    })
    const dot = { x0: 270, y0: 3, x1: 271, y1: 4 }
    expect(contentBox(grid, { by: 'color', tolerance: 5 })).toEqual(dot)
    expect(contentBox(grid, { by: 'color' })).toEqual({ x0: 5, y0: 3, x1: 271, y1: 10 })
    expect(contentBox(grid)).toEqual({ x0: 0, y0: 0, x1: 300, y1: 19 })
    expect(contentBox(plainGrid(9, 9, [1, 1, 1, 6]), { tolerance: 6 })).toBe(null)
  })

  test('nothing there gives null; a box outside is refused', () => {
    expect(contentBox(new TileGrid(9, 9))).toBe(null)
    expect(contentBox(plainGrid(1, 1, [1, 1, 1, 1]))).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 })
    expect(() => cropPixels(new TileGrid(9, 9), { x0: 9, y0: 0, x1: 12, y1: 3 })).toThrow(
      RangeError
    )
  })
})
