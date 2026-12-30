import { shallowRef } from 'vue'

import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import type { Fill, SceneGraph, SceneNode, Stroke } from '@open-pencil/scene-graph'
import { overrideTarget } from '@open-pencil/scene-graph/instances'
import { hasViewHidden, layersBeside, setViewHidden } from '@open-pencil/scene-graph/view-hidden'

/** Every layer of the current page, outermost first. */
function pageLayers(editor: Editor, parentId = editor.state.currentPageId): SceneNode[] {
  return editor.graph
    .getChildren(parentId)
    .flatMap((node) => (node.internalOnly ? [] : [node, ...pageLayers(editor, node.id)]))
}

function editable(editor: Editor, node: SceneNode) {
  return getNodeEditCapability(editor.graph, node.id).editable
}

/**
 * Whether an instance's layer is hidden because its component hides it, rather than by an edit
 * of this instance; showing everything leaves those as the component draws them.
 */
function hiddenByComponent(graph: SceneGraph, node: SceneNode) {
  const target = overrideTarget(graph, node)
  // The last step of the path names the component's own layer this one repeats.
  const sourceId = target?.path.at(-1)
  return sourceId !== undefined && graph.getNode(sourceId)?.visible === false
}

function lockedLayers(editor: Editor) {
  return pageLayers(editor).filter((node) => node.locked && editable(editor, node))
}

function hiddenLayers(editor: Editor) {
  return pageLayers(editor).filter(
    (node) => !node.visible && editable(editor, node) && !hiddenByComponent(editor.graph, node)
  )
}

/** Unlocks every locked layer of the page, as one undo step. */
export function unlockAllLayers(editor: Editor) {
  const layers = lockedLayers(editor)
  if (layers.length === 0) return
  editor.editTogether('Unlock all layers', () => {
    for (const { id } of layers) editor.updateNodeWithUndo(id, { locked: false }, 'Unlock layer')
  })
}

/** Shows every hidden layer of the page, as one undo step. */
export function unhideAllLayers(editor: Editor) {
  const layers = hiddenLayers(editor)
  if (layers.length === 0) return
  editor.editTogether('Unhide all layers', () => {
    for (const { id } of layers) editor.updateNodeWithUndo(id, { visible: true }, 'Show layer')
  })
}

/** Which of a page's layers the view hides is no state of the document, so it is watched here. */
const hiding = shallowRef(0)

export function isHidingOthers(editor: Editor) {
  void hiding.value
  return hasViewHidden(editor.graph, editor.state.currentPageId)
}

/**
 * Shows only the selected layers, or brings the others back. View only: no layer changes, so
 * nothing of it is saved, exported, or undone.
 */
export function toggleHideOthers(editor: Editor) {
  const { graph } = editor
  const pageId = editor.state.currentPageId
  if (hasViewHidden(graph, pageId)) setViewHidden(graph, pageId, null)
  else if (editor.state.selectedIds.size > 0) {
    setViewHidden(graph, pageId, layersBeside(graph, pageId, editor.state.selectedIds))
  }
  hiding.value++
  editor.requestRepaint()
}

/** The paint settings a fill and a stroke share. */
function asFill(stroke: Stroke): Fill {
  const {
    weight: _weight,
    align: _align,
    cap: _cap,
    join: _join,
    dashPattern: _dash,
    ...fill
  } = stroke
  return fill
}

/** A binding of a fill's color moves with it to the strokes, and back. */
function swappedBindings(bound: SceneNode['boundVariables']): SceneNode['boundVariables'] {
  return Object.fromEntries(
    Object.entries(bound).map(([field, variable]) => [
      field.replace(/^(fills|strokes)\//, (_, list) => (list === 'fills' ? 'strokes/' : 'fills/')),
      variable
    ])
  )
}

/** How an outline made from a fill is drawn: as the outline it replaces was. */
function outlineOf(node: SceneNode): Omit<Stroke, keyof Fill> {
  const first = node.strokes.at(0)
  if (!first) return { weight: node.strokeWeight || 1, align: node.strokeAlign }
  const { weight, align, cap, join, dashPattern } = first
  const geometry: Omit<Stroke, keyof Fill> = { weight, align }
  if (cap) geometry.cap = cap
  if (join) geometry.join = join
  if (dashPattern) geometry.dashPattern = dashPattern
  return geometry
}

function swappedPaints(node: SceneNode): Partial<SceneNode> {
  const geometry = outlineOf(node)
  return {
    fills: node.strokes.map(asFill),
    strokes: node.fills.map((fill) => ({ ...fill, ...geometry })),
    fillStyleId: node.strokeStyleId,
    strokeStyleId: node.fillStyleId,
    boundVariables: swappedBindings(node.boundVariables)
  }
}

export function canSwapPaint(editor: Editor) {
  return (
    editor.state.editingTextId == null &&
    editor.state.nodeEditState == null &&
    editor.state.selectedIds.size > 0
  )
}

/** Swaps fill and outline on every selected layer that has either, as one undo step. */
export function swapFillAndStroke(editor: Editor) {
  if (!canSwapPaint(editor)) return
  const layers = editor
    .getSelectedNodes()
    .filter((node) => node.fills.length + node.strokes.length > 0 && editable(editor, node))
  if (layers.length === 0) return
  editor.editTogether('Swap fill and outline', () => {
    for (const node of layers) {
      editor.updateNodeWithUndo(node.id, swappedPaints(node), 'Swap fill and outline')
    }
  })
}
