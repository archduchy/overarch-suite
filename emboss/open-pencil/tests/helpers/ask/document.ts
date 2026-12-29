import type { SceneNode } from '@open-pencil/scene-graph'
import { getAbsolutePosition } from '@open-pencil/scene-graph/coordinate'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditorStore as create, type EditorStore } from '@/app/editor/session/create'

type Shape = Partial<SceneNode> & { type?: SceneNode['type']; parent?: string }

/** An editor with nothing in it, whose window shows a canvas of 800 by 600. */
export function createEditorStore(): EditorStore {
  return Object.assign(create(), { viewportCanvasCenter: () => ({ x: 400, y: 300 }) })
}

/** Adds a layer to the document, 100 by 40 unless told otherwise. */
export function layer(store: EditorStore, { type = 'RECTANGLE', parent, ...rest }: Shape): string {
  const at = parent ?? store.state.currentPageId
  return store.graph.createNode(type, at, { width: 100, height: 40, ...rest }).id
}

export function nodeOf(store: EditorStore, id: string): SceneNode {
  return expectDefined(store.graph.getNode(id), id)
}

/** The middle of a layer on the page. */
export function middleOf(store: EditorStore, id: string) {
  const { width, height } = nodeOf(store, id)
  const { x, y } = getAbsolutePosition(nodeOf(store, id), store.graph)
  return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
}

/** Everything the document holds, to tell whether an undo brought all of it back. */
export function everything(store: EditorStore) {
  const walk = (node: SceneNode): unknown => ({
    ...structuredClone(node),
    children: store.graph.getChildren(node.id).map(walk)
  })
  return JSON.stringify(walk(nodeOf(store, store.state.currentPageId)))
}

/** Checks that one undo takes the whole edit back, and one redo brings it again. */
export function steps(store: EditorStore, edit: () => unknown) {
  const before = everything(store)
  const selected = [...store.state.selectedIds]
  const outcome = edit()
  const after = everything(store)
  store.undoAction()
  const undone = everything(store)
  const picked = [...store.state.selectedIds]
  store.redoAction()
  return {
    outcome,
    changed: before !== after,
    undone: undone === before,
    redone: everything(store) === after,
    pickedAgain: JSON.stringify(picked) === JSON.stringify(selected)
  }
}

export const ONE_STEP = {
  outcome: 'done',
  changed: true,
  undone: true,
  redone: true,
  pickedAgain: true
}

export type { EditorStore }
