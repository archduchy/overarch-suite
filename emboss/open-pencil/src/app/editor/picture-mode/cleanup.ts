import { maskSettingsOf } from '@open-pencil/core/pixels'
import {
  BLACK_MATTE,
  WHITE_MATTE,
  colorToAlpha,
  fringeKind,
  removeMatte,
  shownMask,
  workTiles,
  type Mask,
  type TileEdit,
  type TileGrid,
  type WorkOptions
} from '@open-pencil/pixels'

import { SLICE_MS, nextTask, slowly } from './run'
import { pictureSettings } from './settings'
import type { PictureMode } from './state'
import { commitTransform } from './transform'

/** Takes the coloured line off the edge of the whole picture, `width` pixels far in. */
export async function removeFringe(mode: PictureMode, width: number): Promise<void> {
  commitTransform(mode)
  const { session } = mode
  if (!session || session.part === 'mask') return
  const { mask: set } = session.recipe ?? {}
  const mask = session.recipes.mask
  const masks: Record<string, Mask> =
    set && mask ? { cover: shownMask({ mask, settings: maskSettingsOf(set) }) } : {}
  await slowly(mode, (options) =>
    session.apply(
      'Remove the fringe',
      async (picture) => {
        const edit: TileEdit = { before: new Map(), after: new Map() }
        await workTiles(
          await mode.workers(),
          fringeKind,
          fringeKind.check({ width }),
          { pictures: { picture }, masks },
          picture.allKeys(),
          (key, { tile }) => {
            if (tile === undefined) return
            edit.before.set(key, picture.tiles.get(key))
            edit.after.set(key, tile ?? undefined)
          },
          options
        )
        return edit
      },
      { ...options, isCleanup: true }
    )
  )
}

export type ColorRemoval = 'main-color' | 'black' | 'white'

/** Works through all tiles in short turns, so the page goes on answering. */
async function inTurns(
  grid: TileGrid,
  { signal, onProgress }: WorkOptions,
  work: (key: number) => TileEdit
): Promise<TileEdit> {
  const edit: TileEdit = { before: new Map(), after: new Map() }
  let done = 0
  const keys = [...grid.tiles.keys()]
  let start = performance.now()
  for (const key of keys) {
    const { before, after } = work(key)
    for (const [at, tile] of before) edit.before.set(at, tile)
    for (const [at, tile] of after) edit.after.set(at, tile)
    done++
    if (performance.now() - start < SLICE_MS) continue
    onProgress?.(done, keys.length)
    await nextTask()
    signal?.throwIfAborted()
    start = performance.now()
  }
  return edit
}

/**
 * Makes the main colour see-through where it is selected, or takes black or white out of soft
 * edges that were mixed with it.
 */
export async function removeColor(mode: PictureMode, what: ColorRemoval): Promise<void> {
  commitTransform(mode)
  const { session } = mode
  if (!session || session.part === 'mask') return
  const color = pictureSettings.front
  const matte = what === 'black' ? BLACK_MATTE : WHITE_MATTE
  await slowly(mode, (options) =>
    session.apply(
      'Remove a color',
      (grid, selection) =>
        inTurns(grid, options, (key) =>
          what === 'main-color'
            ? colorToAlpha(grid, color, selection, [key])
            : removeMatte(grid, matte, null, [key])
        ),
      options
    )
  )
}
