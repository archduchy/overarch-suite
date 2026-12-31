import type { SceneGraph } from '@open-pencil/scene-graph'
import type { ClippedPictures } from '@open-pencil/scene-graph/pictures'

import { drawClippedPicture } from '#core/canvas/clip/picture'
import { getCanvasKit } from '#core/canvaskit'

import { cleanCopy, type CleanCopy } from './clean-copy'
import { clippedPictures, type DrawClippedPicture } from './clipped'
import type { FigFileExtrasOptions } from './options'
import type { UnreadPages } from './unread-pages'

/** The pictures a file has in place of the document's. */
export interface WrittenPictures {
  /** The layers whose picture the file holds clipped. */
  readonly clipped: ClippedPictures
  /** The bytes made for the file, by the names its records have for them. */
  readonly made: ReadonlyMap<string, Uint8Array>
  /** Takes out of the records what a clean copy goes without; other files keep it all. */
  readonly clean: CleanCopy['clean']
}

const keepAll: CleanCopy['clean'] = () => (entries) => entries

type PictureOptions = Pick<FigFileExtrasOptions, 'ck' | 'renderer' | 'drawClipped' | 'onCleaned'>

/**
 * Draws with the editor's renderer, or one of its own outside the app. The document must be saved
 * even if that fails, so the picture is then written whole, as Emboss shows it clipped anyway.
 */
const drawClippedWith =
  ({ ck, renderer }: PictureOptions): DrawClippedPicture =>
  async (graph, nodeId, index) => {
    try {
      return await drawClippedPicture(ck ?? (await getCanvasKit()), graph, nodeId, index, renderer)
    } catch (error) {
      console.warn('[.fig] Could not draw a clipped picture:', error)
      return null
    }
  }

export async function picturesToWrite(
  graph: SceneGraph,
  options: PictureOptions,
  unread?: UnreadPages
): Promise<WrittenPictures> {
  const { drawClipped = drawClippedWith(options), onCleaned } = options
  const drawn = await clippedPictures(graph, drawClipped)
  if (!onCleaned) return { clipped: drawn.layers, made: drawn.images, clean: keepAll }
  const ck = options.ck ?? (await getCanvasKit())
  const copy = await cleanCopy(ck, graph, { ...drawn, unread }, onCleaned)
  return { clipped: drawn.layers, made: copy.images, clean: copy.clean }
}
