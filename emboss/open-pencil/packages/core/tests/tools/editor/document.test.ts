import { describe, expect, test } from 'bun:test'

import { callEditorTool, callUndoable, expectRefused } from '#core-tests/helpers/editor-tools'

import { createEditor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { readComments } from '@open-pencil/scene-graph/comments'
import { expectDefined } from '@open-pencil/test-support/assert'

import { addComment, replyToComment } from '#core/tools/comments'

interface Collection {
  id: string
  name: string
  modes: { id: string; name: string; condition: string | null }[]
  default_mode_id: string
  mode_attribute: string | null
  variable_ids: string[]
}

function variables() {
  const editor = createEditor()
  const collection = editor.graph.createCollection('Colors')
  const ids = ['bg', 'text'].map(
    (name) => editor.graph.createVariable(name, 'COLOR', collection.id).id
  )
  return { editor, collection: collection.id, ids }
}

describe('variables, collections, and modes', () => {
  test('a variable is renamed, described, scoped, moved, and duplicated', async () => {
    const { editor, collection, ids } = variables()
    const edited = await callUndoable(editor, 'edit_variable', {
      id: ids[1],
      name: 'fg/text',
      description: 'Body text',
      scopes: ['TEXT_FILL'],
      code_syntax: { WEB: '--fg-text' },
      hidden_from_publishing: true,
      index: 0
    })
    expect(edited).toMatchObject({
      name: 'fg/text',
      description: 'Body text',
      scopes: ['TEXT_FILL'],
      code_syntax: { WEB: '--fg-text' },
      hidden_from_publishing: true,
      index: 0
    })
    await callUndoable(editor, 'edit_variable', { id: ids[1], code_syntax: { WEB: null } })
    const copy = await callUndoable(editor, 'edit_variable', {
      id: ids[0],
      duplicate: true,
      name: 'surface'
    })
    expect(copy.name).toBe('surface')
    expect(editor.graph.variableCollections.get(collection)?.variableIds).toHaveLength(3)
    await expectRefused(editor, 'edit_variable', { id: 'nope', name: 'x' }, /list_variables/)
  })

  test('a collection is renamed and ordered, and its modes edited', async () => {
    const { editor, collection, ids } = variables()
    const named = await callUndoable<Collection>(editor, 'edit_collection', {
      collection: 'Colors',
      name: 'Theme',
      order: [ids[1]],
      mode_attribute: 'data-look'
    })
    expect(named).toMatchObject({ name: 'Theme', mode_attribute: 'data-look' })
    expect(named.variable_ids).toEqual([ids[1], ids[0]])
    const mode = (args: Record<string, unknown>) =>
      callUndoable<Collection>(editor, 'edit_mode', {
        collection: 'Theme',
        ...args
      })
    await mode({ action: 'add', name: 'Dark' })
    const dark = await mode({
      action: 'set_condition',
      mode: 'Dark',
      condition: '@media (prefers-color-scheme: dark)'
    })
    expect(dark.modes[1]).toMatchObject({ name: 'Dark', condition: expect.any(String) })
    const { default_mode_id } = await mode({ action: 'set_default', mode: 'Dark' })
    expect(default_mode_id).toBe(dark.modes[1].id)
    await mode({ action: 'duplicate', mode: 'Dark', name: 'Night' })
    await mode({ action: 'rename', mode: 'Night', name: 'Dim' })
    const left = await mode({ action: 'delete', mode: 'Dim' })
    expect(left.modes).toHaveLength(2)
    await expectRefused(
      editor,
      'edit_collection',
      { collection, mode_attribute: '1 2' },
      /cannot name an attribute/
    )
  })
})

describe('styles', () => {
  test('are duplicated, ordered, and their folder renamed', async () => {
    const editor = createEditor()
    const create = (name: string) => {
      return expectDefined(editor.createStyle({ kind: 'fill', name }), name)
    }
    const first = create('Brand/One')
    const second = create('Brand/Two')
    const moved = await callUndoable(editor, 'organize_styles', {
      action: 'move',
      style: second,
      before: 'Brand/One'
    })
    expect(moved.id).toBe(second)
    const copy = await callUndoable(editor, 'organize_styles', {
      action: 'duplicate',
      style: first,
      name: 'Brand/Three'
    })
    expect(copy.name).toBe('Brand/Three')
    const renamed = await callUndoable(editor, 'organize_styles', {
      action: 'rename_folder',
      type: 'color',
      folder: 'Brand',
      name: 'Base'
    })
    expect((renamed.results as { name: string }[]).map(({ name }) => name).toSorted()).toEqual([
      'Base/One',
      'Base/Three',
      'Base/Two'
    ])
    await expectRefused(
      editor,
      'organize_styles',
      { action: 'rename_folder', type: 'text', folder: 'Base', name: 'X' },
      /No text styles/
    )
  })
})

describe('notes, statuses, and comments', () => {
  test('a note is changed and a measurement saved, changed, and removed', async () => {
    const editor = createEditor()
    const page = editor.state.currentPageId
    const [left, right] = [0, 100].map(
      (x) => editor.graph.createNode('RECTANGLE', page, { x, width: 40, height: 40 }).id
    )
    editor.addAnnotation(left, { text: 'Old', properties: [], categoryId: null })
    await callUndoable(editor, 'update_annotation', { node: left, index: 0, text: 'New' })
    expect(editor.graph.getNode(left)?.annotations[0]).toMatchObject({ text: 'New' })
    // A refused change leaves nothing behind, not even the categories it would have needed.
    editor.graph.updateNode(left, { locked: true })
    const categorized = { node: left, index: 0, category: 'Content' }
    await expectRefused(editor, 'update_annotation', categorized, /locked/)
    editor.graph.updateNode(left, { locked: false })
    await callUndoable(editor, 'update_annotation', categorized)
    const { id } = await callUndoable(editor, 'edit_measurement', {
      from: { layer: left, side: 'RIGHT' },
      to: { layer: right, side: 'LEFT' },
      text: 'gap'
    })
    await callUndoable(editor, 'edit_measurement', { id, text: '', across: 0.5 })
    await callUndoable(editor, 'edit_measurement', { id, remove: true })
    await expectRefused(
      editor,
      'edit_measurement',
      { from: { layer: left, side: 'RIGHT' }, to: { layer: right, side: 'TOP' } },
      /across.*down/
    )
    await expectRefused(
      editor,
      'edit_measurement',
      { from: { layer: left, side: 'RIGHT' } },
      /needs from and to/
    )
    await expectRefused(editor, 'edit_measurement', { remove: true }, /remove needs id/)
    const { id: kept } = await callUndoable(editor, 'edit_measurement', {
      from: { layer: left, side: 'LEFT' },
      to: { layer: right, side: 'LEFT' }
    })
    await expectRefused(
      editor,
      'edit_measurement',
      { id: kept },
      /text, across, outside, or remove/
    )
    await expectRefused(
      editor,
      'edit_measurement',
      { id: kept, across: 0, outside: 8 },
      /across or outside/
    )
  })

  test('statuses are listed anew, keeping the ones named again', async () => {
    const editor = createEditor()
    const set = await callUndoable(editor, 'edit_statuses', {
      statuses: [{ name: 'Idea', color: '#112233' }, { name: 'Done' }]
    })
    expect(set.statuses).toEqual([
      { name: 'Idea', color: '#112233' },
      { name: 'Done', color: '#8A8A8A' }
    ])
    const { states } = editor.statusWorkflow()
    await callUndoable(editor, 'edit_statuses', { statuses: [{ name: 'Draft', was: 'Idea' }] })
    expect(editor.statusWorkflow().states).toMatchObject([{ id: states[0].id, name: 'Draft' }])
    await callUndoable(editor, 'edit_statuses', {
      statuses: [{ name: ' Draft ', color: '#445566' }]
    })
    expect(editor.statusWorkflow().states).toMatchObject([{ id: states[0].id, name: 'Draft' }])
  })

  test('two statuses of one name are refused, as tools know them by name', async () => {
    const editor = createEditor()
    for (const names of [
      ['Idea', 'Idea'],
      ['Idea', 'idea '],
      ['Draft', 'Draft']
    ]) {
      await expectRefused(
        editor,
        'edit_statuses',
        { statuses: names.map((name) => ({ name })) },
        /name of its own; "(Idea|idea|Draft)" is listed twice/
      )
    }
  })

  test('a reply, then its comment thread, is deleted for everyone', async () => {
    const editor = createEditor()
    const figma = new FigmaAPI(editor.graph)
    await addComment.execute(figma, { text: 'Align the button', x: 20, y: 30, author: 'Dana' })
    const [{ id }] = readComments(editor.graph)
    await replyToComment.execute(figma, { id, text: 'Aligned' })
    const open = () => readComments(editor.graph).filter(({ deleted }) => !deleted)
    const reply = open()[0].replies[0].id
    await callEditorTool(editor, 'delete_comment', { id, reply })
    expect(open()[0].replies.filter(({ deleted }) => !deleted)).toEqual([])
    await callEditorTool(editor, 'delete_comment', { id })
    expect(open()).toEqual([])
    await expectRefused(editor, 'delete_comment', { id }, /No comment/)
  })
})

describe('document settings', () => {
  test('the thumbnail and color profile change', async () => {
    const editor = createEditor()
    const page = editor.state.currentPageId
    const frame = editor.graph.createNode('FRAME', page, { width: 100, height: 100 }).id
    await callUndoable(editor, 'set_thumbnail', { id: frame })
    expect(editor.getDocumentThumbnail()).toBe(frame)
    await callUndoable(editor, 'set_thumbnail', { id: null })
    expect(editor.getDocumentThumbnail()).toBeNull()
    await callUndoable(editor, 'set_color_profile', { profile: 'display-p3' })
    await callUndoable(editor, 'set_color_profile', { profile: 'srgb', mode: 'assign' })
    expect(await callEditorTool(editor, 'set_color_profile', { profile: 'srgb' })).toEqual({
      profile: 'srgb'
    })
  })
})
