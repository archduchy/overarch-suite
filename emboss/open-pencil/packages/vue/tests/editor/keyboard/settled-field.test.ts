import { describe, expect, test } from 'bun:test'

import type { Editor } from '@open-pencil/core'

import { keyboardWindow, mod, mountKeyboard, useKeyboardWindow } from './mounted'

useKeyboardWindow()

/** A field in a part of the page marked with `attribute`, with a layer whose rename can be undone. */
function fieldIn(attribute: string, tag: 'input' | 'textarea' = 'input') {
  const dom = keyboardWindow()
  const editor = mountKeyboard()
  const layer = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, { name: 'before' })
  editor.updateNodeWithUndo(layer.id, { name: 'after' }, 'Rename')
  dom.document.body.innerHTML = `<div ${attribute}><${tag}></${tag}></div>`
  const field = dom.document.querySelector(tag)
  if (!field) throw new Error('Expected the field')
  field.focus()
  const fire = (type: string) => field.dispatchEvent(new dom.Event(type, { bubbles: true }))
  const press = (code: string, init: { shiftKey?: boolean } = {}) => {
    const event = new dom.KeyboardEvent('keydown', {
      code,
      key: code.replace('Key', '').toLowerCase(),
      bubbles: true,
      cancelable: true,
      ...(code === 'KeyZ' ? mod() : {}),
      ...init
    })
    field.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { name: () => nameOf(editor, layer.id), field, fire, press }
}

function nameOf(editor: Editor, id: string) {
  return editor.graph.getNode(id)?.name
}

describe('undo from a panel field', () => {
  test.each(['data-document-fields', 'data-picker-content'])(
    'acts on the document when nothing is typed in a field of [%s], and leaves the field',
    (attribute) => {
      const { name, field, press } = fieldIn(attribute)
      expect(press('KeyZ')).toBe(true)
      expect(name()).toBe('before')
      expect(keyboardWindow().document.activeElement).not.toBe(field)
    }
  )

  test('undoes typing that is not committed, and the document once it is', () => {
    const { name, fire, press } = fieldIn('data-document-fields')
    fire('input')
    expect(press('KeyZ')).toBe(false)
    expect(name()).toBe('after')
    press('Enter')
    expect(press('KeyZ')).toBe(true)
    expect(name()).toBe('before')
  })

  test('undoes typing in a field of several lines after Enter, which adds a line', () => {
    const { name, fire, press } = fieldIn('data-document-fields', 'textarea')
    fire('input')
    press('Enter')
    expect(press('KeyZ')).toBe(false)
    expect(name()).toBe('after')
  })

  test('commits what the field still holds before it undoes', () => {
    const { field, press, name } = fieldIn('data-document-fields')
    const seen: (string | undefined)[] = []
    field.addEventListener('blur', () => seen.push(name()))
    press('KeyZ')
    expect(seen).toEqual(['after'])
  })

  test('leaves undo to a field elsewhere, such as a chat box, and other keys to every field', () => {
    const chat = fieldIn('data-chat')
    expect(chat.press('KeyZ')).toBe(false)
    expect(chat.name()).toBe('after')
    expect(chat.press('KeyR')).toBe(false)
  })
})
