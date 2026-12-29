import { describe, expect, test } from 'bun:test'

import { boundedDecoder, OversizedUpdateError, upTo } from '#collab/room/bounded-update'
import * as Y from 'yjs'

const VALUES = {
  nothing: null,
  missing: undefined,
  yes: true,
  no: false,
  whole: 5,
  large: 2 ** 40,
  half: 0.5,
  third: 1 / 3,
  huge: 5n,
  text: 'Grüße',
  bytes: new Uint8Array([1, 2]),
  deep: [{ list: [[], {}, ''] }]
}

function documentOf(change: (doc: Y.Doc) => void): Uint8Array {
  const doc = new Y.Doc()
  change(doc)
  return Y.encodeStateAsUpdateV2(doc)
}

const read = (update: Uint8Array, most: number) =>
  Y.decodeUpdateV2(update, boundedDecoder(upTo(most)))

/** `depth` lists in one another. */
const nest = (depth: number) => {
  let value: unknown[] = []
  for (let index = 0; index < depth; index++) value = [value]
  return value
}

describe('reading an update that says how much it holds as it goes', () => {
  test('gives what it holds, of every kind', () => {
    const update = documentOf((doc) => {
      const map = doc.getMap('all')
      for (const [key, value] of Object.entries(VALUES)) map.set(key, value)
      map.set('type', new Y.Text('Hello'))
      map.delete('half')
    })
    expect(read(update, 1000)).toEqual(Y.decodeUpdateV2(update))
    const copy = new Y.Doc()
    Y.applyUpdateV2(copy, update, null, boundedDecoder(upTo(1000)))
    expect(Y.encodeStateAsUpdateV2(copy)).toEqual(update)
  })

  test.each([
    [
      'values in one list',
      (doc) =>
        doc.getMap('a').set(
          'a',
          Array.from({ length: 1000 }, () => ({}))
        )
    ],
    [
      'changes',
      (doc) => {
        const list = doc.getArray('a')
        for (let index = 0; index < 1000; index++) list.insert(0, [new Y.Map()])
      }
    ],
    [
      'removals',
      (doc) => {
        const map = doc.getMap('a')
        for (let index = 0; index < 300; index++) {
          map.set(`a${index}`, new Y.Map())
          map.set(`b${index}`, new Y.Map())
          map.delete(`a${index}`)
        }
        doc.gc = false
      }
    ]
  ] satisfies [string, (doc: Y.Doc) => void][])('stops at too many %s', (_what, change) => {
    const update = documentOf(change)
    expect(() => read(update, 500)).toThrow(OversizedUpdateError)
    expect(read(update, 50_000).structs.length).toBeGreaterThan(0)
  })

  test('stops at values nested without end', () => {
    expect(
      read(
        documentOf((doc) => doc.getMap('a').set('a', nest(50))),
        1000
      )
    ).toBeDefined()
    const deep = documentOf((doc) => doc.getMap('a').set('a', nest(2000)))
    expect(() => read(deep, 100_000)).toThrow(OversizedUpdateError)
  })
})
