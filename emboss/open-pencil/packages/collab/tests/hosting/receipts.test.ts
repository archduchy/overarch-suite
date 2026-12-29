import { afterEach, describe, expect, test } from 'bun:test'

import { settle, until } from '#collab-tests/hosting/boards'
import { closeRooms, hostByHand } from '#collab-tests/hosting/by-hand'
import { addLayer, documentOf } from '#collab-tests/hosting/layers'
import type { ReceiptTiming } from '#collab/hosting/host/receipts'
import { encodeSyncReply } from '#collab/room/protocol'
import { delay } from 'es-toolkit/promise'
import * as Y from 'yjs'

afterEach(closeRooms)

const hosted = (timing: Partial<ReceiptTiming>) =>
  hostByHand(documentOf({ card: ['COMPONENT', 'page'] }), timing)
const NEVER = 60_000
/** Lets time pass in many short turns, so what is due on the way comes before what follows. */
async function turns(count: number) {
  for (let turn = 0; turn < count; turn++) await delay(10)
}
const showing = (id: string, componentId: string) => (doc: Y.Doc) =>
  addLayer(doc, id, ['INSTANCE', 'page', { componentId }])
const NO_COMPONENT = 'It has an instance show something that is no component'

describe('what a guest counts as knowing', () => {
  test('grows with each answer, so what came after it joined is judged too', async () => {
    const { ydoc, refused, guest } = hosted({ askMs: 5, silentMs: NEVER })
    const sam = guest('sam')
    sam.connect()
    sam.take()
    for (const id of ['late', 'later']) addLayer(ydoc, id, ['FRAME', 'page'])
    // Not answered yet: Sam may have made this before the frame came.
    await until(() => sam.questions() > 0, 'the question')
    sam.edit(showing('first', 'late'))
    expect(refused).toEqual([])
    sam.take()
    sam.edit(showing('second', 'later'))
    expect(refused).toEqual([NO_COMPONENT])
  })

  test('grows after a while even if the guest keeps its answers back', async () => {
    const { ydoc, refused, guest } = hosted({ askMs: 5, silentMs: 60 })
    const mallory = guest('mallory')
    mallory.connect()
    mallory.take()
    for (const id of ['late', 'later']) addLayer(ydoc, id, ['FRAME', 'page'])
    mallory.take({ answers: false })
    mallory.edit(showing('first', 'late'))
    expect(refused).toEqual([])
    await turns(20)
    mallory.edit(showing('second', 'later'))
    expect(refused).toEqual([NO_COMPONENT])
  })

  test('is what it had when its connection dropped, until it has caught up', async () => {
    const { ydoc, refused, guest } = hosted({ askMs: 5, silentMs: 40 })
    const sam = guest('sam')
    sam.connect()
    sam.take()
    addLayer(ydoc, 'soon', ['COMPONENT', 'page'])
    sam.take()
    await until(() => sam.questions() > 0, 'the question')
    sam.take()
    sam.drop()
    // Sam shows the component as someone turns it into a frame, and is away for long.
    sam.edit(showing('offline', 'soon'), false)
    ydoc.getMap<Y.Map<unknown>>('nodes').get('soon')?.set('type', 'FRAME')
    await delay(120)
    sam.connect()
    sam.take()
    expect(refused).toEqual([])
    expect(ydoc.getMap('nodes').has('offline')).toBe(true)
    await until(() => sam.questions() > 0, 'the question after it came back')
    sam.take()
    sam.edit(showing('online', 'soon'))
    // It may show what others already do, but not another frame.
    expect(refused).toEqual([])
    addLayer(ydoc, 'other', ['FRAME', 'page'])
    await until(() => sam.questions() > 0, 'the question about the frame')
    sam.take()
    sam.edit(showing('odd', 'other'))
    expect(refused).toEqual([NO_COMPONENT])
  })

  test('is asked for only while there is something new, and once at a time', async () => {
    const { ydoc, guest } = hosted({ askMs: 5, silentMs: NEVER })
    const sam = guest('sam')
    sam.connect()
    sam.take()
    await until(() => sam.questions() > 0, 'the question after it was given the document')
    sam.take()
    await settle()
    expect(sam.questions()).toBe(0)
    for (let turn = 0; turn < 5; turn++) {
      addLayer(ydoc, `new ${turn}`, ['FRAME', 'page'])
      await delay(15)
    }
    expect(sam.questions()).toBe(1)
  })

  test.each([
    ['at first', false],
    ['as it comes back', true]
  ])('grows after a while even if it never asks for the document %s', async (_, wasThere) => {
    const { ydoc, refused, guest } = hosted({ askMs: 5, silentMs: 40 })
    const mallory = guest('mallory')
    if (wasThere) {
      mallory.connect()
      mallory.take()
      await until(() => mallory.questions() > 0, 'the question')
      mallory.take()
      mallory.drop()
    } else Y.applyUpdateV2(mallory.doc, Y.encodeStateAsUpdateV2(ydoc))
    mallory.connect({ asks: false })
    addLayer(ydoc, 'late', ['FRAME', 'page'])
    mallory.take({ answers: false })
    expect(mallory.doc.getMap('nodes').has('late')).toBe(true)
    await turns(15)
    mallory.edit(showing('odd', 'late'))
    expect(refused).toEqual([NO_COMPONENT])
  })

  /** Someone who keeps an edit back, and sends the one after it again and again. */
  function withEarlyEdits(timing: ReceiptTiming) {
    const board = hosted(timing)
    const mallory = board.guest('mallory')
    mallory.connect()
    mallory.take()
    mallory.edit((doc) => addLayer(doc, 'kept back', ['FRAME', 'page']), false)
    const early = mallory.edit((doc) => addLayer(doc, 'early', ['FRAME', 'page']), false)
    for (let turn = 0; turn < 20; turn++) mallory.say('yjs-update', early)
    return { ...board, mallory, early }
  }

  test('is asked for once, however many edits build on one that is missing', () => {
    const { mallory, ydoc, refused } = withEarlyEdits({ askMs: NEVER, silentMs: NEVER })
    expect(mallory.questions()).toBe(1)
    mallory.take()
    expect(ydoc.getMap('nodes').has('early')).toBe(true)
    expect(refused).toEqual([])
  })

  test('holds each thing it was sent to a time of its own, whatever it answers late', async () => {
    const { ydoc, refused, guest, mallory, early } = withEarlyEdits({ askMs: 5, silentMs: 100 })
    const nothing = encodeSyncReply(new Y.Doc(), Y.encodeStateVector(new Y.Doc()))
    addLayer(ydoc, 'late', ['FRAME', 'page'])
    const startedAt = performance.now()
    while (performance.now() - startedAt < 400) {
      await turns(3)
      mallory.take({ answers: false })
      mallory.say('sync-reply', nothing)
      mallory.say('yjs-update', early)
    }
    const other = guest('mallory', mallory.doc)
    other.connect()
    mallory.drop()
    expect(refused).toEqual([])
    other.edit(showing('odd', 'late'), false)
    other.answer()
    expect(refused).toEqual([NO_COMPONENT])
  })

  test('counts the time over all its connections', async () => {
    const { ydoc, refused, guest } = hosted({ askMs: 5, silentMs: 100 })
    const mallory = guest('mallory')
    mallory.connect()
    mallory.take()
    addLayer(ydoc, 'late', ['FRAME', 'page'])
    for (let turn = 0; turn < 12; turn++) {
      mallory.connect()
      mallory.take({ answers: false })
      await turns(2)
      mallory.drop()
      // New changes start nothing over for what came before them.
      addLayer(ydoc, `other ${turn}`, ['FRAME', 'page'])
    }
    mallory.connect()
    mallory.edit(showing('odd', 'late'))
    expect(refused).toEqual([NO_COMPONENT])
  })
})
