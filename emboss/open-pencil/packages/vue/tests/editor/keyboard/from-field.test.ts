import { describe, expect, test } from 'bun:test'

import { keyboardWindow, mod, mountKeyboard, useKeyboardWindow } from './mounted'

useKeyboardWindow()

/** Presses Mod+O in a focused field, with a host's shortcut on that key. */
function pressInField(fromField?: () => boolean) {
  const dom = keyboardWindow()
  let runs = 0
  mountKeyboard({ shortcuts: [{ id: 'open', keys: 'Mod+O', run: () => (runs += 1), fromField }] })
  dom.document.body.innerHTML = '<input type="search">'
  const field = dom.document.querySelector('input')
  if (!field) throw new Error('Expected the field')
  field.focus()
  const event = new dom.KeyboardEvent('keydown', {
    code: 'KeyO',
    key: 'o',
    bubbles: true,
    cancelable: true,
    ...mod()
  })
  field.dispatchEvent(event)
  return { runs, stopped: event.defaultPrevented }
}

describe('a host shortcut pressed in a text field', () => {
  test.each([
    ['by default', undefined, 0],
    ['while the host lets it', (): boolean => true, 1],
    ['while the host does not', (): boolean => false, 0]
  ] as const)('%s', (_when, fromField, runs) => {
    expect(pressInField(fromField)).toEqual({ runs, stopped: runs > 0 })
  })
})
