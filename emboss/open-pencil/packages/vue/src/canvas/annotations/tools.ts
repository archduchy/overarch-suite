import type { Editor } from '@open-pencil/core'
import type { MeasurementDraft } from '@open-pencil/core/canvas'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  annotationTarget,
  measurementAxis,
  measurementOffsetAt,
  measurementTarget,
  nearestSide,
  type MeasurementEnd,
  type MeasurementSide
} from '@open-pencil/scene-graph/annotations'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import type { CanvasTool, CanvasToolContext } from '#vue/canvas/tools/registry'
import type { HitTestFns } from '#vue/shared/input/select/press'

/** The deepest layer under a point, or the frame or component whose title is there. */
function layerAt(cx: number, cy: number, hitFns: HitTestFns): SceneNode | null {
  return (
    hitFns.hitTestLayer(cx, cy, true) ??
    hitFns.hitTestFrameTitle(cx, cy) ??
    hitFns.hitTestComponentLabel(cx, cy)
  )
}

function noteTargetAt(cx: number, cy: number, { editor, hitFns }: CanvasToolContext) {
  const hit = layerAt(cx, cy, hitFns)
  return hit ? annotationTarget(editor.graph, hit.id) : undefined
}

/** Figma's Annotate tool: a click on a layer opens a new note on it. */
export const annotateTool: CanvasTool = {
  press: ({ event, cx, cy }, context) => {
    if (event.button !== 0) return
    const { editor } = context
    const target = noteTargetAt(cx, cy, context)
    if (!target || editor.graph.closest(target.id, (layer) => layer.locked)) return
    // The canvas would take the focus from the note's text.
    event.preventDefault()
    editor.setTool('SELECT')
    editor.select([target.id])
    editor.openAnnotation({ kind: 'annotation', nodeId: target.id, index: null })
  },
  hover: ({ cx, cy }, context) => {
    context.editor.setHoveredNode(noteTargetAt(cx, cy, context)?.id ?? null)
  }
}

/** The edge nearest a point of the layer under it; along `axis` when a start already chose one. */
function edgeAt(
  cx: number,
  cy: number,
  { editor, hitFns }: CanvasToolContext,
  axis?: 'x' | 'y'
): MeasurementEnd | null {
  const hit = layerAt(cx, cy, hitFns)
  const layer = hit ? measurementTarget(editor.graph, hit.id) : undefined
  if (!layer) return null
  const bounds = getAxisAlignedWorldBounds(layer, editor.graph)
  let side: MeasurementSide = nearestSide(bounds, cx, cy)
  if (axis === 'x') side = cx < bounds.x + bounds.width / 2 ? 'LEFT' : 'RIGHT'
  else if (axis === 'y') side = cy < bounds.y + bounds.height / 2 ? 'TOP' : 'BOTTOM'
  return { nodeId: layer.id, side }
}

/** The draft with its end aimed at a point; none over nothing, or over the edge it starts from. */
function aimed(
  draft: MeasurementDraft,
  cx: number,
  cy: number,
  context: CanvasToolContext
): MeasurementDraft {
  const end = edgeAt(cx, cy, context, measurementAxis(draft.start.side))
  const same = end?.nodeId === draft.start.nodeId && end.side === draft.start.side
  return { ...draft, end: same ? null : end }
}

function startedDraft(editor: Editor): MeasurementDraft | null {
  const { draft } = editor.state.annotations
  return draft?.started ? draft : null
}

function save(editor: Editor, { start, end, offset }: MeasurementDraft): void {
  editor.setMeasurementDraft(null)
  if (end) editor.addMeasurement(start, end, offset)
}

/**
 * Figma's Measure tool: from the edge pressed to the edge released on, or from one click to the
 * next. The line sits where the first edge was pressed.
 */
export const measureTool: CanvasTool = {
  press: ({ event, cx, cy }, context) => {
    if (event.button !== 0) return
    const { editor, setDrag } = context
    const open = startedDraft(editor)
    const picked = open && aimed(open, cx, cy, context)
    if (picked?.end) {
      save(editor, picked)
      return
    }
    const start = edgeAt(cx, cy, context)
    const layer = start && editor.graph.getNode(start.nodeId)
    if (!start || !layer) {
      editor.setMeasurementDraft(null)
      return
    }
    const bounds = getAxisAlignedWorldBounds(layer, editor.graph)
    const cross = measurementAxis(start.side) === 'x' ? cy : cx
    let draft: MeasurementDraft = {
      start,
      end: null,
      offset: measurementOffsetAt(bounds, start.side, cross),
      started: true
    }
    editor.setMeasurementDraft(draft)
    setDrag({
      type: 'measure',
      move(x, y) {
        draft = aimed(draft, x, y, context)
        editor.setMeasurementDraft(draft)
      },
      commit() {
        // Released on no other edge, it waits for a click on one.
        if (draft.end) save(editor, draft)
      },
      cancel: () => editor.setMeasurementDraft(null)
    })
  },
  hover: ({ cx, cy }, context) => {
    const { editor } = context
    const open = startedDraft(editor)
    if (open) {
      editor.setMeasurementDraft(aimed(open, cx, cy, context))
      return
    }
    const start = edgeAt(cx, cy, context)
    editor.setMeasurementDraft(
      start && { start, end: null, offset: { type: 'INNER', relative: 0 }, started: false }
    )
  }
}
