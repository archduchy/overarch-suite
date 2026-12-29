import { describe, expect, test } from 'bun:test'

import { mountKeyboard, press, useKeyboardWindow } from './mounted'

useKeyboardWindow()

describe('keys in a read-only document', () => {
  test('tells the host of a read-only document which keys tried to edit it', () => {
    const editor = mountKeyboard()
    const layer = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, { x: 10 })
    let refused = 0
    editor.onEditorEvent('edit:refused', () => refused++)
    const tried = (code: string, init: Parameters<typeof press>[1] = {}) => {
      const before = refused
      press(code, init)
      return refused > before
    }
    editor.setReadOnly(true)
    // Looking around is no edit, and neither is a key with nothing selected to change.
    expect([tried('KeyH', { key: 'h' }), tried('Backspace', { key: 'Backspace' })]).toEqual([
      false,
      false
    ])
    editor.select([layer.id])
    expect(tried('KeyR', { key: 'r' })).toBe(true)
    expect(tried('Backspace', { key: 'Backspace' })).toBe(true)
    expect(tried('ArrowRight', { key: 'ArrowRight' })).toBe(true)
    expect(editor.graph.getNode(layer.id)?.x).toBe(10)
  })
})
