import { describe, expect, test } from 'bun:test'

import { textEditWorldFixture } from './world'

const editText = textEditWorldFixture()

describe('Tab while text is typed', () => {
  test('types a tab into plain text and keeps the key from moving focus', async () => {
    const text = await editText('ab')
    expect(text.press('Tab', { code: 'Tab' }).defaultPrevented).toBe(true)
    text.type('cd')
    expect(text.node().text).toBe('ab\tcd')
    expect(text.caret()).toBe(5)
    expect(text.editor.state.editingTextId).toBe(text.id)
  })

  test('replaces the selected characters', async () => {
    const text = await editText('one two')
    text.select(3, 4)
    text.press('Tab', { code: 'Tab' })
    expect(text.node().text).toBe('one\ttwo')
  })

  test('with Shift changes nothing outside a list, and keeps focus too', async () => {
    const text = await editText('ab')
    expect(text.press('Tab', { code: 'Tab', shift: true }).defaultPrevented).toBe(true)
    expect(text.node().text).toBe('ab')
    expect(text.caret()).toBe(2)
  })

  test('nests a list item instead', async () => {
    const text = await editText('ab', {
      textParagraphs: [{ listType: 'UNORDERED', indentation: 1 }]
    })
    text.press('Tab', { code: 'Tab' })
    expect(text.node().text).toBe('ab')
    expect(text.node().textParagraphs[0].indentation).toBe(2)
  })

  test("leaves a spec's prose, which is Markdown, without a tab", async () => {
    const text = await editText('ab')
    const { graph, state } = text.editor
    const spec = graph.createNode('SPEC', state.currentPageId, { width: 200, height: 100 })
    graph.reparentNode(text.id, spec.id)
    expect(text.press('Tab', { code: 'Tab' }).defaultPrevented).toBe(true)
    expect(text.node().text).toBe('ab')
  })
})
