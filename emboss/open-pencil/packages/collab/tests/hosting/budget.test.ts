import { describe, expect, test } from 'bun:test'
import { performance } from 'node:perf_hooks'

import { fields, guestOf } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, editorOf, setField } from '#collab-tests/hosting/layers'
import * as Y from 'yjs'

const TOO_OFTEN = 'It changes one thing too many times over'
/** The highest client wins over whoever else set a value at the same time. */
const HIGHEST = 4_294_967_290

/** `turns` changes of a layer's name in a row, then as many again each over the last of those. */
function wearOut(doc: Y.Doc, turns: number) {
  addLayer(doc, 'mine', ['FRAME', 'page'])
  const mine = fields(doc, 'nodes', 'mine')
  for (let turn = 0; turn < turns; turn++) {
    mine.set('type', 'FRAME')
    mine.set('x', turn)
  }
  const last = mine._map.get('type')
  if (!last) throw new Error('It has no type')
  for (let turn = 0; turn < turns; turn++) {
    mine._map.set('type', last)
    mine.set('type', 'FRAME')
    mine.set('x', turn)
  }
}
/** Sets a field as if it had held nothing. */
function setBlindly(doc: Y.Doc, id: string, field: string, value: unknown) {
  const layer = fields(doc, 'nodes', id)
  layer._map.delete(field)
  layer.set(field, value)
}

describe('an edit that takes the gate too long to make out', () => {
  test('is refused, and not taken for one that changes nothing', () => {
    const ydoc = documentOf({
      card: ['COMPONENT', 'page'],
      inst: ['INSTANCE', 'page', { componentId: 'card' }]
    })
    const sam = guestOf(ydoc, HIGHEST)
    sam.doc.on('beforeObserverCalls', (transaction) => transaction.deleteSet.clients.clear())
    const update = sam.edit((doc) => {
      wearOut(doc, 8000)
      setBlindly(doc, 'card', 'type', 'FRAME')
    })
    const startedAt = performance.now()
    expect(sam.judge(update)).toEqual({ kind: 'refused', why: TOO_OFTEN })
    expect(performance.now() - startedAt).toBeLessThan(3000)
  })

  test.each([10, 1000])('is told by what it sets where that can be made out (%d)', (turns) => {
    const ydoc = documentOf({ card: ['COMPONENT', 'page'] })
    const sam = guestOf(ydoc, HIGHEST)
    sam.doc.on('beforeObserverCalls', (transaction) => transaction.deleteSet.clients.clear())
    const update = sam.edit((doc) => {
      wearOut(doc, turns)
      setBlindly(doc, 'card', 'type', 'FRAME')
    })
    expect(sam.judge(update).kind).toBe('refused')
  })
})

test.each([1, HIGHEST])('hours of dragging while apart are taken (client %d)', (clientId) => {
  const layers = Array.from({ length: 20 }, (_, index) => `box ${index}`)
  const ydoc = documentOf(Object.fromEntries(layers.map((id) => [id, ['FRAME', 'page']])))
  const sam = editorOf(ydoc, clientId)
  const drag = (doc: Y.Doc, frames: number) => {
    for (let frame = 0; frame < frames; frame++)
      doc.transact(() => {
        for (const id of layers) for (const field of ['x', 'y']) setField(doc, id, field, frame)
      })
  }
  const since = Y.encodeStateVector(sam.doc)
  drag(sam.doc, 3000)
  drag(ydoc, 3000)
  expect(sam.arrive(Y.encodeStateAsUpdateV2(sam.doc, since))).toBeNull()
})

test('half an hour of dragging one layer while offline packs into a few bytes and is taken', () => {
  const ydoc = documentOf({ box: ['FRAME', 'page'] })
  const sam = guestOf(ydoc)
  const since = Y.encodeStateVector(sam.doc)
  sam.doc.transact(() => {
    for (let frame = 0; frame < 110_000; frame++)
      for (const field of ['x', 'y']) setField(sam.doc, 'box', field, frame)
  })
  const update = Y.encodeStateAsUpdateV2(sam.doc, since)
  expect(update.length).toBeLessThan(1000)
  expect(sam.judge(update).kind).toBe('taken')
}, 20_000)

test.each([1, HIGHEST])(
  'as is a long drag while someone drags the same (client %d)',
  (clientId) => {
    const ydoc = documentOf({ box: ['FRAME', 'page'] })
    const sam = guestOf(ydoc, clientId)
    const drag = (doc: Y.Doc) => {
      doc.transact(() => {
        for (let frame = 0; frame < 60_000; frame++)
          for (const field of ['x', 'y']) setField(doc, 'box', field, frame)
      })
    }
    drag(ydoc)
    expect(sam.judge(sam.edit(drag)).kind).toBe('taken')
  }
)
