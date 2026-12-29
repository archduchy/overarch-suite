import { afterEach, describe, expect, test } from 'bun:test'
import { performance } from 'node:perf_hooks'

import { closeRooms, hostByHand } from '#collab-tests/hosting/by-hand'
import { fields } from '#collab-tests/hosting/edits'
import { documentOf, setField } from '#collab-tests/hosting/layers'
import * as Y from 'yjs'

afterEach(closeRooms)

const TOO_OFTEN = 'It changes one thing too many times over'
/** The highest client passes all others wrote in the same place, the lowest hardly any. */
const HIGHEST = 4_294_967_290
const CLIENTS = [1, HIGHEST]

const textIn = (doc: Y.Doc) => fields(doc, 'nodes', 'spec').get('specSource') as Y.Text
const board = () => {
  const ydoc = documentOf({ box: ['FRAME', 'page'], spec: ['SPEC', 'page'] })
  ydoc.clientID = 10
  fields(ydoc, 'nodes', 'spec').set('specSource', new Y.Text())
  return ydoc
}
/** Moves a layer often, which leaves two items for each time. */
const drag = (doc: Y.Doc, times: number) =>
  doc.transact(() => {
    for (let turn = 0; turn < times; turn++)
      for (const field of ['x', 'y']) setField(doc, 'box', field, turn)
  })
/** Types so that no two letters are kept as one. */
const typeBackwards = (doc: Y.Doc, times: number) =>
  doc.transact(() => {
    for (let turn = 0; turn < times; turn++) textIn(doc).insert(0, 'a')
  })

/** Has a guest with a copy of the board from before `meanwhile` change it. */
function sendLate(
  ydoc: Y.Doc,
  clientId: number,
  meanwhile: (doc: Y.Doc) => void,
  change: (doc: Y.Doc) => void
) {
  const { guest, refused } = hostByHand(ydoc)
  const copy = new Y.Doc()
  copy.clientID = clientId
  const sam = guest('sam', copy)
  sam.connect()
  sam.take()
  meanwhile(ydoc)
  const update = sam.edit(change, false)
  const startedAt = performance.now()
  sam.say('yjs-update', update)
  return { refused, bytes: update.length, took: performance.now() - startedAt }
}

describe("a small edit that would have everyone's app stand still is refused", () => {
  test('as it writes over and over past all that was written', () => {
    const ydoc = board()
    const { refused, bytes } = sendLate(
      ydoc,
      HIGHEST,
      (doc) => drag(doc, 20_000),
      (doc) => {
        const box = fields(doc, 'nodes', 'box')
        doc.on('beforeObserverCalls', ({ deleteSet }) => deleteSet.clients.clear())
        for (let turn = 0; turn < 1000; turn++) {
          box._map.delete('x')
          box.set('x', 1)
        }
      }
    )
    expect(bytes).toBeLessThan(10_000)
    expect(refused).toEqual([TOO_OFTEN])
    expect(fields(ydoc, 'nodes', 'box').get('x')).toBe(19_999)
  })

  test('as it types over and over past all that was typed', () => {
    const ydoc = board()
    const { refused, bytes } = sendLate(
      ydoc,
      HIGHEST,
      (doc) => typeBackwards(doc, 20_000),
      (doc) => {
        const text = textIn(doc)
        for (let turn = 0; turn < 1000; turn++) {
          text._start = null
          text.insert(0, 'b')
        }
      }
    )
    expect(bytes).toBeLessThan(10_000)
    expect(refused).toEqual([TOO_OFTEN])
    expect(textIn(ydoc).length).toBe(20_000)
  })

  test('as it takes a text apart in front of a long history', () => {
    const ydoc = board()
    textIn(ydoc).insert(0, 'a'.repeat(20_000))
    drag(ydoc, 200_000)
    const { refused, bytes } = sendLate(
      ydoc,
      HIGHEST,
      () => undefined,
      (doc) => {
        for (let turn = 0; turn < 10_000; turn++) textIn(doc).delete(turn, 1)
      }
    )
    expect(bytes).toBeLessThan(30_000)
    expect(refused).toEqual([TOO_OFTEN])
  }, 20_000)
})

describe('what people do on a board with a long history is taken at once', () => {
  test.each(CLIENTS)('moving a layer that was dragged for long (client %d)', (clientId) => {
    const ydoc = board()
    const { refused, took } = sendLate(
      ydoc,
      clientId,
      (doc) => drag(doc, 90_000),
      (doc) => setField(doc, 'box', 'x', -1)
    )
    expect(refused).toEqual([])
    expect(took).toBeLessThan(2000)
  })

  test.each(CLIENTS)('typing here and there in a long text (client %d)', (clientId) => {
    const ydoc = board()
    typeBackwards(ydoc, 30_000)
    const { refused, took } = sendLate(
      ydoc,
      clientId,
      (doc) => typeBackwards(doc, 30_000),
      (doc) => {
        for (let turn = 0; turn < 500; turn++) textIn(doc).insert(turn * 50, 'so ')
      }
    )
    expect(refused).toEqual([])
    expect(took).toBeLessThan(2000)
    expect(textIn(ydoc).length).toBe(61_500)
  })

  test('deleting every other layer of a large board', () => {
    const ydoc = board()
    const layers = ydoc.getMap('nodes')
    ydoc.transact(() => {
      for (let index = 0; index < 10_000; index++) {
        const layer = new Y.Map<unknown>()
        layers.set(`layer ${index}`, layer)
        layer.set('type', 'FRAME')
        for (let field = 0; field < 20; field++) layer.set(`field ${field}`, field)
      }
    })
    const { refused, took } = sendLate(
      ydoc,
      HIGHEST,
      () => undefined,
      (doc) => {
        for (let index = 0; index < 10_000; index += 2) doc.getMap('nodes').delete(`layer ${index}`)
      }
    )
    expect(refused).toEqual([])
    expect(took).toBeLessThan(3000)
    expect(layers.has('layer 0')).toBe(false)
  }, 20_000)
})
