import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

/** How far a frame is scrolled. */
export interface ScrollOffset extends Vector {
  /**
   * How much less than the frame shows, below zero, on a device: a layer kept in place moves by it
   * when the frame's far side holds it.
   */
  pin?: Vector
}

/** How far each scrolling frame is scrolled, by its ID; a frame not here is at its start. */
export type ScrollOffsets = ReadonlyMap<string, ScrollOffset>

const START: Readonly<Vector> = Object.freeze({ x: 0, y: 0 })

/** How far a frame can scroll each way: none along a direction it does not scroll in. */
export function scrollRange(graph: SceneGraph, frame: SceneNode): Vector {
  if (frame.scrollDirection === 'NONE') return START
  const content = graph
    .getChildren(frame.id)
    .filter((child) => child.visible && child.scrollBehavior !== 'FIXED')
  if (content.length === 0) return START
  const bounds = getAxisAlignedBoundsInParent(content, frame.id, graph)
  // An auto layout frame keeps its padding after the last layer, as Figma scrolls it.
  const laidOut = frame.layoutMode !== 'NONE'
  const right = bounds.x + bounds.width + (laidOut ? frame.paddingRight : 0)
  const bottom = bounds.y + bounds.height + (laidOut ? frame.paddingBottom : 0)
  return {
    x: frame.scrollDirection === 'VERTICAL' ? 0 : Math.max(0, right - frame.width),
    y: frame.scrollDirection === 'HORIZONTAL' ? 0 : Math.max(0, bottom - frame.height)
  }
}

/** An offset kept between a frame's start and its end. */
export function clampScroll(offset: Vector, range: Vector): Vector {
  return {
    x: Math.min(range.x, Math.max(0, offset.x)),
    y: Math.min(range.y, Math.max(0, offset.y))
  }
}

/** Sticky layers stop at the edge their frame scrolls them past, where they rest beyond it. */
function stuck(position: number, offset: number): number {
  return position < 0 ? -offset : Math.max(-offset, -position)
}

/** How far a layer kept in place moves along one way, by the side of its frame that holds it. */
function pinnedBy(constraint: SceneNode['verticalConstraint'], pin: number): number {
  if (constraint === 'MAX') return pin
  return constraint === 'CENTER' ? pin / 2 : 0
}

/** How far a layer is drawn from where it rests while the frame it is in is scrolled. */
export function scrolledBy(child: SceneNode, offset: ScrollOffset | undefined): Vector {
  if (!offset) return START
  if (child.scrollBehavior === 'FIXED') {
    const { pin } = offset
    if (!pin) return START
    return {
      x: pinnedBy(child.horizontalConstraint, pin.x),
      y: pinnedBy(child.verticalConstraint, pin.y)
    }
  }
  if (child.scrollBehavior === 'STICKY')
    return { x: stuck(child.x, offset.x), y: stuck(child.y, offset.y) }
  // No negative zero, which would tell a layer at rest from one never scrolled.
  return { x: -offset.x || 0, y: -offset.y || 0 }
}

/** The layers scrolling moves, with how far from where they rest. */
export function scrolledLayers(graph: SceneGraph, offsets: ScrollOffsets): Map<string, Vector> {
  const moved = new Map<string, Vector>()
  for (const [frameId, offset] of offsets)
    for (const child of graph.getChildren(frameId)) {
      const by = scrolledBy(child, offset)
      if (by.x !== 0 || by.y !== 0) moved.set(child.id, by)
    }
  return moved
}

/**
 * The frame a layer scrolls in, and the offset that brings the layer to its top left corner,
 * `from` which it stops: the nearest frame around it with room to scroll. Null with none.
 */
export function scrollToLayer(
  graph: SceneGraph,
  targetId: string,
  from: Vector = START,
  rangeOf: (frame: SceneNode) => Vector = (frame) => scrollRange(graph, frame)
): { frameId: string; offset: Vector } | null {
  const target = graph.getNode(targetId)
  const frame =
    target?.parentId &&
    graph.closest(target.parentId, (node) => {
      const range = rangeOf(node)
      return range.x > 0 || range.y > 0
    })
  if (!frame) return null
  const at = graph.getAbsolutePosition(targetId)
  const origin = graph.getAbsolutePosition(frame.id)
  const offset = { x: at.x - origin.x - from.x, y: at.y - origin.y - from.y }
  return { frameId: frame.id, offset: clampScroll(offset, rangeOf(frame)) }
}

/** How far a frame scrolls; a screen larger than what shows of it scrolls the rest of it too. */
export const shownRange =
  (visible: (screen: Size) => Size) =>
  (graph: SceneGraph, frame: SceneNode, isScreen: boolean): Vector => {
    const range = scrollRange(graph, frame)
    if (!isScreen) return range
    const { width, height } = visible(frame)
    return {
      x: range.x + Math.max(0, frame.width - width),
      y: range.y + Math.max(0, frame.height - height)
    }
  }
