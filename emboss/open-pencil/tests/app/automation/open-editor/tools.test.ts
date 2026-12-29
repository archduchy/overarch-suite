import 'fake-indexeddb/auto'
import { afterEach, describe, expect, test, vi } from 'bun:test'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { ALL_TOOLS, APP_TOOLS, OPEN_EDITOR_TOOLS } from '@open-pencil/core/tools'
import { expectDefined } from '@open-pencil/test-support/assert'

import { windowNeeded } from '@/app/automation/open-editor/handlers'
import {
  cameFromOthers,
  mayFollowLink,
  notePlayedBy,
  setBoardStanding
} from '@/app/collab/hosting/boards'
import { sharePanelOpen } from '@/app/collab/share-panel'
import { closeVersionHistory, openVersionHistory } from '@/app/document/versions/history'
import { resetVersionStoreForTests } from '@/app/document/versions/store'
import { useLibraryService } from '@/app/libraries'
import { createTab, getTabsSnapshot } from '@/app/tabs'

import { request, settle, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'

/** A tool only slide documents have. */
const SLIDE_TOOL = expectDefined(
  ALL_TOOLS.find(({ documentKinds }) => documentKinds?.join(',') === 'slides')
).name

useAutomationHandlerGlobals()

afterEach(() => {
  resetVersionStoreForTests()
  sharePanelOpen.value = false
})

/** Calls a tool on a document, as an MCP client does. */
async function call(documentId: string, name: string, args: Record<string, unknown> = {}) {
  const { result } = await settle(request('tool', { document_id: documentId, name, args }))
  return result
}

function open() {
  const tab = createTab()
  const { store } = tab
  const add = (type: 'FRAME' | 'RECTANGLE' | 'TEXT', props = {}) =>
    store.graph.createNode(type, store.state.currentPageId, { width: 100, height: 100, ...props })
  return { id: tab.id, store, add }
}

describe('tools that work through the editor', () => {
  test('one call is one step of the agent’s, which undo takes back whole', async () => {
    const { id, store, add } = open()
    const boxes = [0, 40, 95].map((x) => add('RECTANGLE', { x, y: x, width: 10 }))
    const mine = add('RECTANGLE', { x: 500 })
    store.select([mine.id])
    const ids = boxes.map((box) => box.id)
    const answer = await call(id, 'align_nodes', { ids, action: 'left' })
    expect(answer.results).toHaveLength(3)
    expect(ids.map((box) => store.graph.getNode(box)?.x)).toEqual([0, 0, 0])
    expect(store.undo.undoLabel).toBe('Agent: align_nodes')
    expect([...store.state.selectedIds]).toEqual([mine.id])

    expect(await settle(request('undo', { document_id: id }))).toMatchObject({ ok: true })
    expect(ids.map((box) => store.graph.getNode(box)?.x)).toEqual([0, 40, 95])
  })

  test('a refused call answers why and leaves no step', async () => {
    const { id, store, add } = open()
    const box = add('RECTANGLE')
    expect(await call(id, 'convert_node_type', { id: box.id, type: 'GROUP' })).toEqual({
      error: expect.stringContaining('only frames, groups, and sections convert')
    })
    expect(await call(id, 'align_nodes', { ids: ['9:9'], action: 'left' })).toEqual({
      error: expect.stringContaining('9:9')
    })
    expect(store.undo.canUndo).toBe(false)
  })

  test('nothing changes in a document that is only for looking', async () => {
    const { id, store, add } = open()
    const frame = add('FRAME')
    store.setReadOnly(true)
    const answer = await call(id, 'edit_page', { name: 'Changed' })
    expect(answer.error).toBeString()
    expect(store.graph.getPages()[0].name).not.toBe('Changed')
    expect((await call(id, 'set_thumbnail', { id: frame.id })).error).toBeString()
  })

  test('nothing changes while the version history is open', async () => {
    const { id, store, add } = open()
    const box = add('RECTANGLE', { x: 50 })
    const noted = await call(id, 'add_comment', { text: 'Mine', x: 0, y: 0 })
    const { comments } = (await call(id, 'list_comments')) as { comments: { id: string }[] }
    expect(noted.error).toBeUndefined()
    const page = structuredClone(store.graph.getPages()[0])
    openVersionHistory(store)
    for (const [name, args] of [
      ['edit_page', { background: '#FF0000' }],
      ['delete_comment', { id: comments[0].id }],
      ['align_nodes', { ids: [box.id], action: 'left' }]
    ] as const) {
      expect((await call(id, name, args)).error).toContain('version history is open')
    }
    expect(store.graph.getPages()[0]).toEqual(page)
    expect((await call(id, 'list_comments')).comments).toHaveLength(1)
    closeVersionHistory(store)
    expect((await call(id, 'edit_page', { background: '#FF0000' })).error).toBeUndefined()
  })

  test('it waits while the person types in a text layer', async () => {
    const { id, store, add } = open()
    const text = add('TEXT', { text: 'Hello', x: 40 })
    store.state.editingTextId = text.id
    const pending = call(id, 'align_nodes', { ids: [text.id], action: 'left' })
    await Bun.sleep(120)
    expect(store.graph.getNode(text.id)?.x).toBe(40)
    store.state.editingTextId = null
    expect((await pending).error).toBeUndefined()
    expect(store.graph.getNode(text.id)?.x).toBe(0)
  })

  test('it waits while the person drags, and gives up rather than cut in', async () => {
    const { id, store, add } = open()
    const box = add('RECTANGLE', { name: 'Before' })
    store.undo.beginBatch('Drag')
    const pending = call(id, 'wrap_nodes', { ids: [box.id], container: 'frame' })
    await Bun.sleep(120)
    expect(store.graph.getNode(box.id)?.parentId).toBe(store.state.currentPageId)
    store.undo.commitBatch()
    const { results } = (await pending) as { results: { id: string }[] }
    expect(store.graph.getNode(box.id)?.parentId).toBe(results[0].id)
  })
})

describe('tools the app carries out itself', () => {
  test('every one answers rather than fails as unknown', async () => {
    const { id } = open()
    for (const { name } of APP_TOOLS) {
      const answer = await call(id, name, { action: 'no such action' })
      expect(`${name}: ${JSON.stringify(answer)}`).not.toContain('Unknown tool')
    }
    expect(new Set(OPEN_EDITOR_TOOLS.map(({ name }) => name)).size).toBe(OPEN_EDITOR_TOOLS.length)
  })

  test('present plays a prototype, moves through it, and stops', async () => {
    const { id, add } = open()
    const [first, second] = ['Home', 'Detail'].map((name, index) =>
      add('FRAME', { name, x: index * 500, width: 390, height: 844 })
    )
    const started = await call(id, 'present', { action: 'start', id: first.id })
    expect(started).toMatchObject({ playing: true, prototype: { screen: { name: 'Home' } } })
    expect(await call(id, 'present', { action: 'go_to', id: second.id })).toMatchObject({
      prototype: { screen: { id: second.id } }
    })
    expect(
      await call(id, 'present', { action: 'status', hide_device: true, sizing: 'FIT' })
    ).toMatchObject({ playing: true, prototype: { device_hidden: true } })
    expect(await call(id, 'present', { action: 'stop' })).toEqual({ playing: false })
    expect((await call(id, 'present', { action: 'next' })).error).toContain('Nothing is playing')
  })

  test('a play a tool started or moved opens no address by itself', async () => {
    const { id, store, add } = open()
    const screen = add('FRAME', {
      name: 'Home',
      width: 390,
      height: 844,
      interactions: [
        {
          id: 'link',
          trigger: { type: 'AFTER_TIMEOUT', delay: 0 },
          actions: [{ type: 'URL', url: 'https://example.com/' }]
        }
      ]
    })
    const opened: boolean[] = []
    store.onEditorEvent('prototype:link-followed', (_url, asked) => {
      opened.push(mayFollowLink(store, asked))
    })
    const played = async (play: () => unknown) => {
      opened.length = 0
      await play()
      await Bun.sleep(20)
      return [...new Set(opened)]
    }
    expect(await played(() => store.presentPrototype(screen.id))).toEqual([true])
    // The tool takes over a play of the person's, until they start it again themselves.
    expect(await played(() => call(id, 'present', { action: 'restart' }))).toEqual([false])
    notePlayedBy(store, 'person')
    expect(await played(() => store.restartPrototype())).toEqual([true])
    expect(await played(() => call(id, 'present', { action: 'start', id: screen.id }))).toEqual([
      false
    ])
    expect(mayFollowLink(store, true)).toBe(true)
  })

  test('set_view changes what the canvas shows, not the document', async () => {
    const { id, store } = open()
    expect(await call(id, 'set_view')).toMatchObject({ outlines: false, panels: true })
    expect(
      await call(id, 'set_view', { outlines: true, pixel_preview: '2x', layout_guides: false })
    ).toMatchObject({ outlines: true, pixel_preview: '2x', layout_guides: false })
    expect(store.state.outlineView).toBe(true)
    expect(store.undo.canUndo).toBe(false)
  })

  test('version_history saves, renames, and restores a version of this document only', async () => {
    const { id, store, add } = open()
    const box = add('RECTANGLE', { name: 'First' })
    const saved = await call(id, 'version_history', { action: 'save', name: 'Draft' })
    const version = saved.version as string
    store.renameNode(box.id, 'Second')
    await call(id, 'version_history', { action: 'rename', version, description: 'The start' })
    const { versions } = (await call(id, 'version_history', { action: 'list' })) as {
      versions: Record<string, unknown>[]
    }
    expect(versions).toMatchObject([{ version, name: 'Draft', description: 'The start' }])
    expect((await call(open().id, 'version_history', { action: 'restore', version })).error).toBe(
      `No version ${version} of this document; list gives the IDs`
    )
    expect(await call(id, 'version_history', { action: 'restore', version })).toMatchObject({
      restored: version
    })
    populateAllFigPages(store.graph)
    expect(store.graph.getChildren(store.state.currentPageId).map(({ name }) => name)).toEqual([
      'First'
    ])
  })

  test('version_history keeps nothing of a board whose host allows no copies', async () => {
    const { id, store } = open()
    const saved = await call(id, 'version_history', { action: 'save', name: 'Before' })
    const version = saved.version as string
    const guest = { part: 'guest', role: 'edit', guests: 0, keptByHost: true } as const
    setBoardStanding(store, { ...guest, mayKeepCopy: false })
    const count = getTabsSnapshot().length
    for (const args of [
      { action: 'save', name: 'Kept' },
      { action: 'open_copy', version }
    ]) {
      expect((await call(id, 'version_history', args)).error).toContain('lets nobody keep')
    }
    expect((await call(id, 'version_history', { action: 'list' })).versions).toHaveLength(1)
    expect(getTabsSnapshot()).toHaveLength(count)

    // Where the host allows one, the copy is still of someone else's making.
    setBoardStanding(store, { ...guest, mayKeepCopy: true })
    const copied = await call(id, 'version_history', { action: 'open_copy', version })
    expect(copied.error).toBeUndefined()
    const copy = expectDefined(getTabsSnapshot().at(-1), 'copy').store
    expect(copy === store).toBe(false)
    expect(cameFromOthers(copy)).toBe(true)
    setBoardStanding(store, null)
  })

  test('undo takes back a library update an agent made', async () => {
    const { id, store, add } = open()
    const box = add('RECTANGLE', { name: 'Old' })
    vi.spyOn(useLibraryService(), 'applyAllUpdates').mockImplementation(async (editor, label) => {
      editor.recordEdit({ label: label ?? 'Update all library assets' }, () =>
        editor.graph.updateNode(box.id, { name: 'New' })
      )
    })
    expect((await call(id, 'manage_libraries', { action: 'update' })).error).toBeUndefined()
    expect(store.undo.undoLabel).toBe('Agent: manage_libraries')
    await settle(request('undo', { document_id: id }))
    expect(store.graph.getNode(box.id)?.name).toBe('Old')
  })

  test('board reads and shows, and never shares, joins, or gives a link', async () => {
    const { id } = open()
    expect(await call(id, 'board', { action: 'status' })).toEqual({ board: 'none' })
    expect((await call(id, 'board', { action: 'show_share_panel' })).shown).toBeString()
    expect(sharePanelOpen.value).toBe(true)
    expect(await call(id, 'board', { action: 'status' })).toEqual({ board: 'none' })
    expect((await call(id, 'board', { action: 'stop_sharing' })).error).toBeString()
    expect((await call(id, 'board', { action: 'start_sharing' })).error).toBeString()
  })

  test('export_file writes a page as text formats', async () => {
    const { id, add } = open()
    const frame = add('FRAME', { name: 'Card' })
    const file = await call(id, 'export_file', { format: 'drawio', ids: [frame.id] })
    expect(file).toMatchObject({ file_name: expect.stringContaining('.drawio') })
    expect(file.text).toContain('mxfile')
    expect((await call(id, 'export_file', { format: 'md', ids: ['9:9'] })).error).toContain('9:9')
  })
})

describe('an editor without a window', () => {
  test('says so for what the person has to see, and does all else', () => {
    expect(windowNeeded('present', 'start', true)).toContain('show_window')
    expect(windowNeeded('board', 'show_share_panel', true)).toContain('show_window')
    expect(windowNeeded('manage_libraries', 'show_publish', true)).toContain('show_window')
    expect(windowNeeded('present', 'start', false)).toBeNull()
    expect(windowNeeded('board', 'status', true)).toBeNull()
    expect(windowNeeded('export_file', undefined, true)).toBeNull()
  })
})

describe('documents of another kind', () => {
  test('a tool for decks is refused in a design', async () => {
    const { id } = open()
    await expect(
      settle(request('tool', { document_id: id, name: SLIDE_TOOL, args: {} }))
    ).rejects.toThrow(/this one is a design document/)
  })
})
