import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'

import type { BoardHostEvent, BoardPerson, SizeLimits } from '@open-pencil/collab/hosting'
import { createCommentThread, readComments, writeComments } from '@open-pencil/scene-graph/comments'
import { expectDefined } from '@open-pencil/test-support/assert'
import { messageStores } from '@open-pencil/vue/i18n'

import { openGuestBoard } from '@/app/collab/hosting/guest'
import { hostedBoard, makeRoom, type HostedBoard } from '@/app/collab/hosting/host'
import { removePerson } from '@/app/collab/hosting/host/actions'
import { createBoardNews } from '@/app/collab/hosting/host/news'
import { removeTheirLayers } from '@/app/collab/hosting/host/removal'
import type { EditorStore } from '@/app/editor/active-store'
import { toast, toastDuration } from '@/app/shell/ui'
import { getActiveStore } from '@/app/tabs'

import { handleRequest, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'
import { until } from '#tests/helpers/collab/until'
import { clearToasts } from '#tests/helpers/toasts'

useAutomationHandlerGlobals()

const KB = 1024
/** A board a few layers fill, with what counts as small as large as it is. */
const SMALL: Partial<SizeLimits> = {
  board: 12_000 * KB,
  sent: 4000 * KB,
  guests: 6000 * KB,
  guest: 3000 * KB,
  guestReserve: 240 * KB,
  reserve: 600 * KB
}

const { hostCard, letIn, close } = createHostedBoards()

afterEach(async () => {
  setSystemTime()
  await close()
  clearToasts()
})

/** A layer that takes about this much of the host's memory. */
function draw(store: EditorStore, name: string, kilobytes = 1, parentId?: string) {
  const parent = parentId ?? store.graph.getPages()[0].id
  // A name is counted twice, for the document and for the layer made of it.
  const text = name + '.'.repeat((kilobytes * KB) / 2)
  return store.graph.createNode('RECTANGLE', parent, { name: text })
}
const has = (store: EditorStore, name: string) =>
  [...store.graph.getAllNodes()].some((node) => node.name.startsWith(name))
/** The newest message that offers to do something. */
const offer = () => toast.toasts.value.findLast(({ action }) => action)
async function takeOffer() {
  await until(() => offer() !== undefined)
  const { id, action } = expectDefined(offer(), 'offer')
  expectDefined(action, 'action').run(id)
}

/** The app's own guest on a hosted board, in a tab of its own. */
async function join(board: HostedBoard, name: string) {
  const { guest, invite } = await letIn(board, name)
  const joined = expectDefined(
    openGuestBoard(guest, invite, () => undefined),
    'board'
  )
  await until(() => has(joined.store, 'Card') && guest.room() !== null)
  return { guest, store: joined.store }
}
async function withGuest(limits: Partial<SizeLimits> = SMALL) {
  const hosted = await hostCard('edit', limits)
  const ana = await join(hosted.board, 'Ana')
  return { ...hosted, ana }
}
const size = (board: HostedBoard) => board.host.state().size
const person = (board: HostedBoard, name = 'Ana') =>
  expectDefined(
    board.host.state().people.find((one) => one.name === name),
    name
  )

describe('making room on a board', () => {
  test('is offered once a guest has used most of theirs, and frees it', async () => {
    const { store, board, ana } = await withGuest()
    draw(ana.store, 'Large', 2500)
    await until(() => has(store, 'Large'))
    await until(() => person(board).share > 0.8)
    await takeOffer()
    await until(() => toast.toasts.value.every(({ action }) => !action))
    await until(() => person(board).share === 0)
    expect(hostedBoard(store)).toBe(board)

    // The guest comes back by itself and goes on.
    await until(() => (ana.guest.room()?.share ?? 1) === 0)
    draw(ana.store, 'Another', 2000)
    await until(() => has(store, 'Another'))
    expect(has(ana.store, 'Large')).toBe(true)
  })

  test('frees what deleted layers left behind', async () => {
    const { store, board, ana } = await withGuest({ ...SMALL, board: 1500 * KB })
    while (size(board).level === 'ok') {
      const drawn = Array.from({ length: 300 }, () => draw(store, 'Gone', 0).id)
      await Bun.sleep(5)
      for (const id of drawn) store.graph.deleteNode(id)
      await Bun.sleep(5)
    }
    await makeRoom(store)
    await until(() => size(board).fullness > 0)
    expect(size(board).fullness).toBeLessThan(0.3)
    expect(person(board).presence).toBe('here')
    draw(store, 'Afterwards')
    await until(() => has(ana.store, 'Afterwards'))
  })

  test("keeps the host's work, undo steps, unsaved state, comments, and an edit under way", async () => {
    const { store, card, board, ana } = await withGuest()
    const thread = createCommentThread(store.graph, {
      pageId: store.state.currentPageId,
      at: { x: 0, y: 0 },
      author: { name: 'Dana' },
      text: 'Look here',
      now: '2026-01-01T00:00:00.000Z'
    })
    writeComments(store.graph, [thread])
    store.updateNodeWithUndo(card.id, { x: 10 }, 'Move')
    expect(store.hasUnsavedChanges()).toBe(true)
    store.undo.beginBatch('Drag')
    store.updateNodeWithUndo(card.id, { y: 20 }, 'Move')
    const made = makeRoom(store)
    store.updateNodeWithUndo(card.id, { y: 30 }, 'Move')
    await made
    store.updateNodeWithUndo(card.id, { y: 40 }, 'Move')
    store.undo.commitBatch()

    const held = () => expectDefined(store.graph.getNode(card.id), 'card')
    expect([held().x, held().y]).toEqual([10, 40])
    expect(store.hasUnsavedChanges()).toBe(true)
    await until(() => ana.store.graph.getNode(card.id)?.y === 40)
    expect(readComments(ana.store.graph).map(({ id }) => id)).toEqual([thread.id])

    store.undoAction()
    expect([held().x, held().y]).toEqual([10, 0])
    store.undoAction()
    expect(held().x).toBe(0)
    await until(() => ana.store.graph.getNode(card.id)?.x === 0)
    store.redoAction()
    await until(() => ana.store.graph.getNode(card.id)?.x === 10)
    expect(size(board).level).toBe('ok')
  })

  test("a guest's edit of that moment is on the board or in the version it may keep", async () => {
    const { store, ana } = await withGuest()
    clearToasts()
    draw(ana.store, 'Just now')
    await makeRoom(store)
    await until(() => offer() !== undefined)
    if (has(store, 'Just now')) return
    await until(() => !has(ana.store, 'Just now'))
    const before = getActiveStore()
    await takeOffer()
    await until(() => getActiveStore() !== before)
    const kept = getActiveStore()
    await kept.preparePage(kept.state.currentPageId)
    expect(has(kept, 'Just now')).toBe(true)
  })

  test('says so when the board stays nearly full, and does not offer it again', async () => {
    const { store, board } = await hostCard('edit', SMALL)
    draw(store, 'Large', 11_000)
    await until(() => offer() !== undefined)
    clearToasts()
    await makeRoom(store)
    await until(() => toast.toasts.value.length > 0)
    expect(size(board).level).not.toBe('ok')
    await Bun.sleep(700)
    expect(toast.toasts.value).toHaveLength(1)
    expect(offer()).toBeUndefined()
  })

  test('never holds back the host', async () => {
    const { store, board, ana } = await withGuest()
    draw(store, 'Beyond', 14_000)
    await until(() => size(board).level === 'full')
    draw(store, 'Further', 1000)
    await until(() => has(ana.store, 'Further'))
    expect(has(store, 'Further')).toBe(true)
  })
})

describe('removing what someone added', () => {
  /** A board with work of both, some of the guest's in the host's frame, locked, or a page. */
  async function shared() {
    const hosted = await withGuest()
    const { store, ana } = hosted
    const frame = store.graph.createNode('FRAME', store.graph.getPages()[0].id, { name: 'Frame' })
    await until(() => ana.store.graph.getNode(frame.id) !== undefined)
    draw(ana.store, 'Large', 500)
    draw(ana.store, 'Inside', 1, frame.id)
    ana.store.updateNode(draw(ana.store, 'Locked').id, { locked: true })
    const page = ana.store.graph.addPage('Their page')
    draw(ana.store, 'On it', 1, page.id)
    const theirs = ['Large', 'Inside', 'Locked', 'Their page', 'On it']
    const here = () => theirs.filter((name) => has(store, name))
    await until(() => here().length === theirs.length && person(hosted.board).share > 0.05)
    clearToasts()
    return { ...hosted, theirs, here }
  }

  test('is offered after taking them off the board, and is one step to undo', async () => {
    const { store, board, theirs, here } = await shared()
    const last = store.undo.peekUndo()
    removePerson(board, person(board))
    await takeOffer()
    expect(here()).toEqual([])
    expect([has(store, 'Card'), has(store, 'Frame')]).toEqual([true, true])
    expect(offer()).toBeUndefined()
    store.undoAction()
    expect(here()).toEqual(theirs)
    const locked = [...store.graph.getAllNodes()].find(({ name }) => name.startsWith('Locked'))
    expect(locked?.locked).toBe(true)
    expect(store.undo.peekUndo()).toBe(last)
    store.redoAction()
    expect(here()).toEqual([])
  })

  test('works for someone who left, and does nothing where nothing is left', async () => {
    const { store, board, ana, here } = await shared()
    const { id } = person(board)
    ana.guest.leave()
    await until(() => board.host.state().people.length === 0)
    expect(removeTheirLayers(board, id)).toBe(true)
    expect(here()).toEqual([])
    const last = store.undo.peekUndo()
    expect(removeTheirLayers(board, id)).toBe(false)
    expect(removeTheirLayers(board, 'nobody')).toBe(false)
    expect(store.undo.peekUndo()).toBe(last)
    expect([has(store, 'Card'), has(store, 'Frame')]).toEqual([true, true])
  })

  test('is not offered for someone who added next to nothing', async () => {
    const { store, board, ana } = await withGuest()
    draw(ana.store, 'Tiny')
    await until(() => has(store, 'Tiny'))
    clearToasts()
    removePerson(board, person(board))
    await until(() => toast.toasts.value.length > 0)
    expect(offer()).toBeUndefined()
  })
})

describe("the host's news of a full board", () => {
  const someone = (id: string): BoardPerson => ({
    id,
    name: id,
    role: 'edit',
    presence: 'here',
    clientId: 1,
    share: 1
  })
  /** How many messages, repeats counted too, these events come to. */
  function countNews(news: ReturnType<typeof createBoardNews>, events: readonly BoardHostEvent[]) {
    clearToasts()
    for (const event of events) news.announce(event)
    return toast.toasts.value.reduce((sum, { count }) => sum + count, 0)
  }
  const tooLarge = (id: string): BoardHostEvent => ({
    kind: 'too-large',
    person: someone(id),
    reason: 'you'
  })
  const nearFull = (id: string): BoardHostEvent => ({
    kind: 'near-full',
    person: someone(id),
    isFull: false
  })

  test('names someone whose changes do not fit about once a minute', () => {
    const news = createBoardNews({ makeRoom: () => undefined })
    setSystemTime(new Date('2026-01-01T00:00:00Z'))
    expect(
      countNews(
        news,
        Array.from({ length: 200 }, () => tooLarge('Mallory'))
      )
    ).toBe(1)
    expect(countNews(news, [tooLarge('Mallory'), tooLarge('Ana')])).toBe(1)
    expect(
      countNews(
        news,
        Array.from({ length: 200 }, () => nearFull('Mallory'))
      )
    ).toBe(1)
    setSystemTime(new Date('2026-01-01T00:00:59Z'))
    expect(countNews(news, [tooLarge('Mallory')])).toBe(0)
    setSystemTime(new Date('2026-01-01T00:01:01Z'))
    expect(countNews(news, [tooLarge('Mallory'), tooLarge('Mallory')])).toBe(1)
  })

  test('offers to make room where that helps, and names who cannot open the board', () => {
    let asked = 0
    const news = createBoardNews({ makeRoom: () => asked++ })
    for (const event of [
      nearFull('Ana'),
      { kind: 'near-full', person: null, isFull: false } as const
    ]) {
      expect(countNews(news, [event])).toBe(1)
      const { id, action } = expectDefined(offer(), 'offer')
      action?.run(id)
      expect(offer()).toBeUndefined()
    }
    expect(asked).toBe(2)
    const texts = (['old-version', 'too-large'] as const).map((why) => {
      expect(countNews(news, [{ kind: 'cannot-open', person: someone('Ana'), why }])).toBe(1)
      return toast.toasts.value[0].message
    })
    expect(texts.every((text) => text.includes('Ana'))).toBe(true)
    expect(new Set(texts).size).toBe(2)
  })
})

describe('a guest of a full board', () => {
  test('is told that little more fits, then that nothing does, and has time to read it', async () => {
    const { store, ana } = await withGuest()
    const messages = messageStores['collaboration/hosting'].get()
    // Both sides are tabs of one app here, so their messages come up together.
    const told = async (text: string) => {
      await until(() => toast.toasts.value.some(({ message }) => message.startsWith(text)))
      const news = toast.toasts.value.find(({ message }) => message.startsWith(text))
      return toastDuration(expectDefined(news, text))
    }
    draw(ana.store, 'Large', 2500)
    expect(await told(messages.ownRoomLow)).toBe(toast.OFFER_TOAST_DURATION)
    clearToasts()
    draw(store, 'Beyond', 14_000)
    expect(await told(messages.boardRoomGone + ' ')).toBe(toast.OFFER_TOAST_DURATION)
    expect(await told(messages.boardNowFull)).toBe(toast.OFFER_TOAST_DURATION)
  })

  test('is told what was left out, and still deletes and renames', async () => {
    const { store, card, board, ana } = await withGuest()
    draw(ana.store, 'Fits', 2300)
    await until(() => has(store, 'Fits') && person(board).share > 0.7)
    await until(() => (ana.guest.room()?.left ?? Infinity) < 1000 * KB)
    clearToasts()
    draw(ana.store, 'Too much', 2000)
    await until(() => !has(ana.store, 'Too much'))
    expect(toast.toasts.value).toHaveLength(1)
    ana.store.updateNode(card.id, { name: 'Renamed' })
    await until(() => has(store, 'Renamed'))
    ana.store.graph.deleteNode(card.id)
    await until(() => !has(store, 'Renamed'))
    expect(has(store, 'Too much')).toBe(false)
  })

  test("an agent's call that did not fit is not done", async () => {
    const { store, card, board, ana } = await withGuest()
    draw(ana.store, 'Fits', 2300)
    await until(() => person(board).share > 0.7)
    await until(() => (ana.guest.room()?.left ?? Infinity) < 1000 * KB)
    const long = 'z'.repeat(1000 * KB)
    const calls: [string, Record<string, unknown>][] = [
      ['render', { jsx: `<Frame name="By render"><Text name="${long}">Hi</Text></Frame>` }],
      ['create_shape', { type: 'RECTANGLE', x: 0, y: 0, width: 9, height: 9, name: `S${long}` }]
    ]
    for (const [name, args] of calls) {
      const answer = await handleRequest(ana.store, 'tool', { name, args }).catch(String)
      expect([name, JSON.stringify(answer).includes('no room left')]).toEqual([name, true])
    }
    const answer = await handleRequest(ana.store, 'eval', {
      code: `const r = figma.createRectangle(); r.name = 'E' + '${'z'.repeat(1000)}'.repeat(1024)`
    }).catch(String)
    expect(JSON.stringify(answer)).toContain('no room left')
    for (const name of ['By render', 'Szz', 'Ezz'])
      expect([name, has(ana.store, name), has(store, name)]).toEqual([name, false, false])

    // What the board takes is told as done again, also right after.
    const args = { id: card.id, name: 'Taken' }
    const taken = await handleRequest(ana.store, 'tool', { name: 'update_node', args })
    expect(JSON.stringify(taken)).not.toContain('no room left')
    await until(() => has(store, 'Taken'))
  })
})
