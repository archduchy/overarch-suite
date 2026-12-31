import { describe, expect, test } from 'bun:test'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import { expectDefined } from '@open-pencil/test-support/assert'

import { graphOf } from '#core/figma-api/graph'
import { textSizeOf } from '#core/io/formats/roblox/fitting'
import { robloxFont } from '#core/io/formats/roblox/fonts'
import { fittedTextSize } from '#core/io/formats/roblox/fonts/fit'
import { robloxMark } from '#core/io/formats/roblox/read/layers'
import { exportRobloxScript, importRobloxScreen, setRobloxOptions } from '#core/tools/roblox'

const NEWS = 'Come back tomorrow for a new set of items and prices'
const WRAPPED = '<bool name="TextWrapped">true</bool>'
const SCALED = '<bool name="TextScaled">true</bool>'
const LIMITS = `<Item class="UITextSizeConstraint" referent="C"><Properties>
<string name="Name">Limits</string>
<int name="MaxTextSize">24</int><int name="MinTextSize">12</int></Properties></Item>`

interface Label {
  text?: string
  flags?: string
  inside?: string
  width?: number
  height?: number
}

const screenWith = ({ text = NEWS, flags = '', inside = '', width = 260, height = 80 }: Label) =>
  `<roblox version="4"><Item class="ScreenGui" referent="A"><Properties>
<string name="Name">Shop</string></Properties>
<Item class="TextLabel" referent="B"><Properties>
<string name="Name">Note</string>
<string name="Text">${text}</string>
<float name="TextSize">20</float>
<float name="BackgroundTransparency">1</float>
${flags}
<UDim2 name="Size"><XS>0</XS><XO>${width}</XO><YS>0</YS><YO>${height}</YO></UDim2>
</Properties>${inside}</Item></Item></roblox>`

async function opened(label: Label) {
  const figma = new FigmaAPI(new SceneGraph())
  const screen = (await importRobloxScreen.execute(figma, {
    data: screenWith(label),
    width: 1000,
    height: 500
  })) as { id: string }
  const graph = graphOf(figma)
  const note = () => expectDefined([...graph.getAllNodes()].find(({ name }) => name === 'Note'))
  /** The label's own line in the script. */
  const row = async () => {
    const { text } = (await exportRobloxScript.execute(figma, {
      kind: 'test_screen',
      id: screen.id
    })) as { text: string }
    const rows = text.split('\n').filter((line) => line.includes('"TextLabel"'))
    expect(rows).toHaveLength(1)
    return rows[0]
  }
  return { figma, graph, note, row }
}

const textIn = (row: string) => expectDefined(/\bText = "([^"]*)"/.exec(row))[1]

/** The size of the label in pixels of the screen it came from. */
function sizeIn(row: string) {
  const [, across, down] = expectDefined(/\bSize = UDim2.fromScale\(([\d.]+), ([\d.]+)\)/.exec(row))
  return { width: Number(across) * 1000, height: Number(down) * 500 }
}

// No test loads a font: the design draws these labels in a stand-in, which is wider than Roblox's.
describe('a label from Roblox in a script for it', () => {
  test.each([
    ['wrapped', { flags: WRAPPED }],
    ['wrapped, in one line', { flags: WRAPPED, width: 480 }],
    ['wrapped, taller than its box', { flags: WRAPPED, width: 120, height: 18 }],
    ['fitted', { flags: SCALED }],
    ['in one line, wider than its box', {}]
  ])('keeps its words in one piece: %s', async (_, label) => {
    const { row } = await opened(label)
    expect(textIn(await row())).toBe(NEWS)
  })

  test('keeps the lines its text was given', async () => {
    const { row } = await opened({ text: `Sale\n${NEWS}`, flags: WRAPPED })
    expect(textIn(await row())).toBe(`Sale\\u{a}${NEWS}`)
  })

  test.each([
    ['wrapped', { flags: WRAPPED }],
    ['taller than its box', { flags: WRAPPED, width: 120, height: 18 }],
    ['fitted', { flags: SCALED }],
    ['fitted within limits', { flags: SCALED, inside: LIMITS }]
  ])('has a box round its lines, which gives it its size: %s', async (_, label: Label) => {
    const { note, row } = await opened(label)
    const { text, fontFamily, fontWeight, italic } = note()
    const size = textSizeOf(note())
    const lines = text.split('\u2028').length
    expect(lines).toBeGreaterThan(1)
    const box = sizeIn(await row())
    expect(await row()).toContain('TextScaled = true')
    expect(box.width).toBeCloseTo(label.width ?? 260, 1)
    expect(box.height).toBeCloseTo(lines * size, 1)
    const face = robloxFont(fontFamily, fontWeight, italic)
    expect(fittedTextSize(face, NEWS, { ...box, height: lines * size })).toBe(Math.round(size))
  })

  test('has room to spare where Roblox never wraps it', async () => {
    const { note, row } = await opened({ width: 60, height: 18 })
    const { width, height } = sizeIn(await row())
    expect(width).toBeGreaterThan(note().width)
    expect(height).toBeCloseTo(20, 1)
  })

  test.each([
    ['wrapped', WRAPPED],
    ['fitted', SCALED]
  ])('keeps its words in a document from before its wrapping was kept: %s', async (_, flags) => {
    const { graph, note, row } = await opened({ flags })
    const { id, pluginData } = note()
    const mark = expectDefined(robloxMark(note()))
    const { fits, partial } = expectDefined(mark.text)
    graph.updateNode(id, {
      pluginData: withPluginData(pluginData, OPEN_PENCIL_PLUGIN_DATA.robloxObject, {
        ...mark,
        text: { fits, partial }
      })
    })
    expect(textIn(await row())).toBe(NEWS)
  })

  test('breaks as the design draws it once that is chosen', async () => {
    const { figma, note, row } = await opened({ flags: WRAPPED })
    await setRobloxOptions.execute(figma, { ids: [note().id], text: 'lines' })
    expect(note().text).toBe(NEWS)
    const text = textIn(await row())
    expect(text).toContain('\\u{a}')
    expect(text.replaceAll('\\u{a}', ' ')).toBe(NEWS)
  })
})
