import { pick } from 'es-toolkit'
import type * as v from 'valibot'

import {
  Transform,
  deletePixels,
  fillPixels,
  liftPixels,
  transformMask,
  type AffineMatrix,
  type Mask,
  type PixelRect,
  type TileEdit,
  type TileGrid
} from '@open-pencil/pixels'
import type { SceneNode } from '@open-pencil/scene-graph'
import { indexAboveClipped } from '@open-pencil/scene-graph/masks'
import { isClippedToBelow, withClipToBelow } from '@open-pencil/scene-graph/pictures'

import { placeAtIndex } from '#core/editor/clipboard/paste/target'
import type { FigmaAPI } from '#core/figma-api'
import { insertionRefusal } from '#core/tools/create/parent'
import type { editPixelsInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import { removeBackgroundColor, removeFringeOf } from './cutout'
import { moveSelection, selectionOf } from './selection'
import {
  changePicture,
  editableTarget,
  needed,
  paintColor,
  pixelsOf,
  sameTarget,
  type Target
} from './target'
import { trimPicture } from './trim'
import { withNewPicture } from './workshop'

type Args = v.InferOutput<typeof editPixelsInputSchema>
type Moving = 'move' | 'scale' | 'rotate' | 'flip'

const NOTHING = 'There is nothing to change: the selected pixels are see-through.'

/** `linear` applied around the point (x, y), so that point stays. */
function around(a: number, b: number, c: number, d: number, x: number, y: number): AffineMatrix {
  return [a, b, c, d, x - a * x - c * y, y - b * x - d * y]
}

const MATRICES: Record<Moving, (args: Args, box: PixelRect) => AffineMatrix> = {
  move: (args) => {
    if (args.dx === 0 && args.dy === 0) throw new ToolRefusedError('"move" needs dx or dy.')
    return [1, 0, 0, 1, args.dx, args.dy]
  },
  scale: (args, box) => {
    const x = needed(args.factor_x, 'factor_x', 'scale')
    const y = args.factor_y ?? x
    return around(x, 0, 0, y, (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2)
  },
  rotate: (args, box) => {
    const radians = (needed(args.degrees, 'degrees', 'rotate') * Math.PI) / 180
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    // Counterclockwise on screen, where y grows downward.
    return around(cos, -sin, sin, cos, (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2)
  },
  flip: (args, box) => {
    const across = needed(args.direction, 'direction', 'flip') === 'horizontal'
    const x = (box.x0 + box.x1) / 2
    return around(across ? -1 : 1, 0, 0, across ? 1 : -1, x, (box.y0 + box.y1) / 2)
  }
}

async function moved(figma: FigmaAPI, args: Args, action: Moving, selection: Mask | null) {
  let after: Mask | null = null
  const result = await changePicture(figma, args.id, (grid: TileGrid): TileEdit[] => {
    const transform = new Transform(grid, selection, args.copy)
    const { box } = transform.lifted
    if (!box) throw new ToolRefusedError(NOTHING)
    const matrix = MATRICES[action](args, box)
    transform.preview(matrix, args.sampling)
    after = selection && transformMask(selection, matrix, args.sampling)
    return [transform.finish()]
  })
  return { result, after: after as Mask | null }
}

/** Puts the selected pixels on a layer of their own above the picture's, in the same place. */
async function copyToNewLayer(figma: FigmaAPI, target: Target, selection: Mask | null) {
  const grid = await pixelsOf(target, 'shown')
  parentFor(sameTarget(figma, target))
  const { pixels, box } = liftPixels(grid, selection)
  if (!box) throw new ToolRefusedError(NOTHING)
  return withNewPicture(target.graph, pixels, (name) => showCopy(sameTarget(figma, target), name))
}

/** The layer a copy of the target goes into, beside it. */
function parentFor({ graph, node }: Target): SceneNode {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  if (!parent) throw new ToolRefusedError('This layer no longer exists.')
  const refusal = insertionRefusal(graph, parent.id, 'appendChild')
  if (refusal) throw new ToolRefusedError(refusal)
  return parent
}

function showCopy(target: Target, imageHash: string) {
  const { graph, node, picture } = target
  const parent = parentFor(target)
  const place: (keyof SceneNode)[] = [
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'flipX',
    'flipY',
    'horizontalConstraint',
    'verticalConstraint'
  ]
  const { id } = graph.createNode('RECTANGLE', parent.id, {
    ...pick(node, place),
    name: `${node.name} copy`,
    fills: [{ ...structuredClone(picture.fill), imageHash }]
  })
  // The pixels of a clipped layer show no more of themselves on the new layer than before.
  const isClipped = isClippedToBelow(node)
  if (isClipped) graph.updateNode(id, { pluginData: withClipToBelow({ pluginData: [] }, true) })
  if (parent.layoutMode !== 'NONE') graph.updateNode(id, { layoutPositioning: 'ABSOLUTE' })
  const above = parent.childIds.indexOf(node.id) + 1
  placeAtIndex(graph, [id], parent.id, isClipped ? above : indexAboveClipped(graph, parent, above))
  return { id, source_id: node.id, name: `${node.name} copy` }
}

export async function runEditPixels(figma: FigmaAPI, args: Args) {
  const target = editableTarget(figma, args.id)
  const size = await pixelsOf(target)
  const selection = args.use_selection
    ? selectionOf(target.graph, args.id, target.picture.hash, size)
    : null
  const within = { within_selection: selection !== null }
  const { action } = args

  if (action === 'trim') return { id: args.id, ...(await trimPicture(figma, target, args)) }
  if (action === 'remove_fringe') {
    const { changed } = await changePicture(
      figma,
      args.id,
      (grid) => removeFringeOf(target, grid, args.edge),
      { isCleanup: true }
    )
    return { id: args.id, changed, within_selection: false }
  }
  if (action === 'remove_background_color') {
    const { changed } = await changePicture(figma, args.id, (grid) =>
      removeBackgroundColor(target, grid, args, selection)
    )
    const isWithin = selection !== null && args.from === 'everywhere'
    return { id: args.id, changed, within_selection: isWithin }
  }
  if (action === 'copy_to_new_layer') return copyToNewLayer(figma, target, selection)
  if (action === 'delete') {
    const { changed } = await changePicture(figma, args.id, (grid) => [
      deletePixels(grid, selection)
    ])
    return { id: args.id, changed, ...within }
  }
  if (action === 'fill') {
    const color = paintColor(args.color, 'fill')
    const paint = { color: color.rgb, opacity: args.opacity * color.alpha }
    const { changed } = await changePicture(figma, args.id, (grid) => [
      fillPixels(grid, paint, selection)
    ])
    return { id: args.id, changed, ...within }
  }
  const { result, after } = await moved(figma, args, action, selection)
  const follows =
    selection && after && result.changed && !args.copy
      ? moveSelection(target.graph, args.id, result, selection, after)
      : false
  return { id: args.id, changed: result.changed, ...within, selection_moved: follows }
}
