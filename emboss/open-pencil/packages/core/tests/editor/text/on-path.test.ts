import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import {
  createEditorWithRenderer,
  disposeFlattenEditors,
  loadInterRegular
} from '#core-tests/helpers/flatten'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(async () => {
  await Promise.all([initCodec(), loadInterRegular()])
})
afterEach(disposeFlattenEditors)

const flat = { tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }

async function setUp() {
  const { editor, renderer } = await createEditorWithRenderer()
  await renderer.loadFonts()
  const page = editor.state.currentPageId
  const line = editor.graph.createNode('VECTOR', page, {
    x: 100,
    y: 100,
    width: 300,
    height: 0,
    vectorNetwork: {
      vertices: [
        { x: 0, y: 0 },
        { x: 300, y: 0 }
      ],
      segments: [{ start: 0, end: 1, ...flat }],
      regions: []
    }
  })
  return { editor, page, line }
}

const glyphs = (node: SceneNode) => expectDefined(node.derivedTextGlyphs, 'glyphs on the path')

describe('the text tool on a path', () => {
  test('replaces the path by a text that runs along it from the press', async () => {
    const { editor, page, line } = await setUp()
    expect(editor.canTypeOnPathAt(line.id, 150, 130)).toBe(false)
    expect(editor.typeOnPathAt(line.id, 150, 102)).toBe(true)

    const [text] = editor.graph.getChildren(page)
    expect(text.type).toBe('TEXT')
    expect(editor.graph.getNode(line.id)).toBeUndefined()
    expect(editor.state.editingTextId).toBe(text.id)
    expect(text).toMatchObject({ x: 100, y: 100, width: 300, height: 1 })

    editor.updateTextEditNode(text.id, { text: 'Hi' })
    expect(glyphs(text).map(({ y }) => y)).toEqual([0, 0])
    expect(glyphs(text)[0].x).toBeCloseTo(50, 1)
    expect(glyphs(text)[1].x).toBeGreaterThan(55)

    // Emptied and typed again, it still runs along the path from the same place.
    editor.updateTextEditNode(text.id, { text: '' })
    editor.updateTextEditNode(text.id, { text: 'Again' })
    expect(glyphs(text)).toHaveLength(5)
    expect(glyphs(text)[0].x).toBeCloseTo(50, 1)
  })

  test('puts the path back when nothing is typed', async () => {
    const { editor, page, line } = await setUp()
    editor.typeOnPathAt(line.id, 150, 100)
    editor.commitTextEdit()
    expect(editor.graph.getChildren(page).map(({ id }) => id)).toEqual([line.id])
  })

  test('puts the path back when what was typed is deleted again', async () => {
    const { editor, page, line } = await setUp()
    editor.typeOnPathAt(line.id, 150, 100)
    const { textEditor } = editor
    const [text] = editor.graph.getChildren(page)
    editor.beginTypedEdit({ kind: 'insert', start: 0, end: 0, text: 'Hi' })
    textEditor?.insert('Hi', text)
    editor.updateTextEditNode(text.id, { text: 'Hi' })
    editor.beginTypedEdit({ kind: 'delete-back', start: 0, end: 2, text: '' })
    textEditor?.selectAll()
    textEditor?.backspace(text)
    editor.updateTextEditNode(text.id, { text: '' })
    editor.commitTextEdit()
    expect(editor.graph.getChildren(page).map(({ id }) => id)).toEqual([line.id])
  })

  test('undoes in one step to the path', async () => {
    const { editor, page, line } = await setUp()
    editor.typeOnPathAt(line.id, 150, 100)
    expect(editor.undo.undoLabel).toBe('Text on path')
    editor.undoAction()
    expect(editor.graph.getChildren(page).map(({ type }) => type)).toEqual(['VECTOR'])
  })

  test('typed, emptied and typed again undoes to the path in one step and redoes with its name', async () => {
    const { editor, page, line } = await setUp()
    editor.typeOnPathAt(line.id, 150, 100)
    const { textEditor } = editor
    const [{ id }] = editor.graph.getChildren(page)
    const node = () => expectDefined(editor.graph.getNode(id))
    const type = (text: string) => {
      const start = node().text.length
      editor.beginTypedEdit({ kind: 'insert', start, end: start, text })
      textEditor?.insert(text, node())
      editor.updateTextEditNode(id, { text: expectDefined(textEditor?.state).text })
    }
    type('Hello')
    editor.beginTypedEdit({ kind: 'delete-back', start: 0, end: 5, text: '' })
    textEditor?.selectAll()
    textEditor?.backspace(node())
    editor.updateTextEditNode(id, { text: '' })
    type('Again')
    editor.commitTextEdit()
    expect(node()).toMatchObject({ text: 'Again', name: 'Again' })
    const lettering = structuredClone(glyphs(node()))

    editor.undoAction()
    expect(editor.graph.getChildren(page).map((child) => child.id)).toEqual([line.id])
    expect(editor.undo.canUndo).toBe(false)

    editor.redoAction()
    expect(node()).toMatchObject({ text: 'Again', name: 'Again' })
    expect(glyphs(node())).toEqual(lettering)
    expect(editor.undo.canRedo).toBe(false)
  })

  test('shows the caret at the start before anything is typed', async () => {
    const { editor, page, line } = await setUp()
    editor.typeOnPathAt(line.id, 150, 100)
    const [text] = editor.graph.getChildren(page)
    expect(text.text).toBe('')
    const at = expectDefined(editor.textEditor?.getPathCaret())
    expect(at.from.x).toBeCloseTo(50, 1)
    expect(at.from.y).toBeGreaterThan(0)
    expect(at.to.y).toBeLessThan(0)
  })

  test('leaves locked layers and layers that are no path alone', async () => {
    const { editor, page, line } = await setUp()
    editor.graph.updateNode(line.id, { locked: true })
    expect(editor.typeOnPathAt(line.id, 150, 100)).toBe(false)
    const frame = editor.graph.createNode('FRAME', page, { width: 50, height: 50 })
    expect(editor.typeOnPathAt(frame.id, 0, 10)).toBe(false)
  })

  test('runs clockwise around an ellipse', async () => {
    const { editor, page } = await setUp()
    const ellipse = editor.graph.createNode('ELLIPSE', page, {
      x: 0,
      y: 200,
      width: 200,
      height: 200
    })
    expect(editor.typeOnPathAt(ellipse.id, 100, 200)).toBe(true)
    const text = expectDefined(editor.graph.getNode(editor.state.editingTextId ?? ''))
    editor.updateTextEditNode(text.id, { text: 'Round' })
    const [first, second] = glyphs(text)
    expect(first.x).toBeCloseTo(100, 0)
    expect(first.y).toBeCloseTo(0, 0)
    expect(second.x).toBeGreaterThan(first.x)
  })
})

describe('Text on path', () => {
  test('puts the selected text on the selected path, centred, in one step', async () => {
    const { editor, page, line } = await setUp()
    const text = editor.graph.createNode('TEXT', page, {
      text: 'Over\nit',
      fontSize: 20,
      textAlignHorizontal: 'CENTER'
    })
    const nodes = [text, line]
    expect(editor.canPlaceTextOnPath(nodes)).toBe(true)
    expect(editor.canPlaceTextOnPath([text])).toBe(false)
    expect(await editor.placeTextOnPath(nodes)).toBe(text.id)

    expect(editor.graph.getChildren(page).map(({ id }) => id)).toEqual([text.id])
    expect(text.text).toBe('Over it')
    const run = glyphs(text)
    const last = run[run.length - 1]
    expect((run[0].x + last.x + (last.advance ?? 0)) / 2).toBeCloseTo(150, 0)

    editor.undoAction()
    const back = expectDefined(editor.graph.getNode(text.id))
    expect(back.text).toBe('Over\nit')
    expect(back.textPathData).toBeNull()
    expect(editor.graph.getNode(line.id)).toBeDefined()
  })

  test('saves to .fig as text on a path and opens the same', async () => {
    const { editor, page, line } = await setUp()
    editor.typeOnPathAt(line.id, 175, 100)
    const [text] = editor.graph.getChildren(page)
    editor.updateTextEditNode(text.id, { text: 'Saved' })

    const bytes = await exportFigFile(editor.graph)
    const graph = await parseFigFile(bytes.slice().buffer)
    const [opened] = graph.getChildren(graph.getPages()[0].id)
    const data = expectDefined(opened.textPathData)
    expect(data.startSegment).toBe(0)
    expect(data.tValue).toBeCloseTo(expectDefined(text.textPathData).tValue, 5)
    expect(data.normalizedSize).toEqual({ x: 300, y: 1 })
    const place = (node: SceneNode) => glyphs(node).map(({ x, y }) => [node.x + x, node.y + y])
    for (const [index, [x, y]] of place(text).entries()) {
      expect(place(opened)[index][0]).toBeCloseTo(x, 2)
      expect(place(opened)[index][1]).toBeCloseTo(y, 2)
    }
  })
})
