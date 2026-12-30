import { describe, expect, test } from 'bun:test'

import { applyEdit } from '#pixels/edit'
import { bucketFill, fillPixels } from '#pixels/fill/fill'
import { gradientFill, type Gradient, type GradientShape } from '#pixels/fill/gradient'
import { rectangleMask } from '#pixels/mask/shapes'
import { TileGrid } from '#pixels/tiles'
import { deletePixels } from '#pixels/transform/lift'

import { differences, photo, photoGrid, plainGrid } from '../helpers'

const W = 700
const H = 500
const red = { color: [250, 20, 30], opacity: 1 } as const

describe('fill and delete', () => {
  test('fills exactly the selection, and undo gives the old bytes', () => {
    const px = photo(W, H)
    const grid = TileGrid.fromRgba(px, W, H)
    const box = { x0: 100, y0: 60, x1: 600, y1: 300 }
    const edit = fillPixels(grid, red, rectangleMask(W, H, box))
    expect(differences(grid.toRgba(), px)).toBe(0)
    applyEdit(grid, edit, 'redo')
    const now = grid.toRgba()
    let wrong = 0
    for (let i = 0; i < px.length; i += 4) {
      const x = (i / 4) % W
      const y = Math.floor(i / 4 / W)
      const inside = x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1
      const want = inside ? [250, 20, 30, 255] : px.subarray(i, i + 4)
      if (differences(now.subarray(i, i + 4), want) > 0) wrong++
    }
    expect(wrong).toBe(0)
    applyEdit(grid, edit, 'undo')
    expect(differences(grid.toRgba(), px)).toBe(0)
  })

  test('fills the whole picture, half see-through too, and nothing past its border', () => {
    const grid = new TileGrid(W, H)
    applyEdit(grid, fillPixels(grid, { ...red, opacity: 0.5 }), 'redo')
    const px = grid.toRgba()
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] !== 250 || Math.abs(px[i + 3] - 128) > 1) throw new Error(`pixel ${i / 4} is wrong`)
    }
    const last = grid.tiles.get(65536 * (32768 + 1) + 32768 + 2)
    expect(last?.subarray((700 - 512) * 4, 256 * 4).every((v) => v === 0)).toBe(true)
  })

  test('filling with what is already there is no change', () => {
    const grid = plainGrid(W, H, [250, 20, 30, 255])
    expect(fillPixels(grid, red).after.size).toBe(0)
  })

  test('delete empties the selection and gives whole tiles back', () => {
    const grid = photoGrid(W, H, false)
    const edit = deletePixels(grid, rectangleMask(W, H, { x0: 0, y0: 0, x1: 300, y1: H }))
    applyEdit(grid, edit, 'redo')
    expect(grid.colorAt(299, 250)[3]).toBe(0)
    expect(grid.colorAt(300, 250)[3]).toBe(255)
    expect(grid.tiles.size).toBe(4)
  })
})

describe('bucket', () => {
  test('fills what is joined, or everywhere, and only within the selection', () => {
    const grid = plainGrid(W, H, [255, 255, 255, 255])
    applyEdit(
      grid,
      fillPixels(
        grid,
        { color: [0, 0, 0], opacity: 1 },
        rectangleMask(W, H, { x0: 300, y0: 0, x1: 310, y1: H })
      ),
      'redo'
    )
    const count = (options: Parameters<typeof bucketFill>[4]) => {
      const copy = grid.clone()
      applyEdit(copy, bucketFill(copy, 5, 5, red, { soft: false, ...options }), 'redo')
      const px = copy.toRgba()
      let n = 0
      for (let i = 0; i < px.length; i += 4) if (px[i] === 250 && px[i + 1] === 20) n++
      return n
    }
    expect(count({ tolerance: 10 })).toBe(300 * H)
    expect(count({ tolerance: 10, contiguous: false })).toBe(690 * H)
    const selection = rectangleMask(W, H, { x0: 0, y0: 0, x1: 50, y1: 50 })
    expect(count({ tolerance: 10, selection })).toBe(2500)
  })

  test('looks at all layers when they are handed in, but paints on the one', () => {
    const layer = new TileGrid(W, H)
    const source = plainGrid(W, H, [255, 255, 255, 255])
    const box = rectangleMask(W, H, { x0: 100, y0: 100, x1: 200, y1: 200 })
    applyEdit(source, fillPixels(source, { color: [0, 0, 255], opacity: 1 }, box), 'redo')
    applyEdit(
      layer,
      bucketFill(layer, 150, 150, red, { tolerance: 0, soft: false, source }),
      'redo'
    )
    expect(layer.colorAt(100, 100)).toEqual([250, 20, 30, 255])
    expect(layer.colorAt(99, 100)).toEqual([0, 0, 0, 0])
    expect(source.colorAt(150, 150)).toEqual([0, 0, 255, 255])
    const other = new TileGrid(W, H + 1)
    expect(() => bucketFill(layer, 1, 1, red, { tolerance: 0, source: other })).toThrow(RangeError)
  })
})

describe('gradient', () => {
  const base: Gradient = {
    shape: 'line',
    from: { x: 100, y: 250 },
    to: { x: 600, y: 250 },
    stops: [
      { at: 0, color: [0, 0, 0], alpha: 1 },
      { at: 1, color: [200, 100, 50], alpha: 1 }
    ],
    opacity: 1
  }
  const drawn = (change: Partial<Gradient>, grid = new TileGrid(W, H)) => {
    applyEdit(grid, gradientFill(grid, { ...base, ...change }), 'redo')
    return grid
  }

  test('every shape has the right shade everywhere, within one step', () => {
    const turn = (dx: number, dy: number) => (Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1
    const shapes: Record<GradientShape, (dx: number, dy: number) => number> = {
      line: (dx) => dx / 200,
      mirrored: (dx) => Math.abs(dx) / 200,
      circle: (dx, dy) => Math.hypot(dx, dy) / 200,
      diamond: (dx, dy) => (Math.abs(dx) + Math.abs(dy)) / 200,
      angle: turn
    }
    for (const shape of Object.keys(shapes) as GradientShape[]) {
      const px = drawn({ shape, from: { x: 350, y: 250 }, to: { x: 550, y: 250 } }).toRgba()
      let far = 0
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const at = Math.min(1, Math.max(0, shapes[shape](x + 0.5 - 350, y + 0.5 - 250)))
          far = Math.max(far, Math.abs(px[(y * W + x) * 4] - 200 * at))
        }
      }
      expect(far).toBeLessThan(1.1)
    }
  })

  test('a turned line runs along its own direction', () => {
    const px = drawn({ from: { x: 0, y: 0 }, to: { x: 400, y: 400 } })
    expect(Math.abs(px.colorAt(200, 200)[0] - 100)).toBeLessThanOrEqual(1)
    expect(Math.abs(px.colorAt(390, 10)[0] - 100)).toBeLessThanOrEqual(1)
  })

  test('stops in any order, see-through ones, and full colour past both ends', () => {
    const stops = [
      { at: 1, color: [0, 0, 255], alpha: 0 },
      { at: 0.25, color: [255, 0, 0], alpha: 1 },
      { at: 0.5, color: [0, 255, 0], alpha: 1 }
    ] as const
    const grid = drawn({ stops })
    expect(grid.colorAt(10, 10)).toEqual([255, 0, 0, 255])
    expect(grid.colorAt(350, 10)[1]).toBeGreaterThan(250)
    expect(Math.abs(grid.colorAt(475, 10)[3] - 128)).toBeLessThanOrEqual(1)
    expect(grid.colorAt(650, 10)[3]).toBe(0)
  })

  test('the grain hides steps, stays put and does not shift the mean', () => {
    const stops = [
      { at: 0, color: [100, 100, 100], alpha: 1 },
      { at: 1, color: [104, 104, 104], alpha: 1 }
    ] as const
    const px = drawn({ stops }).toRgba()
    expect(differences(drawn({ stops }).toRgba(), px)).toBe(0)
    // At a fifth of the way between two shades, about a fifth of the pixels have the upper one.
    for (const x of [225, 125, 325]) {
      let sum = 0
      for (let y = 0; y < H; y++) for (let i = -5; i < 5; i++) sum += px[(y * W + x + i) * 4]
      expect(Math.abs(sum / (H * 10) - (100 + ((x - 100) / 500) * 4))).toBeLessThan(0.05)
    }
  })

  test('keeps to the selection and to locked see-through pixels, and undoes exactly', () => {
    const px = photo(W, H)
    px.fill(0, 0, W * 4 * 100)
    const grid = TileGrid.fromRgba(px, W, H)
    const box = rectangleMask(W, H, { x0: 50, y0: 50, x1: 300, y1: 300 })
    const edit = gradientFill(grid, { ...base, lockAlpha: true, blend: 'MULTIPLY' }, box)
    applyEdit(grid, edit, 'redo')
    const now = grid.toRgba()
    let wrong = 0
    let changed = 0
    for (let i = 0; i < px.length; i += 4) {
      const x = (i / 4) % W
      const y = Math.floor(i / 4 / W)
      const same = differences(now.subarray(i, i + 3), px.subarray(i, i + 3)) === 0
      if (now[i + 3] !== px[i + 3]) wrong++
      if (!same && (x < 50 || x >= 300 || y < 100 || y >= 300)) wrong++
      if (!same) changed++
    }
    expect(wrong).toBe(0)
    expect(changed).toBeGreaterThan(40000)
    applyEdit(grid, edit, 'undo')
    expect(differences(grid.toRgba(), px)).toBe(0)
  })

  test('a gradient without length or stops does nothing', () => {
    const grid = new TileGrid(W, H)
    expect(gradientFill(grid, { ...base, to: base.from }).after.size).toBe(0)
    expect(gradientFill(grid, { ...base, stops: [] }).after.size).toBe(0)
  })
})
