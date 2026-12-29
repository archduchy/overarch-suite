import { describe, expect, test } from 'bun:test'

import { editingWorldFixture } from '#core-tests/editor/text/helpers'

import type { SceneNode } from '@open-pencil/scene-graph'

const editingWorld = editingWorldFixture()

/** Edits a text layer named by its text, "first", unless `props` names it. */
async function editFirst(props: Partial<SceneNode> = {}) {
  const { editor, graph, id, node, state } = await editingWorld({
    text: 'first',
    name: 'first',
    autoRename: true,
    ...props
  })
  state.selectionAnchor = null
  state.cursor = 5
  return {
    editor,
    graph,
    id,
    shown: () => [node().name, node().text],
    type: (text: string) => {
      const start = editor.textEditor?.caretIndex ?? 0
      editor.beginTypedEdit({ kind: 'insert', start, end: start, text, alone: false })
      editor.textEditor?.insert(text, node())
      editor.updateTextEditNode(id, { text: editor.textEditor?.state?.text ?? '' })
    }
  }
}

describe("a text layer's name in undo", () => {
  test('goes back and forth with the text it follows', async () => {
    const text = await editFirst()
    text.type(' second')
    text.editor.commitTextEdit()
    expect(text.shown()).toEqual(['first second', 'first second'])

    text.editor.undoAction()
    expect(text.shown()).toEqual(['first', 'first'])
    text.editor.redoAction()
    expect(text.shown()).toEqual(['first second', 'first second'])
  })

  test('goes back while the text is still being edited', async () => {
    const text = await editFirst()
    text.type(' second')
    text.editor.undoAction()
    expect(text.shown()).toEqual(['first', 'first'])
  })

  test('stays as it was set by hand', async () => {
    const text = await editFirst({ name: 'Title', autoRename: false })
    text.type(' second')
    text.editor.commitTextEdit()
    text.editor.undoAction()
    expect(text.shown()).toEqual(['Title', 'first'])
    text.editor.redoAction()
    expect(text.shown()).toEqual(['Title', 'first second'])
  })

  test('set by hand while the text is edited undoes before what was typed', async () => {
    const text = await editFirst()
    text.type(' second')
    text.editor.renameNode(text.id, 'Title')
    text.editor.commitTextEdit()
    expect(text.shown()).toEqual(['Title', 'first second'])

    text.editor.undoAction()
    expect(text.shown()).toEqual(['first second', 'first second'])
    text.editor.undoAction()
    expect(text.shown()).toEqual(['first', 'first'])
    text.editor.redoAction()
    text.editor.redoAction()
    expect(text.shown()).toEqual(['Title', 'first second'])
  })
})
