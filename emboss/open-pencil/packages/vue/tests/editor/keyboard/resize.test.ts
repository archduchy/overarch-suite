import { describe, expect, test } from 'bun:test'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { keyboardWindow, mod, mountKeyboard, press, useKeyboardWindow } from './mounted'

useKeyboardWindow()

function layer(editor: Editor, box: Partial<SceneNode> = {}, parentId?: string) {
  const node = editor.graph.createNode('RECTANGLE', parentId ?? editor.state.currentPageId, {
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    ...box
  })
  editor.select([node.id])
  editor.undo.clear()
  return node
}

const box = ({ x, y, width, height }: SceneNode) => [x, y, width, height]

/** A key held down: its press, then the repeats Windows sends after a pause. */
async function hold(code: string, repeats: number) {
  press(code, mod())
  await Bun.sleep(350)
  for (let i = 0; i < repeats; i++) {
    const { KeyboardEvent } = keyboardWindow()
    keyboardWindow().dispatchEvent(
      new KeyboardEvent('keydown', { code, key: code, repeat: true, cancelable: true, ...mod() })
    )
  }
}

describe('Mod+arrow', () => {
  test('makes the selection larger right and down, smaller left and up, from its corner', () => {
    const editor = mountKeyboard()
    const node = layer(editor)
    expect(press('ArrowRight', mod())).toBe(true)
    press('ArrowDown', mod())
    expect(box(node)).toEqual([10, 20, 101, 51])
    for (const code of ['ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowUp']) press(code, mod())
    expect(box(node)).toEqual([10, 20, 99, 49])
  })

  test('goes by the big step with Shift, both as set', () => {
    const editor = mountKeyboard()
    editor.state.nudgeAmounts = { small: 2, big: 8 }
    const node = layer(editor)
    press('ArrowRight', mod())
    press('ArrowDown', { ...mod(), shiftKey: true })
    expect(box(node)).toEqual([10, 20, 102, 58])
  })

  test('leaves plain arrows moving, and Alt+Mod+arrow alone', () => {
    const editor = mountKeyboard()
    const node = layer(editor)
    press('ArrowRight')
    press('ArrowRight', { ...mod(), altKey: true })
    expect(box(node)).toEqual([11, 20, 100, 50])
  })

  test('a held key is one undo step, a later press another', async () => {
    const editor = mountKeyboard()
    const node = layer(editor)
    await hold('ArrowRight', 4)
    expect(node.width).toBe(105)
    await Bun.sleep(350)
    press('ArrowRight', mod())
    expect(node.width).toBe(106)
    editor.undoAction()
    expect(node.width).toBe(105)
    editor.undoAction()
    expect(node.width).toBe(100)
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(node.width).toBe(105)
  })

  test('stops at one, and a line keeps its missing height', () => {
    const editor = mountKeyboard()
    const node = layer(editor, { width: 3, height: 0 })
    press('ArrowLeft', { ...mod(), shiftKey: true })
    press('ArrowDown', mod())
    expect([node.width, node.height]).toEqual([1, 0])
  })

  test('resizes several layers in one step, and passes locked ones', () => {
    const editor = mountKeyboard()
    const [a, b, locked] = [0, 200, 400].map((x) => layer(editor, { x, locked: x === 400 }))
    editor.select([a.id, b.id, locked.id])
    editor.undo.clear()
    press('ArrowRight', mod())
    expect([a.width, b.width, locked.width]).toEqual([101, 101, 100])
    editor.undoAction()
    expect([a.width, b.width, locked.width]).toEqual([100, 100, 100])
  })

  test('keeps a locked ratio, and moves the layers inside by their constraints', () => {
    const editor = mountKeyboard()
    const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
      width: 200,
      height: 100,
      targetAspectRatio: { x: 2, y: 1 }
    })
    const inside = layer(editor, { x: 90, horizontalConstraint: 'MAX' }, frame.id)
    editor.select([frame.id])
    press('ArrowRight', { ...mod(), shiftKey: true })
    expect([frame.width, frame.height, inside.x]).toEqual([210, 105, 100])
  })

  test('turns a filling layer in auto layout fixed, in one step', () => {
    const editor = mountKeyboard()
    const row = editor.graph.createNode('FRAME', editor.state.currentPageId, {
      width: 200,
      height: 50,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
    const node = layer(editor, { layoutGrow: 1 }, row.id)
    editor.runLayoutForNode(row.id)
    expect(node.width).toBe(200)
    press('ArrowLeft', mod())
    expect([node.width, node.layoutGrow]).toEqual([199, 0])
    editor.undoAction()
    expect([node.width, node.layoutGrow]).toEqual([200, 1])
  })

  test('waits while typing, while text is edited, and in a read-only document', () => {
    const editor = mountKeyboard()
    const node = layer(editor)
    const { document, KeyboardEvent } = keyboardWindow()
    const field = document.createElement('input')
    document.body.append(field)
    const typed = new KeyboardEvent('keydown', {
      code: 'ArrowRight',
      key: 'ArrowRight',
      bubbles: true,
      composed: true,
      cancelable: true,
      ...mod()
    })
    field.dispatchEvent(typed)
    field.remove()
    expect([node.width, typed.defaultPrevented]).toEqual([100, false])

    editor.state.editingTextId = node.id
    press('ArrowRight', mod())
    editor.state.editingTextId = null
    expect(node.width).toBe(100)

    let refused = 0
    editor.onEditorEvent('edit:refused', () => refused++)
    editor.setReadOnly(true)
    press('ArrowRight', mod())
    expect([node.width, refused]).toEqual([100, 1])
  })

  test('leaves the key to an open dialog and to a control that took it', () => {
    const editor = mountKeyboard()
    const node = layer(editor)
    const { document, KeyboardEvent } = keyboardWindow()
    const key = () =>
      new KeyboardEvent('keydown', {
        code: 'ArrowRight',
        key: 'ArrowRight',
        bubbles: true,
        composed: true,
        cancelable: true,
        ...mod()
      })
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    dialog.dispatchEvent(key())
    dialog.remove()
    const slider = document.createElement('div')
    slider.addEventListener('keydown', (event) => event.preventDefault())
    document.body.append(slider)
    slider.dispatchEvent(key())
    slider.remove()
    expect(node.width).toBe(100)
  })
})
