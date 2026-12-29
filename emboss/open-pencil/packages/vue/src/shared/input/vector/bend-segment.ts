import type { Editor, NodeEditState } from '@open-pencil/core'
import { isLineSegment, nearestPointOnNetwork } from '@open-pencil/core/vector'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { isPastPointerDragThreshold } from '#vue/shared/input/drag-threshold'
import type { DragBendSegment, DragEditNode } from '#vue/shared/input/types'

/** A press closer to an end than this bends there, so the handles stay within reach. */
const NEAREST_TO_END = 0.1

/** A Ctrl-press on a segment at a canvas point, which a drag curves as in Figma. */
export function pressToBendSegment(
  es: NodeEditState,
  segmentIndex: number,
  cx: number,
  cy: number,
  click: DragEditNode['click']
): DragBendSegment {
  const segment = es.segments[segmentIndex]
  const start = es.vertices[segment.start]
  const end = es.vertices[segment.end]
  // A straight segment keeps its shape with handles a third of the way along it, which gives the
  // point at each `t` the place it has on the line.
  const third = { x: (end.x - start.x) / 3, y: (end.y - start.y) / 3 }
  const straight = isLineSegment(segment)
  const network = { vertices: [start, end], segments: [{ ...segment, start: 0, end: 1 }] }
  const t = nearestPointOnNetwork(cx, cy, { ...network, regions: [] }, Infinity)?.t ?? 0.5
  return {
    type: 'bend-segment',
    segmentIndex,
    t: Math.min(1 - NEAREST_TO_END, Math.max(NEAREST_TO_END, t)),
    startX: cx,
    startY: cy,
    tangentStart: straight ? third : { ...segment.tangentStart },
    tangentEnd: straight ? { x: -third.x, y: -third.y } : { ...segment.tangentEnd },
    started: false,
    click
  }
}

/**
 * Curves the pressed segment so the point that was pressed follows the cursor, with both ends in
 * place. Each handle moves by how much it pulls on that point, the nearer one the most, and a
 * smooth end keeps its other handle in line.
 */
export function handleBendSegmentMove(d: DragBendSegment, cx: number, cy: number, editor: Editor) {
  const { zoom } = editor.state
  if (!d.started) {
    const past = isPastPointerDragThreshold(d.startX * zoom, d.startY * zoom, cx * zoom, cy * zoom)
    if (!past) return
    d.started = true
  }
  const pullStart = 3 * (1 - d.t) ** 2 * d.t
  const pullEnd = 3 * (1 - d.t) * d.t ** 2
  const total = pullStart ** 2 + pullEnd ** 2
  const moved = (tangent: Vector, pull: number) => ({
    x: tangent.x + ((cx - d.startX) * pull) / total,
    y: tangent.y + ((cy - d.startY) * pull) / total
  })
  editor.nodeEditSetHandle(d.segmentIndex, 'tangentStart', moved(d.tangentStart, pullStart))
  editor.nodeEditSetHandle(d.segmentIndex, 'tangentEnd', moved(d.tangentEnd, pullEnd))
}
