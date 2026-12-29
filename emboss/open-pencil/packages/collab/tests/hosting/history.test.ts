import { expect, test } from 'bun:test'

import { TEST_FILE } from '#collab-tests/hosting/boards'
import { createEditGate } from '#collab/hosting/gate/index'
import { groupBy } from 'es-toolkit/array'
import { writeVarUint } from 'lib0/encoding'
import * as Y from 'yjs'

const KEY = 'name'

/** Repeatable numbers, so that a round that fails fails again. */
function numbers(seed: number) {
  let state = seed
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * below)
  }
}

interface ForgedItem {
  origin: Y.ID | null
  removed: boolean
}

/** An update that sets the name of the document over any item, in any order. */
function forge(client: number, items: ForgedItem[], removed: Y.ID[]): Uint8Array {
  const encoder = new Y.UpdateEncoderV2()
  writeVarUint(encoder.restEncoder, 1)
  writeVarUint(encoder.restEncoder, items.length)
  encoder.writeClient(client)
  writeVarUint(encoder.restEncoder, 0)
  items.forEach(({ origin }, clock) => {
    const content = new Y.ContentAny([`Name ${clock}`])
    const item = new Y.Item(new Y.ID(client, clock), null, origin, null, null, null, KEY, content)
    // The parent is written only for an item that names no other.
    Reflect.set(item, 'parent', 'meta')
    item.write(encoder, 0)
  })
  const own = items.flatMap((item, clock) => (item.removed ? [new Y.ID(client, clock)] : []))
  const byClient = groupBy([...own, ...removed], (id) => id.client)
  writeVarUint(encoder.restEncoder, Object.keys(byClient).length)
  for (const ids of Object.values(byClient)) {
    encoder.resetDsCurVal()
    writeVarUint(encoder.restEncoder, ids[0].client)
    writeVarUint(encoder.restEncoder, ids.length)
    for (const { clock } of ids.sort((one, other) => one.clock - other.clock)) {
      encoder.writeDsClock(clock)
      encoder.writeDsLen(1)
    }
  }
  return encoder.toUint8Array()
}

/** A document whose name several people set, some of them at the same time. */
function hosted(pick: (below: number) => number): { ydoc: Y.Doc; ids: Y.ID[] } {
  const docs = [100, 300, 500].map((client) => {
    const doc = new Y.Doc()
    doc.clientID = client
    return doc
  })
  for (let turn = 0; turn < 2 + pick(7); turn++) {
    const doc = docs[pick(docs.length)]
    doc.getMap('meta').set(KEY, `Turn ${turn}`)
    if (pick(2) === 0) {
      Y.applyUpdateV2(docs[pick(docs.length)], Y.encodeStateAsUpdateV2(docs[pick(docs.length)]))
    }
  }
  const [ydoc, ...others] = docs
  for (const other of others) Y.applyUpdateV2(ydoc, Y.encodeStateAsUpdateV2(other))
  const ids = docs.flatMap(({ clientID }) =>
    Array.from(
      { length: Y.getState(ydoc.store, clientID) },
      (_, clock) => new Y.ID(clientID, clock)
    )
  )
  return { ydoc, ids }
}

test('an edit is judged by what Yjs makes of it, however it is put together', () => {
  const seen = { taken: 0, refused: 0 }
  for (let round = 0; round < 6000; round++) {
    const pick = numbers(round + 1)
    const { ydoc, ids } = hosted(pick)
    const client = [50, 200, 400, 600][pick(4)]
    const items = Array.from({ length: 1 + pick(5) }, (_, clock): ForgedItem => {
      const choice = pick(4)
      let origin: Y.ID | null = null
      if (choice === 1) origin = ids[pick(ids.length)]
      if (choice > 1) {
        origin =
          clock > 0 ? new Y.ID(client, clock - 1 - pick(Math.min(clock, 2))) : (ids.at(-1) ?? null)
      }
      return { origin, removed: pick(3) === 0 }
    })
    const update = forge(
      client,
      items,
      ids.filter(() => pick(4) === 0)
    )
    const verdict = createEditGate({
      ydoc,
      clientId: client,
      author: 'Sam',
      file: TEST_FILE
    }).judge(update)
    const after = new Y.Doc()
    Y.applyUpdateV2(after, Y.encodeStateAsUpdateV2(ydoc))
    Y.applyUpdateV2(after, update)
    expect(after.store.pendingStructs).toBeNull()
    const kept = after.getMap('meta').has(KEY)
    expect([round, verdict.kind]).toEqual([round, kept ? 'taken' : 'refused'])
    if (verdict.kind === 'taken') seen.taken++
    else seen.refused++
  }
  // Both happened often enough to mean something.
  expect(seen.taken).toBeGreaterThan(1000)
  expect(seen.refused).toBeGreaterThan(1000)
})

test('people who set one value while apart lose neither their place nor the value', () => {
  for (let round = 0; round < 1500; round++) {
    const pick = numbers(round + 1)
    const host = new Y.Doc()
    host.getMap('meta').set(KEY, 'First')
    const guests = [0, 1].map(() => {
      const doc = new Y.Doc()
      Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(host))
      return {
        doc,
        gate: createEditGate({ ydoc: host, clientId: doc.clientID, author: 'Sam', file: TEST_FILE })
      }
    })
    for (let turn = 0; turn < 12; turn++) {
      const { doc, gate } = guests[pick(2)]
      const setter = pick(3) === 0 ? host : doc
      setter.getMap('meta').set(KEY, `Turn ${turn}`)
      if (pick(3) === 0) Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(host))
      if (pick(3) > 0) continue
      const verdict = gate.judge(Y.encodeStateAsUpdateV2(doc, Y.encodeStateVector(host)))
      expect([round, turn, verdict.kind]).not.toContain('refused')
      if (verdict.kind === 'taken') Y.applyUpdateV2(host, verdict.update)
    }
  }
})

test('a forged history as long as an edit may be costs little', () => {
  const ydoc = new Y.Doc()
  ydoc.clientID = 1
  ydoc.getMap('meta').set(KEY, 'First')
  const items = Array.from({ length: 50_000 }, (_, clock): ForgedItem => ({
    origin: clock < 2 ? null : new Y.ID(7, clock % 2 === 0 ? 0 : clock - 1),
    removed: true
  }))
  const update = forge(7, items, [])
  const started = performance.now()
  expect(
    createEditGate({ ydoc, clientId: 7, author: 'Sam', file: TEST_FILE }).judge(update).kind
  ).toBe('refused')
  expect(performance.now() - started).toBeLessThan(2000)
})
