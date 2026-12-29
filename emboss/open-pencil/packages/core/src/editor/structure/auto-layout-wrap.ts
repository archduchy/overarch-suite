import { partition, uniq } from 'es-toolkit'

import type { SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import { inLayoutFlow } from '@open-pencil/scene-graph/layout'
import { maxOf } from '@open-pencil/std/arrays'

import { recordEdit } from '#core/editor/history/edit'
import { inferAutoLayout, placedLayers } from '#core/editor/structure/auto-layout-inference'
import { wrapParentId } from '#core/editor/structure/container-wrap'
import type { EditorContext } from '#core/editor/types'
import { computeLayout, resolveComputedLayoutDirection } from '#core/layout'

/**
 * Wrap sibling layers in a new auto layout frame; returns the frame, or null if they are not
 * siblings. Its direction, gap, alignment, and order come from how the layers are placed, and it
 * hugs them, so evenly spaced layers stay where they are. The frame takes the slot of the topmost
 * selected layer, as Figma places a new group, and undo puts every layer back in its old slot,
 * place, and size.
 */
export function wrapInAutoLayout(ctx: EditorContext, selectedNodes: SceneNode[]): string | null {
  const wrapParent = wrapParentId(ctx, selectedNodes)
  const parent = wrapParent ? ctx.graph.getNode(wrapParent) : undefined
  if (!parent) return null
  const parentId = parent.id

  const order = [...parent.childIds]
  // A layer the flow leaves out, such as a hidden one, comes along without shaping the frame.
  const [inFlow, leftOut] = partition(selectedNodes, inLayoutFlow)
  const shaping = inFlow.length > 0 ? inFlow : leftOut
  const bounds = getAxisAlignedBoundsInParent(shaping, parentId, ctx.graph)
  const { order: sortedIds, fields } = inferAutoLayout(
    placedLayers(ctx.graph, shaping, parentId),
    bounds,
    { rtl: resolveComputedLayoutDirection(ctx.graph, parent) === 'RTL' }
  )
  const movedIds = uniq([...sortedIds, ...leftOut.map((node) => node.id)])
  const frameFields: Partial<SceneNode> = {
    name: 'Frame',
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    layoutMode: fields.layoutMode,
    itemSpacing: fields.itemSpacing,
    primaryAxisSizing: 'HUG',
    counterAxisSizing: 'HUG',
    primaryAxisAlign: 'MIN',
    counterAxisAlign: fields.counterAxisAlign,
    fills: []
  }
  // Just above the topmost selected layer, before the selected layers move into the frame.
  const slot = maxOf(selectedNodes.map((n) => order.indexOf(n.id))) + 1

  return recordEdit(ctx, { label: 'Wrap in auto layout', selection: 'restore' }, () => {
    const frame = ctx.graph.createNode('FRAME', parentId, frameFields)
    ctx.graph.insertChildAt(frame.id, parentId, slot)
    for (const id of movedIds) ctx.graph.reparentNode(id, frame.id)
    computeLayout(ctx.graph, frame.id)
    ctx.runLayoutForNode(frame.id)
    ctx.setSelectedIds(new Set([frame.id]))
    return frame.id
  })
}
