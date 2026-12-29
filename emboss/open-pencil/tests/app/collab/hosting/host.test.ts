import 'fake-indexeddb/auto'
import { afterEach, describe, expect, test, vi } from 'bun:test'

import { toValue } from 'vue'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { createDeferred } from '@open-pencil/std/async'
import { expectDefined } from '@open-pencil/test-support/assert'

import { stopSharing } from '@/app/automation/open-editor/handlers/board'
import { versionHistory } from '@/app/automation/open-editor/handlers/versions'
import {
  anyBoardOpen,
  boardStanding,
  mayFollowLink,
  setBoardStanding
} from '@/app/collab/hosting/boards'
import { answerEndHosting, endHostingPrompt } from '@/app/collab/hosting/end-prompt'
import {
  hostBoard,
  hostedBoard,
  stopHosting,
  whileBoardClosed,
  type HostedBoard
} from '@/app/collab/hosting/host'
import { roomForStore } from '@/app/collab/rooms'
import { openRoomSession, type RoomSession } from '@/app/collab/session'
import { getVersionStore, resetVersionStoreForTests } from '@/app/document/versions/store'
import { createEditorStore } from '@/app/editor/session'
import { closeTab, createTab, getTabForStore } from '@/app/tabs'

import { handleRequest, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'
import { until } from '#tests/helpers/collab/until'

useAutomationHandlerGlobals()

const { service, services, guests, hostCard, letIn, close } = createHostedBoards()
const rooms: RoomSession[] = []

afterEach(async () => {
  resetVersionStoreForTests()
  answerEndHosting(false)
  for (const room of rooms.splice(0)) room.dispose()
  await close()
})

/** Someone else's device on the board, with an editor of its own. */
async function visit(board: HostedBoard, name: string) {
  const { guest } = await letIn(board, name)
  const store = createEditorStore()
  const open = () => {
    const room = openRoomSession({
      roomId: guest.roomId,
      store,
      origin: 'joined',
      joinRoom: guest.joinRoom,
      holdsDocument: true
    })
    rooms.push(room)
    return room
  }
  let room = open()
  guest.onReload(() => {
    room.dispose()
    room = open()
  })
  return { guest, store }
}

describe('hosting a board', () => {
  test('contacts nothing outside until it starts', async () => {
    const { store } = createTab()
    store.graph.createNode('RECTANGLE', store.state.currentPageId, { name: 'Card' })
    let asked = 0
    const counted = () => {
      asked++
      return services()
    }
    expect([asked, service.followed(), service.published.length]).toEqual([0, 0, 0])
    await hostBoard(store, counted)
    expect(asked).toBe(1)
    expect(await hostBoard(store, counted)).toBe(hostedBoard(store) ?? null)
    expect(asked).toBe(1)
  })

  test("Claude's edits on a hosted board reach its guests, and theirs reach the host", async () => {
    const { store, card, board } = await hostCard()
    const ana = await visit(board, 'Ana')
    await until(() => ana.store.graph.getNode(card.id) !== undefined)
    await handleRequest(store, 'tool', {
      name: 'update_node',
      args: { id: card.id, name: 'By Claude' }
    })
    await until(() => ana.store.graph.getNode(card.id)?.name === 'By Claude')
    ana.store.updateNode(card.id, { name: 'By Ana' })
    await until(() => store.graph.getNode(card.id)?.name === 'By Ana')
  })

  test('is marked as hosted while it is, for the copy kept in case of a crash', async () => {
    const { store } = await hostCard()
    expect(store.state.hosted).toBe(true)
    await stopHosting(store)
    expect(store.state.hosted).toBe(false)
  })

  test('gives the host and each guest colours that are easy to tell apart', async () => {
    const { store, board } = await hostCard()
    const visits = [await visit(board, 'Ana'), await visit(board, 'Ben')]
    const colours = visits.map(({ guest }) => {
      const state = guest.state()
      return state.phase === 'on-board' ? state.me.color : undefined
    })
    const own = roomForStore(store)?.identity.color
    const all = [toValue(own), ...colours].map((color) => JSON.stringify(color))
    expect(colours.every((color) => color !== undefined)).toBe(true)
    expect(new Set(all).size).toBe(3)
  })

  test('what a view-only guest changes stays off the board', async () => {
    const { store, card, board } = await hostCard('view')
    const ana = await visit(board, 'Ana')
    await until(() => ana.store.graph.getNode(card.id) !== undefined)
    ana.store.updateNode(card.id, { name: 'By Ana' })
    store.updateNode(card.id, { x: 40 })
    await until(() => ana.store.graph.getNode(card.id)?.x === 40)
    expect(store.graph.getNode(card.id)?.name).toBe('Card')
  })

  test('takes no edit a file cannot hold, and still saves', async () => {
    const { store, card, board } = await hostCard()
    const ana = await visit(board, 'Ana')
    await until(() => ana.store.graph.getNode(card.id) !== undefined)
    const { source } = expectDefined(ana.store.graph.getNode(card.id), 'card')
    const rawNodeFields = { maskType: 'SIDEWAYS' }
    ana.store.updateNode(card.id, {
      x: 40,
      source: { ...source, fig: { ...source.fig, rawNodeFields } }
    })
    // The host gives a guest whose edit it refused the document anew.
    await until(() => ana.store.graph.getNode(card.id)?.x === 0)
    ana.store.updateNode(card.id, { name: 'By Ana' })
    await until(() => store.graph.getNode(card.id)?.name === 'By Ana')
    const held = expectDefined(store.graph.getNode(card.id), 'card')
    expect(held.x).toBe(0)
    expect(held.source.fig.rawNodeFields).toEqual({})

    const saved = await parseFigFile((await exportFigFile(store.graph)).slice().buffer)
    const [page] = saved.getPages()
    expect(saved.getChildren(page.id).map(({ name }) => name)).toEqual(['By Ana'])
  })

  test('stopping asks only while someone is on the board, and closing the tab does too', async () => {
    const { store, board } = await hostCard()
    await visit(board, 'Ana')
    await until(() => boardStanding(store)?.guests === 1)

    const stopping = stopHosting(store)
    expect(endHostingPrompt.value).toEqual({ action: 'stop', guests: 1 })
    answerEndHosting(false)
    expect(await stopping).toBe(false)

    const tab = expectDefined(getTabForStore(store), 'tab')
    const closing = closeTab(tab.id)
    await until(() => endHostingPrompt.value !== null)
    expect(endHostingPrompt.value?.action).toBe('close')
    answerEndHosting(false)
    await closing
    expect(getTabForStore(store)).toBeDefined()

    const agreed = stopHosting(store)
    answerEndHosting(true)
    expect(await agreed).toBe(true)
    expect(roomForStore(store)).toBeUndefined()
    expect(anyBoardOpen.value).toBe(false)
    await until(() => guests[0].state().phase === 'over')
  })

  test('stopping an empty board asks nothing', async () => {
    const { store } = await hostCard()
    expect(await stopHosting(store)).toBe(true)
    expect(hostedBoard(store)).toBeUndefined()
  })

  test('another document put into a hosted tab reaches its guests', async () => {
    const { store, card, board } = await hostCard()
    const ana = await visit(board, 'Ana')
    await until(() => ana.store.graph.getNode(card.id) !== undefined)
    const other = createEditorStore().graph
    const page = expectDefined(other.getPages()[0], 'page')
    const old = other.createNode('ELLIPSE', page.id, { name: 'Earlier' })
    await whileBoardClosed(store, async () => store.replaceGraph(other))
    await until(() => ana.store.graph.getNode(old.id)?.name === 'Earlier')
    expect(hostedBoard(store)).toBe(board)
  })

  test('no board is open any more once each of them ended, however often that is said', async () => {
    const [first, second] = [await hostCard(), await hostCard()]
    await stopHosting(first.store)
    setBoardStanding(first.store, null)
    setBoardStanding(createEditorStore(), null)
    expect(anyBoardOpen.value).toBe(true)
    await closeTab(expectDefined(getTabForStore(second.store), 'tab').id, 'discard')
    await until(() => !anyBoardOpen.value)
    expect(boardStanding(second.store)).toBeUndefined()
  })

  test('a tab closed while another document is put into it ends its board too', async () => {
    const { store } = await hostCard()
    const tab = expectDefined(getTabForStore(store), 'tab')
    await whileBoardClosed(store, () => closeTab(tab.id, 'discard'))
    await until(() => !anyBoardOpen.value)
    expect(hostedBoard(store)).toBeUndefined()
  })
})

describe("an agent's tools and a hosted board", () => {
  test('stopping it asks the person as soon as anyone is on it, and only in a window', async () => {
    const { store, board } = await hostCard()
    await visit(board, 'Ana')
    await until(() => boardStanding(store)?.guests === 1)
    await expect(stopSharing(store, true)).rejects.toThrow(/show_window/)
    expect(endHostingPrompt.value).toBeNull()
    const started = performance.now()
    expect(await stopSharing(store, false)).toMatchObject({ stopped: false, guests: 1 })
    expect(performance.now() - started).toBeLessThan(500)
    expect(endHostingPrompt.value).toMatchObject({ action: 'stop', guests: 1 })
    answerEndHosting(true)
    await until(() => hostedBoard(store) === undefined)

    const alone = await hostCard()
    expect(await stopSharing(alone.store, true)).toEqual({ stopped: true })
  })

  test('nothing on it opens an address by itself, as a guest can have put it there', async () => {
    const { store } = await hostCard()
    expect([mayFollowLink(store, false), mayFollowLink(store, true)]).toEqual([false, true])
    await stopHosting(store)
    expect(mayFollowLink(store, false)).toBe(true)
  })

  test.each(['waits', 'reads the version'])(
    'a restore is called off when sharing starts while it %s',
    async (moment) => {
      const { id, store } = createTab()
      const page = store.state.currentPageId
      const box = store.graph.createNode('RECTANGLE', page, { name: 'Then' })
      const run = (args: Parameters<typeof versionHistory>[1]) => {
        const target = { store, documentId: id, documentName: 'Untitled' }
        return versionHistory({ ...target, pageId: page, pageName: 'Page 1' }, args)
      }
      const saved = (await run({ action: 'save', name: 'Then' })) as { version: string }
      store.renameNode(box.id, 'Now')
      const never = createDeferred<never>().promise
      const share = () => void hostBoard(store, services, () => never)
      if (moment === 'waits') store.undo.beginBatch('Drag')
      else {
        const versions = getVersionStore()
        const read = versions.read.bind(versions)
        vi.spyOn(versions, 'read').mockImplementationOnce(async (version) => {
          share()
          return read(version)
        })
      }
      const restoring = run({ action: 'restore', version: saved.version })
      if (moment === 'waits') {
        await Bun.sleep(80)
        share()
        store.undo.commitBatch()
      }
      await expect(restoring).rejects.toThrow(/live board/)
      expect(store.graph.getNode(box.id)?.name).toBe('Now')
    }
  )
})
