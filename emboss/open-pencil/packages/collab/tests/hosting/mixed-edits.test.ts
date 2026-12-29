import { describe, expect, test } from 'bun:test'

import { fields } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, removeLayer } from '#collab-tests/hosting/layers'
import { boardOf, byHost, KB, repeatable } from '#collab-tests/hosting/sizes'
import { takeFrom, transactFor } from '#collab/cause'
import { createTally } from '#collab/hosting/size/tally'
import { writeText } from '#collab/node/text'
import * as Y from 'yjs'

import { OWN_EDIT, UNKNOWN_CAUSE, type WriteCause } from '@open-pencil/scene-graph'

const PEOPLE = ['sam', 'kim', 'ann']
const LETTERS = ['x', 'é', '漢', '\u0001', '\n', 'word ']

/** A shared document without a gate, so edits of any shape reach the tally, late ones too. */
function sharedDocument() {
  const ydoc = new Y.Doc()
  const owners = new Map<number, string>()
  const ownerOf = (client: number) => owners.get(client)
  const tally = createTally(ydoc, ownerOf)
  const people = PEOPLE.map((id) => {
    const doc = new Y.Doc()
    owners.set(doc.clientID, id)
    const waiting: Uint8Array[] = []
    ydoc.on('updateV2', (update: Uint8Array, origin: unknown) => {
      if (origin !== doc) waiting.push(update)
    })
    return {
      doc,
      /** Takes some of what others changed, so later edits can cross with the rest. */
      hear(count: number) {
        for (const update of waiting.splice(0, count)) Y.applyUpdateV2(doc, update, ydoc)
      },
      edit(change: (doc: Y.Doc) => void) {
        const before = Y.encodeStateVector(doc)
        doc.transact(() => change(doc))
        const update = Y.encodeStateAsUpdateV2(doc, before)
        takeFrom(ydoc, id, () => Y.applyUpdateV2(ydoc, update, doc))
      }
    }
  })
  return {
    ydoc,
    tally,
    people,
    recount() {
      const fresh = createTally(ydoc, ownerOf)
      fresh.stop()
      return fresh.total()
    },
    /** What counts for each guest, for nobody known, and for the host. */
    shares: () => [
      ...PEOPLE.map((id) => tally.of(id)),
      tally.unassigned(),
      tally.total().bytes - tally.guests().bytes
    ]
  }
}

/** Several changes at once of texts, lists and maps, inserting and deleting at one spot. */
function changeAnything(doc: Y.Doc, pick: (most: number) => number) {
  const records = doc.getMap<Y.Map<unknown>>('nodes')
  const id = `${pick(4)}`
  const record = records.get(id)
  if (!record || pick(40) === 0) {
    const text = new Y.Text('some words that are here from the start')
    const list = new Y.Array<unknown>()
    list.insert(0, [1, 'two', 3, 'four', 5])
    records.set(id, new Y.Map<unknown>(Object.entries({ text, list, inner: new Y.Map(), x: 1 })))
    return
  }
  if (pick(60) === 0) {
    records.delete(id)
    return
  }
  const text = record.get('text') as Y.Text
  const list = record.get('list') as Y.Array<unknown>
  const inner = record.get('inner') as Y.Map<unknown>
  const word = LETTERS[pick(LETTERS.length)].repeat(1 + pick(4))
  const part = { of: (length: number) => Math.min(pick(6), length) }
  switch (pick(8)) {
    case 0:
      text.insert(pick(text.length + 1), word)
      break
    case 1:
    case 2:
    case 3: {
      const at = pick(text.length + 1)
      const isFirst = pick(2) === 0
      if (isFirst) text.insert(at, word)
      const from = Math.max(0, at + (isFirst ? word.length : 0) - (pick(3) === 0 ? 3 : 0))
      text.delete(from, part.of(text.length - from))
      if (!isFirst) text.insert(Math.min(at, text.length), word)
      break
    }
    case 4: {
      const at = pick(text.length + 1)
      text.delete(at, part.of(text.length - at))
      break
    }
    case 5: {
      const at = pick(list.length + 1)
      list.insert(at, pick(3) === 0 ? [new Y.Map([['a', word]])] : [word, pick(9)])
      const from = pick(list.length)
      list.delete(from, part.of(list.length - from))
      break
    }
    case 6:
      inner.set(`${pick(3)}`, pick(3) === 0 ? new Y.Text(word) : word)
      if (pick(2) === 0) inner.delete(`${pick(3)}`)
      break
    default:
      record.set('x', word)
      if (pick(4) === 0) record.delete('x')
  }
}

describe('the count of edits that insert and delete at once', () => {
  test.each(Array.from({ length: 40 }, (_, index) => index + 1))(
    'is always what a count from scratch says, and never below nothing (%i)',
    (seed) => {
      const random = repeatable(seed * 7919)
      const pick = (most: number) => Math.floor(random() * most)
      const { ydoc, tally, people, recount, shares } = sharedDocument()
      const causes: (() => WriteCause)[] = [
        () => OWN_EDIT,
        () => UNKNOWN_CAUSE,
        () => new Set([PEOPLE[pick(3)]]),
        () => new Set(['sam', 'kim'])
      ]
      const several = (doc: Y.Doc) => {
        for (let count = pick(4); count >= 0; count--) changeAnything(doc, pick)
      }
      // An app can answer a change while Yjs is still busy with it.
      let answers = false
      ydoc.getMap('nodes').observeDeep(() => {
        if (!answers) return
        answers = false
        transactFor(ydoc, OWN_EDIT, () => several(ydoc))
      })
      for (let step = 0; step < 250; step++) {
        const who = pick(5)
        answers = pick(5) === 0
        if (who > 2) transactFor(ydoc, causes[pick(causes.length)](), () => several(ydoc))
        else {
          people[who].hear(pick(6))
          people[who].edit(several)
        }
        expect(tally.total()).toEqual(recount())
        const each = shares()
        expect(each.reduce((sum, share) => sum + share, 0)).toBe(tally.total().bytes)
        for (const share of each) expect(share).toBeGreaterThanOrEqual(0)
      }
    }
  )

  const spec = (text: string) => {
    const made = boardOf(documentOf({}), {})
    const [sam, kim] = [made.guest('sam'), made.guest('kim')]
    const textIn = (doc: Y.Doc) => fields(doc, 'nodes', 's').get('specSource') as Y.Text
    sam.send((doc) => {
      addLayer(doc, 's', ['SPEC', 'page', {}])
      fields(doc, 'nodes', 's').set('specSource', new Y.Text(text))
    })
    const remove = () => sam.send((doc) => removeLayer(doc, 's'))
    return { ...made, sam, kim, textIn, remove }
  }

  test('is given back in full with the layer, whichever way its words were replaced', () => {
    const { sam, tally, recount, textIn, remove } = spec('hello '.repeat(500))
    for (let at = 2400; at > 0; at -= 60)
      sam.send((doc) => {
        const text = textIn(doc).toJSON()
        writeText(textIn(doc), `${text.slice(0, at)}WORLD${text.slice(at + 5)}`)
      })
    expect(tally.total()).toEqual(recount().total())
    remove()
    expect(tally.total()).toEqual(recount().total())
    expect(tally.of('sam')).toBeGreaterThan(0)
  })

  test('counts for whoever cuts or types inside someone’s text, and goes back to them', () => {
    const { kim, tally, textIn, remove } = spec('a'.repeat(2000))
    const before = { sam: tally.of('sam'), kim: tally.of('kim') }
    kim.send((doc) => {
      for (let at = 0; at < 500; at++) textIn(doc).delete(at, 1)
      for (let at = 1400; at > 600; at -= 2) textIn(doc).insert(at, 'b')
    })
    expect(tally.of('sam')).toBeLessThanOrEqual(before.sam)
    expect(tally.of('kim')).toBeGreaterThan(before.kim + 300 * KB)
    remove()
    for (const id of ['sam', 'kim']) {
      expect(tally.of(id)).toBeGreaterThan(0)
      expect(tally.of(id)).toBeLessThan(5 * KB)
    }
  })

  test('counts for the host where the host cuts a guest’s text', () => {
    const { ydoc, tally, textIn } = spec('a'.repeat(2000))
    const before = tally.of('sam')
    byHost(ydoc, () => {
      for (let at = 0; at < 500; at++) textIn(ydoc).delete(at, 1)
    })
    expect(tally.of('sam')).toBeLessThan(before)
    expect(tally.of('kim')).toBe(0)
  })
})
