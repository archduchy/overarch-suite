import { expect, test } from 'bun:test'

import { UndoManager } from '@open-pencil/scene-graph/undo'
import { createValueHistory, setValue, type ValueChange } from '@open-pencil/test-support/undo'

type Change = Record<string, ValueChange>

/** A history whose changes hold several values, and how many values its merges have gone over. */
function createMergingHistory() {
  const work = { merged: 0 }
  const state: Record<string, number> = {}
  const undo = new UndoManager<Change>({
    apply: (change, side) => {
      for (const { key, from, to } of Object.values(change))
        state[key] = side === 'after' ? to : from
    },
    merge: (previous, next) => {
      const both = { ...previous }
      for (const [key, change] of Object.entries(next)) {
        both[key] = { ...change, from: previous[key]?.from ?? change.from }
      }
      work.merged += Object.keys(both).length
      return both
    }
  })
  function set(key: string, to: number) {
    const { changes } = setValue(state, key, to)
    undo.push({ label: key, changes: [{ [key]: changes[0] }] })
  }
  return { undo, state, work, set }
}

/** What merging a batch of one edit of each of `count` layers goes over, for each of them. */
function mergedPerEdit(count: number): number {
  const { undo, state, work, set } = createMergingHistory()
  undo.runBatch('Fill', () => {
    for (let index = 0; index < count; index++) set(`layer ${index}`, 1)
  })
  expect(Object.values(state)).toEqual(Array.from({ length: count }, () => 1))
  undo.undo()
  expect(Object.values(state)).toEqual(Array.from({ length: count }, () => 0))
  expect(undo.canUndo).toBe(false)
  return work.merged / count
}

test('merging a batch grows with its edits, not with their square', () => {
  // Merging halves with halves takes one more pass for each doubling.
  expect(mergedPerEdit(512)).toBeLessThanOrEqual(mergedPerEdit(256) + 2)
})

test('a batch keeps the order of edits to the same value', () => {
  const { undo, state, set } = createMergingHistory()
  undo.runBatch('Edit', () => {
    for (let index = 1; index <= 37; index++) {
      set('shared', index)
      set(`own ${index % 5}`, index)
    }
  })
  const after = { ...state }
  undo.undo()
  expect(new Set(Object.values(state))).toEqual(new Set([0]))
  undo.redo()
  expect(state).toEqual(after)
})

test('a batch without merging applies its changes in order and back', () => {
  const { undo, state, applied } = createValueHistory()
  undo.runBatch('Edit', () => {
    for (const key of ['a', 'b', 'c']) undo.push(setValue(state, key, 1))
  })
  undo.undo()
  expect(applied).toEqual(['undo c', 'undo b', 'undo a'])
})
