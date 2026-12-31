import { round } from 'es-toolkit/math'
import { toUint8Array } from 'js-base64'
import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import type { Rect, Size } from '@open-pencil/scene-graph/primitives'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import type { RGBAImage } from '#core/io/formats/raster'
import { resampled } from '#core/io/formats/raster/resample'
import { toolNumber } from '#core/tools/schema'
import { boundedRasterScale } from '#core/tools/vector/export'

import { DIFF_COLOR, type RenderedLayer } from './pixels'

const pixelSchema = toolNumber(v.pipe(v.number(), v.integer(), v.minValue(0)))
const pixelsSchema = toolNumber(v.pipe(v.number(), v.integer(), v.minValue(1)))

export const pictureInputs = {
  picture: v.optional(
    v.pipe(
      v.string(),
      v.description(
        'Instead of to: a PNG, JPEG, or WEBP as Base64 to compare with, such as a screenshot of the same screen in Roblox Studio. It is scaled to the layer’s size'
      )
    )
  ),
  picture_area: v.optional(
    v.pipe(
      v.strictObject({ x: pixelSchema, y: pixelSchema, width: pixelsSchema, height: pixelsSchema }),
      v.description(
        'Where in the picture the layer is, in the picture’s pixels, where it shows more than the layer'
      )
    )
  )
}

/** How far the proportions of the picture and the layer may differ. */
const SAME_SHAPE = 0.02
const MOST_LISTED = 12
/** The share of a layer's pixels that have to differ for it to be named. */
const NAMED_FROM = 0.03

function leaves(graph: SceneGraph, node: SceneNode): SceneNode[] {
  if (!node.visible) return []
  const children = node.childIds.flatMap((id) => graph.getNode(id) ?? [])
  return children.length > 0 ? children.flatMap((child) => leaves(graph, child)) : [node]
}

const isMarked = (data: Uint8Array, offset: number) =>
  DIFF_COLOR.every((value, channel) => data[offset + channel] === value)

/** The layers that hold most of the marked pixels, each with the share of its box that differs. */
export function layersThatDiffer(
  graph: SceneGraph,
  root: SceneNode,
  { width, height, data }: RGBAImage,
  scale: number
) {
  const origin = getAxisAlignedWorldBounds(root, graph)
  const found = leaves(graph, root).flatMap((node) => {
    if (node === root) return []
    const box = getAxisAlignedWorldBounds(node, graph)
    const left = Math.max(0, Math.floor((box.x - origin.x) * scale))
    const top = Math.max(0, Math.floor((box.y - origin.y) * scale))
    const right = Math.min(width, Math.ceil((box.x + box.width - origin.x) * scale))
    const bottom = Math.min(height, Math.ceil((box.y + box.height - origin.y) * scale))
    if (right <= left || bottom <= top) return []
    let changed = 0
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) if (isMarked(data, (y * width + x) * 4)) changed++
    const ratio = round(changed / ((right - left) * (bottom - top)), 4)
    return ratio >= NAMED_FROM
      ? [{ id: node.id, name: node.name, changedRatio: ratio, changed }]
      : []
  })
  return found
    .toSorted((a, b) => b.changed - a.changed)
    .slice(0, MOST_LISTED)
    .map(({ id, name, changedRatio }) => ({ id, name, changedRatio }))
}

/** The layer's own box of its drawing, without the shadows and strokes round it. */
function ownBox({ image, originX, originY }: RenderedLayer, box: Rect, scale: number): RGBAImage {
  const width = Math.max(1, Math.round(box.width * scale))
  const height = Math.max(1, Math.round(box.height * scale))
  const left = Math.round((box.x - originX) * scale)
  const top = Math.round((box.y - originY) * scale)
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [fromX, fromY] = [x + left, y + top]
      if (fromX < 0 || fromY < 0 || fromX >= image.width || fromY >= image.height) continue
      const from = (fromY * image.width + fromX) * 4
      data.set(image.data.subarray(from, from + 4), (y * width + x) * 4)
    }
  return { width, height, data }
}

const OPAQUE = 255

/** Puts the layer's pixels where nothing solid is drawn, as the picture shows the game there. */
function withoutSeeThrough(picture: RGBAImage, layer: RGBAImage): number {
  let left = 0
  for (let offset = 0; offset < layer.data.length; offset += 4) {
    if (layer.data[offset + 3] === OPAQUE) continue
    picture.data.set(layer.data.subarray(offset, offset + 4), offset)
    left++
  }
  return left
}

export interface PictureArguments {
  from: string
  picture: string
  area?: Rect
  scale: number
  maxEdge: number
}

function areaIn(picture: Size, wanted: Rect | undefined, box: Rect): Rect | { error: string } {
  const area = wanted ?? { x: 0, y: 0, width: picture.width, height: picture.height }
  if (area.x + area.width > picture.width || area.y + area.height > picture.height)
    return {
      error: `picture_area reaches past the picture, which is ${picture.width} × ${picture.height}`
    }
  const share = area.width / area.height / (box.width / box.height)
  if (Math.abs(share - 1) <= SAME_SHAPE) return area
  return {
    error:
      `The ${wanted ? 'picture_area' : 'picture'} is ${area.width} × ${area.height} and the layer ` +
      `${round(box.width, 2)} × ${round(box.height, 2)}, which are other proportions. ` +
      'Pass picture_area with where the layer is in the picture.'
  }
}

/** The layer and the picture at one size, ready to be compared. */
export async function layerAndPicture(
  figma: FigmaAPI,
  { from, picture, area: wanted, scale: asked, maxEdge }: PictureArguments,
  render: (id: string, scale: number) => Promise<RenderedLayer | { error: string }>
) {
  const graph = graphOf(figma)
  const node = graph.getNode(from)
  const decoded = figma.rasterCodec?.decode(toUint8Array(picture))
  if (!node || !decoded)
    return { error: 'The picture is not a PNG, JPEG, or WEBP that can be read' }
  const box = getAxisAlignedWorldBounds(node, graph)
  if (box.width <= 0 || box.height <= 0) return { error: `Node "${from}" has no size to compare` }
  const area = areaIn(decoded, wanted, box)
  if ('error' in area) return area
  // No larger than the picture, which has no more to tell.
  const most = Math.min(asked, area.width / box.width)
  const scale = boundedRasterScale(box.width, box.height, most, maxEdge)
  const drawn = await render(from, scale)
  if ('error' in drawn) return drawn
  const layer = ownBox(drawn, box, scale)
  const shown = resampled(decoded, area, layer)
  const seeThrough = withoutSeeThrough(shown, layer)
  return { layer, picture: shown, seeThrough, scale, node }
}
