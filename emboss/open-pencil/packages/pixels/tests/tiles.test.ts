import { expect, test } from 'bun:test'

import { applyEdit, mergeEdits, undoOnlyBytes, type TileEdit } from '#pixels/edit'
import { TILE_BYTES, TileGrid, keyOf, txOf, tyOf } from '#pixels/tiles'

import { differences, photo, photoGrid } from './helpers'

test('tiles give the same pixels back, also from bytes that are not aligned', () => {
  const px = photo(700, 500)
  expect(differences(TileGrid.fromRgba(px, 700, 500).toRgba(), px)).toBe(0)
  const shifted = new Uint8Array(px.length + 1)
  shifted.set(px, 1)
  const grid = TileGrid.fromRgba(shifted.subarray(1), 700, 500)
  expect(differences(grid.toRgba(), px)).toBe(0)
  expect(() => TileGrid.fromRgba(px, 701, 500)).toThrow()
})

test('empty parts take no memory, and places survive the way through a key', () => {
  const px = new Uint8ClampedArray(1024 * 1024 * 4)
  px[(300 * 1024 + 700) * 4 + 3] = 1
  const grid = TileGrid.fromRgba(px, 1024, 1024)
  expect([...grid.tiles.keys()]).toEqual([keyOf(2, 1)])
  expect(grid.bytes()).toBe(TILE_BYTES)
  for (const [x, y] of [
    [0, 0],
    [-3, 5],
    [63, -64]
  ]) {
    expect([txOf(keyOf(x, y)), tyOf(keyOf(x, y))]).toEqual([x, y])
  }
  expect(grid.colorAt(700, 300)).toEqual([0, 0, 0, 1])
  expect(grid.colorAt(-1, 0)).toEqual([0, 0, 0, 0])
})

/** Swaps one tile for a changed copy, as every tool does. */
function touch(grid: TileGrid, key: number, value: number): TileEdit {
  const before = grid.tiles.get(key)
  const after = before?.slice()
  if (after) after[0] = value
  const edit = { before: new Map([[key, before]]), after: new Map([[key, after]]) }
  applyEdit(grid, edit, 'redo')
  return edit
}

test('undo memory counts only tiles no picture shows, and shared ones once', () => {
  const grid = photoGrid(600, 600, false)
  const start = grid.toRgba()
  const a = touch(grid, keyOf(0, 0), 1)
  const b = touch(grid, keyOf(0, 0), 2)
  const c = touch(grid, keyOf(1, 1), 3)
  expect(undoOnlyBytes([a, b, c], [grid])).toBe(3 * TILE_BYTES)
  applyEdit(grid, c, 'undo')
  expect(undoOnlyBytes([a, b, c], [grid])).toBe(3 * TILE_BYTES)
  expect(undoOnlyBytes([], [grid])).toBe(0)
  applyEdit(grid, c, 'redo')
  const all = mergeEdits(mergeEdits(a, b), c)
  expect(undoOnlyBytes([all], [grid])).toBe(2 * TILE_BYTES)
  const end = grid.toRgba()
  applyEdit(grid, all, 'undo')
  expect(differences(grid.toRgba(), start)).toBe(0)
  applyEdit(grid, all, 'redo')
  expect(differences(grid.toRgba(), end)).toBe(0)
  const back = { before: all.after, after: all.before }
  expect(mergeEdits(all, back).after.size).toBe(0)
})
