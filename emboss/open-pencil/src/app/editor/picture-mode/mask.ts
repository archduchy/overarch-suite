import type { MaskChange, MaskStart, PartName, PictureSession } from '@open-pencil/core/pixels'

import type { EditorStore } from '@/app/editor/active-store'

import { openPicture } from './open'
import { slowly } from './run'
import { maskOf, type PictureMode } from './state'
import { commitTransform } from './transform'

/** Paints on the layer's own pixels or on its mask from now on. */
export function showPart(store: EditorStore, mode: PictureMode, part: PartName): Promise<boolean> {
  const { session } = mode
  return session ? openPicture(store, session.nodeId, part) : Promise.resolve(false)
}

type Recipes = PictureSession['recipes']

/** Changes how the layer's picture is made, once nothing lifted is left hanging. */
function change(
  mode: PictureMode,
  work: (recipes: Recipes, options: Parameters<Recipes['addMask']>[1]) => Promise<void>
): Promise<boolean> {
  commitTransform(mode)
  const { session } = mode
  if (!session) return Promise.resolve(false)
  return slowly(mode, (options) => work(session.recipes, options))
}

/** Gives the layer a mask and goes on painting on that: black hides, white shows. */
export async function addMask(
  store: EditorStore,
  mode: PictureMode,
  from: MaskStart
): Promise<void> {
  const { session } = mode
  const added = await change(mode, (recipes, options) => recipes.addMask(from, options))
  if (added && mode.session === session) await showPart(store, mode, 'mask')
}

/** Shows the mask with other settings while a slider moves. */
export function previewMask(mode: PictureMode, change: Partial<MaskChange> | null): void {
  const mask = maskOf(mode)
  if (!mask || !mode.session) return
  const { on, density, feather } = { ...mask, ...change }
  mode.session.previewMask(change && { on, density, feather })
}

/** Keeps other settings for the mask, as one step. Gives whether they were taken. */
export async function setMask(mode: PictureMode, setting: MaskChange): Promise<boolean> {
  const isTaken = await change(mode, (recipes, options) =>
    recipes.setMask('Change the mask', setting, options)
  )
  mode.session?.previewMask(null)
  return isTaken
}

export const invertMask = (mode: PictureMode): Promise<boolean> =>
  change(mode, (recipes, options) =>
    recipes.changeMask('Invert mask', (mask) => mask.invert(), options)
  )

/** Works the mask into the pixels, or takes it off; painting goes on on the picture. */
export async function endMask(
  store: EditorStore,
  mode: PictureMode,
  how: 'apply' | 'remove'
): Promise<void> {
  if (mode.session?.part === 'mask' && !(await showPart(store, mode, 'source'))) return
  await change(mode, (recipes, options) =>
    how === 'apply' ? recipes.applyMask(options) : recipes.removeMask()
  )
}
