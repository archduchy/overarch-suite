import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import {
  createEditorWithRenderer,
  disposeFlattenEditors,
  loadInterRegular
} from '#core-tests/helpers/flatten'

import type { SceneNode } from '@open-pencil/scene-graph'
import { generatedFrameText } from '@open-pencil/scene-graph/generated'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(loadInterRegular)
afterEach(disposeFlattenEditors)

async function setUp() {
  const { editor, renderer } = await createEditorWithRenderer()
  await renderer.loadFonts()
  const page = editor.state.currentPageId
  const addText = (text: string, parentId = page, props: Partial<SceneNode> = {}) =>
    editor.graph.createNode('TEXT', parentId, { text, width: 100, height: 20, ...props })
  /** Types over all of a layer's text, as the keyboard does; nothing empties it. */
  const retype = (id: string, text: string) => {
    const node = expectDefined(editor.graph.getNode(id))
    const { textEditor } = editor
    const kind = text === '' ? 'delete-back' : 'insert'
    editor.beginTypedEdit({ kind, start: 0, end: node.text.length, text })
    textEditor?.selectAll()
    if (text === '') textEditor?.backspace(node)
    else textEditor?.insert(text, node)
    editor.updateTextEditNode(id, { text })
  }
  /** Draws a text as the text tool does: one step, then typed into. */
  const drawText = () => {
    editor.undo.beginBatch('Create text')
    const id = editor.createShape('TEXT', 10, 10, 100, 20)
    editor.graph.updateNode(id, { text: '' })
    editor.select([id])
    editor.undo.commitBatch()
    editor.startTextEditing(id, editor.undo.peekUndo()?.id)
    return id
  }
  const texts = () => editor.graph.getChildren(page).map((node) => node.text)
  return { editor, page, addText, retype, drawText, texts }
}

describe('a text just drawn', () => {
  test('goes when nothing is typed, leaving no step and nothing selected', async () => {
    const { editor, drawText, texts } = await setUp()
    drawText()
    editor.commitTextEdit()
    expect(texts()).toEqual([])
    expect([...editor.state.selectedIds]).toEqual([])
    expect(editor.undo.canUndo).toBe(false)
    expect(editor.undo.canRedo).toBe(false)
  })

  test('goes when what was typed is deleted again, even with a style set between', async () => {
    const { editor, drawText, retype, texts } = await setUp()
    const id = drawText()
    retype(id, 'Hi')
    editor.updateNodeWithUndo(id, { fontSize: 30 }, 'Font size')
    editor.runTextEditStep(() => editor.updateNodeWithUndo(id, { opacity: 0.5 }))
    retype(id, '')
    editor.commitTextEdit()
    expect(texts()).toEqual([])
  })

  test('is one step with what is typed into it', async () => {
    const { editor, drawText, retype, texts } = await setUp()
    retype(drawText(), 'hi')
    editor.commitTextEdit()
    expect(texts()).toEqual(['hi'])
    editor.undoAction()
    expect(texts()).toEqual([])
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(texts()).toEqual(['hi'])
  })

  test('leaves the step before it alone', async () => {
    const { editor, addText, drawText, texts } = await setUp()
    const first = addText('Hello')
    editor.updateNodeWithUndo(first.id, { x: 50 })
    const step = editor.undo.peekUndo()?.id
    drawText()
    editor.commitTextEdit()
    expect(texts()).toEqual(['Hello'])
    expect(editor.undo.peekUndo()?.id).toBe(step)
    expect(editor.graph.getNode(first.id)?.x).toBe(50)
  })
})

describe('an existing text left empty', () => {
  test('goes, and one undo brings it back with its text', async () => {
    const { editor, addText, retype, texts } = await setUp()
    const { id } = addText('Hello', undefined, { name: 'Greeting' })
    editor.select([id])
    editor.startTextEditing(id)
    retype(id, '')
    editor.commitTextEdit()
    expect(texts()).toEqual([])
    expect([...editor.state.selectedIds]).toEqual([])

    editor.undoAction()
    expect(editor.graph.getNode(id)).toMatchObject({ text: 'Hello', name: 'Greeting' })
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(texts()).toEqual([])
  })

  test('comes back whole when it was edited in several pieces and styled between', async () => {
    const { editor, addText, retype } = await setUp()
    const { id } = addText('Hello')
    editor.startTextEditing(id)
    retype(id, 'Hello there')
    editor.runTextEditStep(() => editor.updateNodeWithUndo(id, { opacity: 0.5 }))
    retype(id, '')
    editor.commitTextEdit()
    expect(editor.graph.getNode(id)).toBeUndefined()
    editor.undoAction()
    expect(editor.graph.getNode(id)).toMatchObject({ text: 'Hello', opacity: 1 })
  })

  test('in a main component goes from its instances too, and comes back in them', async () => {
    const { editor, page, addText, retype } = await setUp()
    const component = editor.graph.createNode('COMPONENT', page, { width: 100, height: 40 })
    const { id } = addText('Buy', component.id)
    const instance = expectDefined(editor.graph.createInstance(component.id, page))
    const copies = () => {
      editor.graph.syncInstances(component.id)
      return editor.graph.getChildren(instance.id).map((node) => node.text)
    }
    expect(copies()).toEqual(['Buy'])

    editor.startTextEditing(id)
    retype(id, '')
    editor.commitTextEdit()
    expect(editor.graph.getChildren(component.id)).toEqual([])
    expect(copies()).toEqual([])
    editor.undoAction()
    expect(editor.graph.getNode(id)?.text).toBe('Buy')
    expect(copies()).toEqual(['Buy'])
  })
})

describe('a layer that keeps its empty text', () => {
  test('a copy in an instance', async () => {
    const { editor, page, addText, retype } = await setUp()
    const component = editor.graph.createNode('COMPONENT', page, { width: 100, height: 40 })
    addText('Buy', component.id)
    const instance = expectDefined(editor.graph.createInstance(component.id, page))
    const [copy] = instance.childIds
    editor.startTextEditing(copy)
    retype(copy, '')
    editor.commitTextEdit()
    expect(editor.graph.getNode(copy)?.text).toBe('')
  })

  test('one whose text a component property sets', async () => {
    const { editor, page, addText, retype } = await setUp()
    const component = editor.graph.createNode('COMPONENT', page, {
      width: 100,
      height: 40,
      componentPropertyDefinitions: [
        { id: '10:1', name: 'Label', type: 'TEXT', defaultValue: 'Buy' }
      ]
    })
    const { id } = addText('Buy', component.id, {
      componentPropertyReferences: [{ propertyId: '10:1', field: 'TEXT' }]
    })
    editor.startTextEditing(id)
    retype(id, '')
    editor.commitTextEdit()
    expect(editor.graph.getNode(id)?.text).toBe('')
  })

  test.each(['STICKY', 'SHAPE_WITH_TEXT'] as const)('the label of a %s', async (type) => {
    const { editor, page, retype } = await setUp()
    const id =
      type === 'STICKY'
        ? editor.createStickyNote(page, { x: 0, y: 0 }).id
        : editor.createShape(type, 0, 0, 200, 200)
    const frame = expectDefined(editor.graph.getNode(id))
    const label = expectDefined(generatedFrameText(editor.graph, frame), 'label')
    editor.startTextEditing(label.id)
    editor.commitTextEdit()
    expect(editor.graph.getNode(label.id)?.text).toBe('')
    editor.startTextEditing(label.id)
    retype(label.id, 'Idea')
    retype(label.id, '')
    editor.commitTextEdit()
    expect(editor.graph.getNode(label.id)?.text).toBe('')
    expect(editor.graph.getNode(frame.id)).toBeDefined()
  })
})
