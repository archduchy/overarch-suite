import { FULL_MASK_TILE, type MaskTile } from '../mask/mask'
import { TILE_PIXELS, emptyTile, pixelsOf, type Tile } from '../tiles'
import type { SentResult } from '../worker/protocol'
import type { TileResult } from './kind'

/** Whether every value of a list is the first one. */
function plain(values: Uint32Array | Uint8Array): boolean {
  const first = values[0]
  for (let i = 1; i < values.length; i++) if (values[i] !== first) return false
  return true
}

function packTile(tile: Tile): Tile | number | null {
  const words = pixelsOf(tile)
  if (!plain(words)) return tile
  return words[0] === 0 ? null : words[0]
}

function packMask(mask: MaskTile): MaskTile | 'all' | null {
  if (mask === FULL_MASK_TILE) return 'all'
  if ((mask[0] !== 0 && mask[0] !== 255) || !plain(mask)) return mask
  return mask[0] === 0 ? null : 'all'
}

/** An answer as it goes to the page: plain tiles as what they hold, and nothing twice. */
export function packResult({ tile, mask }: TileResult): SentResult {
  const out: SentResult = {}
  if (tile !== undefined) out.tile = tile && packTile(tile)
  if (mask !== undefined) out.mask = mask && packMask(mask)
  return out
}

/** Gives answers their tiles back. All tiles of one colour are one tile in memory. */
export class ResultReader {
  private readonly shared = new Map<number, Tile>()

  read({ tile, mask }: SentResult): TileResult {
    const out: TileResult = {}
    if (tile !== undefined) out.tile = typeof tile === 'number' ? this.plainTile(tile) : tile
    if (mask !== undefined) out.mask = mask === 'all' ? FULL_MASK_TILE : mask
    return out
  }

  private plainTile(word: number): Tile {
    let tile = this.shared.get(word)
    if (!tile) {
      tile = emptyTile()
      new Uint32Array(tile.buffer, 0, TILE_PIXELS).fill(word)
      this.shared.set(word, tile)
    }
    return tile
  }
}
