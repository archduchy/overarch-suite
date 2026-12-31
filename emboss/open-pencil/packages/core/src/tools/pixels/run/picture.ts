import { uniq } from 'es-toolkit'
import type * as v from 'valibot'

import { TileGrid } from '@open-pencil/pixels'
import { type Fill, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { imageSize } from '@open-pencil/scene-graph/images'
import { indexAboveClipped } from '@open-pencil/scene-graph/masks'
import MatrixMath from '@open-pencil/scene-graph/matrix'

import { BLACK } from '#core/constants'
import { placeAtIndex } from '#core/editor/clipboard/paste/target'
import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { storeImage } from '#core/figma-api/images'
import { exportBounds } from '#core/io/formats/raster/area'
import { rasterSize } from '#core/io/formats/raster/render'
import { pictureStoreOf } from '#core/pixels/images'
import { openPictureOf } from '#core/pixels/open-sessions'
import {
  documentRefusal,
  pictureRefusal,
  pictureToCanvas,
  sizeRefusal
} from '#core/pixels/placement'
import { insertionRefusal } from '#core/tools/create/parent'
import type { editPictureInputSchema } from '#core/tools/pixels/schema'
import { NodeNotFoundError, ToolRefusedError } from '#core/tools/schema'

import { describeSelection, selectionOf, type PictureSize } from './selection'
import { needed, pictureTarget, type Target } from './target'
import { withNewPicture } from './workshop'

type Args = v.InferOutput<typeof editPictureInputSchema>

function pictureFill(imageHash: string): Fill {
  return {
    type: 'IMAGE',
    color: BLACK,
    opacity: 1,
    visible: true,
    imageHash,
    imageScaleMode: 'FILL'
  }
}

function sizeOf({ graph, picture }: Target): PictureSize {
  const state = pictureStoreOf(graph)?.get(picture.hash)
  if (state) return { width: state.width, height: state.height }
  const bytes = graph.images.get(picture.hash)
  const size = bytes ? imageSize(bytes) : null
  if (!size) throw new ToolRefusedError('The picture could not be read.')
  return size
}

/** The box, in picture pixels, around what the layer shows of its picture. */
function shownArea({ graph, node, picture }: Target, { width, height }: PictureSize) {
  const inverse = MatrixMath.invert(pictureToCanvas(graph, node, picture.fill, width, height))
  if (!inverse) return null
  const world = getWorldMatrix(node, graph)
  const corners = MatrixMath.mapPoints(world, [
    0,
    0,
    node.width,
    0,
    node.width,
    node.height,
    0,
    node.height
  ])
  const inside = MatrixMath.mapPoints(inverse, corners)
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < inside.length; i += 2) {
    left = Math.min(left, inside[i])
    right = Math.max(right, inside[i])
    top = Math.min(top, inside[i + 1])
    bottom = Math.max(bottom, inside[i + 1])
  }
  const round = (value: number) => Math.round(value * 100) / 100
  return { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) }
}

function info(figma: FigmaAPI, args: Args) {
  const id = needed(args.id, 'id', 'info')
  const target = pictureTarget(figma, id)
  const { graph, node, picture } = target
  const size = sizeOf(target)
  const open = openPictureOf(graph)
  const refusal = pictureRefusal(graph, id)
  return {
    id,
    name: node.name,
    width: size.width,
    height: size.height,
    shown_area: shownArea(target, size),
    scale_mode: picture.fill.imageScaleMode ?? 'FILL',
    can_edit: refusal === null,
    ...(refusal ? { reason: refusal } : {}),
    open_in_editor: open?.nodeId === id,
    painting: open?.nodeId === id && open.drawing,
    ...describeSelection(selectionOf(graph, id, picture.hash, size), size)
  }
}

function writable(graph: SceneGraph): void {
  const refusal = documentRefusal(graph)
  if (refusal) throw new ToolRefusedError(refusal)
}

function sized(width: number, height: number): void {
  const refusal = sizeRefusal(width, height)
  if (refusal) throw new ToolRefusedError(refusal)
}

/** The layer a new one goes into: the one named, or the page shown. */
function holderFor(figma: FigmaAPI, graph: SceneGraph, parentId: string | undefined): SceneNode {
  const id = parentId ?? figma.currentPageId
  const refusal = insertionRefusal(graph, id, 'appendChild')
  const parent = graph.getNode(id)
  if (refusal || !parent) throw new ToolRefusedError(refusal ?? `Parent ${id} not found`)
  return parent
}

async function addEmpty(figma: FigmaAPI, args: Args) {
  const graph = graphOf(figma)
  writable(graph)
  const width = needed(args.width, 'width', 'new')
  const height = needed(args.height, 'height', 'new')
  sized(width, height)
  const { id: parentId } = holderFor(figma, graph, args.parent_id)
  return withNewPicture(graph, new TileGrid(width, height), (picture) => {
    const { id } = graph.createNode('RECTANGLE', holderFor(figma, graph, parentId).id, {
      name: args.name ?? 'Picture',
      x: args.x ?? 0,
      y: args.y ?? 0,
      width,
      height,
      fills: [pictureFill(picture)]
    })
    return { id, width, height }
  })
}

/** Whether a layer's place in `parent` is its place on the page, moved only. */
function isUpright(graph: SceneGraph, parent: SceneNode): boolean {
  const [a, b, , c, d] = getWorldMatrix(parent, graph)
  return a === 1 && b === 0 && c === 0 && d === 1
}

function layersToDraw(graph: SceneGraph, ids: readonly string[]) {
  const nodes = ids.map((id) => {
    const node = graph.getNode(id)
    if (!node) throw new NodeNotFoundError(id)
    if (node.type === 'CANVAS') throw new ToolRefusedError(`${node.name} is a page, not a layer.`)
    return node
  })
  const pages = uniq(ids.map((id) => graph.pageOf(id)))
  const [pageId] = pages
  if (pages.length !== 1 || !pageId) {
    throw new ToolRefusedError('The layers have to be on one page.')
  }
  return { nodes, pageId }
}

async function fromLayers(figma: FigmaAPI, args: Args) {
  const graph = graphOf(figma)
  writable(graph)
  const ids = uniq(needed(args.ids, 'ids', 'from_layers'))
  const { nodes, pageId } = layersToDraw(graph, ids)
  const bounds = exportBounds(graph, ids)
  if (!bounds) throw new ToolRefusedError('There is nothing to draw: the layers show nothing.')
  const planned = rasterSize(bounds, args.scale)
  sized(planned.width, planned.height)
  if (!figma.exportImage) {
    throw new ToolRefusedError('Layers cannot be drawn in this environment.')
  }
  const bytes = await figma.exportImage(ids, { scale: args.scale, format: 'PNG', pageId })
  const size = bytes ? imageSize(bytes) : null
  if (!bytes || !size) throw new ToolRefusedError('The layers could not be drawn.')
  const hash = storeImage(graph, bytes)

  // Above the last of them, or on the page where their parent turns or flips what is in it.
  const top = nodes[nodes.length - 1]
  const holder = graph.getNode(top.parentId ?? pageId)
  const takes = holder && insertionRefusal(graph, holder.id, 'appendChild') === null
  const beside = holder && takes && isUpright(graph, holder) ? holder : null
  const parent = beside ?? holderFor(figma, graph, pageId)
  const [, , originX, , , originY] = getWorldMatrix(parent, graph)
  const atRoot = parent.type === 'CANVAS'
  const { id } = graph.createNode('RECTANGLE', parent.id, {
    name: args.name ?? (nodes.length === 1 ? top.name : 'Picture'),
    x: bounds.minX - (atRoot ? 0 : originX),
    y: bounds.minY - (atRoot ? 0 : originY),
    width: size.width / args.scale,
    height: size.height / args.scale,
    fills: [pictureFill(hash)],
    ...(parent.layoutMode === 'NONE' ? {} : { layoutPositioning: 'ABSOLUTE' })
  })
  if (beside) {
    const above = indexAboveClipped(graph, beside, beside.childIds.indexOf(top.id) + 1)
    placeAtIndex(graph, [id], beside.id, above)
  }
  for (const node of nodes) graph.updateNode(node.id, { visible: false })
  return { id, width: size.width, height: size.height, hidden: ids }
}

export async function runEditPicture(figma: FigmaAPI, args: Args) {
  if (args.action === 'new') return addEmpty(figma, args)
  if (args.action === 'from_layers') return fromLayers(figma, args)
  return info(figma, args)
}
