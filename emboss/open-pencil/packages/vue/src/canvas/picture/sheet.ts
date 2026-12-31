import { clamp } from 'es-toolkit'

import { TILE, invertMatrix, keyOf, type AffineMatrix } from '@open-pencil/pixels'

import { mapPoint, pixelScale } from './affine'

interface Size {
  width: number
  height: number
}

/** Tiles beside and below each other, from the first column and row. */
interface Places {
  column: number
  row: number
  columns: number
  rows: number
}

/** The tiles a sheet holds, each made smaller by half for every level. */
interface Layout extends Places {
  level: number
}

/** What a sheet shows of the picture's tiles. */
export interface SheetSource {
  /** Stays the same for as long as the tile looks the same. */
  look: (key: number) => unknown
  /**
   * Writes a tile as straight RGBA, `side` pixels wide, of which each stands for the pixel `step`
   * further on. `out` is see-through before.
   */
  paint: (key: number, out: Uint8ClampedArray, side: number, step: number) => void
}

/** How long one frame paints tiles; the next one goes on. */
const FRAME_MS = 10
/** At this level a tile is one pixel wide. */
const LAST_LEVEL = Math.log2(TILE)

/**
 * A see-through sheet over a picture, such as a veil over what is not selected. It holds only the
 * tiles on the screen, as fine as the screen shows them, so a large picture costs no more than a
 * small one.
 */
export class TileSheet {
  private canvas: OffscreenCanvas | null = null
  private layout: Layout | null = null
  private readonly looks = new Map<number, unknown>()

  constructor(
    private readonly size: Size,
    private readonly source: SheetSource
  ) {}

  /** Draws the sheet. True when some of its tiles are still to be painted, in the next frame. */
  draw(ctx: CanvasRenderingContext2D, matrix: AffineMatrix, area: Size, ratio: number): boolean {
    const wanted = this.visible(matrix, area, ratio)
    if (!wanted) return false
    const canvas = this.lay(wanted)
    const context = canvas.getContext('2d')
    if (!context) return false
    const waits = this.fill(context, wanted)
    const { level, column, row } = wanted
    ctx.save()
    ctx.transform(...matrix)
    ctx.beginPath()
    ctx.rect(0, 0, this.size.width, this.size.height)
    ctx.clip()
    ctx.imageSmoothingEnabled = level > 0
    const [wide, high] = [canvas.width << level, canvas.height << level]
    ctx.drawImage(canvas, column * TILE, row * TILE, wide, high)
    ctx.restore()
    return waits
  }

  private visible(matrix: AffineMatrix, area: Size, ratio: number): Layout | null {
    const places = placesInView(this.size, matrix, area)
    const level = clamp(Math.round(-Math.log2(pixelScale(matrix) * ratio)), 0, LAST_LEVEL)
    return places && { level, ...places }
  }

  /** The canvas for `wanted`, with what the one before it holds of the same tiles. */
  private lay(wanted: Layout): OffscreenCanvas {
    const { canvas, layout } = this
    if (canvas && layout && isSame(layout, wanted)) return canvas
    const side = TILE >> wanted.level
    const next = new OffscreenCanvas(wanted.columns * side, wanted.rows * side)
    if (canvas && layout?.level === wanted.level) {
      const left = (layout.column - wanted.column) * side
      const top = (layout.row - wanted.row) * side
      next.getContext('2d')?.drawImage(canvas, left, top)
      const kept = new Set(keysOf(wanted))
      for (const key of this.looks.keys()) if (!kept.has(key)) this.looks.delete(key)
    } else this.looks.clear()
    this.canvas = next
    this.layout = wanted
    return next
  }

  private fill(context: OffscreenCanvasRenderingContext2D, layout: Layout): boolean {
    const { level, column, row, columns, rows } = layout
    const side = TILE >> level
    const start = performance.now()
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const key = keyOf(column + x, row + y)
        const look = this.source.look(key)
        if (this.looks.has(key) && this.looks.get(key) === look) continue
        if (performance.now() - start > FRAME_MS) return true
        const image = context.createImageData(side, side)
        this.source.paint(key, image.data, side, 1 << level)
        context.putImageData(image, x * side, y * side)
        this.looks.set(key, look)
      }
    }
    return false
  }
}

/** The tiles of a picture in an area of the screen; null when it lies elsewhere. */
function placesInView(size: Size, matrix: AffineMatrix, area: Size): Places | null {
  const back = invertMatrix(matrix)
  if (!back) return null
  const corners = [
    { x: 0, y: 0 },
    { x: area.width, y: 0 },
    { x: 0, y: area.height },
    { x: area.width, y: area.height }
  ].map((corner) => mapPoint(back, corner))
  const span = (places: number[], end: number) => {
    const inside = places.map((place) => clamp(place, 0, end)).sort((a, b) => a - b)
    const first = Math.floor(inside[0] / TILE)
    const last = Math.ceil(inside[inside.length - 1] / TILE)
    return { first, count: last - first }
  }
  const across = span(
    corners.map(({ x }) => x),
    size.width
  )
  const down = span(
    corners.map(({ y }) => y),
    size.height
  )
  if (across.count <= 0 || down.count <= 0) return null
  return { column: across.first, row: down.first, columns: across.count, rows: down.count }
}

/** The keys of the tiles of a picture that are on the screen, to do those first. */
export function tilesInView(size: Size, matrix: AffineMatrix, area: Size): number[] {
  const places = placesInView(size, matrix, area)
  return places ? [...keysOf(places)] : []
}

const isSame = (a: Layout, b: Layout) =>
  a.level === b.level &&
  a.column === b.column &&
  a.row === b.row &&
  a.columns === b.columns &&
  a.rows === b.rows

function* keysOf({ column, row, columns, rows }: Places): Generator<number> {
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) yield keyOf(column + x, row + y)
}
