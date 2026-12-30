import { describe, expect, test } from 'bun:test'

import { applyEdit } from '#pixels/edit'
import { maskFromAlpha } from '#pixels/mask/alpha'
import { Mask } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import type { Brush } from '#pixels/stroke/brush'
import { Stroke } from '#pixels/stroke/stroke'
import { TileGrid } from '#pixels/tiles'

import { differences, photo, photoGrid, plainGrid } from '../helpers'

const W = 700
const H = 500
const brush: Brush = {
  size: 60,
  hardness: 0.5,
  flow: 0.3,
  opacity: 0.6,
  spacing: 0.1,
  color: [255, 0, 0]
}
const pencil: Brush = { ...brush, pencil: true, size: 1, flow: 1, opacity: 1 }

function wave(stroke: Stroke, every = 1): void {
  for (let i = 0; i < 40; i++) {
    stroke.add(20 + i * 16, 250 + Math.sin(i) * 100, 0.3 + (i % 7) / 10)
    if (i % every === 0) stroke.flush()
  }
}

/** Every painted pixel as "x,y". */
function painted(grid: TileGrid): string[] {
  const out: string[] = []
  const px = grid.toRgba()
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] > 0) out.push(`${(i / 4) % grid.width},${Math.floor(i / 4 / grid.width)}`)
  }
  return out
}

const alphaAt = (grid: TileGrid, x: number, y: number) => grid.colorAt(x, y)[3]

test('undo, redo and cancel give the exact bytes', () => {
  const px = photo(W, H)
  const kinds: Partial<Brush>[] = [
    {},
    { erase: true },
    { blend: 'MULTIPLY', pressureSize: true },
    { lockAlpha: true, blend: 'LUMINOSITY' },
    { pencil: true, size: 9 }
  ]
  for (const kind of kinds) {
    const grid = TileGrid.fromRgba(px, W, H)
    const stroke = new Stroke(grid, { ...brush, ...kind })
    wave(stroke)
    const edit = stroke.finish()
    const after = grid.toRgba()
    expect(differences(after, px)).toBeGreaterThan(1000)
    applyEdit(grid, edit, 'undo')
    expect(differences(grid.toRgba(), px)).toBe(0)
    applyEdit(grid, edit, 'redo')
    expect(differences(grid.toRgba(), after)).toBe(0)
    applyEdit(grid, edit, 'undo')
    const second = new Stroke(grid, { ...brush, ...kind })
    wave(second)
    second.cancel()
    expect(differences(grid.toRgba(), px)).toBe(0)
  }
})

test('a stroke is the same however often it is shown, and never passes its opacity', () => {
  const run = (every: number) => {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, { ...brush, flow: 0.5 })
    for (let i = 0; i < 60; i++) {
      stroke.add(100 + (i % 20) * 20, 200)
      if (i % every === 0) stroke.flush()
    }
    stroke.finish()
    return grid.toRgba()
  }
  const often = run(1)
  expect(differences(often, run(1000))).toBe(0)
  const most = often.reduce((a, v, i) => (i % 4 === 3 ? Math.max(a, v) : a), 0)
  expect(most).toBeGreaterThan(145)
  expect(most).toBeLessThanOrEqual(153)
})

test('one hard dab is a round disc of the right size with a soft rim of one pixel', () => {
  for (const size of [5, 40, 301]) {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, { ...brush, size, hardness: 1, flow: 1, opacity: 1 })
    stroke.add(350.5, 250.5)
    stroke.finish()
    let area = 0
    const px = grid.toRgba()
    for (let i = 3; i < px.length; i += 4) area += px[i] / 255
    expect(Math.abs(area / (Math.PI * (size / 2) ** 2) - 1)).toBeLessThan(0.02)
    expect(alphaAt(grid, 350, 250)).toBe(255)
    expect(alphaAt(grid, 350 + Math.ceil(size / 2) + 1, 250)).toBe(0)
  }
})

test('a flat turned tip is as wide, as high and as large as asked', () => {
  const grid = new TileGrid(W, H)
  const tip = { ...brush, size: 200, hardness: 1, flow: 1, opacity: 1, roundness: 0.25, angle: 90 }
  const stroke = new Stroke(grid, tip)
  stroke.add(350, 250)
  stroke.finish()
  expect([alphaAt(grid, 350, 160), alphaAt(grid, 350, 340)]).toEqual([255, 255])
  expect([alphaAt(grid, 380, 250), alphaAt(grid, 320, 250)]).toEqual([0, 0])
  const px = grid.toRgba()
  let area = 0
  for (let i = 3; i < px.length; i += 4) area += px[i] / 255
  expect(Math.abs(area / (Math.PI * 100 * 25) - 1)).toBeLessThan(0.02)
  // 45 degrees clockwise: from the top left to the bottom right.
  const turned = new TileGrid(W, H)
  const second = new Stroke(turned, { ...tip, angle: 45 })
  second.add(350, 250)
  second.finish()
  expect([alphaAt(turned, 410, 310), alphaAt(turned, 410, 190)]).toEqual([255, 0])
})

describe('pencil', () => {
  test('a 1 px line has one pixel per step, no gaps, only full pixels', () => {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, pencil)
    stroke.line({ x: 10.7, y: 20.2 }, { x: 60.1, y: 41.9 })
    stroke.finish()
    const got = painted(grid)
    expect(got.length).toBe(51)
    expect(got[0]).toBe('10,20')
    expect(got.at(-1)).toBe('60,41')
    const px = grid.toRgba()
    expect(px.every((v, i) => i % 4 !== 3 || v === 0 || v === 255)).toBe(true)
  })

  test('single clicks fill whole pixels in every small size', () => {
    const count = (size: number) => {
      const grid = new TileGrid(W, H)
      const stroke = new Stroke(grid, { ...pencil, size })
      stroke.add(30.5, 30.5)
      stroke.finish()
      return painted(grid)
    }
    expect(count(1)).toEqual(['30,30'])
    expect(count(2).length).toBe(4)
    expect(count(3).length).toBe(9)
    expect(count(4).length).toBe(12)
  })

  test('a line made of many points is the line made of two', () => {
    const run = (points: number) => {
      const grid = new TileGrid(W, H)
      const stroke = new Stroke(grid, { ...pencil, size: 3 })
      for (let i = 0; i <= points; i++) stroke.add(20.5 + (300 * i) / points, 99.5)
      stroke.finish()
      return grid.toRgba()
    }
    expect(differences(run(1), run(300))).toBe(0)
  })

  test('half covered paint does not pile up along the line', () => {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, { ...pencil, size: 8, opacity: 0.5 })
    stroke.line({ x: 50, y: 50 }, { x: 200, y: 90 })
    stroke.finish()
    const values = new Set(grid.toRgba().filter((_, i) => i % 4 === 3))
    expect([...values].sort((a, b) => a - b)).toEqual([0, 128])
  })

  test('erasing with it clears exactly', () => {
    const grid = plainGrid(100, 100, [1, 2, 3, 255])
    const stroke = new Stroke(grid, { ...pencil, erase: true })
    stroke.line({ x: 0.5, y: 5.5 }, { x: 99.5, y: 5.5 })
    stroke.finish()
    const px = grid.toRgba()
    for (let x = 0; x < 100; x++) expect(px[(5 * 100 + x) * 4 + 3]).toBe(0)
    expect(px.filter((v, i) => i % 4 === 3 && v === 0).length).toBe(100)
  })
})

test('painting through a selection touches nothing outside it, and half where it is half', () => {
  const px = photo(W, H)
  const grid = TileGrid.fromRgba(px, W, H)
  const selection = ellipseMask(W, H, { x0: 200, y0: 150, x1: 500, y1: 350 })
  const stroke = new Stroke(grid, { ...brush, size: 400, flow: 1, opacity: 1 }, selection)
  stroke.line({ x: 0, y: 250 }, { x: 700, y: 250 })
  stroke.finish()
  const out = grid.toRgba()
  let outside = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (selection.at(x, y) > 0) continue
      const o = (y * W + x) * 4
      for (let c = 0; c < 4; c++) if (px[o + c] !== out[o + c]) outside++
    }
  }
  expect(outside).toBe(0)
  expect(grid.colorAt(350, 250)).toEqual([255, 0, 0, 255])

  const half = Mask.fromRows(W, H, { x0: 0, y0: 0, x1: W, y1: H }, (_y, row) => {
    row.fill(128)
  })
  const plain = new TileGrid(W, H)
  const through = new Stroke(plain, { ...brush, hardness: 1, flow: 1, opacity: 1 }, half)
  through.add(300, 300)
  through.finish()
  expect(alphaAt(plain, 300, 300)).toBe(128)
})

test('a stroke that changes nothing is an empty step', () => {
  const grid = photoGrid(W, H)
  const tiles = new Map(grid.tiles)
  const outside = rectangleMask(W, H, { x0: 0, y0: 0, x1: 10, y1: 10 })
  const stroke = new Stroke(grid, brush, outside)
  stroke.line({ x: 300, y: 300 }, { x: 600, y: 300 })
  expect(stroke.finish().after.size).toBe(0)
  const blank = new TileGrid(W, H)
  const eraser = new Stroke(blank, { ...brush, erase: true })
  wave(eraser)
  expect(eraser.finish().after.size).toBe(0)
  expect(blank.tiles.size).toBe(0)
  expect([...grid.tiles]).toEqual([...tiles])
})

test('the pen presses on size, opacity and flow, each by itself', () => {
  const dab = (change: Partial<Brush>, pressure: number) => {
    const grid = new TileGrid(W, H)
    const tip = { ...brush, size: 100, hardness: 1, flow: 1, opacity: 1, ...change }
    const stroke = new Stroke(grid, tip)
    stroke.add(300, 300, pressure)
    stroke.finish()
    return grid
  }
  const size = dab({ pressureSize: true }, 0.5)
  expect([alphaAt(size, 320, 300), alphaAt(size, 330, 300)]).toEqual([255, 0])
  expect(alphaAt(dab({ pressureFlow: true }, 0.5), 300, 300)).toBe(128)
  expect(alphaAt(dab({ pressureOpacity: true }, 0.5), 300, 300)).toBe(128)
  const many = (change: Partial<Brush>) => {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, { ...brush, hardness: 1, flow: 1, opacity: 1, ...change })
    stroke.add(100, 300, 0.5)
    stroke.add(500, 300, 0.5)
    stroke.finish()
    return alphaAt(grid, 300, 300)
  }
  expect(many({ pressureFlow: true })).toBeGreaterThan(250)
  expect(many({ pressureOpacity: true })).toBe(128)
})

describe('smoothing', () => {
  const zigzag = (change: Partial<Brush>) => {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, { ...pencil, ...change })
    for (let i = 0; i <= 60; i++) stroke.add(50 + i * 5, 250 + (i % 2 === 0 ? 10 : -10))
    stroke.finish()
    const box = maskFromAlpha(grid).bounds()
    return { high: box ? box.y1 - box.y0 - 1 : 0, end: box ? box.x1 - 1 : 0 }
  }

  test('the average flattens a shaking hand and still ends at the pen', () => {
    expect(zigzag({}).high).toBe(20)
    const smooth = zigzag({ average: 12 })
    expect(smooth.high).toBeLessThan(12)
    expect(smooth.end).toBe(350)
  })

  test('the pulled string ignores small moves and trails by its length', () => {
    const grid = new TileGrid(W, H)
    const stroke = new Stroke(grid, { ...pencil, string: 30 })
    stroke.add(100.5, 100.5)
    stroke.add(120.5, 100.5)
    stroke.add(110.5, 115.5)
    stroke.flush()
    expect(painted(grid)).toEqual(['100,100'])
    stroke.add(200.5, 100.5)
    stroke.finish()
    const got = painted(grid)
    expect(got.at(-1)).toBe('170,100')
    expect(zigzag({ string: 30 }).high).toBeLessThan(12)
  })
})
