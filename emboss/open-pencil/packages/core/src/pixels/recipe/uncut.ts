import { TILE_PIXELS, type Tile, type TileGrid } from '@open-pencil/pixels'

import type { PictureState, PictureStore } from '#core/pixels/store'

import type { RecipeParts } from './parts'
import type { RecipeResults } from './results'

/** A layer's own pixels as they are without what its cut-out took from their colours. */
export interface Uncut {
  grid: TileGrid
  /** The picture that holds them already; null when they were painted on since the cut. */
  name: string | null
}

const words = (tile: Tile) => new Uint32Array(tile.buffer, tile.byteOffset, TILE_PIXELS)

/** `painted` with every pixel nobody touched since it was `made` as it is in `from`. */
function putBack(painted: TileGrid, made: TileGrid, from: TileGrid): TileGrid {
  const out = painted.clone()
  for (const key of new Set([
    ...painted.tiles.keys(),
    ...made.tiles.keys(),
    ...from.tiles.keys()
  ])) {
    const [now, cut, before] = [painted, made, from].map((grid) => grid.tiles.get(key))
    if (cut === before) continue
    let tile = before
    if (now !== cut) {
      tile = new Uint8ClampedArray(TILE_PIXELS * 4)
      const to = words(tile)
      const [is, was, old] = [now, cut, before].map((part) => part && words(part))
      for (let i = 0; i < TILE_PIXELS; i++) {
        const pixel = is?.[i] ?? 0
        to[i] = pixel === (was?.[i] ?? 0) ? (old?.[i] ?? 0) : pixel
      }
    }
    if (tile?.some((byte) => byte !== 0)) out.tiles.set(key, tile)
    else out.tiles.delete(key)
  }
  return out
}

const isSameSize = (a: TileGrid, b: TileGrid) => a.width === b.width && a.height === b.height

/**
 * The pixels to cut a layer out of. A cut frees the colours along its edge from the background, so
 * a second one would find no background there: it starts from what the first one started from, with
 * what was painted since.
 */
export async function uncutPixels(
  { source, cut }: RecipeParts,
  results: Pick<RecipeResults, 'pixelsOf'>
): Promise<Uncut> {
  if (!cut) return { grid: await results.pixelsOf(source), name: source }
  const [painted, from] = await Promise.all([results.pixelsOf(source), results.pixelsOf(cut.from)])
  if (!isSameSize(painted, from)) return { grid: painted, name: source }
  if (source === cut.made) return { grid: from, name: cut.from }
  const made = await results.pixelsOf(cut.made)
  if (!isSameSize(painted, made)) return { grid: painted, name: source }
  return { grid: putBack(painted, made, from), name: null }
}

/** Has `uncut` in the store under a name; `made` is the state added for it, if one was. */
export function keepUncut(
  store: PictureStore,
  { grid, name }: Uncut
): { name: string; made: PictureState[] } {
  if (name !== null) return { name, made: [] }
  const state = store.add(grid)
  return { name: state.name, made: [state] }
}
