import { expect } from 'bun:test'

import { TileGrid } from '#pixels/tiles'

/** Repeatable noise, so a failing test fails again. */
export function numbers(seed = 7): () => number {
  let r = seed
  return () => {
    r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff
    return r >>> 8
  }
}

/** A picture with a different value nearly everywhere, see-through in places. */
export function photo(width: number, height: number, clear = true, seed = 7): Uint8ClampedArray {
  const next = numbers(seed)
  const px = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < px.length; i += 4) {
    px[i] = next() & 255
    px[i + 1] = ((i / 4) % width) & 255
    px[i + 2] = next() & 255
    px[i + 3] = clear ? next() & 255 : 255
  }
  return px
}

export const photoGrid = (width: number, height: number, clear = true, seed = 7) =>
  TileGrid.fromRgba(photo(width, height, clear, seed), width, height)

/** How many bytes differ; lengths count too. */
export function differences(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let n = Math.abs(a.length - b.length)
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++
  return n
}

export function expectSamePixels(a: TileGrid, b: TileGrid): void {
  expect([a.width, a.height]).toEqual([b.width, b.height])
  expect(differences(a.toRgba(), b.toRgba())).toBe(0)
}

/** A grid of one colour. */
export function plainGrid(
  width: number,
  height: number,
  color: [number, number, number, number]
): TileGrid {
  const px = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < px.length; i += 4) px.set(color, i)
  return TileGrid.fromRgba(px, width, height)
}
