import { afterEach, describe, expect, mock, setDefaultTimeout, spyOn, test } from 'bun:test'

import { layerNamed } from '#core-tests/helpers/fig/patch'

import { createEditor, type Editor } from '@open-pencil/core'
import { exportFigFile, readFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import { readFixtureArrayBuffer } from '@open-pencil/test-support/paths'

setDefaultTimeout(60_000)

/** A document as the app opens it: no page is read before it is shown. */
async function openInApp(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>, shown: number[] = []) {
  const graph = await readFigFile(new File([bytes], 'saved.fig'), { populate: 'none' })
  const editor = createEditor({ graph })
  const pages = graph.getPages()
  for (const index of shown) await editor.switchPage(pages[index].id)
  return { graph, editor }
}

/** The layers of every page, each page read by showing it. */
async function layersOf({ graph, editor }: { graph: SceneGraph; editor: Editor }) {
  const layers: Record<string, number> = {}
  for (const page of graph.getPages()) {
    await editor.switchPage(page.id)
    layers[page.name] = graph.flattenTree(page.id).length
  }
  return layers
}

/** A patch of the archive, or, with a layer only a repair can write, the whole document. */
const WAYS = ['patched', 'whole'] as const

function breakLayer(graph: SceneGraph) {
  const odd = graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Odd' })
  odd.type = 'NOPE' as never
}

/** The main component's text 9:1462, which instances on the second page override. */
const TEXT = '9:1462'
const OVERRIDES = 'variable-override-precedence.fig'
const OVERRIDING = '798 override precedence'
const SLOTS = 'slots.fig'

const CASES: [string, string, number[], (editor: Editor) => unknown, Record<string, number>][] = [
  [
    'a text other pages override was deleted',
    OVERRIDES,
    [0],
    (editor) => {
      editor.select([TEXT])
      editor.deleteSelected()
    },
    { 'Page 1': 21, [OVERRIDING]: 12 }
  ],
  [
    'a text other pages override was grouped',
    OVERRIDES,
    [0],
    (editor) => {
      editor.select([TEXT])
      editor.groupSelected()
    },
    { 'Page 1': 23, [OVERRIDING]: 24 }
  ],
  [
    'a text other pages override became a shape',
    OVERRIDES,
    [0],
    ({ graph }) => graph.updateNode(TEXT, { type: 'RECTANGLE' }),
    { 'Page 1': 22, [OVERRIDING]: 18 }
  ],
  [
    'a page never shown was deleted',
    OVERRIDES,
    [0],
    (editor) => editor.deletePage(editor.graph.getPages()[1].id),
    { 'Page 1': 22 }
  ],
  [
    'a page with components was deleted',
    SLOTS,
    [0, 1, 0],
    (editor) => editor.deletePage(editor.graph.getPages()[1].id),
    { 'Page 1': 10 }
  ],
  [
    'the only page shown was deleted',
    SLOTS,
    [1],
    (editor) => editor.deletePage(editor.graph.getPages()[1].id),
    { 'Page 1': 10 }
  ],
  [
    'the variables were deleted',
    OVERRIDES,
    [0],
    ({ graph }) => {
      for (const id of Array.from(graph.variables.keys())) graph.removeVariable(id)
    },
    { 'Page 1': 22, [OVERRIDING]: 18 }
  ]
]

describe.each(WAYS)('a %s save with pages never shown', (way) => {
  test.each(CASES)('works once %s', async (_what, file, shown, edit, expected) => {
    const { graph, editor } = await openInApp(readFixtureArrayBuffer(file), shown)
    await edit(editor)
    if (way === 'whole') breakLayer(graph)
    const wanted = way === 'whole' ? { ...expected, 'Page 1': expected['Page 1'] + 1 } : expected
    for (let save = 0; save < 2; save++) {
      const saved = await openInApp(new Uint8Array(await exportFigFile(graph)))
      expect(await layersOf(saved)).toEqual(wanted)
      expect(layerNamed(saved.graph, 'Page 1').type).toBe('CANVAS')
      // The file saves again, with every page read.
      const again = await openInApp(new Uint8Array(await exportFigFile(saved.graph)))
      expect(await layersOf(again)).toEqual(wanted)
    }
  })
})

test('a page never shown still opens after a text it overrides was deleted and saved', async () => {
  const opened = await openInApp(readFixtureArrayBuffer(OVERRIDES), [0])
  opened.editor.select([TEXT])
  opened.editor.deleteSelected()
  await exportFigFile(opened.graph)
  expect(await layersOf(opened)).toEqual({ 'Page 1': 21, [OVERRIDING]: 12 })
})

describe('a save of a document with pages that cannot be read', () => {
  afterEach(() => mock.restore())

  test.each(WAYS)('keeps what the file holds of them, %s', async (way) => {
    const { graph } = await openInApp(readFixtureArrayBuffer(OVERRIDES), [0])
    graph.updateNode(TEXT, { opacity: 0.5 })
    if (way === 'whole') breakLayer(graph)
    const load = spyOn(SceneGraph.prototype, 'applyImportedStateDuring').mockImplementation(() => {
      throw new Error('This page cannot be read')
    })
    const bytes = new Uint8Array(await exportFigFile(graph))
    expect(load).toHaveBeenCalled()
    mock.restore()
    const saved = await openInApp(bytes)
    const first = way === 'whole' ? 23 : 22
    expect(await layersOf(saved)).toEqual({ 'Page 1': first, [OVERRIDING]: 18 })
    expect(saved.graph.getNode(TEXT)?.opacity).toBe(0.5)
    const again = await openInApp(new Uint8Array(await exportFigFile(saved.graph)))
    expect(await layersOf(again)).toEqual({ 'Page 1': first, [OVERRIDING]: 18 })
  })
})
