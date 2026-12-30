import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

/** How long an arrow a click makes, as a line made by a click. */
const CLICKED_LENGTH = 100

/** "Arrow 1", "Arrow 2", and so on beside the layers already there, as drawn layers count. */
export function nextArrowName(editor: Editor, parentId: string) {
  const last = editor.graph.getChildren(parentId).reduce((highest, node) => {
    return Math.max(highest, Number(/^Arrow (\d+)$/.exec(node.name)?.[1] ?? 0))
  }, 0)
  return `Arrow ${last + 1}`
}

/**
 * The vector an arrow from `tail` to `head` is: a single segment with an arrow head on its end,
 * since a LINE's cap would put a head on both ends.
 */
export function arrowGeometry(tail: Vector, head: Vector): Partial<SceneNode> {
  const x = Math.min(tail.x, head.x)
  const y = Math.min(tail.y, head.y)
  const still = { x: 0, y: 0 }
  return {
    x,
    y,
    width: Math.abs(head.x - tail.x),
    height: Math.abs(head.y - tail.y),
    vectorNetwork: {
      vertices: [
        { x: tail.x - x, y: tail.y - y },
        { x: head.x - x, y: head.y - y, strokeCap: 'ARROW_LINES' }
      ],
      segments: [{ start: 0, end: 1, tangentStart: still, tangentEnd: still }],
      regions: []
    }
  }
}

export function clickedArrow(start: Vector) {
  return arrowGeometry(start, { x: start.x + CLICKED_LENGTH, y: start.y })
}
