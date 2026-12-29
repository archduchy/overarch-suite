import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { layerNamed, pageNamed, recordsOf } from '#core-tests/helpers/fig/patch'

import { createEditor, type Editor } from '@open-pencil/core'
import { exportFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { getSharedStyles, localStyleNodes } from '@open-pencil/scene-graph/shared-styles'
import { expectDefined } from '@open-pencil/test-support/assert'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { isReaderPagePending } from '#core/kiwi/fig/session/document-state'

setDefaultTimeout(60_000)

const solid = (r: number, g: number, b: number): Fill => ({
  type: 'SOLID',
  color: { r, g, b, a: 1 },
  opacity: 1,
  visible: true,
  blendMode: 'NORMAL'
})
const RED = solid(1, 0, 0)
const GREEN = solid(0, 1, 0)
const BLUE = solid(0, 0, 1)

function styleNamed(graph: SceneGraph, name: string) {
  return expectDefined(
    localStyleNodes(graph, 'FILL').find((style) => style.name === name),
    name
  )
}

const idNamed = (graph: SceneGraph, name: string) => styleNamed(graph, name).source.id ?? ''

/** Three color styles, each used on the first page and on a second one. */
async function styledBytes(): Promise<Uint8Array> {
  const editor = createEditor({ graph: new SceneGraph() })
  const { graph } = editor
  const [first] = graph.getPages()
  const second = graph.addPage('Second')
  for (const [name, fill] of [
    ['Red', RED],
    ['Green', GREEN],
    ['Blue', BLUE]
  ] as const) {
    const layer = graph.createNode('RECTANGLE', first.id, { name: `${name} one`, fills: [fill] })
    const other = graph.createNode('RECTANGLE', second.id, { name: `${name} two`, fills: [fill] })
    editor.createStyle({
      kind: 'fill',
      name,
      description: `About ${name}`,
      fromNodeId: layer.id,
      applyTo: [layer.id, other.id]
    })
  }
  return exportFigFile(graph)
}

/** One of each edit a person makes to styles. */
function editStyles(editor: Editor): void {
  const { graph } = editor
  const red = idNamed(graph, 'Red')
  const green = idNamed(graph, 'Green')
  const blue = idNamed(graph, 'Blue')
  editor.renameStyle(red, 'Brand/Crimson')
  editor.setStyleDescription(red, 'The brand color')
  editor.updateStyle(red, { fills: [solid(0.5, 0, 0)] })
  editor.deleteStyles([green])
  const added = expectDefined(editor.createStyle({ kind: 'fill', name: 'Added' }), 'added')
  editor.moveStyle(added, blue, 'before')
}

async function expectEdited(bytes: Uint8Array): Promise<void> {
  const graph = await open(bytes)
  populateAllFigPages(graph)
  expect(
    getSharedStyles(graph, 'fill')
      .map((style) => style.name)
      .sort()
  ).toEqual(['Added', 'Blue', 'Brand/Crimson'])
  const order = localStyleNodes(graph, 'FILL').map((style) => style.name)
  expect(order.indexOf('Added')).toBeLessThan(order.indexOf('Blue'))
  const crimson = styleNamed(graph, 'Brand/Crimson')
  expect(crimson.symbolDescription).toBe('The brand color')
  expect(crimson.fills[0]?.color.r).toBeCloseTo(0.5)
  for (const place of ['one', 'two']) {
    const red = layerNamed(graph, `Red ${place}`)
    expect(red.fillStyleId).toBe(crimson.source.id)
    expect(red.fills[0]?.color.r).toBeCloseTo(0.5)
    const green = layerNamed(graph, `Green ${place}`)
    expect(green.fillStyleId).toBeNull()
    expect(green.fills[0]?.color).toMatchObject(GREEN.color)
    expect(layerNamed(graph, `Blue ${place}`).fillStyleId).toBe(idNamed(graph, 'Blue'))
  }
}

describe('styles edited and saved', () => {
  beforeAll(initCodec)

  test('a whole export keeps styles, their descriptions, order and users', async () => {
    const graph = await open(await styledBytes())
    populateAllFigPages(graph)
    expect(localStyleNodes(graph, 'FILL').map((style) => style.name)).toEqual([
      'Red',
      'Green',
      'Blue'
    ])
    expect(styleNamed(graph, 'Red').symbolDescription).toBe('About Red')
    const editor = createEditor({ graph })
    editStyles(editor)
    releaseFigArchive(graph)
    await expectEdited(await exportFigFile(graph))
  })

  test('a whole export reads the pages not loaded into the edited styles', async () => {
    const graph = await open(await styledBytes())
    editStyles(createEditor({ graph }))
    releaseFigArchive(graph)
    const second = pageNamed(graph, 'Second').id
    await expectEdited(await exportFigFile(graph))
    // The document itself is left as it was.
    expect(isReaderPagePending(graph, second)).toBe(true)
  })

  test('a patched save keeps them, with a page that uses them still unread', async () => {
    const bytes = await styledBytes()
    const graph = await open(bytes)
    const editor = createEditor({ graph })
    expect(isReaderPagePending(graph, pageNamed(graph, 'Second').id)).toBe(true)
    editStyles(editor)
    const saved = await exportFigFile(graph)
    await expectEdited(saved)
    // The deleted style stays, marked, as Figma keeps it for the layers that still name it.
    const records = [...recordsOf(saved).values()]
    expect(records.find((record) => record.name === 'Green')?.isSoftDeleted).toBe(true)
    // Saving once more from the reopened file changes nothing.
    const again = await open(saved)
    createEditor({ graph: again }).updateNodeWithUndo(layerNamed(again, 'Blue one').id, { x: 5 })
    await expectEdited(await exportFigFile(again))
  })

  test('a page loaded after the edits shows them, and follows their undo and redo', async () => {
    const graph = await open(await styledBytes())
    const editor = createEditor({ graph })
    const second = pageNamed(graph, 'Second').id
    editor.updateStyle(idNamed(graph, 'Red'), { fills: [BLUE] })
    editor.deleteStyles([idNamed(graph, 'Green')])
    await editor.switchPage(second)
    expect(layerNamed(graph, 'Red two').fills[0]?.color).toMatchObject(BLUE.color)
    expect(layerNamed(graph, 'Green two').fillStyleId).toBeNull()
    editor.undoAction()
    expect(layerNamed(graph, 'Green two').fillStyleId).toBe(idNamed(graph, 'Green'))
    editor.undoAction()
    expect(layerNamed(graph, 'Red two').fills[0]?.color).toMatchObject(RED.color)
    editor.redoAction()
    editor.redoAction()
    expect(layerNamed(graph, 'Red two').fills[0]?.color).toMatchObject(BLUE.color)
    expect(layerNamed(graph, 'Green two').fillStyleId).toBeNull()
    const saved = await open(await exportFigFile(graph))
    populateAllFigPages(saved)
    expect(layerNamed(saved, 'Red two').fills[0]?.color).toMatchObject(BLUE.color)
    expect(layerNamed(saved, 'Green two').fillStyleId).toBeNull()
  })

  test('undoing an edit made after the page loaded, then the one before it, goes all the way', async () => {
    const graph = await open(await styledBytes())
    const editor = createEditor({ graph })
    const color = () => layerNamed(graph, 'Red two').fills[0]?.color
    editor.updateStyle(idNamed(graph, 'Red'), { fills: [BLUE] })
    await editor.switchPage(pageNamed(graph, 'Second').id)
    editor.updateStyle(idNamed(graph, 'Red'), { fills: [GREEN] })
    expect(color()).toMatchObject(GREEN.color)
    for (const _round of [1, 2]) {
      editor.undoAction()
      expect(color()).toMatchObject(BLUE.color)
      editor.undoAction()
      expect(color()).toMatchObject(RED.color)
      editor.redoAction()
      expect(color()).toMatchObject(BLUE.color)
      editor.redoAction()
      expect(color()).toMatchObject(GREEN.color)
    }
  })

  test('a layer edited after its page loaded keeps the edit when the style moves', async () => {
    const graph = await open(await styledBytes())
    const editor = createEditor({ graph })
    editor.updateStyle(idNamed(graph, 'Red'), { fills: [BLUE] })
    await editor.switchPage(pageNamed(graph, 'Second').id)
    const layer = layerNamed(graph, 'Red two')
    editor.detachStyle('fill', [layer.id])
    editor.updateNodeWithUndo(layer.id, { fills: [GREEN] })
    editor.updateStyle(idNamed(graph, 'Red'), { fills: [RED] })
    editor.undoAction()
    expect(layerNamed(graph, 'Red two').fills[0]?.color).toMatchObject(GREEN.color)
  })
})
