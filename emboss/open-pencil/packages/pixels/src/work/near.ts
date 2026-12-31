import { FULL_MASK_TILE, Mask, type MaskTile } from '../mask/mask'
import {
  TILE,
  TILE_PIXELS,
  TileGrid,
  clipRect,
  keysIn,
  pixelsOf,
  txOf,
  tyOf,
  type PixelRect
} from '../tiles'
import type { Size } from './kind'

export function requireSameSize(a: Size, b: Size | null | undefined): void {
  if (b && (a.width !== b.width || a.height !== b.height)) {
    throw new RangeError('The mask or picture has another size')
  }
}

/** In which directions a picture goes on at its other side, as a seamless texture does. */
export type Wrap = 'none' | 'x' | 'y' | 'both'

/**
 * A tile's place with `reach` pixels round it, cut off at the picture's border. Where the picture
 * goes on at its other side, the box goes over the border instead; `readPixels` knows what is there.
 */
export function boxRound(
  key: number,
  reach: number,
  { width, height }: Size,
  wrap: Wrap = 'none'
): PixelRect {
  const x0 = txOf(key) * TILE
  const y0 = tyOf(key) * TILE
  const inside = clipRect({ x0, y0, x1: x0 + TILE, y1: y0 + TILE }, width, height)
  if (!inside) return { x0: 0, y0: 0, x1: 0, y1: 0 }
  const box = { x0: x0 - reach, y0: y0 - reach, x1: x0 + TILE + reach, y1: y0 + TILE + reach }
  const over = {
    x0: box.x0,
    y0: box.y0,
    x1: inside.x1 + reach,
    y1: inside.y1 + reach
  }
  const cut = clipRect(box, width, height) ?? inside
  const wide = wrap === 'x' || wrap === 'both' ? over : cut
  const high = wrap === 'y' || wrap === 'both' ? over : cut
  return { x0: wide.x0, y0: high.y0, x1: wide.x1, y1: high.y1 }
}

/**
 * The picture and its repeats a box lies over. Each is the same box, moved to where it would be
 * over the picture itself, and the part of it that is inside.
 */
function* repeatsUnder(
  box: PixelRect,
  { width, height }: Size
): Generator<{ moved: PixelRect; inside: PixelRect }> {
  for (let down = Math.floor(box.y0 / height); down * height < box.y1; down++) {
    for (let along = Math.floor(box.x0 / width); along * width < box.x1; along++) {
      const [dx, dy] = [along * width, down * height]
      const moved = { x0: box.x0 - dx, y0: box.y0 - dy, x1: box.x1 - dx, y1: box.y1 - dy }
      const inside = clipRect(moved, width, height)
      if (inside) yield { moved, inside }
    }
  }
}

/** The tiles that lie under a tile's place with `reach` pixels round it. */
export function keysRound(key: number, reach: number, size: Size, wrap?: Wrap): number[] {
  const keys = new Set<number>()
  for (const { inside } of repeatsUnder(boxRound(key, reach, size, wrap), size)) {
    for (const near of keysIn(inside)) keys.add(near)
  }
  return [...keys]
}

/** Every tile that may look different when the pixels of some tiles changed. */
export function tilesRound(keys: Iterable<number>, reach: number, size: Size): Set<number> {
  const out = new Set<number>()
  for (const key of keys) for (const near of keysRound(key, reach, size)) out.add(near)
  return out
}

/** Goes over the rows a tile shares with the inside of a box: where each starts, its length. */
function eachRow(
  box: PixelRect,
  inside: PixelRect,
  key: number,
  visit: (atBox: number, atTile: number, length: number) => void
): void {
  const cols = box.x1 - box.x0
  const left = txOf(key) * TILE
  const top = tyOf(key) * TILE
  const from = Math.max(inside.x0, left)
  const length = Math.min(inside.x1, left + TILE) - from
  const end = Math.min(inside.y1, top + TILE)
  for (let y = Math.max(inside.y0, top); y < end; y++) {
    visit((y - box.y0) * cols + from - box.x0, (y - top) * TILE + from - left, length)
  }
}

/**
 * The pixels of a box, one 32-bit number each, row by row. Beyond its border the picture starts
 * again from its other side.
 */
export function readPixels(grid: TileGrid, box: PixelRect): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array((box.x1 - box.x0) * (box.y1 - box.y0))
  for (const { moved, inside } of repeatsUnder(box, grid)) {
    for (const key of keysIn(inside)) {
      const tile = grid.tiles.get(key)
      if (!tile) continue
      const words = pixelsOf(tile)
      eachRow(moved, inside, key, (atBox, atTile, length) => {
        out.set(words.subarray(atTile, atTile + length), atBox)
      })
    }
  }
  return out
}

/** The values of a box inside the picture, row by row. */
export function readMask(mask: Mask, box: PixelRect): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array((box.x1 - box.x0) * (box.y1 - box.y0))
  for (const key of keysIn(box)) {
    const tile = mask.tiles.get(key)
    if (!tile) continue
    eachRow(box, box, key, (atBox, atTile, length) => {
      out.set(tile.subarray(atTile, atTile + length), atBox)
    })
  }
  return out
}

/**
 * The part of a mask inside a box as its own small mask. With enough pixels round it, a function
 * gives a tile the same values there as in the whole picture.
 */
export const cutMask = (mask: Mask, box: PixelRect): Mask =>
  Mask.fromDense(readMask(mask, box), box.x1 - box.x0, box.y1 - box.y0)

/** The part of a picture inside a box as its own picture. */
export function cutGrid(grid: TileGrid, box: PixelRect): TileGrid {
  const bytes = new Uint8ClampedArray(readPixels(grid, box).buffer)
  return TileGrid.fromRgba(bytes, box.x1 - box.x0, box.y1 - box.y0)
}

/** Takes a tile back out of a small mask that `cutMask` made. */
export function tileFrom(part: Mask, box: PixelRect, key: number, size: Size): MaskTile {
  const out = new Uint8Array(TILE_PIXELS)
  const inside = boxRound(key, 0, size)
  const cols = inside.x1 - inside.x0
  for (let y = inside.y0; y < inside.y1; y++) {
    const at = (y - inside.y0) * TILE
    part.readRow(y - box.y0, inside.x0 - box.x0, out.subarray(at, at + cols))
  }
  return out
}

/** Whether a tile and everything `reach` pixels round it is selected, or nothing is, or neither. */
export function plainRound(mask: Mask, key: number, reach: number): 0 | 255 | null {
  const box = boxRound(key, reach, mask)
  if (box.x0 >= box.x1) return 0
  const first = mask.tiles.get(key)
  if (first && first !== FULL_MASK_TILE) return null
  for (const near of keysIn(box)) if (mask.tiles.get(near) !== first) return null
  return first ? 255 : 0
}

/**
 * A mask tile that was made for a place, as a mask of that size would keep it: 0 outside the
 * picture, the shared tile when it is full, null when it is empty.
 */
export function tidyMaskTile(tile: MaskTile | null, key: number, size: Size): MaskTile | null {
  if (!tile || tile === FULL_MASK_TILE) return tile
  const mask = new Mask(size.width, size.height)
  mask.put(key, tile)
  return mask.tiles.get(key) ?? null
}

/**
 * Builds a mask tile by tile. `make` gives a new tile, the shared full one, none, or a tile of
 * `old`, which then stays the same object.
 */
export function maskOfTiles(
  size: Size,
  old: Mask | null,
  make: (key: number) => MaskTile | null | undefined
): Mask {
  const out = new Mask(size.width, size.height)
  if (size.width <= 0 || size.height <= 0) return out
  for (const key of keysIn({ x0: 0, y0: 0, x1: size.width, y1: size.height })) {
    const tile = make(key)
    if (!tile) continue
    if (tile === FULL_MASK_TILE || tile === old?.tiles.get(key)) out.tiles.set(key, tile)
    else out.put(key, tile)
  }
  return out
}
