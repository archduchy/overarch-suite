import type { LayoutMode, SceneNode } from '@open-pencil/scene-graph'
import { flowChildren, includedStrokeWeights } from '@open-pencil/scene-graph/layout'
import { maxOf } from '@open-pencil/std/arrays'

import { resolveComputedLayoutDirection } from '#core/layout'

import { assertNodeEditable } from './capabilities'
import { acceptsChildren, prepareSlotEdits } from './components/slots'
import { recordEdit } from './history/edit'
import type { NodePreview } from './nodes/preview'
import {
  inferAutoLayout,
  placedLayers,
  type FlowDirection
} from './structure/auto-layout-inference'
import type { EditorContext } from './types'

export function createLayoutModeActions(
  ctx: EditorContext,
  beginNodePreview: (label: string) => NodePreview
) {
  /**
   * Adding, switching, or removing auto layout moves and resizes children, nested layouts, and
   * Hug ancestors. A node preview records every layer it changes, so one undo puts them all back
   * where they were; setting the mode a frame already has records nothing. A frame's first row or
   * column is read off how its layers are placed, as `addAutoLayout` does.
   */
  function setLayoutMode(id: string, mode: LayoutMode) {
    const node = ctx.graph.getNode(id)
    if (!node || node.layoutMode === mode) return
    if (node.layoutMode === 'NONE' && (mode === 'HORIZONTAL' || mode === 'VERTICAL')) {
      addFlow(node, mode)
      return
    }
    const preview = beginNodePreview(mode === 'NONE' ? 'Remove auto layout' : 'Add auto layout')
    preview.update(id, layoutModeUpdates(ctx, node, id, mode))
    preview.commit()
  }

  /**
   * Figma's Add auto layout on a frame: a row or column, whichever its layers are placed in, with
   * the order, gap, and padding they have, so they stay where they are as far as one gap allows.
   */
  function addAutoLayout(id: string) {
    const node = ctx.graph.getNode(id)
    if (node?.layoutMode === 'NONE') addFlow(node)
  }

  function addFlow(frame: SceneNode, mode?: FlowDirection) {
    assertNodeEditable(ctx.graph, frame.id)
    const { order, fields } = inferAutoLayout(
      placedLayers(ctx.graph, flowChildren(ctx.graph, frame), frame.id),
      { x: 0, y: 0, width: frame.width, height: frame.height },
      {
        mode,
        rtl: resolveComputedLayoutDirection(ctx.graph, frame) === 'RTL',
        inset: includedStrokeWeights(frame)
      }
    )
    const label = 'Add auto layout'
    ctx.undo.runBatch(label, () => {
      orderFlow(frame, order, label)
      const preview = beginNodePreview(label)
      preview.update(frame.id, fields)
      preview.commit()
    })
  }

  /**
   * Puts a frame's flow layers in `order`; hidden layers keep their slots. A frame in the locked
   * part of an instance keeps its component's order.
   */
  function orderFlow(frame: SceneNode, order: readonly string[], label: string) {
    const inFlow = new Set(order)
    const next = order.values()
    const childIds = frame.childIds.map((id) => (inFlow.has(id) ? (next.next().value ?? id) : id))
    if (childIds.every((id, index) => id === frame.childIds[index])) return
    if (!acceptsChildren(ctx, frame.id) || !prepareSlotEdits(ctx, [frame.id])) return
    recordEdit(ctx, { label, selection: 'keep' }, () => {
      for (const [index, id] of childIds.entries()) {
        if (frame.childIds[index] !== id) ctx.graph.insertChildAt(id, frame.id, index)
      }
    })
  }

  /**
   * Takes layers out of their parent's auto layout or puts them back, as Figma's Ignore auto
   * layout toggle does. A layer taken out stays where it is and keeps its sizing, which applies
   * again when it returns; its siblings close the gap in the same undo step.
   */
  function setLayoutPositioning(ids: string[], positioning: SceneNode['layoutPositioning']) {
    // Read every place first: taking one layer out moves the siblings after it.
    const targets = ids.flatMap((id) => {
      const node = ctx.graph.getNode(id)
      const parent = node?.parentId ? ctx.graph.getNode(node.parentId) : undefined
      if (!node || !parent || parent.layoutMode === 'NONE') return []
      if (node.layoutPositioning === positioning) return []
      return [{ id, x: node.x, y: node.y }]
    })
    if (targets.length === 0) return
    const preview = beginNodePreview(
      positioning === 'ABSOLUTE' ? 'Ignore auto layout' : 'Use auto layout'
    )
    for (const { id, x, y } of targets) {
      preview.update(
        id,
        positioning === 'ABSOLUTE'
          ? { layoutPositioning: positioning, x, y }
          : { layoutPositioning: positioning }
      )
    }
    preview.commit()
  }

  return { setLayoutMode, addAutoLayout, setLayoutPositioning }
}

function layoutModeUpdates(
  ctx: EditorContext,
  node: SceneNode,
  id: string,
  mode: LayoutMode
): Partial<SceneNode> {
  const updates: Partial<SceneNode> = { layoutMode: mode }
  if (mode === 'GRID' && node.layoutMode !== 'GRID') {
    applyGridDefaults(ctx, node, id, updates)
  }
  return updates
}

function applyGridDefaults(
  ctx: EditorContext,
  node: SceneNode,
  id: string,
  updates: Partial<SceneNode>
) {
  const children = ctx.graph.getChildren(id)
  const cols = Math.max(2, Math.ceil(Math.sqrt(children.length)))
  const rows = Math.max(1, Math.ceil(children.length / cols))
  updates.gridTemplateColumns = Array.from({ length: cols }, () => ({
    sizing: 'FR' as const,
    value: 1
  }))
  updates.gridTemplateRows = Array.from({ length: rows }, () => ({
    sizing: 'FR' as const,
    value: 1
  }))
  updates.gridColumnGap = 0
  updates.gridRowGap = 0
  updates.primaryAxisSizing = 'FIXED'
  updates.counterAxisSizing = 'FIXED'
  if (node.primaryAxisSizing === 'HUG' || node.counterAxisSizing === 'HUG') {
    const maxChildW = maxOf([...children.map((child) => child.width), 100])
    const maxChildH = maxOf([...children.map((child) => child.height), 100])
    updates.width = maxChildW * cols
    updates.height = maxChildH * rows
  }
  updates.paddingTop = 0
  updates.paddingRight = 0
  updates.paddingBottom = 0
  updates.paddingLeft = 0
}
