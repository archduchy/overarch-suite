import { afterEach, beforeEach, expect, test } from 'bun:test'

import { computed } from 'vue'

import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { useVariableLocks } from '@/components/variables/locks'

let editor: EditorStore

beforeEach(() => {
  editor = createEditorStore()
})
afterEach(() => editor.dispose())

test('the variables of a read-only document are locked, their collection too', () => {
  const collection = editor.graph.createCollection('Sizes').id
  const id = editor.graph.createVariable('gap', 'FLOAT', collection).id
  const locks = useVariableLocks(
    editor,
    computed(() => editor.graph.variableCollections.get(collection) ?? null)
  )
  expect([locks.collectionLock.value, locks.variableLock(id)]).toEqual([null, null])
  editor.setReadOnly(true)
  expect([locks.collectionLock.value, locks.variableLock(id)]).toEqual(['document', 'document'])
  editor.setReadOnly(false)
  expect([locks.collectionLock.value, locks.variableLock(id)]).toEqual([null, null])
})
