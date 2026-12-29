import { describe, expect, test } from 'bun:test'

import { textEditWorldFixture } from './world'

const editText = textEditWorldFixture()

describe('undo and redo while text is typed', () => {
  test('take back what was typed and type it again, the caret following', async () => {
    const text = await editText('abc')
    text.type('XY')

    expect(text.undo().defaultPrevented).toBe(true)
    expect(text.node().text).toBe('abc')
    expect(text.caret()).toBe(3)

    expect(text.redo().defaultPrevented).toBe(true)
    expect(text.node().text).toBe('abcXY')
    expect(text.caret()).toBe(5)
    // Nothing is left to redo, and the hidden input must not do its own.
    expect(text.redo().defaultPrevented).toBe(true)
    expect(text.node().text).toBe('abcXY')
  })

  test('go word by word', async () => {
    const text = await editText('')
    text.type('one two three')

    text.undo()
    expect(text.node().text).toBe('one two ')
    text.undo()
    expect(text.node().text).toBe('one ')
    text.redo()
    expect(text.node().text).toBe('one two ')
    expect(text.caret()).toBe(8)
  })

  test('take deletions, and typing somewhere else, apart', async () => {
    const text = await editText('hello')
    text.type('!')
    text.backspace()
    text.backspace()
    text.press('Home', { code: 'Home' })
    text.type('A')
    expect(text.node().text).toBe('Ahell')

    text.undo()
    expect(text.node().text).toBe('hell')
    expect(text.caret()).toBe(0)
    text.undo()
    expect(text.node().text).toBe('hello!')
    expect(text.caret()).toBe(6)
    text.undo()
    expect(text.node().text).toBe('hello')
  })

  test('bring back a selection typed over', async () => {
    const text = await editText('one two')
    text.select(4, 7)
    text.type('six')
    text.undo()
    expect(text.node().text).toBe('one two')
  })

  test('redo nothing once something else is typed', async () => {
    const text = await editText('abc')
    text.type('X')
    text.undo()
    text.type('Z')
    text.redo()
    expect(text.node().text).toBe('abcZ')
  })

  test('a paste is undone apart from the typing around it', async () => {
    const text = await editText('')
    text.type('a')
    text.actions.insertText('pasted', text.node(), { alone: true })
    text.type('b')

    text.undo()
    expect(text.node().text).toBe('apasted')
    text.undo()
    expect(text.node().text).toBe('a')
  })

  test('a formatting change is a step between the words around it', async () => {
    const text = await editText('')
    text.type('one')
    text.select(0, 3)
    text.press('b', { code: 'KeyB', mod: true })
    text.select(3, 3)
    text.type('s')

    text.undo()
    expect(text.node().text).toBe('one')
    expect(text.node().styleRuns).not.toEqual([])
    text.undo()
    expect(text.node().styleRuns).toEqual([])
    expect(text.node().text).toBe('one')
    text.undo()
    expect(text.node().text).toBe('')
  })
})

describe('the history a text edit leaves', () => {
  test('is one step, however many words were typed', async () => {
    const text = await editText('')
    text.type('one two three')
    text.undo()
    text.type('four')
    text.editor.commitTextEdit()
    expect(text.node().text).toBe('one two four')

    text.editor.undoAction()
    expect(text.node().text).toBe('')
    expect(text.editor.undo.canUndo).toBe(false)
    text.editor.redoAction()
    expect(text.node().text).toBe('one two four')
  })

  test('is nothing when what was typed was deleted again', async () => {
    const text = await editText('abc')
    text.type('X')
    text.backspace()
    text.editor.commitTextEdit()
    expect(text.node().text).toBe('abc')
    expect(text.editor.undo.canUndo).toBe(false)
  })

  test('keeps the words undone before leaving for redo', async () => {
    const text = await editText('')
    text.type('one two')
    text.undo()
    text.editor.commitTextEdit()
    expect(text.node().text).toBe('one ')
    text.editor.redoAction()
    expect(text.node().text).toBe('one two')
    text.editor.undoAction()
    text.editor.undoAction()
    expect(text.node().text).toBe('')
  })

  test('leaves room for the steps before a long text', async () => {
    const text = await editText('')
    for (let word = 0; word < 260; word++) text.type('ab ')
    expect(text.editor.undo.stacks.undo.length).toBeLessThanOrEqual(50)
    text.editor.commitTextEdit()
    text.editor.undoAction()
    expect(text.node().text).toBe('')
    expect(text.editor.undo.canUndo).toBe(false)
  })
})

test('deleting an emoji keeps the styles of the characters around it', async () => {
  const text = await editText('a👍b', {
    styleRuns: [{ start: 3, length: 1, style: { fontWeight: 700 } }]
  })
  text.select(3, 3)
  text.backspace()
  expect(text.node().text).toBe('ab')
  expect(text.node().styleRuns).toEqual([{ start: 1, length: 1, style: { fontWeight: 700 } }])
})
