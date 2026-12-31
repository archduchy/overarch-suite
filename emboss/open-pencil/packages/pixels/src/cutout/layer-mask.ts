import type { TileEdit } from '../edit'
import { alphaFromMask } from '../mask/alpha'
import { featherMask } from '../mask/feather'
import { FULL_MASK_TILE, Mask, type Combine, type MaskTile } from '../mask/mask'
import { readSettings, type Given, type SettingsOf } from '../settings'
import { TILE_PIXELS, type TileGrid } from '../tiles'
import { boxRound, cutMask, maskOfTiles, plainRound, requireSameSize, tileFrom } from '../work/near'

export const MASK_RULES = {
  /** 1 hides fully where the mask is 0; with less, that much of the layer still shows. */
  density: { start: 1, min: 0, max: 1 },
  /** Softens the edge over about this many pixels to both sides. */
  feather: { start: 0, min: 0, max: 250 },
  enabled: { start: true }
} as const

export type MaskSettings = SettingsOf<typeof MASK_RULES>

/**
 * What a layer keeps beside its pixels: the painted values, which nothing here changes, and
 * settings that can be changed again at any time.
 */
export interface LayerMask {
  mask: Mask
  settings: MaskSettings
}

export const layerMask = (mask: Mask, settings: Given<MaskSettings> = {}): LayerMask => ({
  mask,
  settings: readSettings(MASK_RULES, settings)
})

/** A new layer mask: shows the selection or hides it. Without a selection, all or nothing. */
export function newLayerMask(
  width: number,
  height: number,
  selection: Mask | null = null,
  how: 'show' | 'hide' = 'show'
): LayerMask {
  requireSameSize({ width, height }, selection)
  const picked = selection ?? Mask.all(width, height)
  return layerMask(how === 'show' ? picked : picked.invert())
}

/** How far three box blurs of the engine's `featherMask` look, or a few pixels more. */
export const featherReach = (radius: number) =>
  radius <= 0 ? 0 : Math.ceil(1.5 * (Math.sqrt(4 * radius * radius + 1) + 1))

/** How far round a pixel a layer mask looks. */
export const maskReach = ({ enabled, feather }: MaskSettings) =>
  enabled ? featherReach(feather) : 0

/** One tile of what a layer mask really lets through; none where it hides everything. */
export function maskTileOf({ mask, settings }: LayerMask, key: number): MaskTile | null {
  const { density, feather, enabled } = settings
  if (!enabled || density === 0) return FULL_MASK_TILE
  let tile = mask.tiles.get(key) ?? null
  const reach = maskReach(settings)
  if (reach > 0 && plainRound(mask, key, reach) === null) {
    const box = boxRound(key, reach, mask)
    tile = tileFrom(featherMask(cutMask(mask, box), feather), box, key, mask)
  }
  if (density === 1 || tile === FULL_MASK_TILE) return tile
  const out = new Uint8Array(TILE_PIXELS)
  if (!tile) return out.fill(Math.round(255 * (1 - density)))
  for (let i = 0; i < TILE_PIXELS; i++) out[i] = Math.round(255 - (255 - tile[i]) * density)
  return out
}

/** What a layer mask really lets through, with its settings worked in. */
export function shownMask(layer: LayerMask): Mask {
  const { density, enabled } = layer.settings
  const { width, height } = layer.mask
  if (!enabled || density === 0) return Mask.all(width, height)
  return maskOfTiles(layer.mask, layer.mask, (key) => maskTileOf(layer, key))
}

/** Works a mask into the layer's own see-through for good. Hidden pixels keep their colour. */
export function applyLayerMask(grid: TileGrid, layer: LayerMask): TileEdit {
  requireSameSize(grid, layer.mask)
  return alphaFromMask(grid, shownMask(layer))
}

/** Changes the selection by a layer mask, as it is shown: replace, add, subtract or intersect. */
export function selectionFromLayerMask(
  layer: LayerMask,
  selection: Mask | null = null,
  how: Combine = 'replace'
): Mask {
  requireSameSize(layer.mask, selection)
  const shown = shownMask(layer)
  return (selection ?? Mask.all(shown.width, shown.height)).combine(shown, how)
}

/** Changes the painted mask by a selection; its settings stay. */
export function combineLayerMask(layer: LayerMask, selection: Mask, how: Combine): LayerMask {
  requireSameSize(layer.mask, selection)
  return { ...layer, mask: layer.mask.combine(selection, how) }
}

export const invertLayerMask = (layer: LayerMask): LayerMask => ({
  ...layer,
  mask: layer.mask.invert()
})
