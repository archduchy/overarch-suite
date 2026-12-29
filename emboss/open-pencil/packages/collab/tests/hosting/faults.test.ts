import { afterEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  firstPage,
  settle,
  TEST_FILE,
  until,
  type Boards,
  type Seated,
  type TestHost
} from '#collab-tests/hosting/boards'
import { guestOf } from '#collab-tests/hosting/edits'
import { intruders, renamed } from '#collab-tests/hosting/hostile'
import { addLayer, documentOf, setField } from '#collab-tests/hosting/layers'
import { createHostedRoom, type RoomGuest } from '#collab/hosting/host/room'
import { decodeMessage, type RoomMessage } from '#collab/hosting/wire/messages'
import { hostControlSchema } from '#collab/hosting/wire/schema'
import { COLLAB_ACTIONS } from '#collab/room/protocol'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

let boards: Boards | null = null
const undo: (() => void)[] = []
afterEach(async () => {
  for (const step of undo.splice(0)) step()
  await boards?.close()
  boards = null
})
const open = (): Boards => (boards = createBoards())
const { insider } = intruders(() => {
  if (!boards) throw new Error('No board is open')
  return boards
}, undo)

const contentOf = (ydoc: Y.Doc) =>
  Object.fromEntries(
    ['nodes', 'meta', 'variables', 'collections'].map((name) => [name, ydoc.getMap(name).toJSON()])
  )
/** The layers on a page, as someone sees them. */
const shownTo = ({ editor }: Seated, pageId: string) =>
  editor.graph.getChildren(pageId).map(({ id, name }) => [id, name])

/** Has something on the host's side throw once, at the next edit; returns how often it did. */
type Fault = (ann: TestHost) => () => number
const once = (hook: (fail: () => void) => void) => {
  let thrown = 0
  hook(() => {
    if (thrown > 0) return
    thrown++
    throw new Error('A fault on the host')
  })
  return () => thrown
}
const FAULTS: [name: string, fault: Fault][] = [
  [
    'what follows the document',
    (ann) => once((fail) => ann.room().ydoc.getMap('nodes').observeDeep(fail))
  ],
  [
    "what follows the host's layers",
    (ann) => once((fail) => ann.editor.graph.onNodeEvents({ created: fail }))
  ]
]

describe('a fault on the host while it takes an edit', () => {
  test.each(FAULTS)('in %s leaves everyone with the same document', async (_, fault) => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const kim = await join(ann, 'Kim')
    const everyone = [ann, sam, kim]
    const thrown = fault(ann)

    sam.draw('First')
    await until(() => thrown() === 1, 'the fault')
    await until(() => kim.has('First'), 'the edit it hit')
    sam.draw('Second')
    kim.draw('Third')
    ann.draw('Fourth')
    const page = firstPage(ann.editor.graph)
    const names = ['First', 'Second', 'Third', 'Fourth']
    await until(
      () => everyone.every((one) => names.every((name) => one.has(name))),
      'every edit everywhere'
    )
    await settle()
    // Nothing lies outside the tree on the host, where a save would leave it out.
    expect(shownTo(ann, page)).toEqual(shownTo(sam, page))
    for (const guest of [sam, kim]) {
      expect(contentOf(guest.room().ydoc)).toEqual(contentOf(ann.room().ydoc))
      expect(shownTo(guest, page)).toEqual(shownTo(sam, page))
      expect(shownTo(guest, page)).toHaveLength(names.length)
      expect(guest.reloads).toEqual([])
    }
    expect(ann.events.map((event) => event.kind)).toEqual(['joined', 'joined'])
  })

  test('has no refused edit passed on', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const watching = await insider(ann)
    const mallory = await insider(ann)
    const thrown = once((fail) => ann.room().ydoc.on('updateV2', fail))
    const updates = () =>
      watching.rooms.filter(({ action }) => action === COLLAB_ACTIONS.yjsUpdate).length

    mallory.send(COLLAB_ACTIONS.yjsUpdate, renamed(mallory.doc, 'Renamed'))
    await until(() => thrown() === 1 && updates() === 1, 'the edit the fault hit')
    const before = contentOf(ann.room().ydoc)
    const since = Y.encodeStateVector(mallory.doc)
    mallory.doc.getMap('nodes').delete(ann.editor.graph.rootId)
    mallory.send(COLLAB_ACTIONS.yjsUpdate, Y.encodeStateAsUpdateV2(mallory.doc, since))
    await until(() => mallory.last('reload') !== undefined, 'the refusal')
    await settle()
    expect(mallory.last('reload')?.reason).toBe('edit-refused')
    expect(updates()).toBe(1)
    expect(contentOf(ann.room().ydoc)).toEqual(before)
    expect(contentOf(sam.room().ydoc)).toEqual(before)
  })
})

/** A host's room by itself, over a document that `take` brings each edit into, and two on it. */
function roomOver(ydoc: Y.Doc, take: (update: Uint8Array) => void) {
  const refused: string[] = []
  const room = createHostedRoom({
    carriesAudio: false,
    file: TEST_FILE,
    onBoard: () => undefined,
    onSeats: () => undefined,
    onEditRefused: (_guest, why) => refused.push(why),
    onLimits: () => undefined,
    onSize: () => undefined,
    onNearFull: () => undefined,
    onTooLarge: () => undefined,
    onCannotOpen: () => undefined
  })
  const awareness = new Awareness(ydoc)
  undo.push(() => awareness.destroy())
  const joined = room.joinRoom('room', { ydoc, awareness })
  const [, onUpdate] = joined.makeAction(COLLAB_ACTIONS.yjsUpdate)
  onUpdate(take)

  function seat(id: string) {
    const copy = guestOf(ydoc)
    const { doc } = copy
    const got: RoomMessage[] = []
    const hear = (bytes: Uint8Array) => {
      const message = decodeMessage(hostControlSchema, bytes, 1e6)
      if (message?.kind !== 'room') return
      got.push(message.room)
      if (message.room.action === COLLAB_ACTIONS.yjsUpdate) Y.applyUpdateV2(doc, message.room.data)
    }
    const guest: RoomGuest = {
      id,
      name: id,
      color: undefined,
      role: 'edit',
      takesLargeBoards: true,
      session: {
        link: {
          send: () => undefined,
          waiting: () => 0,
          onDrain: () => undefined,
          onMessage: () => undefined,
          onClose: () => undefined,
          media: null,
          close: () => undefined
        },
        send: hear,
        sendAhead: hear,
        setMaxMessageBytes: () => undefined,
        close: () => undefined,
        finish: async () => undefined
      }
    }
    room.open(guest, { seat: 1, board: room.board(), clientId: doc.clientID })
    const send = (change: (doc: Y.Doc) => void) =>
      room.receive(guest, {
        seat: 1,
        action: COLLAB_ACTIONS.yjsUpdate,
        peer: '',
        data: copy.edit(change)
      })
    return { doc, got, send }
  }
  return { sam: seat('Sam'), kim: seat('Kim'), refused }
}

describe("a host's room whose document throws once it has an edit", () => {
  test('still passes that edit on, and those after it', () => {
    const ydoc = documentOf({ box: ['FRAME', 'page'] })
    let isFaulty = true
    const { sam, kim, refused } = roomOver(ydoc, (update) => {
      Y.applyUpdateV2(ydoc, update)
      if (isFaulty) throw new Error('A fault on the host')
    })
    expect(() => sam.send((doc) => addLayer(doc, 'first', ['FRAME', 'page']))).toThrow('A fault')
    expect(kim.got).toHaveLength(1)
    isFaulty = false
    sam.send((doc) => addLayer(doc, 'second', ['FRAME', 'first']))
    kim.send((doc) => setField(doc, 'first', 'name', 'By Kim'))
    expect([sam.got.length, kim.got.length]).toEqual([1, 2])
    expect(contentOf(sam.doc)).toEqual(contentOf(ydoc))
    expect(contentOf(kim.doc)).toEqual(contentOf(ydoc))
    expect(refused).toEqual([])
  })

  test('passes on nothing of an edit it refuses', () => {
    const ydoc = documentOf({ box: ['FRAME', 'page'] })
    const taken: Uint8Array[] = []
    const { sam, kim, refused } = roomOver(ydoc, (update) => {
      taken.push(update)
      throw new Error('A fault on the host')
    })
    sam.send((doc) => setField(doc, 'box', 'type', 'ODD'))
    expect(refused).toHaveLength(1)
    expect([taken.length, kim.got.length]).toEqual([0, 0])
    // Nor does what comes after it from the copy that was turned away.
    sam.send((doc) => setField(doc, 'box', 'name', 'Late'))
    expect([taken.length, kim.got.length]).toEqual([0, 0])
  })
})
