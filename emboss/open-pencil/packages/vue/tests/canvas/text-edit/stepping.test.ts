import { describe, expect, test } from 'bun:test'

import { textEditWorldFixture } from './world'

const world = textEditWorldFixture()

const LARGER = { code: 'Period', mod: true, shift: true }
const SMALLER = { code: 'Comma', mod: true, shift: true }

describe('keys that step a text while it is edited', () => {
  test('step the size of the selected characters, one undo step a press', async () => {
    const text = await world('Hello world', { fontSize: 16 })
    text.select(6, 11)

    expect(text.press('>', LARGER).defaultPrevented).toBe(true)
    text.press('>', LARGER)

    expect(text.node().fontSize).toBe(16)
    expect(text.node().styleRuns).toEqual([{ start: 6, length: 5, style: { fontSize: 18 } }])
    text.undo()
    expect(text.node().styleRuns).toEqual([{ start: 6, length: 5, style: { fontSize: 17 } }])
    text.undo()
    expect(text.node().styleRuns).toEqual([])
    text.redo()
    expect(text.node().styleRuns).toEqual([{ start: 6, length: 5, style: { fontSize: 17 } }])
  })

  test('step mixed sizes each from its own, and stop at one', async () => {
    const text = await world('Hello world', {
      fontSize: 2,
      styleRuns: [{ start: 6, length: 5, style: { fontSize: 20 } }]
    })
    text.select(0, 11)

    text.press('<', SMALLER)
    text.press('<', SMALLER)

    const sizes = text.editor.getTextSelectionStyles(text.node()).map(({ fontSize }) => fontSize)
    expect(sizes).toEqual([1, 18])
  })

  test('step the whole text when only the caret is in it', async () => {
    const text = await world('Hello', { fontSize: 16 })
    text.press('>', LARGER)
    expect(text.node().fontSize).toBe(17)
    expect(text.node().styleRuns).toEqual([])
  })

  test('step the weight, line height, and letter spacing', async () => {
    const text = await world('Hello', {
      fontSize: 10,
      fontWeight: 400,
      letterSpacing: { value: 1.5, unit: 'PERCENT' }
    })

    text.press('.', { code: 'Period', mod: true, alt: true })
    expect(text.node().fontWeight).toBeGreaterThan(400)
    text.press(',', { code: 'Comma', mod: true, alt: true })
    expect(text.node().fontWeight).toBe(400)

    text.press('>', { code: 'Period', alt: true, shift: true })
    expect(text.node().lineHeight).toEqual({ value: 13, unit: 'PIXELS' })
    text.press(',', { code: 'Comma', alt: true })
    expect(text.node().letterSpacing).toEqual({ value: 0.5, unit: 'PERCENT' })
  })

  test('make a step of what was typed before', async () => {
    const text = await world('', { fontSize: 16 })
    text.type('Hi')
    text.press('>', LARGER)
    text.undo()
    expect([text.node().text, text.node().fontSize]).toEqual(['Hi', 16])
  })

  test('leave a locked text alone, and a comma alone', async () => {
    const text = await world('Hello', { fontSize: 16, locked: true })
    text.press('>', LARGER)
    expect(text.node().fontSize).toBe(16)
    expect(text.press(',', { code: 'Comma' }).defaultPrevented).toBe(false)
  })
})
