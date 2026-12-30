import type { Editor } from '@open-pencil/core'
import { DEFAULT_TEXT_HEIGHT, DEFAULT_TEXT_WIDTH } from '@open-pencil/core/constants'
import type { NodeType, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { generatedFrameText, SHAPE_WITH_TEXT_SIZE } from '@open-pencil/scene-graph/generated'
import Matrix from '@open-pencil/scene-graph/matrix'

import { arrowGeometry, clickedArrow, nextArrowName } from '#vue/shared/input/arrow'
import { findDrawParent } from '#vue/shared/input/drop-target'
import { hitTestLayerAt } from '#vue/shared/input/geometry'
import { gridRounding } from '#vue/shared/input/snap/resolve'
import { TOOL_TO_NODE } from '#vue/shared/input/types'
import type { DragDraw, DragState } from '#vue/shared/input/types'

/** Maps canvas points into the axes of the parent a layer is drawn in. */
export function parentSpace(editor: Editor, parentId: string): DragDraw['toLocal'] {
  const parent = editor.graph.getNode(parentId)
  if (!parent || parent.type === 'CANVAS') return (x, y) => ({ x, y })
  const toLocal = Matrix.invert(getWorldMatrix(parent, editor.graph)) ?? Matrix.identity()
  return (x, y) => {
    const [lx, ly] = Matrix.mapPoints(toLocal, [x, y])
    return { x: lx, y: ly }
  }
}

function startDraw(
  type: NodeType,
  label: string,
  cx: number,
  cy: number,
  editor: Editor,
  setDrag: (d: DragState) => void
) {
  editor.undo.beginBatch(label)
  const parentId = findDrawParent(cx, cy, type, editor)
  const toLocal = parentSpace(editor, parentId)
  // Figma rounds both corners of a drawn layer to whole pixels.
  const snap = gridRounding(editor)
  const local = toLocal(cx, cy)
  const start = { x: snap(local.x), y: snap(local.y) }
  const arrow = editor.state.activeTool === 'ARROW'
  const name = arrow ? nextArrowName(editor, parentId) : undefined
  const nodeId = editor.createShape(type, start.x, start.y, 0, 0, parentId, name)
  if (type === 'TEXT') editor.graph.updateNode(nodeId, { text: '' })
  editor.select([nodeId])
  const draw = createDraw(editor, nodeId, start.x, start.y, toLocal, type === 'LINE', snap, arrow)
  setDrag(draw)
}

export function startTextDraw(
  cx: number,
  cy: number,
  editor: Editor,
  setDrag: (d: DragState) => void
) {
  // Pressed on a path's outline, the tool types along the path, as in Figma.
  const layer = hitTestLayerAt(cx, cy, true, editor)
  if (layer && editor.typeOnPathAt(layer.id, cx, cy)) {
    editor.setTool('SELECT')
    return
  }
  startDraw('TEXT', 'Create text', cx, cy, editor, setDrag)
}

/** Highlights the path the text tool would type along if pressed here. */
export function hoverTextPath(cx: number, cy: number, editor: Editor) {
  const layer = hitTestLayerAt(cx, cy, true, editor)
  editor.setHoveredNode(layer && editor.canTypeOnPathAt(layer.id, cx, cy) ? layer.id : null)
}

export function startShapeDraw(
  cx: number,
  cy: number,
  editor: Editor,
  setDrag: (d: DragState) => void
) {
  const nodeType = TOOL_TO_NODE[editor.state.activeTool]
  if (!nodeType) return

  startDraw(nodeType, 'Create shape', cx, cy, editor, setDrag)
}

const LINE_ANGLE_STEP = 45

/**
 * A line from the start point to the cursor: its length, no height, and the angle as rotation.
 * `centred`, the start point is its middle.
 */
function lineGeometry(
  d: DragDraw,
  dx: number,
  dy: number,
  shiftKey: boolean,
  centred: boolean
): Partial<SceneNode> {
  let angle = (Math.atan2(dy, dx) * 180) / Math.PI
  // Shift snaps the angle to steps of 45°.
  if (shiftKey) angle = Math.round(angle / LINE_ANGLE_STEP) * LINE_ANGLE_STEP
  const reach = Math.hypot(dx, dy)
  if (!centred) return { x: d.startX, y: d.startY, width: reach, height: 0, rotation: angle }
  const radians = (angle * Math.PI) / 180
  return {
    x: d.startX - Math.cos(radians) * reach,
    y: d.startY - Math.sin(radians) * reach,
    width: reach * 2,
    height: 0,
    rotation: angle
  }
}

/** An arrow from the start point to the cursor, with a line's Shift and Alt. */
function arrowDragGeometry(
  d: DragDraw,
  dx: number,
  dy: number,
  shiftKey: boolean,
  centred: boolean
) {
  const line = lineGeometry(d, dx, dy, shiftKey, false)
  const radians = ((line.rotation ?? 0) * Math.PI) / 180
  const reach = line.width ?? 0
  const to = { x: Math.cos(radians) * reach, y: Math.sin(radians) * reach }
  return arrowGeometry(
    centred ? { x: d.startX - to.x, y: d.startY - to.y } : { x: d.startX, y: d.startY },
    { x: d.startX + to.x, y: d.startY + to.y }
  )
}

/** Sizes the layer being drawn to the pointer; with Alt it grows around where the press was. */
export function handleDrawMove(
  d: DragDraw,
  cx: number,
  cy: number,
  shiftKey: boolean,
  altKey = false
) {
  const point = d.toLocal(cx, cy)
  const to = { x: d.snap(point.x), y: d.snap(point.y) }
  if (d.moving) {
    const from = d.last ?? { x: d.startX, y: d.startY }
    d.startX += to.x - from.x
    d.startY += to.y - from.y
  }
  d.last = to
  let w = to.x - d.startX
  let h = to.y - d.startY
  if (d.arrow) {
    d.update(arrowDragGeometry(d, w, h, shiftKey, altKey))
    return
  }
  if (d.line) {
    d.update(lineGeometry(d, w, h, shiftKey, altKey))
    return
  }

  if (shiftKey) {
    const size = Math.max(Math.abs(w), Math.abs(h))
    w = Math.sign(w) * size
    h = Math.sign(h) * size
  }

  if (altKey) {
    d.update({
      x: d.startX - Math.abs(w),
      y: d.startY - Math.abs(h),
      width: Math.abs(w) * 2,
      height: Math.abs(h) * 2
    })
    return
  }

  d.update({
    x: w < 0 ? d.startX + w : d.startX,
    y: h < 0 ? d.startY + h : d.startY,
    width: Math.abs(w),
    height: Math.abs(h)
  })
}

/** Gives a layer made by a click its default size; returns whether it was only clicked. */
function settleDrawnSize(
  preview: ReturnType<Editor['beginNodePreview']>,
  node: SceneNode,
  arrow: boolean
) {
  const clicked = node.width < 2 && node.height < 2
  if (arrow) {
    if (clicked) preview.update(node.id, clickedArrow({ x: node.x, y: node.y }))
    return clicked
  }
  if (node.type === 'TEXT') {
    preview.update(node.id, {
      width: clicked ? DEFAULT_TEXT_WIDTH : node.width,
      height: clicked ? DEFAULT_TEXT_HEIGHT : node.height,
      textAutoResize: clicked ? 'WIDTH_AND_HEIGHT' : 'NONE'
    })
  } else if (node.type === 'LINE' && node.width < 2) {
    preview.update(node.id, { width: 100, height: 0, rotation: 0 })
    return true
  } else if (node.type === 'SHAPE_WITH_TEXT') {
    // Drawing sizes a new shape rather than resizing it, so it grows to fit its label.
    preview.update(node.id, {
      ...(clicked && { width: SHAPE_WITH_TEXT_SIZE, height: SHAPE_WITH_TEXT_SIZE }),
      shapeTruncates: false
    })
  } else if (clicked) {
    preview.update(node.id, { width: 100, height: 100 })
  }
  return clicked
}

/**
 * A new text, or a new shape's label, takes typing at once, as in FigJam. A text is one undo step
 * with what is typed into it, `madeBy` being the step that drew it.
 */
function startTyping(editor: Editor, node: SceneNode, madeBy: string | undefined) {
  if (node.type === 'TEXT') {
    editor.startTextEditing(node.id, madeBy)
    return
  }
  const label = generatedFrameText(editor.graph, node)
  if (label) editor.startTextEditing(label.id)
}

function createDraw(
  editor: Editor,
  nodeId: string,
  startX: number,
  startY: number,
  toLocal: DragDraw['toLocal'],
  line: boolean,
  snap: DragDraw['snap'],
  arrow: boolean
): DragDraw {
  const graph = editor.graph
  const preview = editor.beginNodePreview('Draw dimensions')
  let finished = false

  function cancel() {
    if (finished) return
    finished = true
    preview.cancel()
    // Never replay an old document's creation undo against a replacement graph.
    if (editor.graph === graph) editor.undo.rollbackBatch()
  }

  function commit() {
    if (finished) return
    if (preview.closed || editor.graph !== graph) {
      cancel()
      return
    }
    finished = true
    const node = graph.getNode(nodeId)
    try {
      const clicked = node ? settleDrawnSize(preview, node, arrow) : false
      preview.commit()
      // Drawn into auto layout, the layer joins the flow at the end.
      const parent = graph.getNode(node?.parentId ?? '')
      if (parent && parent.layoutMode !== 'NONE') editor.runLayoutForNode(parent.id)
      // A shape with text lays its label out in the size it was drawn at.
      if (node?.type === 'SHAPE_WITH_TEXT') editor.runLayoutForNode(node.id)
      // A frame made by a click, not drawn over anything, takes nothing in.
      if (node?.type === 'SECTION' || (node?.type === 'FRAME' && !clicked)) {
        editor.adoptCoveredLayers(node.id)
      }
      editor.undo.commitBatch()
    } catch (error) {
      preview.cancel()
      editor.undo.rollbackBatch()
      throw error
    }
    const drawnBy = editor.undo.isBatching ? undefined : editor.undo.peekUndo()?.id
    editor.setTool('SELECT')
    if (node) startTyping(editor, node, drawnBy)
  }

  // Creation itself is already an edit: avoid rebuilding the backing on the first held frame.
  try {
    preview.update(nodeId, { x: startX, y: startY })
  } catch (error) {
    cancel()
    throw error
  }

  return {
    type: 'draw',
    startX,
    startY,
    toLocal,
    line,
    arrow,
    snap,
    nodeId,
    update: (changes) => {
      if (!finished) preview.update(nodeId, changes)
    },
    commit,
    cancel
  }
}
