import { expect, test } from 'bun:test'

import type { PaintBlend } from '#pixels/blend/modes'
import { Painter } from '#pixels/blend/paint'
import { QuickPainter } from '#pixels/blend/quick'
import { FULL_MASK_TILE } from '#pixels/mask/mask'
import { TILE_PIXELS, emptyTile } from '#pixels/tiles'

import { numbers } from '../helpers'
import { SKIA_BLENDS } from './skia'

const WHOLE = { x0: 0, y0: 0, x1: 256, y1: 256 }

/**
 * How far the preview's quick way is from the exact one for one paint: the most, the share of
 * values more than 8 off, and the mean. Colours count by how visible they are, as on the screen.
 */
function distance(blend: PaintBlend, change: { erase?: boolean; lockAlpha?: boolean }) {
  const next = numbers(11)
  const base = emptyTile()
  for (let i = 0; i < base.length; i++) base[i] = next() & 255
  for (let i = 3; i < base.length; i += 8) base[i] = 255
  const cover = Uint16Array.from({ length: TILE_PIXELS }, () => next() % 193)
  // The quick way gets the opacity as part of the cover.
  const mask = cover.map((v) => Math.round((v * 65535) / 192))
  const paint = { color: [200, 40, 90] as const, opacity: 0.75, blend, ...change }
  const exact = base.slice()
  new Painter(paint).apply(base, mask, FULL_MASK_TILE, exact, WHOLE)
  const quick = base.slice()
  const words = (px: Uint8ClampedArray<ArrayBuffer>) => new Int32Array(px.buffer)
  const painter = new QuickPainter(paint)
  for (let y = 0; y < 256; y++) {
    const row = cover.subarray(y * 256, y * 256 + 256)
    painter.row(words(base), words(quick), y * 256, row, 256)
  }
  let far = 0
  let many = 0
  let sum = 0
  for (let i = 0; i < base.length; i++) {
    const a = i | 3
    const off = i === a ? quick[i] - exact[i] : (quick[i] * quick[a] - exact[i] * exact[a]) / 255
    far = Math.max(far, Math.abs(off))
    sum += Math.abs(off)
    if (Math.abs(off) > 8) many++
  }
  return { far, many: many / base.length, mean: sum / base.length }
}

const modes: PaintBlend[] = ['NORMAL', 'LINEAR_BURN', 'LINEAR_DODGE']
for (const mode of Object.keys(SKIA_BLENDS) as (keyof typeof SKIA_BLENDS)[]) {
  if (!modes.includes(mode)) modes.push(mode)
}

for (const mode of modes) {
  test(`the preview's ${mode} is close to the exact one`, () => {
    for (const change of [{}, { lockAlpha: true }]) {
      const { far, many, mean } = distance(mode, change)
      expect(mean).toBeLessThan(0.3)
      // Saturation tears nearly grey pixels apart: one step in, and another colour comes out.
      // The preview has 64 steps a channel there, so a few such pixels may be far off.
      if (mode === 'SATURATION') expect(many).toBeLessThan(0.001)
      else expect(far).toBeLessThan(8)
    }
  })
}

test('the eraser of the preview is close to the exact one', () => {
  const { far, mean } = distance('NORMAL', { erase: true })
  expect(mean).toBeLessThan(0.3)
  expect(far).toBeLessThan(4)
})
