import type * as v from 'valibot'

import {
  contentBox,
  cropMask,
  cropPixels,
  greyFromMask,
  type PixelRect,
  type TileGrid,
  type TrimSettings
} from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import MatrixMath from '@open-pencil/scene-graph/matrix'
import {
  cropChanges,
  cropReshapesLayer,
  pictureBounds,
  pictureMatrix
} from '@open-pencil/scene-graph/pictures'

import type { FigmaAPI } from '#core/figma-api'
import { maskOfPicture } from '#core/pixels/recipe/parts'
import { uncutPixels } from '#core/pixels/recipe/uncut'
import { intersect } from '#core/prototype/hotspots'
import type { editPixelsInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import { paintColor, partsNow, pixelsOf, sameTarget, showParts, type Target } from './target'
import { workshopOf } from './workshop'

type Args = v.InferOutput<typeof editPixelsInputSchema>

const settingsOf = ({ color, tolerance, margin }: Args): TrimSettings => ({
  version: 1,
  by: color === undefined ? 'alpha' : 'color',
  color: color === undefined ? [255, 255, 255] : paintColor(color, 'trim').rgb,
  tolerance: Math.round(tolerance),
  margin: Math.round(margin)
})

/** How a layer changes that shows only `box` of its picture from now on, with each pixel in place. */
function placed(
  graph: SceneGraph,
  node: SceneNode,
  index: number,
  picture: TileGrid,
  box: PixelRect
): Partial<SceneNode> {
  const layer = { x: 0, y: 0, width: node.width, height: node.height }
  const size = { width: box.x1 - box.x0, height: box.y1 - box.y0 }
  const matrix = MatrixMath.multiply(
    pictureMatrix(node.fills[index], node, picture),
    MatrixMath.translated(box.x0, box.y0)
  )
  const bounds = pictureBounds(matrix, size)
  const crop = cropReshapesLayer(graph, node) ? intersect(layer, bounds) : layer
  if (!crop) throw new ToolRefusedError('The layer shows none of the pixels that would be left.')
  const changes = cropChanges(graph, node, index, size, crop, matrix)
  if (!changes) throw new ToolRefusedError('The picture is drawn too flat to trim it.')
  return changes
}

/** Cuts off what is empty round a picture; the pixels that stay keep their place on the page. */
export async function trimPicture(figma: FigmaAPI, target: Target, args: Args) {
  const { picture } = target
  const shown = await pixelsOf(target, 'shown')
  const source = await pixelsOf(target)
  const before = partsNow(picture)
  const uncut = before.cut && (await uncutPixels(before, workshopOf(target.graph).results))
  const mask = picture.recipe?.mask ? maskOfPicture(await pixelsOf(target, 'mask')) : null
  const { graph } = sameTarget(figma, target)
  const { width, height } = shown
  const box = contentBox(shown, settingsOf(args))
  if (!box) throw new ToolRefusedError('Nothing would be left of this picture.')
  const size = { width: box.x1 - box.x0, height: box.y1 - box.y0 }
  const from = { width, height }
  if (size.width === width && size.height === height) return { changed: false, picture: size, from }
  const { store } = workshopOf(graph)
  const pixels = store.add(cropPixels(source, box))
  const image = mask && store.add(greyFromMask(cropMask(mask, box)))
  const made = image ? [pixels, image] : [pixels]
  const parts = { ...before, source: pixels.name }
  if (parts.mask && image) parts.mask = { ...parts.mask, image: image.name }
  if (uncut) {
    const from = store.add(cropPixels(uncut.grid, box))
    parts.cut = { from: from.name, made: pixels.name }
    made.push(from)
  }
  await showParts(figma, target, parts, made, (node, index) =>
    placed(graph, node, index, shown, box)
  )
  return { changed: true, picture: size, from, cut_off: { left: box.x0, top: box.y0 } }
}
