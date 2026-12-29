import { describe, expect, test } from 'bun:test'

import { keyboardWindow, mountKeyboard, useKeyboardWindow } from './mounted'

useKeyboardWindow()

describe('keys pressed outside the canvas', () => {
  /** Whether the editor took a key pressed on an element of the page. */
  function pressOn(target: 'body' | 'button', code: string, key: string, shiftKey = false) {
    const { document, KeyboardEvent } = keyboardWindow()
    const element = target === 'body' ? document.body : document.createElement('button')
    if (target === 'button') document.body.appendChild(element)
    const event = new KeyboardEvent('keydown', {
      code,
      key,
      shiftKey,
      bubbles: true,
      cancelable: true
    })
    element.dispatchEvent(event)
    if (target === 'button') element.remove()
    return event.defaultPrevented
  }

  test('Tab moves between layers, and goes on to the page when none is selected', () => {
    const editor = mountKeyboard()
    const [below, above] = [0, 100].map((x) =>
      editor.graph.createNode('RECTANGLE', editor.state.currentPageId, { x, width: 50, height: 50 })
    )
    for (const shiftKey of [false, true])
      expect(pressOn('body', 'Tab', 'Tab', shiftKey)).toBe(false)
    expect(editor.state.selectedIds.size).toBe(0)
    editor.select([above.id])
    expect(pressOn('button', 'Tab', 'Tab')).toBe(false)
    expect(pressOn('body', 'Tab', 'Tab')).toBe(true)
    expect([...editor.state.selectedIds]).toEqual([below.id])
  })

  test.each(['Enter', 'NumpadEnter'])('%s presses the focused button, not the canvas', (code) => {
    const editor = mountKeyboard()
    const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {})
    const child = editor.graph.createNode('RECTANGLE', frame.id, {})
    editor.select([frame.id])
    expect(pressOn('button', code, 'Enter')).toBe(false)
    expect([...editor.state.selectedIds]).toEqual([frame.id])
    expect(pressOn('body', code, 'Enter')).toBe(true)
    expect([...editor.state.selectedIds]).toEqual([child.id])
  })
})
