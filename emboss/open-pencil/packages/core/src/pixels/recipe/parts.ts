import { isEqual, omit } from 'es-toolkit'

import {
  Mask,
  TILE,
  TILE_PIXELS,
  txOf,
  tyOf,
  type MaskSettings,
  type MaskTile,
  type Tile,
  type TileEdit,
  type TileGrid
} from '@open-pencil/pixels'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  listedImages,
  recipeOf,
  type LayerRecipe,
  type RecipeMask
} from '@open-pencil/scene-graph/pictures'

import { pictureFillOf, type PictureFill } from '#core/pixels/placement'

/** What of a layer is painted on: its own pixels, or the mask that hides some of them. */
export type PartName = 'source' | 'mask'

/** What a layer's picture is made from, without what is only known once it is made. */
export type RecipeParts = Omit<LayerRecipe, 'version' | 'shown' | 'images'>

/** The picture a layer shows, with its recipe when it is what that made. */
export interface LayerPicture extends PictureFill {
  recipe: LayerRecipe | null
}

/** The picture `node` shows: the fill that holds `known`, or else its topmost one. */
export function layerPictureOf(node: SceneNode, known?: string): LayerPicture | null {
  const index = known ? node.fills.findLastIndex((fill) => fill.imageHash === known) : -1
  const picture =
    known && index !== -1 ? { index, fill: node.fills[index], hash: known } : pictureFillOf(node)
  if (!picture) return null
  const recipe = recipeOf(node)
  return { ...picture, recipe: recipe?.shown === picture.hash ? recipe : null }
}

/** The name of the picture that holds a part; null when the layer has no such part. */
export function partIn({ hash, recipe }: Pick<LayerPicture, 'hash' | 'recipe'>, part: PartName) {
  if (part === 'mask') return recipe?.mask?.image ?? null
  return recipe?.source ?? hash
}

export const isSameLayerPicture = (
  a: Pick<LayerPicture, 'hash' | 'recipe'>,
  b: Pick<LayerPicture, 'hash' | 'recipe'>
): boolean => a.hash === b.hash && isEqual(a.recipe, b.recipe)

export const partsOf = (recipe: LayerRecipe): RecipeParts =>
  omit(recipe, ['version', 'shown', 'images'])

/** The recipe of a picture that was made from `parts` and is called `shown`. */
export function recipeFrom(parts: RecipeParts, shown: string): LayerRecipe {
  const recipe = { ...parts, shown }
  return { version: 1, images: listedImages(recipe), ...recipe }
}

/** The recipe with a part's picture exchanged. */
export function withPart(parts: RecipeParts, part: PartName, name: string): RecipeParts {
  if (part === 'source') return { ...parts, source: name }
  if (!parts.mask) throw new Error('This layer has no mask.')
  return { ...parts, mask: { ...parts.mask, image: name } }
}

/** What is left once the mask goes, and with it what was cut out. */
export const withoutMask = (parts: RecipeParts): RecipeParts => omit(parts, ['mask', 'cut'])

export const maskSettingsOf = ({ density, feather, on }: RecipeMask): MaskSettings => ({
  version: 1,
  density,
  feather,
  enabled: on
})

/** How a mask is stored that nothing was set for yet. */
export const newRecipeMask = (image: string): RecipeMask => ({
  image,
  on: true,
  density: 1,
  feather: 0,
  linked: true
})

interface ReadTile {
  cols: number
  rows: number
  tile: MaskTile | null
}

/** Mask tiles by the finished grey tile they were read from, as few change with a stroke. */
const readTiles = new WeakMap<Tile, ReadTile>()

function readGrey(tile: Tile): MaskTile {
  const out = new Uint8Array(TILE_PIXELS)
  for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) out[i] = tile[o]
  return out
}

/** A mask's grey picture as the engine's mask. Only for finished pixels, never a running stroke's. */
export function maskOfPicture(grid: TileGrid): Mask {
  const { width, height } = grid
  const mask = new Mask(width, height)
  for (const [key, grey] of grid.tiles) {
    const cols = Math.min(TILE, width - txOf(key) * TILE)
    const rows = Math.min(TILE, height - tyOf(key) * TILE)
    let read = readTiles.get(grey)
    if (read?.cols !== cols || read.rows !== rows) {
      mask.put(key, readGrey(grey))
      read = { cols, rows, tile: mask.tiles.get(key) ?? null }
      readTiles.set(grey, read)
    }
    if (read.tile) mask.tiles.set(key, read.tile)
  }
  return mask
}

const words = (tile: Tile) => new Uint32Array(tile.buffer, tile.byteOffset, TILE_PIXELS)
const OPAQUE = 0xff000000

/** How light a colour is, 0 to 255. A grey is as light as it says. */
export const lightness = (red: number, green: number, blue: number): number =>
  (red * 54 + green * 183 + blue * 19) >> 8

function greyTile(tile: Tile | undefined): Tile {
  const out = new Uint8ClampedArray(TILE_PIXELS * 4)
  const to = words(out)
  if (!tile) {
    to.fill(OPAQUE)
    return out
  }
  for (let i = 0, o = 0; i < TILE_PIXELS; i++, o += 4) {
    const value = Math.round((lightness(tile[o], tile[o + 1], tile[o + 2]) * tile[o + 3]) / 255)
    to[i] = (OPAQUE | (value * 0x010101)) >>> 0
  }
  return out
}

/** An edit of a mask's picture with its result as a mask is stored: opaque grey, on black. */
export function greyEdit({ before, after }: TileEdit): TileEdit {
  return { before, after: new Map([...after].map(([key, tile]) => [key, greyTile(tile)])) }
}

/** The tiles in which two pictures of one size differ. */
export function differing(a: TileGrid, b: TileGrid): number[] {
  const keys = new Set([...a.tiles.keys(), ...b.tiles.keys()])
  return [...keys].filter((key) => a.tiles.get(key) !== b.tiles.get(key))
}
