import type { Mask, MaskTile } from '../mask/mask'
import { TILE, TILE_PIXELS } from '../tiles'
import { boxRound, maskOfTiles, plainRound, readMask } from '../work/near'

/** The largest value within `half` places to both sides, along one line (van Herk, 1992). */
class WidestLine {
  private readonly ahead: Uint8Array
  private readonly behind: Uint8Array

  constructor(private readonly length: number) {
    this.ahead = new Uint8Array(length)
    this.behind = new Uint8Array(length)
  }

  run(from: Uint8Array, start: number, half: number, out: Uint8Array): void {
    const { length, ahead, behind } = this
    const block = 2 * half + 1
    for (let x = 0; x < length; x++) {
      const v = from[start + x]
      ahead[x] = x % block === 0 ? v : Math.max(ahead[x - 1], v)
    }
    for (let x = length - 1; x >= 0; x--) {
      const v = from[start + x]
      const last = x === length - 1 || (x + 1) % block === 0
      behind[x] = last ? v : Math.max(behind[x + 1], v)
    }
    // Two blocks at most lie under the stretch. What is past the ends doesn't count.
    for (let x = 0; x < length; x++) {
      const first = x - half
      const last = Math.min(length - 1, x + half)
      if (first < 0) out[x] = ahead[last]
      else if (last - (last % block) <= first) out[x] = behind[first]
      else out[x] = Math.max(behind[first], ahead[last])
    }
  }
}

/** Every value becomes the largest one within a round reach of whole pixels. */
function widen(values: Uint8Array, cols: number, reach: number): Uint8Array {
  if (reach === 0) return values
  const rows = values.length / cols
  const out = new Uint8Array(values.length)
  const line = new Uint8Array(cols)
  const widest = new WidestLine(cols)
  for (let dy = 0; dy <= reach; dy++) {
    const half = Math.floor(Math.sqrt(reach * reach - dy * dy))
    for (let y = 0; y < rows; y++) {
      widest.run(values, y * cols, half, line)
      for (const to of dy === 0 ? [y] : [y - dy, y + dy]) {
        if (to < 0 || to >= rows) continue
        const at = to * cols
        for (let x = 0; x < cols; x++) if (line[x] > out[at + x]) out[at + x] = line[x]
      }
    }
  }
  return out
}

/** How far round a pixel `shiftMask` looks. */
export const shiftReach = (by: number) => Math.ceil(Math.abs(by))

/**
 * Moves the edge outwards by some pixels, or inwards when `by` is below 0, and keeps it exactly as
 * soft as it is, hair included. (`growMask` measures from the middle of the edge and makes a new,
 * sharp one.) The picture's own border is no edge.
 */
export function shiftMask(mask: Mask, by: number): Mask {
  const reach = shiftReach(by)
  if (reach === 0) return mask
  return maskOfTiles(mask, mask, (key) => {
    const old = mask.tiles.get(key)
    return plainRound(mask, key, reach) === null ? shiftTile(mask, key, by) : old
  })
}

function shiftTile(mask: Mask, key: number, by: number): MaskTile {
  const reach = shiftReach(by)
  const box = boxRound(key, reach, mask)
  const cols = box.x1 - box.x0
  const values = readMask(mask, box)
  const flip = by < 0 ? 255 : 0
  if (flip) for (let i = 0; i < values.length; i++) values[i] ^= 255
  const wide = widen(values, cols, reach)
  const share = Math.abs(by) - (reach - 1)
  const less = share < 1 ? widen(values, cols, reach - 1) : wide
  const out = new Uint8Array(TILE_PIXELS)
  const inside = boxRound(key, 0, mask)
  for (let y = inside.y0; y < inside.y1; y++) {
    let from = (y - box.y0) * cols + inside.x0 - box.x0
    let to = (y - inside.y0) * TILE
    for (let x = inside.x0; x < inside.x1; x++, from++, to++) {
      out[to] = Math.round(less[from] + (wide[from] - less[from]) * share) ^ flip
    }
  }
  return out
}
