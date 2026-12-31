import { featherMask, smoothMask } from '../mask/feather'
import { FULL_MASK_TILE, type Mask, type MaskTile } from '../mask/mask'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { TILE_PIXELS } from '../tiles'
import { boxRound, cutMask, maskOfTiles, plainRound, tileFrom } from '../work/near'
import { featherReach } from './layer-mask'
import { shiftMask, shiftReach } from './shift'

/** What is done to an edge, in this order. All are distances in pixels but the contrast. */
export const REFINE_RULES = {
  /** Rounds off notches and specks smaller than about this. */
  smooth: { start: 0, min: 0, max: 100 },
  /** Moves the edge out, or in below 0. */
  shift: { start: 0, min: -50, max: 50 },
  feather: { start: 0, min: 0, max: 250 },
  /** Makes a soft edge steeper: 0 leaves it, 0.99 nearly makes it hard. */
  contrast: { start: 0, min: 0, max: 0.99 }
} as const

export type RefineSettings = SettingsOf<typeof REFINE_RULES>

export const refineSettings = (settings: Given<RefineSettings> = {}): RefineSettings =>
  readSettings(REFINE_RULES, settings)

/** How far round a pixel refining looks. */
export const refineReach = ({ smooth, shift, feather }: RefineSettings): number =>
  featherReach(smooth) + shiftReach(shift) + featherReach(feather)

/** Makes the way from 0 to 255 steeper round its middle. */
function steepen(mask: Mask, contrast: number): Mask {
  const steep = 1 / (1 - contrast)
  const table = Uint8Array.from({ length: 256 }, (_, v) =>
    Math.min(255, Math.max(0, Math.round((v - 127.5) * steep + 127.5)))
  )
  return maskOfTiles(mask, mask, (key) => {
    const tile = mask.tiles.get(key)
    if (!tile || tile === FULL_MASK_TILE) return tile
    const out = new Uint8Array(TILE_PIXELS)
    for (let i = 0; i < TILE_PIXELS; i++) out[i] = table[tile[i]]
    return out
  })
}

/**
 * Makes the edge of a selection or a mask better, by its own values alone; no picture is looked
 * at. The mask that goes in stays as it is, so the settings can be changed again.
 */
export function refineMask(mask: Mask, settings: Given<RefineSettings>): Mask {
  const { smooth, shift, feather, contrast } = refineSettings(settings)
  const out = featherMask(shiftMask(smoothMask(mask, smooth), shift), feather)
  return contrast > 0 ? steepen(out, contrast) : out
}

/** One tile of `refineMask`, for a preview or a worker, with the same values. */
export function refineTile(mask: Mask, settings: Given<RefineSettings>, key: number): MaskTile {
  const read = refineSettings(settings)
  const reach = refineReach(read)
  if (plainRound(mask, key, reach) !== null) {
    return mask.tiles.get(key) ?? new Uint8Array(TILE_PIXELS)
  }
  const box = boxRound(key, reach, mask)
  return tileFrom(refineMask(cutMask(mask, box), read), box, key, mask)
}
