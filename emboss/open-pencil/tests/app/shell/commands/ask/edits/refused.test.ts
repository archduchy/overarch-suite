import { describe, expect, test } from 'bun:test'

import '#tests/helpers/ask/icons'
import {
  createEditorStore,
  everything,
  layer,
  nodeOf,
  type EditorStore
} from '#tests/helpers/ask/document'

const { ASK_COMMANDS } = await import('@/app/shell/commands/ask/commands')

const run = (store: EditorStore, id: string) =>
  ASK_COMMANDS.find((command) => command.id === id)?.run(store, 'Step', 'Button')

describe.each(ASK_COMMANDS.map(({ id }) => id))('%s', (id) => {
  test('leaves a locked layer, and one inside a locked frame, alone', () => {
    const store = createEditorStore()
    const locked = layer(store, { locked: true })
    const frame = layer(store, { type: 'FRAME', locked: true })
    const inside = layer(store, { parent: frame })
    for (const picked of [locked, inside]) {
      store.select([picked])
      const before = everything(store)
      expect(run(store, id)).toBe('locked')
      expect(everything(store)).toBe(before)
      expect(store.undo.canUndo).toBeFalsy()
    }
  })

  test('leaves a view-only document alone', () => {
    const store = createEditorStore()
    store.select([layer(store, {})])
    store.setReadOnly(true)
    const before = everything(store)
    expect(run(store, id)).toBe('view-only')
    store.clearSelection()
    expect(run(store, id)).toBe('view-only')
    expect(everything(store)).toBe(before)
  })

  test('changes the free layers picked with a locked one', () => {
    const store = createEditorStore()
    const [free, locked] = [layer(store, { x: 900 }), layer(store, { locked: true, x: 1200 })]
    store.select([free, locked])
    const before = structuredClone(nodeOf(store, locked))
    expect(run(store, id)).toBe('done')
    expect(nodeOf(store, locked)).toEqual(before)
  })
})
