import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { getStyleAt } from '@open-pencil/core/text'
import type { CharacterStyleOverride, Fill, SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { mixedTextFields } from '#vue/editor/selection-state/nodes'

import { textEditWorldFixture } from './world'

const RED: Color = { r: 1, g: 0, b: 0, a: 1 }
const fill = (color: Color): Fill => ({ type: 'SOLID', color, opacity: 1, visible: true })
const world = textEditWorldFixture()

let clipboard = ''
const systemClipboard = {
  writeText: (text: string) => {
    clipboard = text
    return Promise.resolve()
  },
  readText: () => Promise.resolve(clipboard)
}
/** The global as it was, which another test file may have replaced with its own window's. */
const browser = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
beforeEach(() => {
  clipboard = ''
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { clipboard: systemClipboard }
  })
})
afterEach(() => {
  if (browser) Object.defineProperty(globalThis, 'navigator', browser)
  else Reflect.deleteProperty(globalThis, 'navigator')
})

/** The styles of `node`'s characters, each stretch as its text and what it overrides. */
function runs(node: SceneNode): [string, CharacterStyleOverride][] {
  return node.styleRuns.map((run) => [
    node.text.slice(run.start, run.start + run.length),
    run.style
  ])
}

type World = Awaited<ReturnType<typeof world>>

async function paste(text: World, { plain = false } = {}) {
  text.press('v', { code: 'KeyV', mod: true, shift: plain })
  await Bun.sleep(0)
}

describe('styling part of a text', () => {
  test.each<[string, Partial<SceneNode>]>([
    ['font', { fontFamily: 'Lora' }],
    ['size', { fontSize: 32 }],
    ['weight', { fontWeight: 700 }],
    ['colour', { fills: [fill(RED)] }],
    ['letter spacing', { letterSpacing: { value: 10, unit: 'PERCENT' } }],
    ['line height', { lineHeight: { value: 30, unit: 'PIXELS' } }],
    ['case', { textCase: 'UPPER' }]
  ])('%s goes to the selected characters, as one step after the typing', async (_name, change) => {
    const text = await world('one two')
    text.type('!')
    text.select(0, 3)
    text.editor.updateNodeWithUndo(text.id, change, 'Change style')
    expect(runs(text.node())).toEqual([['one', change as CharacterStyleOverride]])

    text.undo()
    expect([text.node().text, runs(text.node())]).toEqual(['one two!', []])
    text.undo()
    expect(text.node().text).toBe('one two')
    text.redo()
    text.redo()
    expect(runs(text.node())).toEqual([['one', change as CharacterStyleOverride]])
  })

  test('a link and a list go to the selection too, each one step', async () => {
    const text = await world('one\ntwo')
    text.select(4, 7)
    text.editor.setTextLink(text.id, { type: 'URL', value: 'https://example.com' })
    expect(runs(text.node()).map(([words]) => words)).toEqual(['two'])
    text.press('*', { code: 'Digit8', mod: true, shift: true })
    expect(text.node().textParagraphs.map((style) => style.listType)).toEqual(['NONE', 'UNORDERED'])

    text.undo()
    expect([text.node().textParagraphs, runs(text.node()).length]).toEqual([[], 1])
    text.undo()
    expect(runs(text.node())).toEqual([])
  })

  test('a size typed over bound characters lets go of the variable on them alone', async () => {
    const text = await world('one two')
    const { graph } = text.editor
    const size = graph.createVariable('Size', 'FLOAT', graph.createCollection('Tokens').id, 40)
    text.editor.bindVariable(text.id, 'fontSize', size.id)
    text.select(0, 3)
    text.editor.updateNodeWithUndo(text.id, { fontSize: 20 }, 'Change size')

    expect(text.editor.getBoundVariableIds(text.id, 'fontSize')).toEqual([undefined])
    expect(getStyleAt(text.node().styleRuns, 0).fontSize).toBe(20)
    text.select(4, 7)
    expect(text.editor.getBoundVariableIds(text.id, 'fontSize')).toEqual([size.id])
  })
})

describe('the formatting keys', () => {
  test.each<[string, string, boolean, Partial<SceneNode>, CharacterStyleOverride]>([
    ['bold', 'KeyB', false, { fontWeight: 700 }, { fontWeight: 400 }],
    ['italic', 'KeyI', false, { italic: true }, { italic: false }],
    ['underline', 'KeyU', false, { textDecoration: 'UNDERLINE' }, { textDecoration: 'NONE' }],
    ['strikethrough', 'KeyX', true, { textDecoration: 'STRIKETHROUGH' }, { textDecoration: 'NONE' }]
  ])('%s comes off part of a text that has it all over', async (_name, code, shift, props, off) => {
    const text = await world('one two', props)
    text.select(0, 3)
    text.press('', { code, mod: true, shift })
    expect(runs(text.node())).toEqual([['one', off]])
    text.press('', { code, mod: true, shift })
    expect(runs(text.node())).toEqual([])
  })

  test('a partly bold selection turns bold throughout first', async () => {
    const text = await world('one two', {
      styleRuns: [{ start: 0, length: 3, style: { fontWeight: 700 } }]
    })
    text.select(0, 7)
    text.press('b', { code: 'KeyB', mod: true })
    expect(runs(text.node())).toEqual([['one two', { fontWeight: 700 }]])
  })

  test('with only a caret the whole text changes, its parts included', async () => {
    const text = await world('one two', {
      styleRuns: [{ start: 0, length: 3, style: { fontWeight: 700 } }]
    })
    text.press('b', { code: 'KeyB', mod: true })
    expect([text.node().fontWeight, runs(text.node())]).toEqual([700, []])
    text.undo()
    expect([text.node().fontWeight, runs(text.node()).length]).toEqual([400, 1])
  })
})

describe('copy and paste', () => {
  const styled = {
    styleRuns: [
      { start: 0, length: 3, style: { fontWeight: 700 } },
      { start: 4, length: 3, style: { fills: [fill(RED)] } }
    ]
  }

  test('pasted characters keep the styles they were copied with, as one step', async () => {
    const text = await world('one two end', styled)
    text.select(0, 7)
    text.press('c', { code: 'KeyC', mod: true })
    text.select(11, 11)
    await paste(text)
    expect(text.node().text).toBe('one two endone two')
    expect(runs(text.node())).toEqual([
      ['one', { fontWeight: 700 }],
      ['two', { fills: [fill(RED)] }],
      ['one', { fontWeight: 700 }],
      ['two', { fills: [fill(RED)] }]
    ])
    expect(text.caret()).toBe(18)

    text.undo()
    expect([text.node().text, runs(text.node()).length]).toEqual(['one two end', 2])
  })

  test('cut characters come back as they were', async () => {
    const text = await world('one two end', styled)
    text.select(0, 7)
    text.press('x', { code: 'KeyX', mod: true })
    expect([text.node().text, runs(text.node())]).toEqual([' end', []])
    await paste(text)
    expect(text.node().text).toBe('one two end')
    expect(runs(text.node()).map(([words]) => words)).toEqual(['one', 'two'])
  })

  test('paste without formatting takes the style around the caret', async () => {
    const text = await world('one two end', styled)
    text.select(0, 3)
    text.press('c', { code: 'KeyC', mod: true })
    text.select(11, 11)
    await paste(text, { plain: true })
    expect(text.node().text).toBe('one two endone')
    expect(runs(text.node()).map(([words]) => words)).toEqual(['one', 'two'])
  })

  test('words copied elsewhere since are pasted plain, with line breaks of any system', async () => {
    const text = await world('one two end', styled)
    text.select(0, 3)
    text.press('c', { code: 'KeyC', mod: true })
    clipboard = 'x\r\ny'
    text.select(11, 11)
    await paste(text)
    expect(text.node().text).toBe('one two endx\ny')
    expect(runs(text.node()).length).toBe(2)
  })

  test('another document gets the styles, without references it does not have', async () => {
    const source = await world('one', { fontSize: 40, textStyleId: 'style:1' })
    source.select(0, 3)
    source.press('c', { code: 'KeyC', mod: true })
    const target = await world('two')
    await paste(target)
    expect(target.node().text).toBe('twoone')
    expect(runs(target.node())).toEqual([['one', { fontSize: 40 }]])
  })

  test('pasted paragraphs keep their lists', async () => {
    const text = await world('A\nB\nC', {
      textParagraphs: [
        { listType: 'ORDERED', indentation: 1 },
        { listType: 'ORDERED', indentation: 2 }
      ]
    })
    text.select(0, 3)
    text.press('c', { code: 'KeyC', mod: true })
    text.select(5, 5)
    text.press('Enter', { code: 'Enter' })
    await paste(text)
    expect(text.node().text).toBe('A\nB\nC\nA\nB')
    expect(text.node().textParagraphs.map((style) => style.indentation)).toEqual([1, 2, 0, 1, 2])
  })
})

describe('typing where styles meet', () => {
  const styleRuns = [{ start: 3, length: 3, style: { fontWeight: 700 } }]

  test.each<[string, number, number, string, string]>([
    ['before the border', 3, 3, 'oneXtwoend', 'two'],
    ['after the border', 6, 6, 'onetwoXend', 'twoX'],
    ['inside', 4, 4, 'onetXwoend', 'tXwo'],
    ['over it', 3, 6, 'oneXend', 'X'],
    ['over the characters before it', 0, 3, 'Xtwoend', 'two']
  ])('typed %s', async (_name, start, end, typed, bold) => {
    const text = await world('onetwoend', { styleRuns })
    text.select(start, end)
    text.type('X')
    expect(text.node().text).toBe(typed)
    expect(runs(text.node())).toEqual([[bold, { fontWeight: 700 }]])
    text.undo()
    expect([text.node().text, runs(text.node())]).toEqual([
      'onetwoend',
      [['two', { fontWeight: 700 }]]
    ])
  })
})

test('the panel reads Mixed for fields the selected characters differ in', async () => {
  const text = await world('one two', {
    styleRuns: [{ start: 0, length: 3, style: { fontSize: 32 } }]
  })
  const mixed = () => [...mixedTextFields(text.editor, text.node())]
  expect(mixed()).toEqual(['fontSize'])
  text.select(0, 3)
  expect(mixed()).toEqual([])
  text.select(2, 5)
  expect(mixed()).toEqual(['fontSize'])
})
