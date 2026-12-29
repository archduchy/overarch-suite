import { describe, expect, test } from 'bun:test'

import { straightLineNetwork } from '#core-tests/helpers/text/path'

import type { DocumentKind, SceneNode, TextParagraphStyle } from '@open-pencil/scene-graph'
import { paragraphStylesAfterTextChange } from '@open-pencil/scene-graph/text'
import { expectDefined } from '@open-pencil/test-support/assert'

import { editingWorldFixture } from './helpers'

const editingWorld = editingWorldFixture()

const plain: TextParagraphStyle = { listType: 'NONE', indentation: 0 }
const bullet: TextParagraphStyle = { listType: 'UNORDERED', indentation: 1 }
const numbered: TextParagraphStyle = { listType: 'ORDERED', indentation: 1 }

/** An editor editing `props.text`, nothing selected and the caret at its end. */
async function editText(props: Partial<SceneNode> = {}, kind: DocumentKind = 'design') {
  const { editor, node, state } = await editingWorld({ text: '', ...props })
  editor.setDocumentKind(kind)
  state.selectionAnchor = null
  state.cursor = node().text.length

  /** Inserts `text` at the caret, as one typed character or a paste does. */
  function insert(text: string) {
    const textEditor = expectDefined(editor.textEditor, 'text editor')
    const start = textEditor.caretIndex ?? 0
    editor.beginTypedEdit({ kind: 'insert', start, end: start, text, alone: text.length > 1 })
    const before = node()
    textEditor.insert(text, before)
    const next = expectDefined(textEditor.state, 'text editor state').text
    editor.updateTextEditNode(before.id, {
      text: next,
      textParagraphs: paragraphStylesAfterTextChange(before.textParagraphs, before.text, next)
    })
  }

  return {
    editor,
    node,
    insert,
    type: (typed: string) => {
      for (const character of typed) {
        insert(character)
        if (character === ' ') editor.applyListShorthand()
      }
    },
    caret: () => editor.textEditor?.caretIndex,
    putCaret: (index: number) => editor.textEditor?.setCaret(index)
  }
}

describe('list shorthand typed at the start of a line', () => {
  test.each([
    ['- ', bullet],
    ['* ', bullet],
    ['1. ', numbered],
    ['1) ', numbered]
  ])('turns `%s` into a list, its marker gone', async (shorthand, style) => {
    const text = await editText()
    text.type(`${shorthand}item`)
    expect(text.node().text).toBe('item')
    expect(text.node().textParagraphs).toEqual([style])
  })

  test('turns only the line it is typed on, before the words already there', async () => {
    const text = await editText({ text: 'Intro\nitem\nmore' })
    text.putCaret(6)
    text.type('- ')
    expect(text.node().text).toBe('Intro\nitem\nmore')
    expect(text.node().textParagraphs).toEqual([plain, bullet])
    expect(text.caret()).toBe(6)
  })

  test('works in slides, whose text is laid out as a design', async () => {
    const text = await editText({}, 'slides')
    text.type('- item')
    expect(text.node().textParagraphs).toEqual([bullet])
  })

  test('gives back the typed characters in one undo, and the list in one redo', async () => {
    const text = await editText()
    text.type('- ')
    expect(text.node().text).toBe('')

    text.editor.undoAction()
    expect(text.node().text).toBe('- ')
    expect(text.node().textParagraphs).toEqual([])
    expect(text.caret()).toBe(2)

    text.editor.redoAction()
    expect(text.node().text).toBe('')
    expect(text.node().textParagraphs).toEqual([bullet])

    // Typing on after the undo keeps the characters.
    text.editor.undoAction()
    text.type('and on')
    expect(text.node().text).toBe('- and on')
    expect(text.node().textParagraphs).toEqual([])
  })
})

describe('text list shorthand leaves alone', () => {
  test('the middle of a line, and other numbers and marks', async () => {
    const text = await editText()
    for (const typed of ['a - b * c 1. d', '2. ', '-- ', '[ ] ']) {
      text.type(`${typed}\n`)
    }
    expect(text.node().text).toBe('a - b * c 1. d\n2. \n-- \n[ ] \n')
    expect(text.node().textParagraphs).toEqual([])
  })

  test('a line that already is a list item', async () => {
    const text = await editText({ textParagraphs: [numbered], text: '' })
    text.type('- a')
    expect(text.node().text).toBe('- a')
    expect(text.node().textParagraphs).toEqual([numbered])
  })

  test('pasted text', async () => {
    const text = await editText()
    text.insert('- item')
    text.type(' b')
    expect(text.node().text).toBe('- item b')
    expect(text.node().textParagraphs).toEqual([])
  })

  test('text on a path, which has no lists', async () => {
    const text = await editText({
      textPathBox: { x: 0, y: 0, width: 400, height: 100 },
      textPathData: {
        network: straightLineNetwork(),
        normalizedSize: { x: 400, y: 100 },
        tValue: 0,
        forward: true
      }
    })
    text.type('- a')
    expect(text.node().text).toBe('- a')
    expect(text.node().textParagraphs).toEqual([])
  })
})
