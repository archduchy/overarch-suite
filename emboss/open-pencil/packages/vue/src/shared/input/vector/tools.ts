import type { Editor } from '@open-pencil/core'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { isPastPointerDragThreshold } from '#vue/shared/input/drag-threshold'
import type { DragState } from '#vue/shared/input/types'

/** Where the pointer is, in canvas (`cx`, `cy`) and screen (`sx`, `sy`) coordinates. */
interface ToolPoint {
  cx: number
  cy: number
  sx: number
  sy: number
}

/** How far the pointer goes, in screen pixels, before a lasso's outline takes another corner. */
const LASSO_STEP = 2

function onCanvas({ cx, cy }: ToolPoint): Vector {
  return { x: cx, y: cy }
}

/**
 * A press of the Cut tool on the path being edited. Released where it began it cuts at the point
 * or the place on a segment under it; a drag draws a line and cuts everything it crosses.
 */
export function startCutDrag(start: ToolPoint, editor: Editor, setDrag: (d: DragState) => void) {
  let end = start
  let dragged = false
  setDrag({
    type: 'vector-tool',
    update(point) {
      end = point
      dragged ||= isPastPointerDragThreshold(start.sx, start.sy, point.sx, point.sy)
      if (dragged)
        editor.nodeEditShowTool({ kind: 'cut-line', from: onCanvas(start), to: onCanvas(end) })
    },
    commit() {
      editor.nodeEditShowTool(null)
      if (dragged) editor.nodeEditCutAcross(onCanvas(start), onCanvas(end))
      else editor.nodeEditCutAt(start.cx, start.cy)
    },
    cancel() {
      editor.nodeEditShowTool(null)
    }
  })
}

/**
 * A press of the Lasso on the path being edited: a drag selects the points inside the outline it
 * draws, added to the selection with Shift, and a click clears the selection.
 */
export function startLassoDrag(
  start: ToolPoint,
  add: boolean,
  editor: Editor,
  setDrag: (d: DragState) => void
) {
  const points = [onCanvas(start)]
  let last = start
  let dragged = false
  setDrag({
    type: 'vector-tool',
    update(point) {
      dragged ||= isPastPointerDragThreshold(start.sx, start.sy, point.sx, point.sy)
      if (Math.hypot(point.sx - last.sx, point.sy - last.sy) < LASSO_STEP) return
      last = point
      points.push(onCanvas(point))
      if (dragged) editor.nodeEditShowTool({ kind: 'lasso', points: [...points] })
    },
    commit() {
      editor.nodeEditShowTool(null)
      if (dragged || !add) editor.nodeEditLasso(dragged ? points : [], add)
    },
    cancel() {
      editor.nodeEditShowTool(null)
    }
  })
}

/**
 * A press of the Variable width tool on the path being edited: it takes hold of a width point or
 * one of its handles, or adds a point to the path. A side's handle changes the width there, on
 * both sides unless Alt is held; the point itself goes along the path, past the places it snaps to
 * with Ctrl held. The press and its drag are one change.
 */
export function startWidthDrag(
  start: ToolPoint,
  keys: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>,
  editor: Editor,
  setDrag: (d: DragState) => void
) {
  const free = keys.ctrlKey || keys.metaKey
  if (!editor.nodeEditPressWidth(start.cx, start.cy, { add: keys.shiftKey, free })) return
  let dragged = false
  setDrag({
    type: 'vector-tool',
    update(point, now) {
      dragged ||= isPastPointerDragThreshold(start.sx, start.sy, point.sx, point.sy)
      if (!dragged) return
      editor.nodeEditDragWidth(point.cx, point.cy, {
        oneSide: now?.altKey,
        free: now?.ctrlKey || now?.metaKey
      })
    },
    commit: () => editor.commitNodeEditChanges(),
    cancel: () => editor.cancelGesture()
  })
}
