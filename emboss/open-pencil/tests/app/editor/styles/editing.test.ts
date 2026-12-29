import { expect, test } from 'bun:test'

import type { Fill } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditorStore } from '@/app/editor/session/create'
import { styleEditingStore } from '@/app/editor/styles/editing'

const blue: Fill = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 1, a: 1 },
  opacity: 1,
  visible: true
}

function setup(kind: 'fill' | 'text' | 'effect') {
  const store = createEditorStore()
  const styleId = expectDefined(store.createStyle({ kind, name: 'Style' }))
  const type = kind === 'text' ? 'TEXT' : 'RECTANGLE'
  const user = store.graph.createNode(type, store.state.currentPageId)
  store.applyStyle(kind, [user.id], styleId)
  const styleType = ({ fill: 'FILL', text: 'TEXT', effect: 'EFFECT' } as const)[kind]
  const nodeId = expectDefined(store.graph.getSharedStyleNode(styleId, styleType)).id
  const read = (id: string) => expectDefined(store.graph.getNode(id))
  return {
    store,
    styleId,
    user: user.id,
    nodeId,
    read,
    editor: styleEditingStore(store, styleId, nodeId)
  }
}

test('a style editor sees the style as its selection and leaves the canvas selection alone', () => {
  const { store, user, nodeId, editor } = setup('fill')
  store.select([user])
  expect([...editor.state.selectedIds]).toEqual([nodeId])
  expect(editor.getSelectedNode()?.id).toBe(nodeId)
  editor.state.gradientEdit = { nodeId, paint: 'fills', index: 0, stop: 0 }
  expect(store.state.gradientEdit).toBeNull()
  expect([...store.state.selectedIds]).toEqual([user])
  store.dispose()
})

test('an edit of the style changes what uses it, in one step, and keeps the link', () => {
  const { store, styleId, user, nodeId, read, editor } = setup('fill')
  editor.updateNodeWithUndo(nodeId, { fills: [blue] }, 'Change fill')
  expect(read(nodeId).fills).toEqual([blue])
  expect(read(user)).toMatchObject({ fills: [blue], fillStyleId: styleId })
  store.undoAction()
  expect(read(nodeId).fills[0]?.color).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  expect(read(user)).toMatchObject({ fillStyleId: styleId })
  expect(read(user).fills[0]?.color).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  store.dispose()
})

test('a drag in the colour picker is one step for the style and its layers', () => {
  const { store, user, nodeId, read, editor } = setup('fill')
  editor.undo.beginBatch('Change fill color')
  editor.updateNodeWithUndo(nodeId, { fills: [{ ...blue, opacity: 0.5 }] }, 'Change fill')
  editor.updateNodeWithUndo(nodeId, { fills: [blue] }, 'Change fill')
  editor.undo.commitBatch()
  expect(read(user).fills).toEqual([blue])
  store.undoAction()
  expect(read(user).fills[0]?.color).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  expect(read(nodeId).fills[0]?.color).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  store.redoAction()
  expect(read(user).fills).toEqual([blue])
  store.dispose()
})

test('a scrubbed value reaches the layers on commit and undoes to the value before it', () => {
  const { store, styleId, user, nodeId, read, editor } = setup('text')
  const before = read(nodeId).fontSize
  editor.updateNode(nodeId, { fontSize: 20 })
  editor.updateNode(nodeId, { fontSize: 32 })
  expect(read(user).fontSize).toBe(before)
  editor.commitNodeUpdate(nodeId, { fontSize: before }, 'Change fontSize')
  expect(read(nodeId).fontSize).toBe(32)
  expect(read(user)).toMatchObject({ fontSize: 32, textStyleId: styleId })
  store.undoAction()
  expect([read(nodeId).fontSize, read(user).fontSize]).toEqual([before, before])
  store.dispose()
})

test('a variable bound to a style binds what uses it', () => {
  const { store, user, nodeId, read, editor } = setup('fill')
  store.addCollection({
    id: 'theme',
    name: 'Theme',
    modes: [{ modeId: 'base', name: 'Base' }],
    defaultModeId: 'base',
    variableIds: []
  })
  store.addVariable({
    id: 'accent',
    name: 'Accent',
    type: 'COLOR',
    collectionId: 'theme',
    valuesByMode: { base: { r: 0, g: 1, b: 0, a: 1 } },
    description: '',
    hiddenFromPublishing: false
  })
  editor.bindVariable(nodeId, 'fills/0/color', 'accent')
  expect(read(nodeId).boundVariables['fills/0/color']).toBe('accent')
  expect(read(user).boundVariables['fills/0/color']).toBe('accent')
  store.undoAction()
  expect(read(user).boundVariables['fills/0/color']).toBeUndefined()
  editor.bindVariable(nodeId, 'fills/0/color', 'accent')
  editor.unbindVariable(nodeId, 'fills/0/color')
  expect(read(user).boundVariables['fills/0/color']).toBeUndefined()
  store.dispose()
})
