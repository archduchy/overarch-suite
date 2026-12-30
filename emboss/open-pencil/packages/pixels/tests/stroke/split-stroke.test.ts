import { describe, expect, test } from 'bun:test'

import { applyEdit } from '#pixels/edit'
import type { Mask } from '#pixels/mask/mask'
import { ellipseMask } from '#pixels/mask/shapes'
import { shrinkMask } from '#pixels/mask/shrink'
import { DabPath, type Brush } from '#pixels/stroke/brush'
import { StrokePreview } from '#pixels/stroke/preview'
import { SplitStroke } from '#pixels/stroke/split-stroke'
import { Stroke } from '#pixels/stroke/stroke'
import { TileGrid } from '#pixels/tiles'
import { WorkerPool } from '#pixels/worker/pool'

import { differences, photo, photoGrid } from '../helpers'
import { withWorkers } from '../worker/pool'

const brush: Brush = {
  size: 1000,
  hardness: 0,
  flow: 0.6,
  opacity: 0.8,
  spacing: 0.1,
  color: [200, 40, 90]
}

interface Drawing {
  add(x: number, y: number, pressure?: number): void
}

function draw(stroke: Drawing, size: number, frame: () => void = () => undefined): void {
  for (let i = 0; i <= 30; i++) {
    const x = size * 0.1 + (size * 0.8 * i) / 30
    stroke.add(x, size * (0.5 + 0.3 * Math.sin(i / 5)), 0.4 + (i % 9) / 15)
    frame()
  }
}

describe('workers give the very bytes of the slow way', () => {
  const kinds: [string, Partial<Brush>, boolean][] = [
    ['1000 px soft', {}, false],
    ['2000 px soft', { size: 2000 }, false],
    [
      '2000 px hard, multiplied, through a selection',
      { size: 2000, hardness: 1, blend: 'MULTIPLY' },
      true
    ],
    [
      '1000 px flat eraser with pressure',
      { erase: true, roundness: 0.4, angle: 30, pressureSize: true, pressureFlow: true },
      true
    ],
    ['1500 px pencil, smoothed', { size: 1500, pencil: true, average: 5 }, false]
  ]
  for (const [name, change, selected] of kinds) {
    test(name, async () => {
      const side = 2300
      const tip = { ...brush, ...change }
      const px = photo(side, side, change.erase ?? false)
      const selection = selected
        ? ellipseMask(side, side, { x0: 200, y0: 300, x1: 2100, y1: 1900 })
        : null
      const slow = TileGrid.fromRgba(px, side, side)
      const plain = new Stroke(slow, tip, selection)
      draw(plain, side)
      plain.finish()
      await withWorkers(3, async (pool) => {
        const grid = TileGrid.fromRgba(px, side, side)
        const stroke = new SplitStroke(grid, tip, selection, pool)
        draw(stroke, side, () => stroke.flush())
        const edit = await stroke.finish()
        expect(differences(grid.toRgba(), px)).toBe(0)
        applyEdit(grid, edit, 'redo')
        expect(differences(grid.toRgba(), slow.toRgba())).toBe(0)
        applyEdit(grid, edit, 'undo')
        expect(differences(grid.toRgba(), px)).toBe(0)
      })
    })
  }

  test('cancel leaves nothing behind and the workers go on', async () => {
    await withWorkers(2, async (pool) => {
      const grid = photoGrid(900, 900, false)
      const level = grid.clone()
      const first = new SplitStroke(grid, brush, null, pool, { level, scale: 1 })
      draw(first, 900, () => first.flush())
      expect(differences(level.toRgba(), grid.toRgba())).toBeGreaterThan(0)
      first.cancel()
      expect(differences(level.toRgba(), grid.toRgba())).toBe(0)
      const second = new SplitStroke(grid, brush, null, pool)
      draw(second, 900)
      expect((await second.finish()).after.size).toBe(16)
    })
  })
})

/** The picture at half the size, as a view would show it. All pixels must be solid. */
function halve(grid: TileGrid): TileGrid {
  const w = grid.width >> 1
  const h = grid.height >> 1
  const px = grid.toRgba()
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (2 * y * grid.width + 2 * x) * 4
      for (let c = 0; c < 4; c++) {
        const below = s + grid.width * 4 + c
        out[(y * w + x) * 4 + c] = (px[s + c] + px[s + 4 + c] + px[below] + px[below + 4]) / 4
      }
    }
  }
  return TileGrid.fromRgba(out, w, h)
}

/** A smooth picture: noise would hide a preview that is a little off. */
function smooth(side: number): TileGrid {
  const px = new Uint8ClampedArray(side * side * 4)
  for (let i = 0; i < side * side; i++) {
    const x = i % side
    const y = Math.floor(i / side)
    px.set([(x * 255) / side, (y * 255) / side, 255 - (x * 200) / side, 255], i * 4)
  }
  return TileGrid.fromRgba(px, side, side)
}

test('without workers it says so instead of painting nothing', () => {
  const none = new WorkerPool([])
  expect(() => new SplitStroke(new TileGrid(9, 9), brush, null, none)).toThrow(RangeError)
})

describe('the preview looks like the finished stroke', () => {
  const kinds: [string, Partial<Brush>, boolean][] = [
    ['soft', {}, false],
    ['half hard, multiplied', { hardness: 0.5, blend: 'MULTIPLY' }, false],
    ['hard', { hardness: 1 }, false],
    ['luminosity through a selection', { blend: 'LUMINOSITY' }, true],
    ['linear burn', { blend: 'LINEAR_BURN' }, false],
    ['eraser', { erase: true }, false],
    ['pencil', { pencil: true, size: 601 }, false]
  ]
  for (const [name, change, selected] of kinds) {
    test(name, () => {
      const side = 1600
      const tip = { ...brush, ...change }
      for (const scale of [1, 0.5]) {
        const grid = smooth(side)
        let level = scale === 1 ? grid.clone() : halve(grid)
        const selection = selected
          ? ellipseMask(side, side, { x0: 200, y0: 300, x1: 1400, y1: 1500 })
          : null
        const small: Mask | null = scale === 1 ? selection : selection && shrinkMask(selection, 1)
        const preview = new StrokePreview({ level, scale, selection: small }, tip)
        const stroke = new Stroke(grid, tip, selection)
        const dabs: Drawing = {
          add: (x, y, pressure) => {
            stroke.add(x, y, pressure)
          }
        }
        draw(dabs, side)
        const path = new DabPath(tip)
        draw({ add: (x, y, pressure = 1) => path.add({ x, y, pressure }) }, side, () => {
          preview.stamp(path.take())
          preview.flush()
        })
        path.finish()
        preview.stamp(path.take())
        preview.flush()
        stroke.finish()
        const shown = level.toRgba()
        level = scale === 1 ? grid : halve(grid)
        const real = level.toRgba()
        let sum = 0
        let far = 0
        for (let i = 0; i < real.length; i++) {
          const off = Math.abs(real[i] - shown[i])
          sum += off
          if (off > 12) far++
        }
        expect(sum / real.length).toBeLessThan(1)
        expect(far / real.length).toBeLessThan(0.002)
      }
    })
  }

  test('only the visible part is drawn, and a budget leaves the rest for later', () => {
    const grid = smooth(1600)
    const start = grid.toRgba()
    const view = { x0: 400, y0: 300, x1: 1300, y1: 900 }
    const preview = new StrokePreview({ level: grid, scale: 1, view }, brush)
    preview.stamp(Float64Array.of(800, 700, 500, 1, 1))
    const first = preview.flush(0)
    expect(first.size).toBe(1)
    expect(preview.unfinished).toBe(true)
    while (preview.unfinished) preview.flush(0)
    const now = grid.toRgba()
    let outside = 0
    for (let i = 0; i < now.length; i++) {
      const x = (i >> 2) % 1600
      const y = Math.floor((i >> 2) / 1600)
      const inside = x >= view.x0 && x < view.x1 && y >= view.y0 && y < view.y1
      if (!inside && now[i] !== start[i]) outside++
    }
    expect(outside).toBe(0)
    const whole = smooth(1600)
    const other = new StrokePreview({ level: whole, scale: 1, view }, brush)
    other.stamp(Float64Array.of(800, 700, 500, 1, 1))
    other.flush()
    expect(differences(whole.toRgba(), now)).toBe(0)
    preview.end()
    expect(differences(grid.toRgba(), start)).toBe(0)
  })
})
