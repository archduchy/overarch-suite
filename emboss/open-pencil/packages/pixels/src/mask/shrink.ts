import { TILE, TILE_PIXELS, clipRect, keyOf, txOf, tyOf } from '../tiles'
import { FULL_MASK_TILE, Mask, type MaskTile } from './mask'

function halve(mask: Mask): Mask {
  const width = Math.max(1, mask.width >> 1)
  const height = Math.max(1, mask.height >> 1)
  const out = new Mask(width, height)
  const places = new Set([...mask.tiles.keys()].map((key) => keyOf(txOf(key) >> 1, tyOf(key) >> 1)))
  for (const place of places) {
    const tile: MaskTile = new Uint8Array(TILE_PIXELS)
    const left = txOf(place) * TILE
    const top = tyOf(place) * TILE
    if (!clipRect({ x0: left, y0: top, x1: left + TILE, y1: top + TILE }, width, height)) continue
    for (let part = 0; part < 4; part++) {
      const right = part & 1
      const low = part >> 1
      const from = mask.tiles.get(keyOf(txOf(place) * 2 + right, tyOf(place) * 2 + low))
      if (!from) continue
      const start = low * (TILE_PIXELS >> 1) + right * (TILE >> 1)
      for (let y = 0; y < TILE >> 1; y++) {
        const at = start + y * TILE
        if (from === FULL_MASK_TILE) {
          tile.fill(255, at, at + (TILE >> 1))
          continue
        }
        for (let x = 0; x < TILE >> 1; x++) {
          const s = y * 2 * TILE + x * 2
          tile[at + x] = (from[s] + from[s + 1] + from[s + TILE] + from[s + TILE + 1] + 2) >> 2
        }
      }
    }
    out.put(place, tile)
  }
  return out
}

/** The selection for a level that shows the picture `level` times halved, sizes rounded down. */
export function shrinkMask(mask: Mask, level: number): Mask {
  let out = mask
  for (let i = 0; i < level; i++) out = halve(out)
  return out
}
