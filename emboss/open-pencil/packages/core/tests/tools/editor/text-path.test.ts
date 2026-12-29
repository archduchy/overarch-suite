import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { callUndoable, expectRefused } from '#core-tests/helpers/editor-tools'
import {
  createEditorWithRenderer,
  disposeFlattenEditors,
  loadInterRegular
} from '#core-tests/helpers/flatten'

beforeAll(loadInterRegular)
afterEach(disposeFlattenEditors)

describe('place_text_on_path', () => {
  test('puts a text on a shape, which it replaces', async () => {
    const { editor, renderer } = await createEditorWithRenderer()
    await renderer.loadFonts()
    const page = editor.state.currentPageId
    const add = (type: 'TEXT' | 'ELLIPSE', props: object) =>
      editor.graph.createNode(type, page, props).id
    const text = add('TEXT', { text: 'Round', fontFamily: 'Inter' })
    const path = add('ELLIPSE', { x: 100, width: 200, height: 200 })

    await expectRefused(
      editor,
      'place_text_on_path',
      { text: path, path: text },
      /is not a text layer.*other way round/
    )

    const { id } = await callUndoable<{ id: string }>(editor, 'place_text_on_path', { text, path })
    expect(editor.graph.getNode(id)).toMatchObject({ type: 'TEXT', text: 'Round' })
    expect(editor.graph.getNode(id)?.derivedTextGlyphs).toHaveLength(5)
    expect(editor.graph.getChildren(page).map((node) => node.id)).toEqual([id])

    const box = editor.graph.createNode('FRAME', page).id
    await expectRefused(editor, 'place_text_on_path', { text: id, path: box }, /one text layer/)
  })
})
