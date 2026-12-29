import { expect, test } from 'bun:test'

import { UndoManager } from '#scene-graph/undo'

function history() {
  const values: number[] = [0]
  const undo = new UndoManager<{ from: number; to: number }>({
    apply: (change, side) => {
      values[0] = side === 'after' ? change.to : change.from
    }
  })
  const set = (id: string, to: number) => {
    undo.push({ id, label: id, changes: [{ from: values[0], to }] })
    values[0] = to
  }
  return { undo, values, set }
}

test('joins neighbouring steps into one, leaving the steps between them', () => {
  const { undo, values, set } = history()
  for (const [index, id] of ['a', 'b', 'other', 'c'].entries()) set(id, index + 1)
  undo.joinSteps(new Set(['a', 'b', 'c']))

  undo.undo()
  expect(values[0]).toBe(3)
  undo.undo()
  expect(values[0]).toBe(2)
  undo.undo()
  expect([values[0], undo.canUndo]).toEqual([0, false])
  undo.redo()
  expect(values[0]).toBe(2)
})

test('keeps what can be redone', () => {
  const { undo, values, set } = history()
  for (const [index, id] of ['a', 'b', 'c'].entries()) set(id, index + 1)
  undo.undo()
  undo.joinSteps(new Set(['a', 'b', 'c']))
  undo.redo()
  expect(values[0]).toBe(3)
  undo.undo()
  undo.undo()
  expect(values[0]).toBe(0)
})
