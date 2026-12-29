import { describe, expect, test } from 'bun:test'

import { fields, mapOf, nested, part, thread } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, removeLayer, setField } from '#collab-tests/hosting/layers'
import { pngOf } from '#collab-tests/hosting/pictures'
import {
  boardOf,
  byHost,
  fill,
  KB,
  repeatable,
  SMALL,
  type SizedGuest
} from '#collab-tests/hosting/sizes'
import { entryId } from '#collab/document/sync'
import { SIZE_LIMITS } from '#collab/hosting/size/budget'
import type { FullReason } from '#collab/hosting/size/budget'
import * as Y from 'yjs'

import { computeImageHash } from '@open-pencil/scene-graph/images'

const box = (doc: Y.Doc, id: string, name = id) =>
  addLayer(doc, id, ['RECTANGLE', 'page', { name }])
const board = (limits = SMALL) => boardOf(documentOf({ box: ['RECTANGLE', 'page'] }), limits)
const picture = (index: number, size = 30 * KB) => {
  const bytes = pngOf(40, 30, size)
  new DataView(bytes.buffer).setUint32(100, index)
  return { name: computeImageHash(bytes), bytes }
}
/** A long text that no other step has, so nothing of it can be shared. */
const long = (index: number, length = 4000) => `${index} `.padEnd(length, 'x')

/** Each way a document grows by, as steps someone could go on with for good. */
const WAYS: Record<string, (doc: Y.Doc, index: number) => void> = {
  'many small layers': (doc, index) => box(doc, `n${index}`),
  'large edits': (doc, index) => {
    for (let one = 0; one < 20; one++) box(doc, `n${index}-${one}`)
  },
  'long values': (doc, index) => box(doc, `n${index}`, long(index, 30_000)),
  'a long history of one value': (doc, index) => {
    for (let one = 0; one < 100; one++) setField(doc, 'box', 'x', index * 100 + one)
  },
  'layers that are deleted again': (doc, index) => {
    box(doc, `n${index}`)
    removeLayer(doc, `n${index}`)
  },
  'many keys': (doc, index) => {
    const parents = nested(fields(doc, 'nodes', 'box'), 'parents')
    for (let one = 0; one < 20; one++) parents.set(`k${index}-${one}`, 1)
  },
  'long keys': (doc, index) => {
    const parents = nested(fields(doc, 'nodes', 'box'), 'parents')
    for (let one = 0; one < 20; one++) parents.set(long(index * 100 + one, 400), 1)
  },
  pictures: (doc, index) => {
    const { name, bytes } = picture(index)
    doc.getMap('images').set(name, bytes)
  },
  comments: (doc, index) =>
    part(doc, 'commentThreads').set(`t${index}`, thread(`t${index}`, 'Sam', { text: long(index) })),
  'document data': (doc, index) => {
    const entry = { pluginId: 'mine', key: `${index}`, values: [long(index)] }
    part(doc, 'documentEntries').set(entryId(entry.pluginId, entry.key), mapOf(entry))
  },
  variables: (doc, index) => {
    const id = `v${index}`
    const variable = mapOf({ id, name: long(index), type: 'STRING', collectionId: 'c' })
    variable.set('valuesByMode', mapOf({ m: long(index) }))
    part(doc, 'variables').set(id, variable)
  },
  'a name set over and over': (doc, index) => {
    for (let one = 0; one < 100; one++) doc.getMap('meta').set('name', `Launch ${index} ${one}`)
  }
}

describe('what guests can put on a board', () => {
  test.each(Object.entries(WAYS))('has an end by %s', (_way, step) => {
    const { guest, tally } = board()
    const sam = guest('sam')
    const { reason } = fill((index) => sam.send((doc) => step(doc, index)))
    expect(['you', 'board']).toContain(reason)
    // What went in stays within the limit and the room for small edits.
    expect(tally.of('sam')).toBeLessThan((768 + 60) * KB)
    expect(tally.of('sam')).toBeGreaterThan(100 * KB)
  })

  test.each(Object.entries(WAYS))('is counted as a count from scratch says, with %s', (_, step) => {
    const { guest, tally, recount } = board()
    const sam = guest('sam')
    for (let index = 0; index < 5; index++) sam.send((doc) => step(doc, index))
    expect(tally.total()).toEqual(recount().total())
    expect(tally.of('sam')).toBe(recount().of('sam'))
  })

  test('ends in one edit that spells far more than it takes to send', () => {
    const { guest, tally } = board()
    const sam = guest('sam')
    const before = tally.total().bytes
    const update = sam.edit((doc) =>
      setField(
        doc,
        'box',
        'fills',
        Array.from({ length: 2_000_000 }, () => 0)
      )
    )
    expect(sam.arrive(update)).not.toBeNull()
    expect(tally.total().bytes).toBe(before)
  })

  test('is not renewed by a new client, and all share one end', () => {
    const { guest, tally } = board()
    const add = (who: SizedGuest, tag: string) =>
      fill((index) => who.send((doc) => box(doc, `${tag}${index}`, long(index, 20_000)))).reason
    expect(add(guest('sam'), 'a')).toBe('you')
    // The same person back with another client, and then as someone new each time.
    expect(guest('sam').send((doc) => box(doc, 'again', long(0, 40_000)))).toBe('you')
    expect(add(guest('kim'), 'b')).toBe('you')
    expect(add(guest('kim-again'), 'c')).toBe('guests')
    const more = guest('lee').send((doc) => box(doc, 'more', long(0, 40_000)))
    expect(more).toBe('guests')
    expect(tally.guests().bytes).toBeLessThan((1536 + 150) * KB)
  })
})

describe('a board that is full', () => {
  const full = () => {
    const made = board()
    const sam = made.guest('sam')
    fill((index) => sam.send((doc) => box(doc, `n${index}`, long(index, 20_000))))
    return { ...made, sam }
  }

  test('still takes small edits, up to an end', () => {
    const { sam } = full()
    for (let index = 0; index < 50; index++)
      expect(sam.send((doc) => setField(doc, 'box', 'x', index))).toBeNull()
    expect(fill((index) => sam.send((doc) => setField(doc, 'box', 'y', index))).reason).toBe('you')
  })

  test('takes any deletion, which gives the room back', () => {
    const { sam, tally, budget } = full()
    fill((index) => sam.send((doc) => setField(doc, 'box', 'y', index)))
    const before = tally.of('sam')
    for (let index = 0; index < 5; index++)
      expect(sam.send((doc) => removeLayer(doc, `n${index}`))).toBeNull()
    expect(tally.of('sam')).toBeLessThan(before - 5 * 40_000)
    expect(budget.leftFor('sam')).toBeGreaterThan(0)
    expect(sam.send((doc) => box(doc, 'new', long(0, 20_000)))).toBeNull()
  })

  test('counts what someone else deletes as room for whoever had added it', () => {
    const { tally, guest } = full()
    const kim = guest('kim')
    const before = tally.of('sam')
    expect(kim.send((doc) => removeLayer(doc, 'n0'))).toBeNull()
    expect(tally.of('sam')).toBeLessThan(before)
    expect(tally.of('kim')).toBeLessThan(5 * KB)
  })

  test('takes everything from the host', () => {
    const { ydoc, tally, recount } = full()
    for (let index = 0; index < 40; index++) box(ydoc, `h${index}`, long(index, 50_000))
    expect(tally.total().bytes).toBeGreaterThan(3072 * KB)
    expect(tally.total()).toEqual(recount().total())
  })

  test('through the host’s work still takes small edits of guests, up to an end', () => {
    const { ydoc, sam, tally } = full()
    byHost(ydoc, () => {
      for (let index = 0; index < 60; index++) box(ydoc, `h${index}`, long(index, 50_000))
    })
    expect(sam.send((doc) => box(doc, 'big', long(0, 40_000)))).not.toBeNull()
    expect(sam.send((doc) => setField(doc, 'box', 'x', 5))).toBeNull()
    const before = tally.guests().bytes
    expect(
      fill((index) => sam.send((doc) => setField(doc, 'box', 'y', index))).reason
    ).not.toBeNull()
    expect(tally.guests().bytes - before).toBeLessThan(150 * KB)
  })

  test('from the start takes small edits and deletions, and nothing large', () => {
    const doc = documentOf({ box: ['RECTANGLE', 'page'] })
    for (let index = 0; index < 60; index++) box(doc, `h${index}`, long(index, 30_000))
    const { guest, budget } = boardOf(doc)
    const sam = guest('sam')
    expect(budget.fullness()).toBeGreaterThan(1)
    expect(sam.send((copy) => setField(copy, 'box', 'x', 5))).toBeNull()
    expect(sam.send((copy) => box(copy, 'big', long(0, 40_000)))).toBe('board')
    expect(sam.send((copy) => removeLayer(copy, 'h1'))).toBeNull()
    expect(fill((index) => sam.send((copy) => box(copy, `s${index}`))).reason).toBe('board')
  })

  test('cannot be made harder to open by swapping layers for pictures', () => {
    const doc = documentOf({ box: ['RECTANGLE', 'page'] })
    for (let index = 0; index < 400; index++) box(doc, `h${index}`)
    const { guest, tally } = boardOf(doc, { ...SMALL, sent: 200 * KB, guest: 99_999 * KB })
    const sam = guest('sam')
    let taken = 0
    for (let index = 0; index < 100; index++) {
      const { name, bytes } = picture(index, 12 * KB)
      const reason = sam.send((copy) => {
        for (let one = 0; one < 4; one++) removeLayer(copy, `h${index * 4 + one}`)
        copy.getMap('images').set(name, bytes)
      })
      if (reason === null) taken++
    }
    expect(taken).toBeGreaterThan(0)
    expect(tally.total().sent).toBeLessThan((200 + 150) * KB)
  })
})

describe('the tally', () => {
  test('equals a count from scratch after any edits, undone and redone', () => {
    const random = repeatable(7)
    const pick = (most: number) => Math.floor(random() * most)
    const { ydoc, guest, tally, recount } = board({
      guest: 1e9,
      guests: 1e9,
      board: 1e9,
      sent: 1e9
    })
    const people = [guest('sam'), guest('kim'), guest('kim')]
    const undos = people.map(
      ({ doc }) => new Y.UndoManager(doc().getMap('nodes'), { captureTimeout: 0 })
    )
    const text = ydoc.getText('notes')
    // What the host writes over a guest's counts otherwise, as `reactions.test.ts` shows.
    const change = (doc: Y.Doc, whose = 'guests') => {
      const ids = Array.from(doc.getMap('nodes').keys()).filter((id) => id.startsWith(whose))
      const id = ids[pick(ids.length)]
      const kind = pick(6)
      if (kind < 2 || id === undefined) box(doc, `${whose}${pick(40)}`, long(pick(9), pick(300)))
      else if (kind === 2) removeLayer(doc, id)
      else if (kind === 3) setField(doc, id, 'x', pick(1000))
      else if (kind === 4) fields(doc, 'nodes', id).delete('name')
      else nested(fields(doc, 'nodes', id), 'parents').set('page', pick(1000))
    }
    const reasons = new Set<FullReason | null>()
    for (let step = 0; step < 1500; step++) {
      const who = pick(4)
      if (who === 0) byHost(ydoc, () => change(ydoc, 'host'))
      else if (pick(4) > 0) reasons.add(people[who - 1].send((doc) => change(doc)))
      else {
        const manager = undos[who - 1]
        const back = pick(3) > 0
        reasons.add(people[who - 1].send(() => (back ? manager.undo() : manager.redo())))
      }
      if (pick(3) === 0) {
        const at = pick(text.length + 1)
        byHost(ydoc, () => {
          if (pick(3) === 0) text.delete(at, Math.min(pick(5), text.length - at))
          else text.insert(at, 'some words'.slice(pick(9)))
        })
      }
      if (step % 50 > 0) continue
      const fresh = recount()
      expect(tally.total()).toEqual(fresh.total())
      for (const id of ['sam', 'kim']) expect(tally.of(id)).toBe(fresh.of(id))
      expect(tally.guests()).toEqual(fresh.guests())
    }
    expect(reasons).toEqual(new Set([null]))
  })

  test('counts all of a board as the host’s when it is opened anew', () => {
    const first = board()
    const sam = first.guest('sam')
    fill((index) => sam.send((doc) => box(doc, `n${index}`, long(index))))
    const again = boardOf(first.ydoc)
    expect([again.tally.of('sam'), again.tally.guests().bytes]).toEqual([0, 0])
    expect(again.budget.leftFor('sam')).toBeGreaterThan(0)
  })
})

/** Components of which each shows the one before twice, so what is shown doubles with each. */
function chain(doc: Y.Doc, depth: number, from = 1) {
  for (let index = from; index < from + depth; index++) {
    addLayer(doc, `c${index}`, ['COMPONENT', 'page'])
    for (const side of 'ab')
      addLayer(doc, `i${index}${side}`, ['INSTANCE', `c${index}`, { componentId: `c${index - 1}` }])
  }
}

describe('instances that multiply', () => {
  const start = () =>
    boardOf(documentOf({ c0: ['COMPONENT', 'page'], leaf: ['RECTANGLE', 'c0'] }), {
      unbuilt: SIZE_LIMITS.unbuilt
    })

  test('are refused in one edit, however few layers it has', () => {
    const sam = start().guest('sam')
    expect(sam.send((doc) => chain(doc, 40))).toBe('instances')
    expect(sam.send((doc) => chain(doc, 5))).toBeNull()
  })

  test('are refused one by one, and count for whoever adds them', () => {
    const { guest, tally } = start()
    const sam = guest('sam')
    const { count, reason } = fill((index) => sam.send((doc) => chain(doc, 1, index + 1)))
    expect(reason).toBe('instances')
    expect(count).toBeLessThan(14)
    expect(tally.of('sam')).toBeGreaterThan(1_000_000)
  })

  test('are refused when a last step makes them multiply', () => {
    const { guest } = start()
    const sam = guest('sam')
    // Two short chains, of which the second then shows the end of the first.
    expect(sam.send((doc) => chain(doc, 8))).toBeNull()
    const join = sam.send((doc) => {
      addLayer(doc, 'c100', ['COMPONENT', 'page'])
      chain(doc, 8, 101)
    })
    expect(join).toBeNull()
    const last = sam.send((doc) => {
      for (const side of 'ab')
        addLayer(doc, `j${side}`, ['INSTANCE', 'c100', { componentId: 'c8' }])
    })
    expect(last).toBe('instances')
  })

  test('are taken where the layers they show come with them, as from an app', () => {
    const doc = documentOf({ c0: ['COMPONENT', 'page'], leaf: ['RECTANGLE', 'c0'] })
    const { guest } = boardOf(doc, { unbuilt: 10 })
    const sam = guest('sam')
    const reason = sam.send((copy) => {
      for (let index = 0; index < 500; index++) {
        addLayer(copy, `i${index}`, ['INSTANCE', 'page', { componentId: 'c0' }])
        addLayer(copy, `Ii${index};leaf`, ['RECTANGLE', `i${index}`])
      }
    })
    expect(reason).toBeNull()
  })
})
