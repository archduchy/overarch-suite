import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createTextFormattingActions } from '#vue/canvas/text-edit/formatting'
import { typingAlignKey } from '#vue/editor/commands/text-align'

/** A key press as the text's input sees it. */
function press(key: string, code: string, mods: Partial<KeyboardEvent> = {}) {
  return {
    key,
    code,
    ctrlKey: true,
    altKey: true,
    shiftKey: false,
    metaKey: false,
    ...mods
  } as KeyboardEvent
}

describe('text alignment keys while typing', () => {
  test.each([
    ['l', 'KeyL', 'LEFT'],
    ['t', 'KeyT', 'CENTER'],
    ['r', 'KeyR', 'RIGHT'],
    ['j', 'KeyJ', 'JUSTIFIED']
  ] as const)('Ctrl+Alt+%s aligns', (key, code, alignment) => {
    expect(typingAlignKey(press(key, code), 'windows')).toBe(alignment)
    expect(typingAlignKey(press(key.toUpperCase(), code), 'linux')).toBe(alignment)
  })

  test('leave the sign AltGr types to the text', () => {
    // Polish ł, Romanian and Czech signs on the same keys.
    expect(typingAlignKey(press('ł', 'KeyL'), 'windows')).toBeUndefined()
    expect(typingAlignKey(press('¶', 'KeyR'), 'windows')).toBeUndefined()
    expect(typingAlignKey(press('™', 'KeyT'), 'windows')).toBeUndefined()
  })

  test('need both Ctrl and Alt, and no Shift', () => {
    expect(typingAlignKey(press('l', 'KeyL', { altKey: false }), 'windows')).toBeUndefined()
    expect(typingAlignKey(press('l', 'KeyL', { ctrlKey: false }), 'windows')).toBeUndefined()
    expect(typingAlignKey(press('l', 'KeyL', { shiftKey: true }), 'windows')).toBeUndefined()
  })
})

describe('setting the alignment', () => {
  test('aligns every picked text as one undo step, and adds none when nothing changes', () => {
    const editor = createEditor()
    const ids = [0, 100].map((x) => editor.createShape('TEXT', x, 0, 50, 20))
    const texts = () => ids.map((id) => expectDefined(editor.graph.getNode(id), id))
    const { setAlignment } = createTextFormattingActions(editor)
    setAlignment('RIGHT', ...texts())
    expect(texts().map((t) => t.textAlignHorizontal)).toEqual(['RIGHT', 'RIGHT'])
    const step = editor.undo.peekUndo()?.id
    setAlignment('RIGHT', ...texts())
    expect(editor.undo.peekUndo()?.id).toBe(step)
    editor.undoAction()
    expect(texts().map((t) => t.textAlignHorizontal)).toEqual(['LEFT', 'LEFT'])
    editor.dispose()
  })
})
