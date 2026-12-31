import { pick } from 'es-toolkit'

import { liftPixels, TileGrid } from '@open-pencil/pixels'
import type { SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { indexAboveClipped } from '@open-pencil/scene-graph/masks'
import { isClippedToBelow, withClipToBelow, withoutRecipe } from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import {
  indexAboveSelection,
  parentLocalPoint,
  placeAtIndex,
  resolvePasteTarget
} from '#core/editor/clipboard/paste/target'
import { recordEdit } from '#core/editor/history/edit'
import { exportBounds } from '#core/io/formats/raster/area'
import { rasterSize, renderNodesToPixels } from '#core/io/formats/raster/render'

import { pictureFill, type PictureEngine } from './engine'
import { pictureFillOf, sizeRefusal } from './placement'

export interface EmptyPictureOptions {
  /** The size in pixels, which the layer gets too. */
  width: number
  height: number
  /** The middle of the new layer on the page. */
  center: Vector
  name?: string
}

/** Adds a layer with an empty, see-through picture as one undo step, selects it, gives its id. */
export function addEmptyPicture(
  engine: PictureEngine,
  { width, height, center, name = 'Picture' }: EmptyPictureOptions
): string {
  const refusal = sizeRefusal(width, height)
  if (refusal) throw new Error(refusal)
  const { ctx, graph } = engine
  const picture = engine.addPicture(new TileGrid(width, height))
  const parentId = resolvePasteTarget(ctx)
  const index = indexAboveSelection(ctx, parentId)
  const at = parentLocalPoint(ctx, parentId, center.x, center.y)
  return recordEdit(ctx, { label: 'New picture', selection: 'restore', ownStep: true }, () => {
    const { id } = graph.createNode('RECTANGLE', parentId, {
      name,
      x: Math.round(at.x - width / 2),
      y: Math.round(at.y - height / 2),
      width,
      height,
      fills: [pictureFill(picture)]
    })
    placeAtIndex(graph, [id], parentId, index)
    ctx.runLayoutForNode(id)
    ctx.setSelectedIds(new Set([id]))
    return id
  })
}

/**
 * Has a layer show its picture as it is, with nothing of how it was made: what painting needs when
 * a newer version made it, or when a part of it is gone. One undo step.
 */
export function flattenPicture({ ctx, graph }: PictureEngine, nodeId: string): void {
  const node = graph.getNode(nodeId)
  if (!node) throw new Error('This layer no longer exists.')
  recordEdit(ctx, { label: 'Flatten picture', selection: 'keep', ownStep: true }, () => {
    graph.updateNode(nodeId, withoutRecipe(node))
  })
}

/** Whether a layer's place in `parent` is its place on the page, moved only. */
function isUpright(engine: PictureEngine, parent: SceneNode): boolean {
  const [a, b, , c, d] = getWorldMatrix(parent, engine.graph)
  return a === 1 && b === 0 && c === 0 && d === 1
}

/** Has a new layer take no place of its own where `parent` lays its layers out. */
const outOfTheRow = (parent: SceneNode): Partial<SceneNode> =>
  parent.layoutMode === 'NONE' ? {} : { layoutPositioning: 'ABSOLUTE' }

/** What places a layer in its parent. */
const PLACE = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'flipX',
  'flipY',
  'horizontalConstraint',
  'verticalConstraint'
] as const

/**
 * Draws layers into one picture, `scale` pixels to a unit of the page, and shows it in their
 * place. The layers stay, hidden, under it. One undo step; gives the new layer's id.
 */
export function turnIntoPicture(
  engine: PictureEngine,
  nodeIds: readonly string[],
  { scale = 1, name }: { scale?: number; name?: string } = {}
): string {
  const { ctx, graph } = engine
  const ids = [...nodeIds]
  const nodes = ids.flatMap((id) => graph.getNode(id) ?? [])
  const pageId = nodes.at(0) && graph.pageOf(ids[0])
  const bounds = exportBounds(graph, ids)
  if (!pageId || nodes.length !== ids.length || !bounds) {
    throw new Error('There is nothing to turn into a picture.')
  }
  const size = rasterSize(bounds, scale)
  const refusal = sizeRefusal(size.width, size.height)
  if (refusal) throw new Error(refusal)
  const [ck, renderer] = [ctx.getCk(), ctx.getRenderer()]
  if (!ck || !renderer) throw new Error('The canvas is not ready yet.')
  const drawn = renderNodesToPixels(ck, renderer, graph, pageId, ids, {
    scale,
    colorSpace: 'srgb'
  })
  if (!drawn) throw new Error('The layers could not be drawn.')
  const picture = engine.addPicture(TileGrid.fromRgba(drawn.data, drawn.width, drawn.height))

  // Above the last of them, or on the page where their parent turns or flips what is in it.
  const top = nodes[nodes.length - 1]
  const holder = graph.getNode(top.parentId ?? pageId)
  const beside = holder && holder.type !== 'INSTANCE' && isUpright(engine, holder) ? holder : null
  const parentId = beside?.id ?? pageId
  const at = parentLocalPoint(ctx, parentId, bounds.minX, bounds.minY)
  const label = 'Turn into picture'
  return recordEdit(ctx, { label, selection: 'restore', ownStep: true }, () => {
    const { id } = graph.createNode('RECTANGLE', parentId, {
      name: name ?? (nodes.length === 1 ? top.name : 'Picture'),
      ...at,
      width: drawn.width / scale,
      height: drawn.height / scale,
      fills: [pictureFill(picture)],
      ...(beside ? outOfTheRow(beside) : {})
    })
    if (beside) {
      const above = indexAboveClipped(graph, beside, beside.childIds.indexOf(top.id) + 1)
      placeAtIndex(graph, [id], parentId, above)
    }
    for (const node of nodes) graph.updateNode(node.id, { visible: false })
    ctx.runLayoutForNode(id)
    ctx.setSelectedIds(new Set([id]))
    return id
  })
}

/**
 * Puts the selected pixels of the open picture, or all without a selection, on a layer of their
 * own above it, which shows them in the same place. The picture keeps them and stays open. One
 * undo step; gives the new layer's id.
 */
export async function copyToNewLayer(engine: PictureEngine): Promise<string> {
  const { ctx, graph, session } = engine
  if (!session) throw new Error('No picture is open.')
  await session.rest()
  const node = graph.getNode(session.nodeId)
  const shown = node && pictureFillOf(node)
  const parent = node?.parentId ? graph.getNode(node.parentId) : undefined
  if (!shown || !parent) throw new Error('This layer no longer exists.')
  if (graph.closest(parent.id, (around) => around.type === 'INSTANCE')) {
    throw new Error('A copy of a component takes no new layers. Copy the pixels in the component.')
  }
  const { pixels, box } = liftPixels(session.shownPixels(), session.selection)
  if (!box) throw new Error('There is nothing to copy: the selected pixels are see-through.')
  const picture = engine.addPicture(pixels)
  const label = 'Copy into new layer'
  return recordEdit(ctx, { label, selection: 'restore', ownStep: true }, () => {
    const { id } = graph.createNode('RECTANGLE', parent.id, {
      name: `${node.name} copy`,
      ...pick(node, PLACE),
      fills: [{ ...structuredClone(shown.fill), imageHash: picture }],
      ...outOfTheRow(parent)
    })
    const above = parent.childIds.indexOf(node.id) + 1
    // The pixels of a clipped layer show no more of themselves on the new layer than before.
    if (isClippedToBelow(node)) {
      graph.updateNode(id, { pluginData: withClipToBelow({ pluginData: [] }, true) })
      placeAtIndex(graph, [id], parent.id, above)
    } else placeAtIndex(graph, [id], parent.id, indexAboveClipped(graph, parent, above))
    ctx.runLayoutForNode(id)
    ctx.setSelectedIds(new Set([id]))
    return id
  })
}
