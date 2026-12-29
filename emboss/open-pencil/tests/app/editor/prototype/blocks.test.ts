import { expect, test } from 'bun:test'

import type { PrototypeBlock } from '@open-pencil/scene-graph/prototype'

import {
  addElse,
  addElseIf,
  canRemoveBlock,
  isElse,
  newBlocks,
  removeBlock
} from '@/app/editor/prototype/blocks'

const conditions = (blocks: PrototypeBlock[]) => blocks.map(({ condition }) => condition)
const kinds = (blocks: PrototypeBlock[]) => blocks.map((_, at) => isElse(blocks, at))
const back: PrototypeBlock = { condition: true, actions: [{ type: 'BACK' }] }
const otherwise: PrototypeBlock = { condition: null, actions: [{ type: 'CLOSE' }] }

test('a new conditional has an if and an else', () => {
  expect(kinds(newBlocks())).toEqual([false, true])
})

test('an else if goes before the else and is not one itself without it', () => {
  const withElse = addElseIf([back, otherwise])
  expect(kinds(withElse)).toEqual([false, false, true])
  expect(withElse.at(-1)).toBe(otherwise)
  expect(kinds(addElseIf([back]))).toEqual([false, false])
  expect(kinds(addElse(addElseIf([back])))).toEqual([false, false, true])
})

test('removing the else leaves what was before it a condition', () => {
  const unwritten: PrototypeBlock = { condition: null, actions: [{ type: 'BACK' }] }
  const kept = removeBlock([back, unwritten, otherwise], 2)
  expect(conditions(kept)).toEqual([true, false])
  expect(kept[1].actions).toEqual(unwritten.actions)
  expect(removeBlock([back, otherwise], 1)).toEqual([back])
})

test('the if goes only where an else if takes its place', () => {
  expect(canRemoveBlock([back], 0)).toBe(false)
  expect(canRemoveBlock([back, otherwise], 0)).toBe(false)
  expect(canRemoveBlock([back, otherwise], 1)).toBe(true)
  expect(canRemoveBlock([back, back, otherwise], 0)).toBe(true)
})
