import { TILE, type Mask, type MaskTile, type Tile } from '@open-pencil/pixels'
import { TileSheet } from '@open-pencil/vue/canvas/picture'

interface Size {
  width: number
  height: number
}

/** What is selected while its edge is still being worked out, in the blue of the app. */
const TINT = [13, 153, 255] as const
const TINT_ALPHA = 0.45

/** The squares that stand for see-through parts, in pixels of the sheet. */
const SQUARE = 8
const LIGHT_SQUARE = 255
const DARK_SQUARE = 214

/** Runs over the pixels of a sheet's tile: where each is written, and which of the tile it shows. */
function eachPixel(
  side: number,
  step: number,
  visit: (to: number, from: number, x: number, y: number) => void
): void {
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) visit((y * side + x) * 4, (y * TILE + x) * step, x, y)
  }
}

/** Shows a mask, each pixel as `show` writes it for how much of it is selected. */
function maskSheet(
  mask: Mask,
  show: (out: Uint8ClampedArray, to: number, share: number) => void
): TileSheet {
  return new TileSheet(mask, {
    look: (key) => mask.tiles.get(key),
    paint(key, out, side, step) {
      const tile = mask.tiles.get(key)
      eachPixel(side, step, (to, from) => show(out, to, tile ? tile[from] : 0))
    }
  })
}

/** Covers what `mask` selects with a tint, as strong as it is selected. */
export function tintSheet(mask: Mask): TileSheet {
  return maskSheet(mask, (out, to, share) => {
    if (share === 0) return
    out[to] = TINT[0]
    out[to + 1] = TINT[1]
    out[to + 2] = TINT[2]
    out[to + 3] = share * TINT_ALPHA
  })
}

/** Shows a mask as what it is: black hides, white shows. */
export function greySheet(mask: Mask): TileSheet {
  return maskSheet(mask, (out, to, share) => {
    out[to] = share
    out[to + 1] = share
    out[to + 2] = share
    out[to + 3] = 255
  })
}

/** One tile of a picture and how much of it stays. */
export interface CutTile {
  tile: Tile | undefined
  mask: MaskTile | null
}

/** Shows the picture as it would be cut out, over squares. Tiles without an answer stay clear. */
export function cutSheet(size: Size, cut: (key: number) => CutTile | undefined): TileSheet {
  return new TileSheet(size, {
    look: cut,
    paint(key, out, side, step) {
      const part = cut(key)
      if (!part) return
      const { tile, mask } = part
      eachPixel(side, step, (to, from, x, y) => {
        const share = tile && mask ? (tile[from * 4 + 3] * mask[from]) / 65025 : 0
        const square = ((x / SQUARE) ^ (y / SQUARE)) & 1 ? DARK_SQUARE : LIGHT_SQUARE
        for (let c = 0; c < 3; c++) {
          out[to + c] = (tile ? tile[from * 4 + c] : 0) * share + square * (1 - share)
        }
        out[to + 3] = 255
      })
    }
  })
}
