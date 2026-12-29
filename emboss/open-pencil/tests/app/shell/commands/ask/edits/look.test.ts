import { describe, expect, test } from 'bun:test'

import { makeSeeThrough, putShadowOn } from '@/app/shell/commands/ask/edits/look'

import { createEditorStore, layer, nodeOf, ONE_STEP, steps } from '#tests/helpers/ask/document'

describe('Put a shadow on it', () => {
  test('puts one on every picked layer, as one step', () => {
    const store = createEditorStore()
    const ids = [layer(store, {}), layer(store, { type: 'TEXT', text: 'Hi' })]
    store.select(ids)
    expect(steps(store, () => putShadowOn(store, 'Shadow'))).toEqual(ONE_STEP)
    for (const id of ids) {
      expect(nodeOf(store, id).effects.map(({ type, visible }) => [type, visible])).toEqual([
        ['DROP_SHADOW', true]
      ])
    }
  })

  test('adds no second one, and shows one that was hidden', () => {
    const store = createEditorStore()
    const id = layer(store, {})
    store.select([id])
    putShadowOn(store, 'Shadow')
    expect(putShadowOn(store, 'Shadow')).toBe('already')
    const [shadow] = nodeOf(store, id).effects
    store.updateNode(id, { effects: [{ ...shadow, radius: 33, visible: false }] })
    expect(putShadowOn(store, 'Shadow')).toBe('done')
    expect(nodeOf(store, id).effects).toEqual([{ ...shadow, radius: 33, visible: true }])
  })
})

describe('Make it see-through', () => {
  test('halves the solid layers as one step, and keeps the paler ones', () => {
    const store = createEditorStore()
    const solid = layer(store, {})
    const pale = layer(store, { opacity: 0.2 })
    store.select([solid, pale])
    expect(steps(store, () => makeSeeThrough(store, 'See-through'))).toEqual(ONE_STEP)
    expect([solid, pale].map((id) => nodeOf(store, id).opacity)).toEqual([0.5, 0.2])
    expect(makeSeeThrough(store, 'See-through')).toBe('already')
  })
})
