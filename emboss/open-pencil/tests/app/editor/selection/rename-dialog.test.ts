import { afterEach, beforeEach, expect, test } from 'bun:test'

import { requestRenameSelection } from '@/app/editor/selection/rename-dialog'
import { createEditorStore, type EditorStore } from '@/app/editor/session'

let store: EditorStore

beforeEach(() => {
  store = createEditorStore()
  const ids = [0, 50].map((x) => store.createShape('RECTANGLE', x, 0, 20, 20))
  store.select(ids)
})
afterEach(() => store.dispose())

const asked = () => ({
  row: store.state.renameNodeId,
  dialog: store.state.renameSelectionOpen
})

test('renames one layer in its row and several in the dialog', () => {
  requestRenameSelection(store)
  expect(asked()).toEqual({ row: null, dialog: true })
  store.state.renameSelectionOpen = false
  const [id] = store.state.selectedIds
  store.select([id])
  requestRenameSelection(store)
  expect(asked()).toEqual({ row: id, dialog: false })
})

test('a read-only document starts neither', () => {
  store.setReadOnly(true)
  requestRenameSelection(store)
  store.select([...store.state.selectedIds].slice(0, 1))
  requestRenameSelection(store)
  expect(asked()).toEqual({ row: null, dialog: false })
})
