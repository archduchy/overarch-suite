import { afterEach } from 'bun:test'

import { detectPlatform } from '@tanstack/hotkeys'
import { noop } from 'es-toolkit'

import { createEditor } from '@open-pencil/core'
import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import type { SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'

import { createTextClipboardActions } from '#vue/canvas/text-edit/clipboard'
import { createTextEditActions } from '#vue/canvas/text-edit/editing'
import { createTextFormattingActions } from '#vue/canvas/text-edit/formatting'
import { createTextKeyDownHandler } from '#vue/canvas/text-edit/keyboard'
import { createTextListActions } from '#vue/canvas/text-edit/paragraphs'
import { createTextSteppingActions } from '#vue/canvas/text-edit/stepping'

interface PressedKey {
  code: string
  mod?: boolean
  shift?: boolean
  alt?: boolean
}

/** A key press as the hidden input gets it, with this platform's Mod key. */
function keyDown(key: string, { code, mod = false, shift = false, alt = false }: PressedKey) {
  const mac = detectPlatform() === 'mac'
  const event = {
    type: 'keydown',
    key,
    code,
    shiftKey: shift,
    altKey: alt,
    ctrlKey: mod && !mac,
    metaKey: mod && mac,
    getModifierState: () => false,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true
    }
  }
  return event
}

/**
 * Editors editing a text layer through the canvas text editor's own keys, the caret after its
 * last character, disposed after the test that made them. `props` gives the layer its properties.
 */
export function textEditWorldFixture() {
  const cleanups: (() => void)[] = []
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
  })
  return async (text: string, props: Partial<SceneNode> = {}) => {
    const ck = await getCanvasKit()
    const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(200, 200), 'surface'))
    const editor = createEditor()
    cleanups.push(() => {
      editor.dispose()
      renderer.destroy()
    })
    editor.setCanvasKit(ck, renderer)
    await renderer.loadFonts()
    const id = editor.graph.createNode('TEXT', editor.state.currentPageId, {
      text,
      width: 200,
      height: 20,
      ...props
    }).id
    editor.startTextEditing(id)
    const node = () => expectDefined(editor.graph.getNode(id), 'text')
    const actions = createTextEditActions(editor)
    const clipboard = createTextClipboardActions({
      store: editor,
      insertText: actions.insertText,
      deleteText: actions.deleteText,
      resetBlink: noop
    })
    const formatting = createTextFormattingActions(editor)
    const onKeyDown = createTextKeyDownHandler({
      store: editor,
      canvasRef: { value: null },
      getEditingNode: actions.getEditingNode,
      isComposing: () => false,
      insertText: actions.insertText,
      deleteText: actions.deleteText,
      resetBlink: noop,
      ...clipboard,
      ...formatting,
      ...createTextListActions(editor),
      stepping: createTextSteppingActions(editor),
      specInsertTakes: () => false
    })
    function press(key: string, pressed: PressedKey) {
      const event = keyDown(key, pressed)
      onKeyDown(asDouble<KeyboardEvent>(event))
      return event
    }
    return {
      editor,
      id,
      node,
      actions,
      clipboard,
      formatting,
      press,
      type: (typed: string) => {
        for (const character of typed) actions.insertText(character, node())
      },
      undo: () => press('z', { code: 'KeyZ', mod: true }),
      redo: () => press('Z', { code: 'KeyZ', mod: true, shift: true }),
      backspace: () => press('Backspace', { code: 'Backspace' }),
      caret: () => editor.textEditor?.caretIndex ?? null,
      select: (start: number, end: number) => {
        const state = expectDefined(editor.textEditor?.state, 'text editor state')
        state.selectionAnchor = start
        state.cursor = end
      }
    }
  }
}
