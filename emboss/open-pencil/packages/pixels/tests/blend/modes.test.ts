import { expect, test } from 'bun:test'

import { Composer } from '#pixels/blend/compose'
import type { PaintBlend } from '#pixels/blend/modes'
import { COVER, Painter } from '#pixels/blend/paint'
import { FULL_MASK_TILE } from '#pixels/mask/mask'
import { TILE_PIXELS, emptyTile } from '#pixels/tiles'

import { SKIA_BLENDS } from './skia'

const ONE = { x0: 0, y0: 0, x1: 1, y1: 1 }

function brushed(blend: PaintBlend, row: readonly number[], lockAlpha = false): number[] {
  const base = emptyTile()
  base.set(row.slice(4, 8))
  const out = base.slice()
  const mask = new Uint16Array(TILE_PIXELS)
  mask[0] = COVER
  const paint = { color: [row[0], row[1], row[2]] as const, opacity: row[3], blend, lockAlpha }
  new Painter(paint).apply(base, mask, FULL_MASK_TILE, out, ONE)
  return [...out.subarray(0, 4)]
}

function composed(blend: PaintBlend, row: readonly number[], lockAlpha = false): number[] {
  const px = Uint8ClampedArray.from(row.slice(4, 8))
  new Composer({ blend, lockAlpha }).put(px, 0, row[0], row[1], row[2], row[3])
  return [...px]
}

function expectNear(got: number[], want: readonly number[]): void {
  got.forEach((value, i) => expect(Math.abs(value - want[i])).toBeLessThanOrEqual(1))
}

test('every blend mode gives what the design canvas gives, over solid and half clear pixels', () => {
  const modes = Object.keys(SKIA_BLENDS) as (keyof typeof SKIA_BLENDS)[]
  expect(modes.length).toBe(16)
  for (const mode of modes) {
    for (const row of SKIA_BLENDS[mode]) {
      expectNear(brushed(mode, row), row.slice(8))
      expectNear(composed(mode, row), row.slice(8))
    }
  }
})

// The same values the canvas's own tests hold for its two linear modes.
test('linear dodge and burn match the design canvas', () => {
  const over = [51, 204, 178.5, 1, 153, 102, 51, 255]
  expectNear(brushed('LINEAR_DODGE', over), [204, 255, 229, 255])
  expectNear(brushed('LINEAR_BURN', over), [0, 51, 0, 255])
  const half = [51, 204, 178.5, 0.5, 153, 102, 51, 255]
  expectNear(brushed('LINEAR_DODGE', half), [179, 204, 140, 255])
  expectNear(brushed('LINEAR_BURN', half), [51, 76, 12, 255])
  const clear = [178.5, 51, 127.5, 0.5, 153, 153, 153, 128]
  expectNear(composed('LINEAR_DODGE', clear), [220, 137, 187, 192])
  expectNear(composed('LINEAR_BURN', clear), [136, 51, 103, 191])
})

test('locked see-through pixels keep their alpha and only change colour', () => {
  for (const mode of ['NORMAL', 'MULTIPLY', 'HUE', 'LINEAR_DODGE'] as const) {
    const row = [200, 40, 90, 0.7, 60, 180, 20, 77]
    const solid = brushed(mode, [200, 40, 90, 0.7, 60, 180, 20, 255])
    for (const got of [brushed(mode, row, true), composed(mode, row, true)]) {
      expect(got[3]).toBe(77)
      expectNear(got.slice(0, 3), solid.slice(0, 3))
    }
    expect(brushed(mode, [200, 40, 90, 1, 9, 8, 7, 0], true)).toEqual([9, 8, 7, 0])
  }
})

test('full cover and empty ground give exact bytes', () => {
  expect(composed('NORMAL', [13, 77, 201, 1, 1, 2, 3, 90])).toEqual([13, 77, 201, 255])
  for (let alpha = 1; alpha < 256; alpha++) {
    const got = composed('NORMAL', [13, 77, 201, alpha / 255, 1, 2, 3, 0])
    expect(got).toEqual([13, 77, 201, alpha])
  }
})
