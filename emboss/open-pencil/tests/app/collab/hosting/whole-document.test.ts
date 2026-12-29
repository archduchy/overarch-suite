import 'fake-indexeddb/auto'
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { exportFigFile, readFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { createCommentThread, readComments, writeComments } from '@open-pencil/scene-graph/comments'
import { expectDefined } from '@open-pencil/test-support/assert'

import { answerEndHosting } from '@/app/collab/hosting/end-prompt'
import { openGuestBoard } from '@/app/collab/hosting/guest'
import { hostBoard, makeRoom, stopHosting, type HostedBoard } from '@/app/collab/hosting/host'
import { restoreVersion } from '@/app/document/versions/actions'
import { closeVersionHistory, openVersionHistory } from '@/app/document/versions/history'
import { captureDocument, keepDocumentVersion } from '@/app/document/versions/session'
import { resetVersionStoreForTests } from '@/app/document/versions/store'
import type { EditorStore } from '@/app/editor/session'
import { createTab } from '@/app/tabs'

import { useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'
import { until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

useAutomationHandlerGlobals()

const { services, letIn, close } = createHostedBoards()

beforeAll(async () => {
  await initCodec()
})

afterEach(async () => {
  await close()
  resetVersionStoreForTests()
  clearToasts()
})

async function host(store: EditorStore): Promise<HostedBoard> {
  const board = expectDefined(await hostBoard(store, services), 'board')
  board.host.setDefaultRole('edit')
  board.host.setDoor(false)
  return board
}

async function visit(board: HostedBoard) {
  const { guest, invite } = await letIn(board, 'Ana')
  const { store } = expectDefined(
    openGuestBoard(guest, invite, () => undefined),
    'visit'
  )
  return store
}

function comment(store: EditorStore, text: string) {
  const thread = createCommentThread(store.graph, {
    pageId: store.state.currentPageId,
    at: { x: 0, y: 0 },
    author: { name: 'Dana' },
    text,
    now: '2026-01-01T00:00:00.000Z'
  })
  writeComments(store.graph, [...readComments(store.graph), thread])
}

const comments = ({ graph }: EditorStore) =>
  readComments(graph)
    .map((thread) => thread.text)
    .sort()

describe('with the version history open', () => {
  const NOTE = { pluginId: 'test', key: 'note', value: 'kept' }

  /** A document with a comment, a plugin's data, a variable, and its version history open. */
  function documentInHistory() {
    const { store } = createTab()
    const { graph } = store
    graph.createNode('RECTANGLE', store.state.currentPageId, { name: 'Card' })
    comment(store, 'First')
    const root = expectDefined(graph.getNode(graph.rootId), 'root')
    graph.updateNode(root.id, { pluginData: [...root.pluginData, NOTE] })
    graph.createCollection('Colours')
    openVersionHistory(store)
    return store
  }

  function holdsAll(store: EditorStore) {
    const { graph } = store
    expect(comments(store)).toEqual(['First'])
    expect(graph.getNode(graph.rootId)?.pluginData).toContainEqual(NOTE)
    expect([...graph.variableCollections.values()].map(({ name }) => name)).toEqual(['Colours'])
  }

  test('sharing a document and making room keep its comments and data', async () => {
    const store = documentInHistory()
    const board = await host(store)
    holdsAll(store)
    const ana = await visit(board)
    await until(() => comments(ana).length === 1)
    holdsAll(ana)

    const { graph } = ana
    await makeRoom(store)
    await until(() => ana.graph !== graph || comments(ana).length === 1)
    holdsAll(store)
    closeVersionHistory(store)
    await until(() => comments(ana).length === 1)
    holdsAll(store)
    holdsAll(ana)
  })

  test('comments written meanwhile reach the others at once, and theirs do not erase them', async () => {
    const store = documentInHistory()
    const ana = await visit(await host(store))
    await until(() => comments(ana).length === 1)

    comment(store, 'From the host')
    await until(() => comments(ana).length === 2)
    openVersionHistory(ana)
    comment(ana, 'From Ana')
    await until(() => comments(store).length === 3)
    comment(store, 'Last')
    await until(() => comments(ana).length === 4)
    for (const editor of [store, ana]) {
      closeVersionHistory(editor)
      expect(comments(editor)).toEqual(['First', 'From Ana', 'From the host', 'Last'])
    }
  })
})

describe('a page the host has not opened yet', () => {
  /** The document of a file with two pages, of which only the first is read as it opens. */
  async function unread() {
    const graph = new SceneGraph()
    graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Title' })
    const page = graph.addPage('Two')
    graph.createNode('RECTANGLE', page.id, { name: 'Existing' })
    const bytes = await exportFigFile(graph)
    return readFigFile(new File([bytes.slice()], 'Two.fig'), { populate: 'first-page' })
  }

  const second = ({ graph }: Pick<EditorStore, 'graph'>) => {
    const page = expectDefined(
      graph.getPages().find(({ name }) => name === 'Two'),
      'second page'
    )
    return { id: page.id, names: page.childIds.map((id) => graph.getNode(id)?.name) }
  }

  async function savedNames(store: EditorStore) {
    const bytes = await captureDocument(store)
    return second({ graph: await readFigFile(new File([bytes.slice()], 'Saved.fig')) }).names
  }

  test("takes a guest's layers, which its file, more room, and the end of sharing keep", async () => {
    const { store } = createTab(undefined, await unread())
    expect(store.isPagePending(second(store).id)).toBe(true)
    const ana = await visit(await host(store))
    await until(() => ana.graph.getPages().length === 2 && second(ana).names.length === 1)

    ana.graph.createNode('RECTANGLE', second(ana).id, { name: 'By Ana' })
    const both = ['Existing', 'By Ana']
    await until(() => second(store).names.length === 2)
    expect(await savedNames(store)).toEqual(both)
    await makeRoom(store)
    expect(second(store).names).toEqual(both)
    await until(() => ana.graph.getPages().length === 2 && second(ana).names.length === 2)
    const stopping = stopHosting(store)
    answerEndHosting(true)
    await stopping
    expect(await savedNames(store)).toEqual(both)
  })

  test('is loaded in a version restored on a board too', async () => {
    const { store } = createTab(undefined, await unread())
    const ana = await visit(await host(store))
    const version = await keepDocumentVersion(store, await captureDocument(store), 'edited')
    store.renameNode(expectDefined(store.graph.getPages()[0].childIds[0], 'title'), 'Changed')
    const isShown = (name: string) => [...ana.graph.getAllNodes()].some((n) => n.name === name)
    await until(() => isShown('Changed'))
    await restoreVersion(store, version)
    expect(store.isPagePending(second(store).id)).toBe(false)

    await until(() => isShown('Title') && second(ana).names.length === 1)
    ana.graph.createNode('RECTANGLE', second(ana).id, { name: 'By Ana' })
    await until(() => second(store).names.length === 2)
  })
})
