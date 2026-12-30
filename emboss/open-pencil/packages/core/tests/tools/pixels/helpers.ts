import { getTool, refused } from '#core-tests/helpers/tools'
import {
  closeEditors,
  openEditor,
  pictureDocument,
  savedAndReopened,
  shownHash
} from '#core-tests/pixels/helpers'

import type { TileGrid } from '@open-pencil/pixels'
import { limitFollowedDrawing } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { FigmaAPI } from '#core/figma-api'
import { headlessRenderNodes } from '#core/io/formats/raster/headless'
import { decodePicture } from '#core/pixels/decode'

export { closeEditors, getTool, openEditor, refused }

/** What the pixel tools answer with, as far as the tests read it. */
export interface Answer {
  [field: string]: unknown
}

export function figmaFor(editor: Editor): FigmaAPI {
  const figma = new FigmaAPI(editor.graph)
  figma.exportImage = (ids, options) =>
    headlessRenderNodes(editor.graph, options.pageId ?? figma.currentPageId, ids, options)
  return figma
}

type LayerArgs = Parameters<typeof pictureDocument>

export function setup(width = 64, height = 48, layer?: LayerArgs[2], fill?: LayerArgs[3]) {
  const document = pictureDocument(width, height, layer, fill)
  const figma = figmaFor(document.editor)
  /** Calls a tool as the app does: one call is one undo step. */
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await document.editor.recordEditAsync({ label: name }, async () =>
      getTool(name).execute(figma, args)
    )
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Every pixel tool answers an object.
    return result as Answer
  }
  return { ...document, figma, call, id: document.node.id }
}

/** The pixels a layer shows, from the bytes a reader of the document gets. */
export async function shownPixels(editor: Editor, id: string): Promise<TileGrid> {
  const bytes = expectDefined(editor.graph.images.get(shownHash(editor, id)), 'picture file')
  return expectDefined(await decodePicture(bytes, null), 'pixels')
}

export const rgba = (grid: TileGrid): Uint8Array => new Uint8Array(grid.toRgba())

/** The pixels of the layer named `name` after saving and opening the file again. */
export async function reopenedPixels(editor: Editor, name: string): Promise<TileGrid> {
  const { graph } = await savedAndReopened(editor)
  const node = expectDefined(
    [...graph.getAllNodes()].find((found) => found.name === name),
    name
  )
  const hash = expectDefined(node.fills.at(0)?.imageHash, 'picture')
  const bytes = expectDefined(graph.images.get(hash), 'saved file')
  return expectDefined(await decodePicture(bytes, null), 'saved pixels')
}

/** Makes the document a shared one, as joining a board does. */
export function share(editor: Editor): void {
  limitFollowedDrawing(editor.graph, { mayDraw: () => true, mayKeep: () => true })
}
