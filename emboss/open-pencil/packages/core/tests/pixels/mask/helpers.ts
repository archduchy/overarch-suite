import {
  Mask,
  applyEdit,
  applyLayerMask,
  layerMask,
  type Size,
  type TileGrid
} from '@open-pencil/pixels'
import { recipeOf, recipeState, type LayerRecipe } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { maskOfPicture, maskSettingsOf, type PictureSession } from '#core/pixels'
import { decodePicture } from '#core/pixels/decode'
import { pictureStoreOf } from '#core/pixels/images'

import { pictureDocument, rgbaOf, shownHash, type Painted } from '../helpers'

/** A masked layer that is open for painting: the left part shows, the rest is hidden. */
export async function maskedDocument(
  width = 300,
  height = 280,
  shows = 150
): Promise<Painted & { session: PictureSession }> {
  const made = pictureDocument(width, height)
  const session = await made.editor.pictures.open(made.node.id)
  session.setSelection(leftOf(session, shows), 'Select')
  await session.recipes.addMask('selection')
  session.setSelection(null, 'Deselect')
  return { ...made, session }
}

/** Everything left of `x`. */
export function leftOf({ width, height }: Size, x: number): Mask {
  const values = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) values.fill(255, y * width, y * width + x)
  return Mask.fromDense(values, width, height)
}

export const recipeIn = (editor: Editor, id: string): LayerRecipe =>
  expectDefined(recipeOf(expectDefined(editor.graph.getNode(id), 'layer')), 'recipe')

/** The pixels a document holds under a name, painted ones or those of a file. */
export async function pixelsNamed(editor: Editor, name: string): Promise<TileGrid> {
  const painted = await pictureStoreOf(editor.graph)?.pixels(name)
  if (painted) return painted
  const bytes = expectDefined(editor.graph.images.get(name), `picture ${name}`)
  return expectDefined(await decodePicture(bytes, null), `pixels of ${name}`)
}

/** What a recipe's pictures make, worked out by the engine alone. */
export async function madeFrom(editor: Editor, recipe: LayerRecipe): Promise<Uint8Array> {
  const source = (await pixelsNamed(editor, recipe.source)).clone()
  const { mask } = recipe
  if (!mask) return rgbaOf(source)
  const grey = maskOfPicture(await pixelsNamed(editor, mask.image))
  applyEdit(source, applyLayerMask(source, layerMask(grey, maskSettingsOf(mask))), 'redo')
  return rgbaOf(source)
}

/** What a layer shows, after checking that it is what its recipe makes and nothing else. */
export async function shownPixels(editor: Editor, id: string): Promise<Uint8Array> {
  const node = expectDefined(editor.graph.getNode(id), 'layer')
  const shown = rgbaOf(await pixelsNamed(editor, shownHash(editor, id)))
  const state = recipeState(node, editor.graph.images)
  if (state === 'none') return shown
  if (state !== 'fits') throw new Error(`The recipe of the layer is ${state}.`)
  const made = await madeFrom(editor, recipeIn(editor, id))
  if (!Buffer.from(made).equals(Buffer.from(shown))) {
    throw new Error('The layer does not show what its recipe makes.')
  }
  return shown
}
