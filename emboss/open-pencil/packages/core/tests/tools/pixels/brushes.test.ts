import { afterAll, describe, expect, test } from 'bun:test'

import type { TileGrid } from '@open-pencil/pixels'

import { closeEditors, refused, rgba, setup, shownPixels } from './helpers'

afterAll(closeEditors)

const WIDTH = 200
const HEIGHT = 80
const across = [
  {
    points: [
      [10, 40],
      [190, 40]
    ]
  }
]

/** A blank picture to paint on, and how many of a column's pixels a call covers. */
async function setupPaper() {
  const document = setup(WIDTH, HEIGHT)
  const { call, id, editor } = document
  await call('edit_pixels', { id, action: 'delete' })
  const paint = async (args: Record<string, unknown>) => {
    await call('paint', { id, action: 'stroke', color: '#204080', size: 40, ...args })
    return shownPixels(editor, id)
  }
  return { ...document, paint }
}

function covered(grid: TileGrid, from: number, to: number): number {
  let count = 0
  for (let x = from; x < to; x++)
    for (let y = 0; y < grid.height; y++) if (grid.colorAt(x, y)[3] > 127) count++
  return count
}

describe('a brush with hairs', () => {
  test('covers less where it runs dry, and the same seed draws the same', async () => {
    const first = await setupPaper()
    const dry = await first.paint({ bristles: { dry: 0.8 }, strokes: across })
    expect(covered(dry, 20, 70)).toBeGreaterThan(covered(dry, 130, 180) * 1.5)
    const again = await setupPaper()
    expect(rgba(await again.paint({ bristles: { dry: 0.8 }, strokes: across }))).toEqual(rgba(dry))
    const other = await setupPaper()
    const seeded = await other.paint({ bristles: { dry: 0.8 }, strokes: across, seed: 2 })
    expect(rgba(seeded)).not.toEqual(rgba(dry))
  })

  test('lays its colours side by side, the first on its left', async () => {
    const { paint } = await setupPaper()
    const grid = await paint({
      bristles: { colors: ['#FF0000', '#0000FF'], dry: 0, count: 40 },
      strokes: across
    })
    const mean = (rows: [number, number]) => {
      const sum = [0, 0]
      for (let x = 60; x < 140; x++)
        for (let y = rows[0]; y < rows[1]; y++) {
          const [red, , blue, alpha] = grid.colorAt(x, y)
          sum[0] += red * alpha
          sum[1] += blue * alpha
        }
      return sum
    }
    const [redAbove, blueAbove] = mean([22, 32])
    const [redBelow, blueBelow] = mean([48, 58])
    expect(redAbove).toBeGreaterThan(blueAbove * 2)
    expect(blueBelow).toBeGreaterThan(redBelow * 2)
  })

  test('skips over the paper where the hand is quick', async () => {
    const { paint } = await setupPaper()
    const points = [
      [10, 40, 1, 0],
      [95, 40, 1, 0],
      [105, 40, 1, 1],
      [190, 40, 1, 1]
    ]
    const grid = await paint({ bristles: { dry: 0 }, strokes: [{ points }] })
    expect(covered(grid, 25, 85)).toBeGreaterThan(covered(grid, 115, 175) * 1.3)
  })

  test('turns in the hand from point to point, the short way', async () => {
    const { paint } = await setupPaper()
    const points = [
      [30, 40, 1, 0, 350],
      [170, 40, 1, 0, 90]
    ]
    const grid = await paint({
      bristles: { dry: 0, count: 60 },
      roundness: 0.2,
      strokes: [{ points }]
    })
    // Held along the stroke it draws a thin line, held across it a broad one.
    const height = (x: number) => covered(grid, x, x + 1)
    expect(height(60)).toBeLessThan(height(155) * 0.75)
    expect(height(80)).toBeLessThan(height(130))
    expect(height(155)).toBeGreaterThan(30)
  })

  test('takes speed and angle only with bristles, and an angle for all points or none', async () => {
    const { paint } = await setupPaper()
    const strokes = [
      {
        points: [
          [10, 40, 1, 0, 90],
          [190, 40]
        ]
      }
    ]
    const plain = await refused(() => paint({ strokes }))
    expect(plain.error).toContain('for a brush with bristles')
    const haired = await refused(() => paint({ strokes, bristles: {} }))
    expect(haired.error).toContain('every point')
  })

  test('erases with its hairs too', async () => {
    const { paint, call, id } = await setupPaper()
    await call('edit_pixels', { id, action: 'fill', color: '#FFFFFF' })
    const grid = await paint({
      color: undefined,
      erase: true,
      bristles: { dry: 0 },
      strokes: across
    })
    expect(covered(grid, 60, 140)).toBeLessThan(80 * HEIGHT * 0.7)
  })
})

describe('a tip made from a layer', () => {
  async function setupTip() {
    const document = await setupPaper()
    const { editor } = document
    const tip = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
      x: 500,
      width: 40,
      height: 10,
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
    })
    return { ...document, layer_id: tip.id }
  }

  test('leaves its shape at every step, in the colour of the brush', async () => {
    const { paint, layer_id } = await setupTip()
    const grid = await paint({ spacing: 1.5, tip: { layer_id }, strokes: across })
    // Marks 40 wide and 10 high, 60 pixels apart.
    expect(grid.colorAt(20, 40)).toEqual([32, 64, 128, 255])
    expect(grid.colorAt(20, 48)[3]).toBe(0)
    expect(grid.colorAt(40, 40)[3]).toBe(0)
    expect(grid.colorAt(70, 40)[3]).toBe(255)
  })

  test('turns along the stroke when asked', async () => {
    const { paint, layer_id } = await setupTip()
    const grid = await paint({
      spacing: 2,
      tip: { layer_id, follow: true },
      strokes: [
        {
          points: [
            [100, 30],
            [100, 50]
          ]
        }
      ]
    })
    expect(grid.colorAt(100, 15)[3]).toBe(255)
    expect(grid.colorAt(85, 30)[3]).toBe(0)
  })

  test('is not used together with bristles', async () => {
    const { call, id, layer_id } = await setupTip()
    const args = { id, action: 'stroke', color: '#000000', strokes: across, bristles: {} }
    const { error } = await refused(() => call('paint', { ...args, tip: { layer_id } }))
    expect(error).toContain('not both')
  })
})

test('a smooth stroke bends through its points', async () => {
  const strokes = [
    {
      points: [
        [20, 60],
        [100, 20],
        [180, 60]
      ]
    }
  ]
  const straight = await setupPaper()
  const sharp = await straight.paint({ size: 4, strokes })
  const bent = await setupPaper()
  const smooth = await bent.paint({ size: 4, strokes, smooth: true })
  for (const grid of [sharp, smooth]) expect(grid.colorAt(100, 20)[3]).toBe(255)
  expect(sharp.colorAt(60, 40)[3]).toBe(255)
  expect(smooth.colorAt(60, 40)[3]).toBe(0)
})

test('smudge drags colour along the stroke', async () => {
  const { paint, call, id, editor } = await setupPaper()
  await paint({
    size: 30,
    strokes: [
      {
        points: [
          [40, 10],
          [40, 70]
        ]
      }
    ]
  })
  expect((await shownPixels(editor, id)).colorAt(70, 40)[3]).toBe(0)
  const answer = await call('paint', {
    id,
    action: 'smudge',
    size: 20,
    strength: 0.95,
    strokes: [
      {
        points: [
          [40, 40],
          [100, 40]
        ]
      }
    ]
  })
  expect(answer.changed).toBe(true)
  const [red, green, blue, alpha] = (await shownPixels(editor, id)).colorAt(70, 40)
  expect(alpha).toBeGreaterThan(80)
  expect(blue).toBeGreaterThan(green)
  expect(green).toBeGreaterThan(red)
})
