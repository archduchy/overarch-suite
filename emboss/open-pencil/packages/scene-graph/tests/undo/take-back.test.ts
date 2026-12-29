import { expect, test } from 'bun:test'

import { type HistoryChange, UndoManager } from '#scene-graph/undo'

function history() {
  const values: number[] = [0]
  const heard: HistoryChange[] = []
  const undo = new UndoManager<{ from: number; to: number }>({
    apply: (change, side) => {
      values[0] = side === 'after' ? change.to : change.from
    },
    onChange: (change) => heard.push(change)
  })
  const set = (id: string, to: number) => {
    undo.push({ id, label: id, changes: [{ from: values[0], to }] })
    values[0] = to
  }
  return { undo, values, heard, set }
}

test('takes the newest step back with no redo, saying it was dropped', () => {
  const { undo, values, heard, set } = history()
  set('a', 1)
  set('b', 2)
  expect(undo.takeBack('b')).toBe(true)
  expect(values[0]).toBe(1)
  expect(undo.canRedo).toBe(false)
  expect(undo.peekUndo()?.id).toBe('a')
  expect(heard.at(-1)).toBe('drop')
})

test('leaves an older step, and any step while a batch is open', () => {
  const { undo, values, set } = history()
  set('a', 1)
  set('b', 2)
  expect(undo.takeBack('a')).toBe(false)
  undo.beginBatch('open')
  expect(undo.takeBack('b')).toBe(false)
  undo.commitBatch()
  expect(values[0]).toBe(2)
  expect(undo.peekUndo()?.id).toBe('b')
})
