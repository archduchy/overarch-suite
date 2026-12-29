import { partition } from 'es-toolkit/array'
import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { findInstanceAncestor } from '@open-pencil/scene-graph/instances'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { takesOwnPlacement } from '@open-pencil/scene-graph/slots'

import type { Editor } from '#core/editor/create'
import { layoutAngle, layoutFactor, layoutGap, layoutPosition } from '#core/tools/schema'

import { defineEditorTool } from './define'
import { layerOf, layersOf, needed, placeOf } from './layers'
import { layerIdsSchema } from './schema'

const EDGES = {
  left: ['horizontal', 'min'],
  center: ['horizontal', 'center'],
  right: ['horizontal', 'max'],
  top: ['vertical', 'min'],
  middle: ['vertical', 'center'],
  bottom: ['vertical', 'max']
} as const

const ALIGNMENTS = [
  'left',
  'center',
  'right',
  'top',
  'middle',
  'bottom',
  'distribute_horizontal',
  'distribute_vertical',
  'tidy',
  'pack_horizontal',
  'pack_vertical',
  'space'
] as const

function placesOf(editor: Editor, ids: readonly string[]) {
  return ids.map((id) => {
    const { x, y } = placeOf(editor, id)
    return { id, x, y }
  })
}

/** A layer an action left as it was, and why. */
interface StayedLayer {
  id: string
  reason: string
}

type Move = 'align' | 'scale' | 'flip' | 'rotate_by' | 'isometric'

/** Smaller than any move a person could mean, larger than what rounding makes of none. */
const SAME = 1e-6

/** Where a layer stands on the page and how large it is, with whatever it stands in. */
function standing({ graph }: Editor, node: SceneNode): number[] {
  return [...getWorldMatrix(node, graph), node.width, node.height]
}

/** What keeps a layer from an action, or null when nothing does and it was that way already. */
function heldBy({ graph }: Editor, node: SceneNode, move: Move): string | null {
  if (move === 'scale' && node.locked) return 'it is locked'
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  const inInstance = parent !== undefined && findInstanceAncestor(graph, parent.id) !== undefined
  if (!takesOwnPlacement(graph, node) || (move === 'scale' && inInstance))
    return 'its component or template sets this'
  const laidOut = parent && parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE'
  if (move === 'align' && laidOut) return 'its auto layout places it'
  return null
}

/** Makes a change and names the layers it left as they were; it fails when it could move none. */
function moveLayers(
  editor: Editor,
  ids: readonly string[],
  move: Move,
  change: () => void
): StayedLayer[] {
  const before = new Map(ids.map((id) => [id, standing(editor, layerOf(editor, id))]))
  change()
  const stayed = ids
    .map((id) => layerOf(editor, id))
    .filter((node) => {
      const was = before.get(node.id) ?? []
      return standing(editor, node).every((value, index) => Math.abs(value - was[index]) < SAME)
    })
    .map((node) => ({ id: node.id, held: heldBy(editor, node, move) }))
  // Layers that line up already are what was asked for; the other actions always change something.
  const failed = stayed.every(({ held }) => held !== null) || move !== 'align'
  if (stayed.length === ids.length && failed) {
    const reasons = stayed.map(({ id, held }) => `${id}: ${held ?? 'it is that way already'}`)
    throw new Error(`Nothing changed with ${move}. ${reasons.join('; ')}`)
  }
  return stayed.map(({ id, held }) => ({ id, reason: held ?? 'it was that way already' }))
}

export const alignNodes = defineEditorTool({
  name: 'align_nodes',
  description:
    'Line layers up as the Align panel does: to an edge or center of each other, or of their ' +
    'frame for a single layer; spread three or more evenly; tidy them into rows and columns; ' +
    'pack them edge to edge; or space a row or column by a gap. Layers in auto layout take their ' +
    'place from it instead; stayed names those that did not move.',
  input: v.strictObject({
    ids: layerIdsSchema,
    action: v.picklist(ALIGNMENTS),
    gap: v.optional(layoutGap('For space: the gap between neighbors'))
  }),
  run(editor, { ids: asked, action, gap }) {
    const ids = layersOf(editor, asked).map((node) => node.id)
    const stayed = moveLayers(editor, ids, 'align', () => {
      switch (action) {
        case 'distribute_horizontal':
        case 'distribute_vertical':
          if (!editor.canDistributeNodes(ids))
            throw new Error('Distributing needs three or more layers that can move freely')
          editor.distributeNodes(ids, action === 'distribute_vertical' ? 'vertical' : 'horizontal')
          break
        case 'tidy':
        case 'pack_horizontal':
        case 'pack_vertical':
          if (!editor.canArrangeNodes(ids))
            throw new Error('This needs two or more layers that can move freely')
          if (action === 'tidy') editor.tidyNodes(ids)
          else editor.packNodes(ids, action === 'pack_vertical' ? 'vertical' : 'horizontal')
          break
        case 'space':
          if (!editor.selectionSpacing(ids))
            throw new Error('Spacing needs layers that stand in one row or column; tidy them first')
          editor.setSelectionSpacing(ids, needed(gap, 'gap', action))
          break
        default:
          editor.alignNodes(ids, EDGES[action][0], EDGES[action][1])
      }
    })
    return { results: placesOf(editor, ids), ...(stayed.length > 0 && { stayed }) }
  }
})

/** The top left corner of the layers' boxes on the page, which stays put unless told otherwise. */
function cornerOf({ graph }: Editor, ids: readonly string[]): Vector {
  const corners = ids.map((id) => graph.getAbsolutePosition(id))
  return corners.reduce((least, { x, y }) => ({
    x: Math.min(least.x, x),
    y: Math.min(least.y, y)
  }))
}

/** The layers that stand in no other one listed: what turns a layer turns all that is inside. */
function outermost({ graph }: Editor, ids: readonly string[]): string[] {
  const listed = new Set(ids)
  return ids.filter((id) => {
    const parentId = graph.getNode(id)?.parentId
    return !parentId || !graph.closest(parentId, (node) => listed.has(node.id))
  })
}

export const transformNodes = defineEditorTool({
  name: 'transform_nodes',
  description:
    'Scale layers with everything in them (text, strokes, radii, effects), as the Scale tool ' +
    'does; flip them; turn them by an angle; or lay them on a face of an isometric cube. To ' +
    'resize without scaling what is inside, set width and height instead.',
  input: v.strictObject({
    ids: layerIdsSchema,
    scale: v.optional(layoutFactor('2 doubles the size')),
    anchor: v.optional(
      v.pipe(
        v.strictObject({ x: layoutPosition('Page X'), y: layoutPosition('Page Y') }),
        v.description('The point that stays put while scaling; the top left corner if omitted')
      )
    ),
    flip: v.optional(v.picklist(['horizontal', 'vertical'])),
    rotate_by: v.optional(layoutAngle('Degrees to turn by, counterclockwise, about their centers')),
    isometric: v.optional(v.picklist(['top', 'left', 'right', 'flat']))
  }),
  run(editor, { ids: asked, scale, anchor, flip, rotate_by, isometric }) {
    const ids = layersOf(editor, asked).map((node) => node.id)
    if ([scale, flip, rotate_by, isometric].every((value) => value === undefined))
      throw new Error('Pass scale, flip, rotate_by, or isometric')
    if (scale === 0) throw new Error('scale must be more than 0')
    const outer = outermost(editor, ids)
    const stayed: (StayedLayer & { with: Move })[] = []
    const make = (move: Move, change: () => void) => {
      for (const layer of moveLayers(editor, ids, move, change))
        stayed.push({ ...layer, with: move })
    }
    if (scale !== undefined) {
      make('scale', () =>
        editor.scaleLayers(layersOf(editor, ids), scale, anchor ?? cornerOf(editor, ids))
      )
    }
    if (flip) make('flip', () => editor.flipNodes(outer, flip))
    if (rotate_by !== undefined) {
      make('rotate_by', () => {
        // Tools read and write Figma's counterclockwise angle; layers store a clockwise one, which
        // a mirrored layer turns the other way.
        const [mirrored, upright] = partition(outer, (id) => placeOf(editor, id).mirrored)
        editor.rotateNodes(upright, -rotate_by)
        editor.rotateNodes(mirrored, rotate_by)
      })
    }
    // Lying flat is each layer's own to do; a face carries what is inside along.
    if (isometric === 'flat') make('isometric', () => editor.setIsometricFace(ids, null))
    else if (isometric) make('isometric', () => editor.setIsometricFace(outer, isometric))
    return {
      ...(stayed.length > 0 && { stayed }),
      results: ids.map((id) => {
        const { width, height } = layerOf(editor, id)
        const { x, y, rotation } = placeOf(editor, id)
        return { id, x, y, width, height, rotation }
      })
    }
  }
})
