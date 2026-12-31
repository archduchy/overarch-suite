import { TILE, TileGrid, keyOf, pixelsOf, type PixelRect, type Tile } from '../tiles'

/** Anything pixels can be read from, tile by tile: a `TileGrid`, or tiles worked out on demand. */
export interface PixelSource {
  readonly width: number
  readonly height: number
  readonly tiles: { get(key: number): Tile | undefined }
}

/** What lies outside a picture: nothing, its border pixels, or its other side. */
export type Edge = 'clear' | 'clamp' | 'wrap'
export interface Edges {
  x: Edge
  y: Edge
}

/** Along which sides a picture goes on at its other side, as a tiling texture does. */
export interface Wrap {
  x: boolean
  y: boolean
}
export const NO_WRAP: Wrap = { x: false, y: false }

export const edgesOf = (wrap: Wrap, other: 'clear' | 'clamp'): Edges => ({
  x: wrap.x ? 'wrap' : other,
  y: wrap.y ? 'wrap' : other
})

export const modulo = (v: number, n: number) => ((v % n) + n) % n

/** The place inside the picture that is read for a place that may lie outside, or -1 for none. */
export function insidePlace(v: number, size: number, edge: Edge): number {
  if (v >= 0 && v < size) return v
  if (edge === 'wrap') return modulo(v, size)
  if (edge === 'clear') return -1
  return v < 0 ? 0 : size - 1
}

/**
 * Stretches of one row that lie side by side in one tile, three numbers each: where they go,
 * counted from `x0`, where they come from, and how many.
 */
export function stretches(x0: number, x1: number, width: number, edge: Edge): Int32Array {
  const out: number[] = []
  for (let x = x0; x < x1;) {
    const from = insidePlace(x, width, edge)
    if (from < 0) {
      x = x < 0 ? Math.min(0, x1) : x1
      continue
    }
    const inside = edge === 'wrap' || (x >= 0 && x < width)
    const end = Math.min(((from >> 8) + 1) * TILE, width)
    const count = inside ? Math.min(end - from, x1 - x) : 1
    out.push(x - x0, from, count)
    x += count
  }
  return Int32Array.from(out)
}

/** A box of pixels in rows, one 32-bit number each. The box may reach outside the picture. */
export function readWords(source: PixelSource, box: PixelRect, edges: Edges): Uint32Array {
  const cols = box.x1 - box.x0
  const out = new Uint32Array(cols * (box.y1 - box.y0))
  if (source.width === 0 || source.height === 0) return out
  const parts = stretches(box.x0, box.x1, source.width, edges.x)
  const rowTiles = new Map<number, Uint32Array | undefined>()
  let lastTy = -1
  for (let y = box.y0; y < box.y1; y++) {
    const from = insidePlace(y, source.height, edges.y)
    if (from < 0) continue
    const ty = from >> 8
    if (ty !== lastTy) rowTiles.clear()
    lastTy = ty
    const row = (from & 255) * TILE
    for (let i = 0; i < parts.length; i += 3) {
      const x = parts[i + 1]
      const tx = x >> 8
      let words = rowTiles.get(tx)
      if (!words && !rowTiles.has(tx)) {
        const tile = source.tiles.get(keyOf(tx, ty))
        words = tile && pixelsOf(tile)
        rowTiles.set(tx, words)
      }
      if (!words) continue
      const at = row + (x & 255)
      out.set(words.subarray(at, at + parts[i + 2]), (y - box.y0) * cols + parts[i])
    }
  }
  return out
}

/** The same box as red, green, blue and alpha bytes. */
export function readBox(source: PixelSource, box: PixelRect, edges: Edges): Uint8ClampedArray {
  const words = readWords(source, box, edges)
  return new Uint8ClampedArray(words.buffer, words.byteOffset, words.byteLength)
}

/** The part of a tile that lies inside a picture, counted inside the tile. */
export const insideTile = (tx: number, ty: number, width: number, height: number): PixelRect => ({
  x0: 0,
  y0: 0,
  x1: Math.min(TILE, width - tx * TILE),
  y1: Math.min(TILE, height - ty * TILE)
})

/** Tiles worked out when they are first asked for, and kept. */
export function onDemand(
  width: number,
  height: number,
  make: (key: number) => Tile | undefined
): PixelSource {
  const made = new Map<number, Tile | undefined>()
  return {
    width,
    height,
    tiles: {
      get(key) {
        if (!made.has(key)) made.set(key, make(key))
        return made.get(key)
      }
    }
  }
}

/** All of a source as a picture of its own. */
export function gridOf(source: PixelSource): TileGrid {
  const grid = new TileGrid(source.width, source.height)
  for (const key of grid.allKeys()) {
    const tile = source.tiles.get(key)
    if (tile) grid.tiles.set(key, tile)
  }
  return grid
}

/** A new picture from a function that makes its tiles; empty ones are left out. */
export function buildGrid(
  width: number,
  height: number,
  make: (key: number) => Tile | undefined
): TileGrid {
  const grid = new TileGrid(width, height)
  for (const key of grid.allKeys()) {
    const tile = make(key)
    if (tile && !pixelsOf(tile).every((v) => v === 0)) grid.tiles.set(key, tile)
  }
  return grid
}

type Size = Pick<PixelSource, 'width' | 'height'>

export function sameSize(a: Size, b: Size): void {
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError('The pictures must have the same size')
  }
}
