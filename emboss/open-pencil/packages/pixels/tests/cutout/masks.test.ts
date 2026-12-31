import { describe, expect, test } from 'bun:test'

import {
  applyLayerMask,
  combineLayerMask,
  invertLayerMask,
  layerMask,
  maskTileOf,
  newLayerMask,
  selectionFromLayerMask,
  shownMask
} from '#pixels/cutout/layer-mask'
import {
  applyMaskEdit,
  fillMask,
  greyFromMask,
  maskEditBetween,
  maskFromGrey
} from '#pixels/cutout/mask-edit'
import { applyEdit } from '#pixels/edit'
import { featherMask } from '#pixels/mask/feather'
import { FULL_MASK_TILE, Mask } from '#pixels/mask/mask'
import { ellipseMask, rectangleMask } from '#pixels/mask/shapes'
import { keyOf } from '#pixels/tiles'

import { differences, numbers, photoGrid } from '../helpers'

const W = 600
const H = 400

function noise(width: number, height: number, seed = 3): Mask {
  const next = numbers(seed)
  return Mask.fromDense(
    Uint8Array.from({ length: width * height }, () => next() & 255),
    width,
    height
  )
}

const disc = ellipseMask(W, H, { x0: 100, y0: 50, x1: 500, y1: 350 })

describe('layer masks', () => {
  test('from nothing, from a selection, and hiding it', () => {
    expect(newLayerMask(W, H).mask.equals(Mask.all(W, H))).toBe(true)
    expect(newLayerMask(W, H, null, 'hide').mask.empty).toBe(true)
    expect(newLayerMask(W, H, disc).mask).toBe(disc)
    expect(newLayerMask(W, H, disc, 'hide').mask.equals(disc.invert())).toBe(true)
    expect(() => newLayerMask(W, H + 1, disc)).toThrow(RangeError)
  })

  test('density and feather, by hand and against the whole picture', () => {
    const row = Mask.fromDense(Uint8Array.of(0, 100, 255), 3, 1)
    expect([...shownMask(layerMask(row, { density: 0.5 })).dense()]).toEqual([128, 178, 255])
    expect([...shownMask(layerMask(row, { density: 0 })).dense()]).toEqual([255, 255, 255])
    expect([...shownMask(layerMask(row, { enabled: false })).dense()]).toEqual([255, 255, 255])
    for (const feather of [0.6, 5, 40]) {
      for (const mask of [disc, noise(W, H)]) {
        const soft = shownMask(layerMask(mask, { feather }))
        expect(differences(soft.dense(), featherMask(mask, feather).dense())).toBe(0)
      }
    }
  })

  test('plain tiles stay shared and untouched tiles stay the same object', () => {
    expect(maskTileOf(newLayerMask(W, H), keyOf(0, 0))).toBe(FULL_MASK_TILE)
    expect(maskTileOf(newLayerMask(W, H, null, 'hide'), keyOf(0, 0))).toBe(null)
    const shown = shownMask(layerMask(disc))
    for (const [key, tile] of disc.tiles) expect(shown.tiles.get(key)).toBe(tile)
  })

  test('applied for good: alpha times mask, the colour stays, undo is exact', () => {
    const grid = photoGrid(W, H)
    const old = grid.toRgba()
    const mask = noise(W, H)
    const edit = applyLayerMask(grid, layerMask(mask))
    expect(differences(grid.toRgba(), old)).toBe(0)
    applyEdit(grid, edit, 'redo')
    const now = grid.toRgba()
    const wanted = old.slice()
    const values = mask.dense()
    for (let i = 0; i < values.length; i++) {
      wanted[i * 4 + 3] = Math.round((old[i * 4 + 3] * values[i]) / 255)
    }
    expect(differences(now, wanted)).toBe(0)
    applyEdit(grid, edit, 'undo')
    expect(differences(grid.toRgba(), old)).toBe(0)
  })

  test('with the selection, both ways', () => {
    const box = rectangleMask(W, H, { x0: 0, y0: 0, x1: 300, y1: 400 })
    const layer = layerMask(disc, { density: 0.5 })
    expect(selectionFromLayerMask(layer).at(0, 0)).toBe(128)
    expect(selectionFromLayerMask(layerMask(disc), box, 'intersect').at(301, 200)).toBe(0)
    const joined = combineLayerMask(layer, box, 'add')
    expect(joined.mask.at(10, 10)).toBe(255)
    expect(joined.settings).toBe(layer.settings)
    expect(invertLayerMask(invertLayerMask(layer)).mask.equals(disc)).toBe(true)
  })
})

describe('changing a mask', () => {
  test('filling a selection mixes by its strength and keeps other tiles', () => {
    const row = Mask.fromDense(Uint8Array.of(200, 200, 200), 3, 1)
    const picked = Mask.fromDense(Uint8Array.of(0, 51, 255), 3, 1)
    expect([...fillMask(row, 100, picked).dense()]).toEqual([200, 180, 100])
    expect(fillMask(row, 255).equals(Mask.all(3, 1))).toBe(true)
    expect(fillMask(row, 0).empty).toBe(true)
    const mask = noise(W, H)
    const corner = rectangleMask(W, H, { x0: 0, y0: 0, x1: 9, y1: 9 })
    const filled = fillMask(mask, 7, corner)
    expect(filled.tiles.get(keyOf(1, 1))).toBe(mask.tiles.get(keyOf(1, 1)))
    const edit = maskEditBetween(mask, filled)
    expect([...edit.after.keys()]).toEqual([keyOf(0, 0)])
    expect(applyMaskEdit(filled, edit, 'undo').equals(mask)).toBe(true)
    expect(applyMaskEdit(mask, edit, 'redo').equals(filled)).toBe(true)
  })

  test('grey and back', () => {
    for (const mask of [disc, noise(W, H), Mask.all(W, H), new Mask(W, H)]) {
      expect(maskFromGrey(greyFromMask(mask)).equals(mask)).toBe(true)
    }
    expect(greyFromMask(new Mask(W, H)).colorAt(5, 5)).toEqual([0, 0, 0, 255])
  })
})
