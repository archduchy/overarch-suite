import 'fake-indexeddb/auto'
import { afterEach, expect, test } from 'bun:test'

import { createCommentThread, readComments, writeComments } from '@open-pencil/scene-graph/comments'
import { expectDefined } from '@open-pencil/test-support/assert'

import { openRoomSession, type RoomSession } from '@/app/collab/session'
import { createEditorStore } from '@/app/editor/session'
import { createTab } from '@/app/tabs'

import { createHostedBoards } from '#tests/helpers/collab/hosted-boards'
import { until } from '#tests/helpers/collab/until'

const { hostCard, letIn, close } = createHostedBoards()
let room: RoomSession | null = null

afterEach(async () => {
  room?.dispose()
  room = null
  await close()
})

test('a pin stays where its layer was when a guest deletes it while the host shows another tab', async () => {
  const { store, card, board } = await hostCard()
  store.updateNode(card.id, { x: 300, y: 200 })
  const thread = createCommentThread(store.graph, {
    pageId: store.state.currentPageId,
    at: { x: 310, y: 210 },
    author: { name: 'Dana' },
    text: 'Here',
    now: '2026-01-01T00:00:00.000Z'
  })
  writeComments(store.graph, [{ ...thread, nodeId: card.id, offsetX: 10, offsetY: 10 }])
  createTab()

  const { guest } = await letIn(board, 'Ana')
  const ana = createEditorStore()
  room = openRoomSession({
    roomId: guest.roomId,
    store: ana,
    origin: 'joined',
    joinRoom: guest.joinRoom,
    holdsDocument: true
  })
  await until(() => ana.graph.getNode(card.id) !== undefined)
  ana.updateNode(card.id, { x: 500 })
  await until(() => store.graph.getNode(card.id)?.x === 500)
  ana.graph.deleteNode(card.id)
  await until(() => store.graph.getNode(card.id) === undefined)

  const pin = () => expectDefined(readComments(store.graph)[0], 'thread')
  await until(() => pin().nodeId === null)
  expect(pin()).toMatchObject({ x: 510, y: 210 })
  await until(() => readComments(ana.graph)[0]?.nodeId === null)
})
