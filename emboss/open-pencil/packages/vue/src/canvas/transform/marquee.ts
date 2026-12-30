import { difference } from 'es-toolkit'

import { canvasRootId, type Editor } from '@open-pencil/core'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { isGeneratedFrame } from '@open-pencil/scene-graph/generated'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { isViewHidden } from '@open-pencil/scene-graph/view-hidden'

import { isPastPointerDragThreshold } from '#vue/shared/input/drag-threshold'
import type { DragMarquee } from '#vue/shared/input/types'

function intersects(a: Rect, b: Rect) {
  return a.x + a.width > b.x && a.x < b.x + b.width && a.y + a.height > b.y && a.y < b.y + b.height
}

function overlap(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y
  }
}

function encloses(outer: Rect, inner: Rect) {
  return (
    inner.x >= outer.x &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y >= outer.y &&
    inner.y + inner.height <= outer.y + outer.height
  )
}

/** The innermost shown, unlocked layers a marquee touches, where the frames around them show them. */
function nestedHits(graph: SceneGraph, parentId: string, marquee: Rect): string[] {
  return graph.getChildren(parentId).flatMap((node) => {
    if (!node.visible || node.locked || node.internalOnly || isViewHidden(graph, node.id)) return []
    const bounds = getAxisAlignedWorldBounds(node, graph)
    const touched = intersects(marquee, bounds)
    const opens = node.childIds.length > 0 && !isGeneratedFrame(node)
    if (!opens) return touched ? [node.id] : []
    if (!clipsChildren(node)) return nestedHits(graph, node.id, marquee)
    return touched ? nestedHits(graph, node.id, overlap(marquee, bounds)) : []
  })
}

/** The layers of `base` with each of `hits` added, or dropped where it was already selected. */
function toggled(base: readonly string[], hits: string[]): string[] {
  return [...difference(base, hits), ...difference(hits, base)]
}

/**
 * Selects what a marquee touches: the layers of the container it started in, or with `deep` (⌘ or
 * Ctrl held) the layers nested in them, as in Figma.
 */
export function handleMarqueeMove(
  editor: Editor,
  d: DragMarquee,
  cx: number,
  cy: number,
  deep = false
) {
  const marquee = {
    x: Math.min(d.startX, cx),
    y: Math.min(d.startY, cy),
    width: Math.abs(cx - d.startX),
    height: Math.abs(cy - d.startY)
  }

  // Layers are compared by their canvas bounds, so rotated layers and containers match what is drawn.
  const scopeId = d.containerId ?? editor.state.enteredContainerId
  const rootId = scopeId ?? canvasRootId(editor.graph, editor.state)
  const hits = deep ? nestedHits(editor.graph, rootId, marquee) : []
  for (const node of deep ? [] : editor.graph.getChildren(rootId)) {
    if (!node.visible || node.locked || isViewHidden(editor.graph, node.id)) continue
    const bounds = getAxisAlignedWorldBounds(node, editor.graph)
    // As in Figma, on the page a frame or section holding layers needs to be fully enclosed.
    const enclose = !scopeId && editor.graph.isOpenContainer(node.id)
    if (enclose ? encloses(marquee, bounds) : intersects(marquee, bounds)) hits.push(node.id)
  }

  editor.select(d.base ? toggled(d.base, hits) : hits)
  editor.setMarquee(marquee)
}

/**
 * Ends a marquee; a click on a section's empty area, without a drag, selects it when nothing was
 * selected, as in Figma, where the same click with a selection only deselects.
 */
export function finishMarquee(editor: Editor, d: DragMarquee) {
  const container = d.containerId ? editor.graph.getNode(d.containerId) : undefined
  const marquee = editor.state.marquee
  const zoom = editor.state.zoom
  const dragged =
    !!marquee && isPastPointerDragThreshold(0, 0, marquee.width * zoom, marquee.height * zoom)
  if (!dragged && d.selectsSection && container?.type === 'SECTION') editor.select([container.id])
  editor.setMarquee(null)
}
