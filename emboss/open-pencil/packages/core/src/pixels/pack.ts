import {
  PNGWriter,
  TILE,
  bandTiles,
  encodeBand,
  encodeInBackground,
  type TileGrid,
  type WorkerPool
} from '@open-pencil/pixels'

import { pause } from './store'
import { workerStrokePool } from './work/strokes/pool'

/**
 * The PNG file of a picture, packed by the workers side by side, or here in short pieces where
 * there are none or they fail.
 */
export async function packPicture(
  grid: TileGrid,
  pool: WorkerPool | null = workerStrokePool()
): Promise<Uint8Array<ArrayBuffer>> {
  const writer = new PNGWriter()
  if (pool) {
    try {
      return await encodeInBackground(pool, writer, grid)
    } catch (error) {
      console.warn('[Painting] The workers could not pack a picture:', error)
    }
  }
  for (const band of writer.stale(grid)) {
    // oxlint-disable-next-line no-await-in-loop -- piece by piece, so the window stays usable
    await pause()
    const tiles = bandTiles(grid, band)
    const rows = Math.min(TILE, grid.height - band * TILE)
    writer.accept(band, tiles, encodeBand(tiles, grid.width, rows))
  }
  return writer.encode(grid)
}
