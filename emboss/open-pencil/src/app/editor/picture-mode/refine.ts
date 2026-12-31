import {
  Mask,
  refineKind,
  workTiles,
  type RefineSettings,
  type WorkOptions
} from '@open-pencil/pixels'

import { slowly } from './run'
import type { EdgeSettings, OpenRefine, PictureMode } from './state'
import { commitTransform } from './transform'

const PLAIN: EdgeSettings = { smooth: 0, shift: 0, feather: 0, contrast: 0 }
/** The engine's edge can't be steeper than this. */
const STEEPEST = 0.99

export const refineSettings = (settings: EdgeSettings): RefineSettings =>
  refineKind.check({ ...settings, contrast: Math.min(settings.contrast, STEEPEST), version: 1 })

export const isRefined = ({ smooth, shift, feather, contrast }: EdgeSettings): boolean =>
  smooth !== 0 || shift !== 0 || feather !== 0 || contrast !== 0

/** Starts to try out a better edge for the selection or for the layer's mask. */
export function startRefine(mode: PictureMode, of: OpenRefine['of']): void {
  const { session } = mode
  commitTransform(mode)
  mode.settle?.()
  const from = of === 'selection' ? session?.selection : session?.recipes.mask
  if (!from) return
  mode.polygon = null
  mode.trace = null
  mode.sheet = null
  mode.refine = { of, from, settings: PLAIN, made: copyOf(from) }
}

const copyOf = (mask: Mask): Mask => mask.combine(new Mask(mask.width, mask.height), 'add')

export function changeRefine(mode: PictureMode, change: Partial<EdgeSettings>): void {
  const { refine } = mode
  if (refine) mode.refine = { ...refine, settings: { ...refine.settings, ...change } }
}

export function cancelRefine(mode: PictureMode): void {
  mode.refine = null
  mode.sheet = null
}

/** The whole mask with the better edge. */
async function refined(
  mode: PictureMode,
  mask: Mask,
  settings: EdgeSettings,
  options: WorkOptions
): Promise<Mask> {
  const made = copyOf(mask)
  await workTiles(
    await mode.workers(),
    refineKind,
    refineSettings(settings),
    { pictures: {}, masks: { mask } },
    Mask.all(mask.width, mask.height).tiles.keys(),
    (key, { mask: tile }) => {
      if (tile) made.tiles.set(key, tile)
      else if (tile === null) made.tiles.delete(key)
    },
    options
  )
  return made
}

/** Makes the edge tried out the real one, as one step. */
export async function applyRefine(mode: PictureMode): Promise<void> {
  const { session, refine } = mode
  cancelRefine(mode)
  if (!session || !refine || !isRefined(refine.settings)) return
  const { of, from, settings } = refine
  await slowly(mode, async (options) => {
    if (of === 'mask') {
      const change = (mask: Mask) => refined(mode, mask, settings, options)
      await session.recipes.changeMask('Improve the edge', change, options)
      return
    }
    const made = await refined(mode, from, settings, options)
    if (session.closed || session.selection !== from) return
    session.setSelection(made.empty ? null : made, 'Improve the edge')
  })
}
