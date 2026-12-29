import { describe, expect, test } from 'bun:test'

import { inFile, mapOf, fields, nested, part } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, editorOf, setField } from '#collab-tests/hosting/layers'
import { heldLayers } from '#collab/hosting/gate/held'
import type { Snapshot } from '#collab/hosting/gate/knowledge'
import { createPast } from '#collab/hosting/gate/past'
import { createRecent, fingerprint, shortName } from '#collab/hosting/gate/recent'
import { createReceipts } from '#collab/hosting/host/receipts'
import { releaseTexts } from '#collab/hosting/size/texts'
import { boundedDecoder, upTo } from '#collab/room/bounded-update'
import { isEqual } from 'es-toolkit/predicate'
import * as Y from 'yjs'

const MB = 1_000_000

/** What is in memory for good, in megabytes. */
function held(): number {
  Bun.gc(true)
  Bun.gc(true)
  const { heapUsed, external } = process.memoryUsage()
  return (heapUsed + external) / MB
}

const ROUNDS = 30
/** Room for what the engine keeps for itself; what would be kept of every round is far more. */
const LITTLE = 15
/** How many megabytes stay behind of 30 rounds that each write 2 MB over what the last one did. */
function leftBy(round: (index: number, filler: string) => void): number {
  round(0, 'x'.repeat(2 * MB))
  const before = held()
  for (let index = 1; index <= ROUNDS; index++) round(index, `${index}`.padEnd(2 * MB, '-'))
  return held() - before
}

const detached = { guids: [{ sessionID: 5, localID: 5 }] }
const component = { sessionID: 1, localID: 1 }
const naming = (name: string) =>
  inFile({ name, symbolOverrides: [{ overriddenSymbolID: component, guidPath: detached }] })

describe('what a guest writes over again and again', () => {
  test('does not stay in memory: data of a file that names a layer', () => {
    const ydoc = documentOf({ card: ['COMPONENT', 'page'] })
    addLayer(ydoc, 'named', [
      'INSTANCE',
      'page',
      { componentId: 'card', source: { ...inFile({}), id: '5:5' } }
    ])
    addLayer(ydoc, 'holder', ['INSTANCE', 'page', { componentId: 'card', source: naming('') }])
    const sam = editorOf(ydoc)
    const left = leftBy((_index, filler) => {
      expect(sam.send((doc) => setField(doc, 'holder', 'source', naming(filler)))).toBeNull()
    })
    expect(left).toBeLessThan(LITTLE)
  })

  test('does not stay in memory: the properties of a component', () => {
    const ydoc = documentOf({ card: ['COMPONENT', 'page'] })
    const sam = editorOf(ydoc)
    const property = (id: string) => [{ id, name: 'Shown', type: 'BOOLEAN', defaultValue: 'true' }]
    const left = leftBy((_index, filler) => {
      const define = (doc: Y.Doc) =>
        setField(doc, 'card', 'componentPropertyDefinitions', property(filler))
      expect(sam.send(define)).toBeNull()
    })
    expect(left).toBeLessThan(LITTLE)
  })

  test('does not stay in memory: values of a variable that has no type', () => {
    const ydoc = documentOf({})
    const sam = editorOf(ydoc)
    const left = leftBy((index, filler) => {
      const error = sam.send((doc) => {
        if (index === 0)
          part(doc, 'variables').set('v', mapOf({ id: 'v', valuesByMode: mapOf({}) }))
        nested(fields(doc, 'variables', 'v'), 'valuesByMode').set('m', filler)
      })
      expect(error).toBeNull()
    })
    expect(left).toBeLessThan(LITTLE)
  })

  test('does not stay in memory for what was written along with it', () => {
    const ydoc = documentOf({})
    ydoc.on('afterTransaction', releaseTexts)
    const left = leftBy((index, filler) => {
      const guest = new Y.Doc()
      const updates: Uint8Array[] = []
      guest.on('updateV2', (update: Uint8Array) => updates.push(update))
      const id = `a-layer-with-a-long-id-${index}`
      const layer = mapOf({ note: new Uint8Array(40) })
      const [gone, cut] = [new Y.Text(filler), new Y.Text(filler)]
      layer.set('gone', gone)
      layer.set('cut', cut)
      guest.transact(() => part(guest, 'nodes').set(id, layer))
      layer.delete('gone')
      cut.delete(20, filler.length - 40)
      for (const update of updates)
        Y.applyUpdateV2(ydoc, update, 'remote', boundedDecoder(upTo(Infinity)))
      expect(fields(ydoc, 'nodes', id).get('note')).toEqual(new Uint8Array(40))
    })
    expect(left).toBeLessThan(LITTLE)
  })
})

describe('what stands for an older value', () => {
  const values: unknown[] = [
    undefined,
    null,
    'null',
    '',
    0,
    1,
    '1',
    true,
    [],
    {},
    [[]],
    [1, 2],
    [12],
    ['1', '2'],
    ['1 2'],
    { a: undefined },
    { a: null },
    { a: 1, b: 2 },
    { b: 2, a: 1 },
    { a: { b: 1 } },
    { a: 1, c: [{ d: 'e' }] },
    new Uint8Array([1, 2]),
    new Uint8Array([1, 3]),
    new Uint8Array([]),
    '\ud800',
    '\udfff',
    '\ufffd',
    'x'.repeat(20_000),
    `${'x'.repeat(19_999)}y`
  ]

  test('is the same for two values only where they are equal', () => {
    for (const one of values)
      for (const other of values)
        expect([one, other, fingerprint(one) === fingerprint(other)]).toEqual([
          one,
          other,
          isEqual(one, other)
        ])
  })

  test('is short, however long a name is', () => {
    expect(shortName('5:5')).toBe('5:5')
    expect(shortName('x'.repeat(MB)).length).toBeLessThan(64)
    expect(shortName('x'.repeat(100))).not.toBe(shortName('x'.repeat(101)))
  })
})

describe('older values', () => {
  test('are kept up to a number for each and for all, the newest of them', () => {
    const recent = createRecent({ each: 3, all: 5 })
    for (const print of ['1', '2', '3', '4']) recent.add('a', print)
    expect(['1', '2', '3', '4'].map((print) => recent.has('a', print))).toEqual([
      false,
      true,
      true,
      true
    ])
    recent.add('b', '1')
    recent.add('c', '1')
    expect([recent.holdsAny('a'), recent.holdsAny('b')]).toEqual([true, true])
    recent.add('d', '1')
    expect(['a', 'b', 'c', 'd'].map(recent.holdsAny)).toEqual([false, true, true, true])
  })

  test('of loops have an end, and the last one is always kept', () => {
    const { loops } = createPast()
    const chain = Array.from({ length: 1000 }, (_, index) => `${index}`)
    for (let round = 0; round < 300; round++) loops.add([`first-${round}`, ...chain])
    expect(loops.holds(['first-0', '5'])).toBe(false)
    expect(loops.holds(['first-299', '5'])).toBe(true)
  })
})

describe('the component properties a document knows', () => {
  const define = (ids: readonly string[]) =>
    ids.map((id) => ({ id, name: id, type: 'TEXT', defaultValue: '' }))
  const FIELD = 'componentPropertyDefinitions'

  test('are what its layers hold and held of late, however many come and go', () => {
    const ydoc = documentOf({
      card: ['COMPONENT', 'page', { [FIELD]: define(['kept', 'x'.repeat(100)]) }],
      twin: ['COMPONENT', 'page', { [FIELD]: define(['kept', 'late']) }],
      flood: ['COMPONENT', 'page']
    })
    const layers = heldLayers(ydoc)
    setField(ydoc, 'twin', FIELD, define([]))
    expect(['kept', 'late', 'x'.repeat(100), 'never'].map(layers.hasProperty)).toEqual([
      true,
      true,
      true,
      false
    ])
    for (let round = 0; round < 12; round++) {
      const many = Array.from({ length: 10_000 }, (_, index) => `${round}:${index}`)
      setField(ydoc, 'flood', FIELD, define(many))
    }
    expect(['kept', 'late', '0:0', '10:0', '11:0'].map(layers.hasProperty)).toEqual([
      true,
      false,
      false,
      true,
      true
    ])
  })
})

describe('who changed the type of a layer', () => {
  test('is remembered for the last few, and that there were others', () => {
    const ydoc = documentOf({ box: ['FRAME', 'page'] })
    const layers = heldLayers(ydoc)
    const clients: number[] = []
    for (let index = 0; index < 20; index++) {
      const other = new Y.Doc()
      Y.applyUpdateV2(other, Y.encodeStateAsUpdateV2(ydoc))
      setField(other, 'box', 'type', index % 2 ? 'FRAME' : 'GROUP')
      Y.applyUpdateV2(ydoc, Y.encodeStateAsUpdateV2(other))
      clients.push(other.clientID)
    }
    const now = layers.typeChanges()
    expect(layers.madeBy('box')).toBe(ydoc.clientID)
    expect(Array.from(layers.typedSince('box', now))).toEqual([])
    expect(Array.from(layers.typedSince('box', now - 3))).toEqual(clients.slice(-3))
    const all = Array.from(layers.typedSince('box', 0))
    expect(all.at(0)).toBeUndefined()
    expect(all.slice(1)).toEqual(clients.slice(-8))
  })
})

describe('someone who does not come back', () => {
  test('is a stranger again, while the layers they made stay theirs', () => {
    const ydoc = documentOf({ box: ['FRAME', 'page'] })
    const layers = heldLayers(ydoc)
    const item = ydoc.getMap<Y.Map<unknown>>('nodes')._map.get('box')
    const sam = layers.welcome('sam', 7)
    expect(sam.knows(item)).toBe(true)
    layers.forget('sam')
    expect(sam.knows(item)).toBe(false)
    expect(sam.isTheirs(7)).toBe(true)
    expect(layers.welcome('sam', 8)).not.toBe(sam)
  })
})

describe('what a guest never confirms', () => {
  test('counts as known once there is too much of it', () => {
    const learnt: number[] = []
    let moment = 0
    const receipts = createReceipts({
      person: {
        isTheirs: () => false,
        knows: () => false,
        hasHeard: () => false,
        learn: (sent: Snapshot) => learnt.push(sent.moment)
      },
      snapshot: () => ({ seen: new Map(), moment: ++moment }),
      ask: () => undefined
    })
    for (let round = 0; round < 100; round++) {
      receipts.opened()
      receipts.closed()
    }
    expect(learnt).toEqual(Array.from({ length: 36 }, (_, index) => index + 1))
  })
})
