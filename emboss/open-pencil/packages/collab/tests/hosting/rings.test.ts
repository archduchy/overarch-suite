import { describe, expect, test } from 'bun:test'
import { performance } from 'node:perf_hooks'

import {
  addLayer,
  documentOf,
  editorOf,
  move,
  setField,
  type LayerSpec
} from '#collab-tests/hosting/layers'
import type * as Y from 'yjs'

const RING = 'It has instances show each other'
const showing = (componentId: string): LayerSpec => ['INSTANCE', 'page', { componentId }]
const show = (id: string, componentId: string) => (doc: Y.Doc) =>
  setField(doc, id, 'componentId', componentId)
const document = () =>
  documentOf({ card: ['COMPONENT', 'page'], a: showing('card'), b: showing('card') })

describe('instances that show each other in a ring', () => {
  test('are not made by one guest, at once or bit by bit', () => {
    const sam = editorOf(document())
    expect(sam.send(show('a', 'b'))).toBeNull()
    expect(sam.send(show('b', 'a'))).toBe(RING)
    const both = editorOf(document()).send((doc) => {
      addLayer(doc, 'c', showing('d'))
      addLayer(doc, 'd', showing('c'))
    })
    expect(both).toBe(RING)
  })

  test('are taken from two people who could not know, and may be undone and redone', () => {
    const ydoc = document()
    const [sam, kim] = [editorOf(ydoc), editorOf(ydoc)]
    const late = kim.edit(show('b', 'a'))
    expect(sam.send(show('a', 'b'))).toBeNull()
    expect(kim.arrive(late)).toBeNull()
    const lea = editorOf(ydoc)
    expect(lea.send(show('b', 'card'))).toBeNull()
    expect(lea.send(show('b', 'a'))).toBeNull()
    expect(lea.send((doc) => setField(doc, 'a', 'name', 'Renamed'))).toBeNull()
  })
})

/** How long judging takes, at best of a few tries. */
function timeOf(count: number, change: (doc: Y.Doc, count: number) => void): number {
  const tries = Array.from({ length: 3 }, () => {
    const sam = editorOf(documentOf({ card: ['COMPONENT', 'page'] }))
    const update = sam.edit((doc) => change(doc, count))
    const startedAt = performance.now()
    expect(sam.judge(update).kind).toBe('taken')
    return performance.now() - startedAt
  })
  return tries.reduce((best, time) => (time < best ? time : best))
}
const shown = (index: number) => (index === 0 ? 'card' : `layer ${index - 1}`)

describe('the time to judge', () => {
  test.each<[string, (doc: Y.Doc, count: number) => void]>([
    [
      'instances that each show the one before',
      (doc, count) => {
        for (let index = 0; index < count; index++)
          addLayer(doc, `layer ${index}`, showing(shown(index)))
      }
    ],
    [
      'the same in an order that starts at the far end',
      (doc, count) => {
        for (let index = count - 1; index >= 0; index--)
          addLayer(doc, `layer ${index}`, showing(shown(index)))
      }
    ],
    [
      'layers that are each in the one before',
      (doc, count) => {
        for (let index = 0; index < count; index++) {
          addLayer(doc, `layer ${index}`, ['FRAME', 'page'])
          if (index > 0) move(doc, `layer ${index}`, `layer ${index - 1}`, 2)
        }
      }
    ]
  ])(
    '%s grows with their number and not its square',
    (_, change) => {
      timeOf(500, change)
      const [few, many] = [timeOf(1000, change), timeOf(8000, change)]
      // Eight times as many: their square would take 64 times as long.
      expect(many).toBeLessThan(Math.max(few, 20) * 30)
    },
    20_000
  )
})
