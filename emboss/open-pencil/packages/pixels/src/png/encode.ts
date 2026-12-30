import { TILE, keyOf, type Tile, type TileGrid } from '../tiles'
import { adler32, crc32, joinAdler32 } from './checksums'
import { DEFLATE_END, deflatePiece } from './deflate'

/**
 * PNG that keeps the colour of see-through pixels exactly, which a browser canvas does not.
 * 8-bit RGBA. A picture is written in bands of one row of tiles that don't need each other, so
 * workers can share the job and unchanged bands can be used again.
 */
export interface PNGBand {
  /** A finished IDAT chunk. */
  chunk: Uint8Array<ArrayBuffer>
  adler: number
  /** Bytes before packing. */
  length: number
}

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

export const bandCount = (height: number) => Math.ceil(height / TILE)

/** The tiles a band is made of, left to right. */
export function bandTiles(grid: TileGrid, band: number): (Tile | undefined)[] {
  const columns = Math.ceil(grid.width / TILE)
  return Array.from({ length: columns }, (_, tx) => grid.tiles.get(keyOf(tx, band)))
}

/** One band from its tiles: `rows` pixel rows of `width` pixels. */
export function encodeBand(
  tiles: readonly (Tile | undefined)[],
  width: number,
  rows: number
): PNGBand {
  const row = width * 4
  const raw = new Uint8Array((row + 1) * rows)
  for (let y = 0; y < rows; y++) {
    const out = y * (row + 1)
    // The first row leans on the pixel to the left, the others on the row above.
    raw[out] = y === 0 ? 1 : 2
    tiles.forEach((tile, tx) => {
      if (!tile) {
        if (y === 0 && tx > 0) subtractLeftOf(raw, out + 1 + tx * TILE * 4, tiles[tx - 1])
        return
      }
      const at = out + 1 + tx * TILE * 4
      const from = y * TILE * 4
      const bytes = Math.min(TILE * 4, row - tx * TILE * 4)
      if (y > 0) {
        const above = from - TILE * 4
        for (let x = 0; x < bytes; x++) raw[at + x] = tile[from + x] - tile[above + x]
        return
      }
      const before = tiles[tx - 1]
      for (let x = 0; x < bytes; x++) {
        const left = x >= 4 ? tile[x - 4] : (before?.[TILE * 4 - 4 + x] ?? 0)
        raw[at + x] = tile[x] - left
      }
    })
  }
  return { chunk: chunk('IDAT', deflatePiece(raw)), adler: adler32(raw), length: raw.length }
}

/** An empty tile after a painted one still has to say how it differs from its left neighbour. */
function subtractLeftOf(raw: Uint8Array, at: number, before: Tile | undefined): void {
  if (!before) return
  for (let x = 0; x < 4; x++) raw[at + x] = -before[TILE * 4 - 4 + x]
}

export function joinBands(
  width: number,
  height: number,
  bands: readonly PNGBand[]
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = 6
  let adler = 1
  for (const band of bands) adler = joinAdler32(adler, band.adler, band.length)
  const end = new Uint8Array(DEFLATE_END.length + 4)
  end.set(DEFLATE_END)
  new DataView(end.buffer).setUint32(DEFLATE_END.length, adler)
  const parts = [
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', Uint8Array.of(0x78, 0x01)),
    ...bands.map((band) => band.chunk),
    chunk('IDAT', end),
    chunk('IEND', new Uint8Array(0))
  ]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/**
 * Writes PNGs of one picture again and again and packs only the bands whose tiles changed since
 * the last time. Without painting in between, a second call costs next to nothing.
 */
export class PNGWriter {
  private readonly bands = new Map<number, { tiles: (Tile | undefined)[]; band: PNGBand }>()

  /** The bands of the grid that would have to be packed now. */
  stale(grid: TileGrid): number[] {
    const out: number[] = []
    for (let i = 0; i < bandCount(grid.height); i++) if (!this.known(grid, i)) out.push(i)
    return out
  }

  /** Takes a band a worker made from exactly these tiles. */
  accept(index: number, tiles: (Tile | undefined)[], band: PNGBand): void {
    this.bands.set(index, { tiles, band })
  }

  encode(grid: TileGrid): Uint8Array<ArrayBuffer> {
    const bands: PNGBand[] = []
    const blank = new Map<number, PNGBand>()
    for (let i = 0; i < bandCount(grid.height); i++) {
      const kept = this.known(grid, i)
      if (kept) {
        bands.push(kept)
        continue
      }
      const rows = Math.min(TILE, grid.height - i * TILE)
      const tiles = bandTiles(grid, i)
      const isBlank = tiles.every((tile) => tile === undefined)
      const band = (isBlank ? blank.get(rows) : undefined) ?? encodeBand(tiles, grid.width, rows)
      if (isBlank) blank.set(rows, band)
      this.accept(i, tiles, band)
      bands.push(band)
    }
    return joinBands(grid.width, grid.height, bands)
  }

  private known(grid: TileGrid, index: number): PNGBand | undefined {
    const kept = this.bands.get(index)
    if (!kept) return undefined
    const rows = Math.min(TILE, grid.height - index * TILE)
    if (kept.band.length !== (grid.width * 4 + 1) * rows) return undefined
    const now = bandTiles(grid, index)
    return now.every((tile, i) => tile === kept.tiles[i]) ? kept.band : undefined
  }
}

/** The whole picture as a PNG file, at once. */
export const encodePNG = (grid: TileGrid): Uint8Array<ArrayBuffer> => new PNGWriter().encode(grid)
