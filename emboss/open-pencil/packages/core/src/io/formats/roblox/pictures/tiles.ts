import { compact } from 'es-toolkit'

import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { RGBAImage } from '#core/io/formats/raster'

/** The longest side Roblox is sure to keep of an interface's picture. */
export const LONGEST_PICTURE_SIDE = 1024

/**
 * How many pixels a tile goes on under the next one. Screens of other sizes put the edge between
 * two inside a pixel of the display, where both would let what is behind show through.
 */
const OVERLAP = 8
/** How much of the sharpness more tiles would give a grid may give up to be fewer pictures. */
const NEARLY = 0.85
/** Below this, a picture is sharper at the design's own size, where no pixel is resampled. */
const HARDLY_LARGER = 1.25

/** Fewest first. */
const GRIDS = [
  { columns: 1, rows: 1 },
  { columns: 2, rows: 1 },
  { columns: 1, rows: 2 },
  { columns: 2, rows: 2 }
] as const

export interface Tiling {
  columns: 1 | 2
  rows: 1 | 2
  /** Picture pixels per design pixel. */
  scale: number
}

/** The most pixels `tiles` of them show side by side. */
const reach = (tiles: number) => tiles * LONGEST_PICTURE_SIDE - (tiles - 1) * OVERLAP

/**
 * The scale a picture with this longest side is drawn at, `wanted` where Roblox keeps that, with
 * room for `spare` more pixels.
 */
export const fittedScale = (longest: number, wanted: number, spare = 0): number =>
  Math.min(wanted, (LONGEST_PICTURE_SIDE - spare) / longest)

/** The fewest pictures, up to four, that show a large drawing nearly as sharp as four would. */
export function tilingFor(
  { width, height }: Pick<Rect, 'width' | 'height'>,
  wanted: number
): Tiling {
  const tilings = GRIDS.map(({ columns, rows }) => ({
    columns,
    rows,
    scale: Math.min(wanted, reach(columns) / width, reach(rows) / height)
  }))
  const best = tilings.reduce((most, { scale }) => Math.max(most, scale), 0)
  const enough = Math.max(Math.min(1, best), best * NEARLY)
  const tiling = tilings.find(({ scale }) => scale >= enough) ?? tilings[0]
  return tiling.scale > 1 && tiling.scale < HARDLY_LARGER ? { ...tiling, scale: 1 } : tiling
}

/** A tile's place in the whole drawing, in its pixels. */
export interface Tile extends Rect {
  /** Where it lies, as a person would say it; empty for a tile alone. */
  side: string
}

interface Span {
  start: number
  end: number
  side: string
}

function spans(length: number, tiles: 1 | 2, sides: readonly [string, string]): Span[] {
  if (tiles === 1) return [{ start: 0, end: length, side: '' }]
  const middle = Math.min(Math.round(length / 2), LONGEST_PICTURE_SIDE - OVERLAP)
  return [
    { start: 0, end: middle + OVERLAP, side: sides[0] },
    { start: middle, end: length, side: sides[1] }
  ]
}

/** The tiles of a drawing, each laid over the edge of those before it. */
export function tilesOf(
  { width, height }: Pick<RGBAImage, 'width' | 'height'>,
  { columns, rows }: Tiling
): Tile[] {
  const across = spans(width, columns, ['left', 'right'])
  return spans(height, rows, ['top', 'bottom']).flatMap((row) =>
    across.map((column) => ({
      x: column.start,
      y: row.start,
      width: column.end - column.start,
      height: row.end - row.start,
      side: compact([row.side, column.side]).join(' ')
    }))
  )
}

/** Whether nothing shows through where `tiles` lie over each other, so the overlap is not seen. */
export function hidesOverlap({ width, height, data }: RGBAImage, tiles: readonly Tile[]): boolean {
  const solid = (x: number, y: number) => data[(y * width + x) * 4 + 3] === 255
  const last = tiles[tiles.length - 1]
  for (let x = last.x; last.x > 0 && x < last.x + OVERLAP; x++)
    for (let y = 0; y < height; y++) if (!solid(x, y)) return false
  for (let y = last.y; last.y > 0 && y < last.y + OVERLAP; y++)
    for (let x = 0; x < width; x++) if (!solid(x, y)) return false
  return true
}

/** The pixels of `image` inside `area`. */
export function cropped({ width: whole, data: all }: RGBAImage, area: Rect): RGBAImage {
  const { x, y, width, height } = area
  const data = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * whole + x) * 4
    data.set(all.subarray(from, from + width * 4), row * width * 4)
  }
  return { width, height, data }
}
