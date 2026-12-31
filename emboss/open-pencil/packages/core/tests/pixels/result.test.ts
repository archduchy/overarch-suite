import { afterAll, describe, expect, test } from 'bun:test'

import {
  Mask,
  Stroke,
  TileGrid,
  applyEdit,
  applyLayerMask,
  layerMask,
  type MaskSettings
} from '@open-pencil/pixels'

import { maskOfPicture } from '#core/pixels/recipe/parts'
import { makeResult, resultNow, type ResultInputs } from '#core/pixels/recipe/result'

import { patternPixels, rgbaOf } from './helpers'
import { startWorkers, stopWorkers } from './workers'

afterAll(stopWorkers)

const [WIDTH, HEIGHT] = [900, 700]

/** A mask that shows the left part, its edge soft enough to be worked out. */
function greyMask(): TileGrid {
  const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let at = 0; at < rgba.length; at += 4) {
    const value = Math.min(255, Math.max(0, 700 - ((at / 4) % WIDTH)))
    rgba.set([value, value, value, 255], at)
  }
  return TileGrid.fromRgba(rgba, WIDTH, HEIGHT)
}

/** A copy with a grey stroke on it. */
function strokeOn(grid: TileGrid, x: number, y: number): TileGrid {
  const out = grid.clone()
  const stroke = new Stroke(out, {
    size: 60,
    hardness: 0.5,
    flow: 1,
    opacity: 1,
    spacing: 0.1,
    color: [40, 40, 40]
  })
  stroke.add(x, y)
  stroke.add(x + 40, y + 10)
  stroke.finish()
  return out
}

const settings = (more: Partial<MaskSettings> = {}): MaskSettings =>
  layerMask(new Mask(1, 1), more).settings

/** What the engine makes of the same parts in one go. */
function engines({ source, mask, settings: how }: ResultInputs): Uint8Array {
  const out = source.clone()
  if (mask && how) applyEdit(out, applyLayerMask(out, layerMask(maskOfPicture(mask), how)), 'redo')
  return rgbaOf(out)
}

const looks: [string, MaskSettings][] = [
  ['a hard edge', settings()],
  ['a soft edge', settings({ feather: 20 })],
  ['a mask half as strong', settings({ density: 0.5 })],
  ['a mask switched off', settings({ enabled: false })]
]

describe('the finished picture of a layer with a mask', () => {
  test.each(looks)(
    'is the same by workers, on the page and all at once, with %s',
    async (_n, how) => {
      const inputs = { source: patternPixels(WIDTH, HEIGHT), mask: greyMask(), settings: how }
      const made = engines(inputs)
      expect(rgbaOf(await makeResult(startWorkers(2), inputs))).toEqual(made)
      expect(rgbaOf(await makeResult(null, inputs))).toEqual(made)
      expect(resultNow(inputs)?.toRgba()).toEqual(new Uint8ClampedArray(made))
    }
  )

  test.each(looks)('is the same from the one before as from nothing, with %s', async (_n, how) => {
    const first = { source: patternPixels(WIDTH, HEIGHT), mask: greyMask(), settings: how }
    const known = { ...first, grid: await makeResult(null, first) }
    const changes: ResultInputs[] = [
      { ...first, source: strokeOn(first.source, 300, 300) },
      { ...first, mask: strokeOn(first.mask, 250, 250) },
      { ...first, source: strokeOn(first.source, 700, 90), mask: strokeOn(first.mask, 500, 500) },
      { ...first, settings: { ...how, density: 0.3 } },
      { ...first, mask: null, settings: null }
    ]
    for (const inputs of changes) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other, as strokes are
      expect(rgbaOf(await makeResult(null, inputs, known))).toEqual(engines(inputs))
      expect(resultNow(inputs, known)?.toRgba()).toEqual(new Uint8ClampedArray(engines(inputs)))
    }
  })

  test('keeps the tiles nothing changed in, so a stroke costs only its own', async () => {
    const first = { source: patternPixels(WIDTH, HEIGHT), mask: greyMask(), settings: settings() }
    const known = { ...first, grid: await makeResult(null, first) }
    const next = await makeResult(
      null,
      { ...first, source: strokeOn(first.source, 100, 100) },
      known
    )
    const kept = [...next.tiles].filter(([key, tile]) => known.grid.tiles.get(key) === tile)
    expect(next.tiles.size - kept.length).toBe(1)
  })

  test('is not worked out at once when that is much work, and not from another size', () => {
    const inputs = { source: patternPixels(WIDTH, HEIGHT), mask: greyMask(), settings: settings() }
    expect(resultNow(inputs, null, 3)).toBeNull()
    expect(resultNow({ ...inputs, settings: settings({ feather: 5 }) }, null, 100)).toBeNull()
    expect(() => resultNow({ ...inputs, mask: new TileGrid(10, 10) })).toThrow('another size')
  })
})
