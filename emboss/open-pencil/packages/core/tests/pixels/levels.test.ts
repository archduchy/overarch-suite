import { describe, expect, test } from 'bun:test'

import { TileGrid, keyOf } from '@open-pencil/pixels'

import { PictureLevels, wholeTiles } from '#core/pixels/show/levels'

import { patternPixels } from './helpers'

const picture = () => patternPixels(1100, 900)

/** The tiles of a level by their places, as plain bytes. */
const bytesAt = (levels: PictureLevels, n: number) =>
  new Map([...levels.level(n)].toSorted(([a], [b]) => a - b))

describe('the smaller copies of a picture', () => {
  test('have the same tiles when only some were asked for first', () => {
    const levels = new PictureLevels(picture())
    const [some, none] = [keyOf(1, 0), keyOf(40, 40)]
    const tile = levels.tilesAt(2).get(some)
    expect(tile).toBeDefined()
    expect(levels.tilesAt(2).get(none)).toBeUndefined()
    const whole = new PictureLevels(picture())
    expect(new Set(levels.keysAt(2))).toEqual(new Set(whole.level(2).keys()))
    expect(tile).toEqual(whole.level(2).get(some))
    for (const n of [1, 2, 3]) expect(bytesAt(levels, n)).toEqual(bytesAt(whole, n))
  })

  test('follow the picture where they were made and where they were not', () => {
    const grid = picture()
    const levels = new PictureLevels(grid)
    levels.tilesAt(2).get(keyOf(0, 0))
    const other = TileGrid.fromRgba(new Uint8Array(1100 * 900 * 4).fill(77), 1100, 900)
    const keys = [keyOf(1, 1), keyOf(3, 3), keyOf(4, 0)]
    for (const key of keys) grid.tiles.set(key, other.tiles.get(key) ?? new Uint8ClampedArray())
    grid.tiles.delete(keyOf(0, 3))
    levels.touch(wholeTiles([...keys, keyOf(0, 3)]))
    for (const n of [1, 2, 3]) {
      expect(bytesAt(levels, n)).toEqual(bytesAt(new PictureLevels(grid), n))
    }
  })

  test('are made bit by bit, and tell whether some are left', () => {
    const levels = new PictureLevels(picture())
    expect(levels.fill(1, performance.now() - 1)).toBe(false)
    expect(levels.fill(1, Number.POSITIVE_INFINITY)).toBe(true)
    expect(levels.fill(1, performance.now() - 1)).toBe(true)
    expect(levels.fill(0, 0)).toBe(true)
  })
})
