import { afterEach, describe, expect, test, vi } from 'bun:test'

import type { BoardMembership, GuestEnd } from '@open-pencil/collab/hosting'
import { EDITOR_TOOLS } from '@open-pencil/core/tools'
import type { SceneNode } from '@open-pencil/scene-graph'
import { createCommentThread, readComments, writeComments } from '@open-pencil/scene-graph/comments'
import { expectDefined } from '@open-pencil/test-support/assert'
import { mayDrawShader } from '@open-pencil/vue/canvas/surface'

import {
  anyBoardOpen,
  cameFromOthers,
  closesWithoutSaving,
  isGuestBoard,
  isViewOnlyBoard,
  mayFollowLink,
  mayKeepCopies
} from '@/app/collab/hosting/boards'
import {
  boardCopyNote,
  dismissBoardCopyNote,
  joinedBoard,
  leaveBoard,
  openGuestBoard
} from '@/app/collab/hosting/guest'
import { roomForStore } from '@/app/collab/rooms'
import { openRoomSession, type RoomSession } from '@/app/collab/session'
import { useComments } from '@/app/comments/use'
import { setActiveEditorStore, useEditorStore } from '@/app/editor/active-store'
import { createEditorStore } from '@/app/editor/session'
import { toast } from '@/app/shell/ui'
import { closeTab, getActiveStore, getTabForStore, getTabsSnapshot } from '@/app/tabs'
import { removeTab } from '@/app/tabs/state'

import { handleRequest, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { ANA, scriptedGuest } from '#tests/helpers/collab/scripted-guest'
import { until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

useAutomationHandlerGlobals()

const invite = {
  room: new Uint8Array(16),
  secret: new Uint8Array(32),
  hostKeyHash: new Uint8Array(32)
}

let hostRoom: RoomSession | null = null

afterEach(async () => {
  hostRoom?.dispose()
  hostRoom = null
  clearToasts()
  for (const tab of getTabsSnapshot()) await closeTab(tab.id, 'discard')
  toast.toasts.value = []
})

/** Opens Dana's board, which holds one card, as a guest let in with `me`. */
async function openBoard(me: Partial<BoardMembership> = {}) {
  const guest = scriptedGuest({ phase: 'on-board', me: { ...ANA, ...me }, connection: 'live' })
  const host = createEditorStore()
  host.state.documentName = 'Checkout'
  const card = host.graph.createNode('RECTANGLE', host.state.currentPageId, { name: 'Card' })
  hostRoom?.dispose()
  hostRoom = openRoomSession({
    roomId: guest.roomId,
    store: host,
    origin: 'shared',
    joinRoom: guest.rooms.join,
    followFileName: true
  })
  hostRoom.shareDocument()
  const ends: { reason: GuestEnd; hostName: string }[] = []
  const board = expectDefined(
    openGuestBoard(guest, invite, (reason, hostName) => ends.push({ reason, hostName })),
    'board'
  )
  const { store } = board
  await until(() => store.graph.getNode(card.id) !== undefined)
  const say = (next: Partial<BoardMembership>, connection: 'live' | 'host-offline' = 'live') =>
    guest.say({ phase: 'on-board', me: { ...ANA, ...me, ...next }, connection })
  const over = (reason: GuestEnd) => guest.say({ phase: 'over', reason, me: { ...ANA, ...me } })
  return { guest, host, card, store, ends, say, over }
}

describe("someone else's board", () => {
  test('opens as a document that saves nothing here and closes without asking', async () => {
    const { store, guest } = await openBoard()
    expect(store.state.documentName).toBe('Checkout')
    expect(closesWithoutSaving(store)).toBe(true)
    const tab = expectDefined(getTabForStore(store), 'tab')
    expect(await closeTab(tab.id)).not.toBe(false)
    expect(guest.left()).toBe(true)
  })

  test('is read only while its host allows viewing only, for agents too', async () => {
    const { store, host, card, say } = await openBoard({ role: 'view' })
    expect(isViewOnlyBoard(store)).toBe(true)
    expect(store.state.hostRestrictions.readOnly).toBe(true)
    const rename = {
      command: 'tool',
      args: { name: 'update_node', args: { id: card.id, name: 'By an agent' } }
    }
    const refused = await handleRequest(store, rename.command, rename.args)
    expect(JSON.stringify(refused)).toContain('view only')
    expect(store.graph.getNode(card.id)?.name).toBe('Card')

    say({ role: 'edit' })
    expect(store.state.hostRestrictions.readOnly).toBe(false)
    await handleRequest(store, rename.command, rename.args)
    await until(() => host.graph.getNode(card.id)?.name === 'By an agent')
  })

  test('is known to app-level UI too, which is handed a stand-in for the active tab', async () => {
    const { store } = await openBoard({ role: 'view' })
    setActiveEditorStore(store)
    const standIn = useEditorStore()
    expect(standIn === store).toBe(false)
    expect([isViewOnlyBoard(standIn), isGuestBoard(standIn)]).toEqual([true, true])
    setActiveEditorStore(createEditorStore())
    expect([isViewOnlyBoard(standIn), isGuestBoard(standIn)]).toEqual([false, false])
  })

  test('says when the host changes what the person may do, and why editing does nothing', async () => {
    const { store, say } = await openBoard()
    /** How many messages came since the last look. */
    const said = () => {
      const count = toast.toasts.value.length
      clearToasts()
      return count
    }
    store.reportRefusedEdit()
    expect(said()).toBe(0)

    say({ role: 'view' })
    expect(said()).toBe(1)
    store.reportRefusedEdit()
    expect(said()).toBe(1)
    store.reportRefusedEdit()
    expect(said()).toBe(0)

    say({ role: 'edit' })
    expect(said()).toBe(1)
    store.reportRefusedEdit()
    expect(said()).toBe(0)
    // Each time editing is taken away it is explained once more.
    say({ role: 'view' })
    store.reportRefusedEdit()
    expect(said()).toBe(2)
  })

  test("goes by the host's file name, also after it is saved under another", async () => {
    const { store, host } = await openBoard()
    host.state.documentName = 'Checkout v2'
    await until(() => store.state.documentName === 'Checkout v2')
  })

  test('joined again, takes the place of the copy left behind unless that was worked on', async () => {
    const first = await openBoard()
    first.over('ended')
    const second = await openBoard()
    await until(() => getTabForStore(first.store) === undefined)
    second.over('ended')
    second.store.updateNodeWithUndo(second.card.id, { name: 'Worked on' })
    const third = await openBoard()
    await until(() => third.store.graph.getNode(third.card.id) !== undefined)
    expect(getTabForStore(second.store)).toBeDefined()
    expect(second.store.graph.getNode(second.card.id)?.name).toBe('Worked on')
  })

  test('still lets an agent look at a view-only board', async () => {
    const { store, card } = await openBoard({ role: 'view' })
    const answer = await handleRequest(store, 'tool', { name: 'get_node', args: { id: card.id } })
    expect(JSON.stringify(answer)).toContain('Card')
  })

  test.each(['removed', 'ended', 'left'] as const)(
    'leaves an unsaved copy behind when it is over: %s',
    async (reason) => {
      const { store, card, over, ends } = await openBoard({ role: 'view' })
      over(reason)
      expect(joinedBoard(store)).toBeUndefined()
      expect(roomForStore(store)).toBeUndefined()
      expect(boardCopyNote(store)).toBe(reason)
      expect(store.graph.getNode(card.id)?.name).toBe('Card')
      expect(store.state.hostRestrictions.readOnly).toBe(false)
      expect(store.hasUnsavedChanges()).toBe(true)
      expect(ends).toEqual([])
      dismissBoardCopyNote(store)
      expect(boardCopyNote(store)).toBeUndefined()
    }
  )

  test('leaves nothing behind when its host allows no copies', async () => {
    const { store, over, ends } = await openBoard({ mayKeepCopy: false })
    expect(mayKeepCopies(store)).toBe(false)
    over('ended')
    await until(() => getTabForStore(store) === undefined)
    expect(ends).toEqual([{ reason: 'ended', hostName: 'Dana' }])
  })

  test('says so when its tab cannot be closed', async () => {
    const { store, over, ends } = await openBoard({ mayKeepCopy: false })
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stuck = vi.spyOn(store, 'discardRecovery').mockRejectedValue(new Error('File is in use'))
    over('left')
    await until(() => toast.toasts.value.length > 0)
    expect(toast.toasts.value[0]).toMatchObject({ variant: 'error' })
    expect(warned).toHaveBeenCalledTimes(1)
    expect(ends).toEqual([])
    stuck.mockRestore()
    warned.mockRestore()
  })

  test('asks before closing while only this copy has the latest edits', async () => {
    const { store, say } = await openBoard()
    say({}, 'host-offline')
    expect(closesWithoutSaving(store)).toBe(false)
    leaveBoard(store)
    expect(boardCopyNote(store)).toBe('left')
  })

  test("takes the host's document anew when told to", async () => {
    const { guest, store, host, card } = await openBoard()
    host.updateNode(card.id, { name: 'As the host has it' })
    guest.askToReload('edit-refused')
    await until(() => store.graph.getNode(card.id)?.name === 'As the host has it')
    expect(roomForStore(store)).toBeDefined()
  })

  test('no board is open any more once it was left or its tab closed', async () => {
    const first = await openBoard()
    first.over('left')
    expect(anyBoardOpen.value).toBe(false)
    const second = await openBoard()
    expect(anyBoardOpen.value).toBe(true)
    await closeTab(expectDefined(getTabForStore(second.store), 'tab').id, 'discard')
    await until(() => !anyBoardOpen.value)
  })

  test('a tab closed while its document is taken anew leaves the board too', async () => {
    const { guest, store } = await openBoard()
    const tab = expectDefined(getTabForStore(store), 'tab')
    guest.askToReload('edit-refused')
    removeTab(tab)
    await until(() => !anyBoardOpen.value)
    expect(roomForStore(store)).toBeUndefined()
    expect(guest.left()).toBe(true)
  })

  test.each(['edit-refused', 'too-large', 'board-replaced', 'view-only'] as const)(
    'offers to keep what was here before it is taken anew: %s',
    async (reason) => {
      const { guest, store, card } = await openBoard()
      // Nobody else ever gets this edit.
      hostRoom?.dispose()
      store.updateNode(card.id, { name: 'As I had it' })
      guest.askToReload(reason)
      const offer = () => toast.toasts.value.findLast(({ action }) => action)
      await until(() => offer() !== undefined)
      const { id, action } = expectDefined(offer(), 'offer')
      const before = getTabsSnapshot().length
      expectDefined(action, 'action').run(id)
      await until(() => getTabsSnapshot().length > before)
      const mine = getActiveStore()
      expect(mine === store).toBe(false)
      // Its page fills once it is shown.
      await mine.preparePage(mine.state.currentPageId)
      expect([...mine.graph.getAllNodes()].map(({ name }) => name)).toContain('As I had it')
      expect(cameFromOthers(mine)).toBe(true)
      expect(offer()).toBeUndefined()
    }
  )

  test('says once when little more fits, and again only after there was room', async () => {
    const { guest, say } = await openBoard()
    const said = () => {
      const { length } = toast.toasts.value
      clearToasts()
      return length
    }
    const room = (share: number, fullness: number) => {
      guest.sayRoom({ left: 1000, share, fullness })
      return said()
    }
    expect([room(0.1, 0.1), room(0.85, 0.2), room(0.95, 0.3)]).toEqual([0, 1, 0])
    expect([room(0.95, 0.9), room(0.2, 0.95), room(0.9, 0.95)]).toEqual([1, 0, 1])
    // Someone who may only look has nothing to add.
    room(0.1, 0.1)
    say({ role: 'view' })
    said()
    expect(room(0.9, 0.9)).toBe(0)
    say({ role: 'edit' })
    expect(said()).toBe(2)
  })

  test('speaks of a copy only where its host allows one', async () => {
    const textFor = async (mayKeepCopy: boolean) => {
      const { guest } = await openBoard({ mayKeepCopy })
      clearToasts()
      guest.sayRoom({ left: 0, share: 1, fullness: 0.5 })
      return toast.toasts.value.map(({ message }) => message)
    }
    const allowed = await textFor(true)
    const forbidden = await textFor(false)
    expect([allowed.length, forbidden.length]).toEqual([1, 1])
    expect(allowed).not.toEqual(forbidden)
  })

  test('offers no copy where its host allows none', async () => {
    const { guest } = await openBoard({ mayKeepCopy: false })
    guest.askToReload('edit-refused')
    await until(() => toast.toasts.value.length > 0)
    expect(toast.toasts.value.at(-1)?.action).toBeUndefined()
  })

  test('opens and loads no address by itself, also as the copy left behind', async () => {
    const { store, host, over } = await openBoard()
    const remote = { components: [{ type: 'ImageTexture', props: { url: '//x.example/a.png' } }] }
    const plain = { components: [{ type: 'Aurora' }] }
    const may = (document: object) => [
      mayFollowLink(document, false),
      mayDrawShader(document, remote)
    ]
    for (const step of [() => undefined, () => over('ended')]) {
      step()
      expect(may(store)).toEqual([false, false])
      expect([mayFollowLink(store, true), mayDrawShader(store, plain)]).toEqual([true, true])
    }
    expect(may(host)).toEqual([true, true])
  })
})

describe("what a board's host would refuse from a guest", () => {
  test('a value no file can hold stays off the board, and the rest of the edit arrives', async () => {
    const { store, host, card } = await openBoard()
    const { source } = expectDefined(store.graph.getNode(card.id), 'card')
    const rawNodeFields = { maskType: 'SIDEWAYS', userFacingVersion: '3' }
    store.updateNode(card.id, {
      name: 'Ca\0rd',
      source: { ...source, fig: { ...source.fig, rawNodeFields } }
    })
    await until(() => host.graph.getNode(card.id)?.name === 'Ca\uFFFDrd')
    for (const { graph } of [host, store]) {
      const held = expectDefined(graph.getNode(card.id), 'card')
      expect(held.name).toBe('Ca\uFFFDrd')
      expect(held.source.fig.rawNodeFields).toEqual({ userFacingVersion: '3' })
    }
  })

  test('an agent is told, and nothing of its edit stays', async () => {
    const { store, host, card } = await openBoard()
    const answer = await handleRequest(store, 'tool', {
      name: 'set_interactions',
      args: {
        layers: [card.id],
        interactions: [{ actions: [{ do: 'URL', url: 'https://new.example/' }] }]
      }
    }).catch(String)
    expect(JSON.stringify(answer)).toContain('someone else')
    expect(store.graph.getNode(card.id)?.interactions).toEqual([])
    expect(host.graph.getNode(card.id)?.interactions).toEqual([])

    const hidden = await handleRequest(store, 'tool', {
      name: 'set_interactions',
      args: {
        layers: [card.id],
        interactions: [
          {
            actions: [
              {
                do: 'CONDITIONAL',
                blocks: [{ if: 'true', actions: [{ do: 'URL', url: 'https://new.example/' }] }]
              }
            ]
          }
        ]
      }
    }).catch(String)
    expect(JSON.stringify(hidden)).toContain('someone else')
    expect(store.graph.getNode(card.id)?.interactions).toEqual([])

    await handleRequest(store, 'tool', { name: 'update_node', args: { id: card.id, name: 'New' } })
    await until(() => host.graph.getNode(card.id)?.name === 'New')
  })

  test('an agent is told too where a tool of the editor itself made the edit', async () => {
    const { store, host, card } = await openBoard()
    const tool = expectDefined(
      EDITOR_TOOLS.find(({ name }) => name === 'set_thumbnail'),
      'tool'
    )
    const act = async (interactions: SceneNode['interactions']) => {
      const run = vi.spyOn(tool, 'run').mockImplementation(() => {
        store.updateNodeWithUndo(card.id, { name: 'By the agent', interactions })
        return { ok: true }
      })
      try {
        const request = { name: tool.name, args: { node_id: card.id } }
        return JSON.stringify(await handleRequest(store, 'tool', request).catch(String))
      } finally {
        run.mockRestore()
      }
    }
    const link = (url: string): SceneNode['interactions'] => [
      { id: 'x', trigger: { type: 'ON_CLICK' }, actions: [{ type: 'URL', url }] }
    ]
    expect(await act(link('https://new.example/'))).toContain('someone else')
    expect(store.graph.getNode(card.id)).toMatchObject({ name: 'Card', interactions: [] })
    expect(host.graph.getNode(card.id)?.interactions).toEqual([])

    // What the person did just before is not held against the agent.
    store.updateNode(card.id, { interactions: link('https://other.example/') })
    expect(await act([])).not.toContain('someone else')
    await until(() => host.graph.getNode(card.id)?.name === 'By the agent')
  })

  test('a script cannot remove the last page', async () => {
    const { store, host, card } = await openBoard()
    const answer = await handleRequest(store, 'eval', {
      code: 'figma.currentPage.remove()'
    }).catch(String)
    expect(JSON.stringify(answer)).toContain('someone else')
    for (const { graph } of [store, host]) {
      expect(graph.getPages()).toHaveLength(1)
      await until(() => graph.getNode(card.id)?.name === 'Card')
    }
  })

  test('libraries stay as the host has them', async () => {
    const { store, host } = await openBoard()
    store.updateEnabledLibraries((bindings) =>
      bindings.set('kit', { libraryId: 'kit', revisionId: 'r1', enabled: true })
    )
    expect(store.graph.enabledLibraries.size).toBe(0)
    expect(host.graph.enabledLibraries.size).toBe(0)
  })

  test("deletes its own comments, not the host's", async () => {
    const { store, host } = await openBoard()
    const pageId = host.state.currentPageId
    const by = (name: string) =>
      createCommentThread(host.graph, {
        pageId,
        at: { x: 0, y: 0 },
        author: { name },
        text: `By ${name}`,
        now: '2026-01-01T00:00:00.000Z'
      })
    const [own, theirs] = [by('Ana'), by('Dana')]
    writeComments(host.graph, [own, theirs])
    await until(() => readComments(store.graph).length === 2)
    setActiveEditorStore(store)
    const comments = useComments()
    expect(comments.canDelete(own.id)).toBe(true)
    expect(comments.canDelete(theirs.id)).toBe(false)
    comments.confirmDelete(theirs.id)
    comments.confirmDelete(own.id)
    const deleted = () =>
      readComments(host.graph).flatMap(({ id, deleted: gone }) => (gone ? [id] : []))
    await until(() => deleted().length > 0)
    expect(deleted()).toEqual([own.id])
  })
})
