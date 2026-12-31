import { describe, expect, test } from 'bun:test'

import { averageColor, averageInSlices, bleedEdges } from '#pixels/color/bleed'
import { removeFringe } from '#pixels/cutout/fringe'
import {
  CUTOUT_KINDS,
  bleedKind,
  fringeKind,
  layerMaskKind,
  refineKind,
  twoLinesKind
} from '#pixels/cutout/kinds'
import { applyLayerMask, layerMask, shownMask } from '#pixels/cutout/layer-mask'
import { refineMask } from '#pixels/cutout/refine'
import { TwoLineCutout, tilesAlong } from '#pixels/cutout/two-lines'
import { applyEdit, type TileEdit } from '#pixels/edit'
import { featherMask } from '#pixels/mask/feather'
import { FULL_MASK_TILE, Mask } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import { TileGrid, pixelsOf } from '#pixels/tiles'
import type { TileResult, WorkInputs, WorkKind } from '#pixels/work/kind'
import { isKind, kindOf } from '#pixels/work/kinds'
import { workTiles } from '#pixels/work/run'
import type { WorkerPool } from '#pixels/worker/pool'

import { oval, scene } from '../cutout/scenes'
import { differences, expectSamePixels, photoGrid } from '../helpers'
import { withOwnWorkers } from './workers'

const W = 900
const H = 700
const disc = ellipseMask(W, H, { x0: 60, y0: 40, x1: 860, y1: 640 })
const soft = featherMask(disc, 3)
const left = rectangleMask(W, H, { x0: 0, y0: 0, x1: 470, y1: H })
const photo = scene(soft, [180, 90, 60], [60, 110, 150], 5, 30)
const cut = after(photo, applyLayerMask(photo, layerMask(soft)))

function after(grid: TileGrid, edit: TileEdit): TileGrid {
  const out = grid.clone()
  applyEdit(out, edit, 'redo')
  return out
}

/** All the answers put into a copy of the picture and the mask they were made from. */
interface Made {
  picture: TileGrid
  mask: Mask
  results: Map<number, TileResult>
}

async function make<S>(
  pool: WorkerPool | null,
  kind: WorkKind<S>,
  settings: S,
  inputs: WorkInputs
): Promise<Made> {
  const from = Object.values(inputs.pictures).at(0) ?? inputs.masks.mask
  const { width, height } = from
  const picture = from instanceof TileGrid ? from.clone() : new TileGrid(width, height)
  const mask = new Mask(width, height)
  const old = 'mask' in inputs.masks && !(from instanceof TileGrid) ? inputs.masks.mask : null
  for (const [key, tile] of old?.tiles ?? []) mask.tiles.set(key, tile)
  const results = new Map<number, TileResult>()
  const keys = [...picture.allKeys()]
  await workTiles(pool, kind, settings, inputs, keys, (key, result) => {
    expect(results.has(key)).toBe(false)
    results.set(key, result)
    if (result.tile) picture.tiles.set(key, result.tile)
    if (result.tile === null) picture.tiles.delete(key)
    if (result.mask) mask.tiles.set(key, result.mask)
    if (result.mask === null) mask.tiles.delete(key)
  })
  expect(results.size).toBe(keys.length)
  return { picture, mask, results }
}

/** Which answers have a tile, none, or no change. */
const shapeOf = ({ results }: Made) =>
  [...results]
    .sort(([a], [b]) => a - b)
    .map(([key, { tile, mask }]) => {
      const say = (value: unknown) => (value ? 'tile' : String(value))
      return `${key} ${say(tile)} ${say(mask)} ${mask === FULL_MASK_TILE}`
    })

/** On the page, by one worker and by three: always the same bytes. Gives the page's answer. */
async function sameEverywhere<S>(
  pool: WorkerPool,
  kind: WorkKind<S>,
  given: unknown,
  inputs: WorkInputs
): Promise<Made> {
  const settings = kind.check(given)
  const stored = JSON.stringify(settings)
  expect(kind.check(JSON.parse(stored))).toEqual(settings)
  const here = await make(null, kind, settings, inputs)
  const there = await make(pool, kind, settings, inputs)
  expect(shapeOf(there)).toEqual(shapeOf(here))
  expectSamePixels(there.picture, here.picture)
  expect(there.mask.equals(here.mask)).toBe(true)
  expect(pool.openJobs).toBe(0)
  return here
}

const pictures = (picture: TileGrid) => ({ picture })

describe('each kind in real workers, on the page, and as its plain function', () => {
  test('layer-mask', async () => {
    await withOwnWorkers(3, async (pool) => {
      for (const given of [
        {},
        { feather: 20 },
        { feather: 2.5, density: 0.4 },
        { enabled: false }
      ]) {
        const layer = layerMask(disc, given)
        const inputs = { pictures: pictures(photo), masks: { mask: disc } }
        const made = await sameEverywhere(pool, layerMaskKind, given, inputs)
        expectSamePixels(made.picture, after(photo, applyLayerMask(photo, layer)))
        const alone = { pictures: {}, masks: { mask: disc } }
        const { mask } = await sameEverywhere(pool, layerMaskKind, given, alone)
        expect(mask.equals(shownMask(layer))).toBe(true)
      }
    })
  }, 60_000)

  test('refine', async () => {
    await withOwnWorkers(3, async (pool) => {
      for (const given of [
        {},
        { smooth: 6 },
        { smooth: 2, shift: -3.5, feather: 4, contrast: 0.3 },
        { feather: 250 }
      ]) {
        const inputs = { pictures: {}, masks: { mask: soft } }
        const { mask } = await sameEverywhere(pool, refineKind, given, inputs)
        expect(mask.equals(refineMask(soft, given))).toBe(true)
      }
    })
  }, 60_000)

  test('fringe', async () => {
    await withOwnWorkers(3, async (pool) => {
      const cases: [unknown, Mask | null, Mask | null][] = [
        [{}, null, null],
        [{ width: 5, reach: 120 }, left, null],
        [{ width: 3, amount: 0.6 }, soft, soft]
      ]
      for (const [given, selection, cover] of cases) {
        const picture = cover ? photo : cut
        const masks: Record<string, Mask> = {}
        if (selection) masks.selection = selection
        if (cover) masks.cover = cover
        const settings = fringeKind.check(given)
        const inputs = { pictures: pictures(picture), masks }
        const made = await sameEverywhere(pool, fringeKind, given, inputs)
        const whole = removeFringe(picture, settings, selection, cover)
        expect(whole.after.size).toBeGreaterThan(0)
        expectSamePixels(made.picture, after(picture, whole))
      }
    })
  }, 60_000)

  test('two-lines, which read their lines from few tiles', async () => {
    await withOwnWorkers(3, async (pool) => {
      const lines = {
        inner: [oval(460, 340, 380, 280)],
        outer: [oval(460, 340, 420, 320)]
      }
      const made = await sameEverywhere(pool, twoLinesKind, lines, {
        pictures: pictures(photo),
        masks: {}
      })
      const whole = new TwoLineCutout(photo, lines).whole()
      expect(made.mask.equals(whole.mask)).toBe(true)
      expectSamePixels(made.picture, after(photo, whole.colors))
    })
  }, 60_000)

  test('bleed, with and without its average, a selection and wrap', async () => {
    await withOwnWorkers(3, async (pool, own) => {
      const average = averageColor(cut)
      expect(await averageInSlices(cut)).toEqual(average)
      const cases: [Record<string, unknown>, Mask | null, number][] = [
        [{ distance: 40 }, null, 1],
        [{ distance: 40, average }, left, 0],
        [{ distance: 100, rest: 'keep', solid: 200 }, null, 0],
        [{ distance: 70, wrap: 'both', average }, null, 0],
        [{ distance: 70, wrap: 'x', rest: 'keep' }, null, 0]
      ]
      for (const [given, selection, extra] of cases) {
        const before = own.started
        const masks: Record<string, Mask> = selection ? { selection } : {}
        const inputs = { pictures: pictures(cut), masks }
        const made = await sameEverywhere(pool, bleedKind, given, inputs)
        const { average: _, ...settings } = bleedKind.check(given)
        expectSamePixels(made.picture, after(cut, bleedEdges(cut, settings, selection)))
        expect(own.started - before).toBe(extra)
        expect(own.ended).toBe(own.started)
      }
    })
  }, 60_000)

  test('tiny and empty pictures', async () => {
    await withOwnWorkers(2, async (pool) => {
      for (const [w, h] of [
        [1, 1],
        [257, 3]
      ]) {
        const all = Mask.all(w, h)
        const small = photoGrid(w, h)
        const empty = new TileGrid(w, h)
        for (const picture of [small, empty]) {
          const inputs = { pictures: pictures(picture), masks: {} }
          await sameEverywhere(pool, bleedKind, { wrap: 'both' }, inputs)
          await sameEverywhere(pool, bleedKind, { rest: 'keep' }, inputs)
          await sameEverywhere(pool, fringeKind, {}, inputs)
          await sameEverywhere(pool, twoLinesKind, {}, inputs)
          const masked = { pictures: pictures(picture), masks: { mask: all } }
          await sameEverywhere(pool, layerMaskKind, { feather: 3 }, masked)
        }
        for (const mask of [all, new Mask(w, h)]) {
          await sameEverywhere(pool, refineKind, { feather: 9 }, { pictures: {}, masks: { mask } })
        }
      }
      const none = { pictures: pictures(new TileGrid(0, 0)), masks: {} }
      const take = () => expect.unreachable()
      await workTiles(pool, bleedKind, bleedKind.check({}), none, [], take)
    })
  }, 60_000)
})

test('the tiles along drawn lines hold everything the lines read', () => {
  const zigzag = Array.from({ length: 60 }, (_, i) => ({
    x: 30 + ((i * 397) % 1500) - 200,
    y: -80 + ((i * 211) % 1100)
  }))
  const lines = [
    { inner: [oval(500, 400, 300, 200)], outer: [oval(500, 400, 340, 240)] },
    { inner: [], outer: [zigzag] },
    { inner: [], outer: [[...zigzag, { x: 900_000, y: -900_000 }]] },
    { inner: [oval(256, 256, 1, 1)], outer: [oval(256, 256, 256, 256)] },
    { inner: [], outer: [oval(700, 500, 90, 50), oval(700, 500, 40, 20)] }
  ]
  const grid = photoGrid(1100, 900, false)
  for (const given of lines) {
    const near = new Set(tilesAlong([...given.inner, ...given.outer], grid))
    for (const key of new TwoLineCutout(grid, given).needs) expect(near.has(key)).toBe(true)
  }
  const [small] = lines
  expect(tilesAlong([...small.inner, ...small.outer], { width: 9000, height: 9000 }).length).toBe(
    12
  )
})

test('plain tiles come back as one tile in memory', async () => {
  const grid = new TileGrid(2000, 600)
  for (const [key, tile] of photoGrid(200, 200).tiles) grid.tiles.set(key, tile)
  await withOwnWorkers(2, async (pool) => {
    for (const from of [pool, null]) {
      const { results } = await make(from, bleedKind, bleedKind.check({ distance: 1 }), {
        pictures: pictures(grid),
        masks: {}
      })
      const plain = [...results.values()].flatMap(({ tile }) =>
        tile && pixelsOf(tile).every((word) => word === pixelsOf(tile)[0]) ? [tile] : []
      )
      expect(plain.length).toBeGreaterThan(10)
      expect(new Set(plain).size).toBeLessThanOrEqual(2)
    }
  })
})

test('kinds by name, for lists of steps in files', async () => {
  for (const kind of CUTOUT_KINDS) {
    expect(isKind(kind.type)).toBe(true)
    expect(await kindOf(kind.type)).toBe(kind)
    expect(kind.grows(kind.check({}))).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(() => kind.needs(kind.check({}), 'nothing', 0, { width: 9, height: 9 })).toThrow(
      RangeError
    )
  }
  expect(isKind('nothing')).toBe(false)
  await expect(kindOf('nothing')).rejects.toThrow(RangeError)
})

test('settings for a small preview keep within the rules', () => {
  const small = fringeKind.scaled(fringeKind.check({ width: 3, reach: 100 }), 0.25)
  expect(small).toEqual(fringeKind.check({ width: 1, reach: 25 }))
  expect(refineKind.scaled(refineKind.check({ shift: -40, feather: 8 }), 2)).toEqual(
    refineKind.check({ shift: -50, feather: 16 })
  )
  expect(layerMaskKind.scaled(layerMaskKind.check({ feather: 10, density: 0.5 }), 0.5)).toEqual(
    layerMaskKind.check({ feather: 5, density: 0.5 })
  )
  const lines = twoLinesKind.check({ inner: [oval(100, 100, 20, 20)] })
  const half = twoLinesKind.scaled(lines, 0.5)
  expect(half.inner[0][0]).toEqual({ x: lines.inner[0][0].x / 2, y: lines.inner[0][0].y / 2 })
})

test('nonsense in the settings of bleed is refused', () => {
  for (const given of [{ average: [1, 2] }, { average: 'red' }, { wrap: true }, { wrap: 'z' }]) {
    expect(() => bleedKind.check(given)).toThrow(RangeError)
  }
  expect(bleedKind.check({ average: [1, 2, 3] }).average).toEqual([1, 2, 3])
})

test('bleed with wrap is the middle of the same picture laid side by side', () => {
  const small = photoGrid(300, 90)
  const holes = after(
    small,
    applyLayerMask(small, layerMask(ellipseMask(300, 90, { x0: 200, y0: 5, x1: 290, y1: 60 })))
  )
  const px = holes.toRgba()
  const wide = new Uint8ClampedArray(900 * 270 * 4)
  for (let y = 0; y < 270; y++) {
    for (let x = 0; x < 900; x++) {
      const from = ((y % 90) * 300 + (x % 300)) * 4
      wide.set(px.subarray(from, from + 4), (y * 900 + x) * 4)
    }
  }
  const tiled = TileGrid.fromRgba(wide, 900, 270)
  const settings = { distance: 40, rest: 'keep' } as const
  const all = after(tiled, bleedEdges(tiled, settings)).toRgba()
  const middle = new Uint8ClampedArray(300 * 90 * 4)
  for (let y = 0; y < 90; y++) {
    const from = ((y + 90) * 900 + 300) * 4
    middle.set(all.subarray(from, from + 1200), y * 1200)
  }
  const wrapped = after(holes, bleedEdges(holes, { ...settings, wrap: 'both' })).toRgba()
  expect(differences(wrapped, middle)).toBe(0)
  const plain = after(holes, bleedEdges(holes, settings)).toRgba()
  expect(differences(plain, wrapped)).toBeGreaterThan(0)
})
