import { describe, expect, test } from 'bun:test'

import { fields, nested } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, removeLayer, setField } from '#collab-tests/hosting/layers'
import { boardOf, KB, repeatable } from '#collab-tests/hosting/sizes'
import { transactFor } from '#collab/cause'
import { createBudget, SIZE_LIMITS } from '#collab/hosting/size/budget'
import type * as Y from 'yjs'

import { OWN_EDIT, UNKNOWN_CAUSE, type WriteCause } from '@open-pencil/scene-graph'

const PLENTY = { guest: 1e9, guests: 1e9, board: 1e9, sent: 1e9, reactions: 1e9 }
const PEOPLE = ['sam', 'kim', 'ann']

function board() {
  const made = boardOf(documentOf({ mine: ['FRAME', 'page', { text: 'mine' }] }), PLENTY)
  const { ydoc, tally } = made
  return {
    ...made,
    /** Has the host's app write something for a reason. */
    write: (cause: WriteCause, change: (doc: Y.Doc) => void) =>
      transactFor(ydoc, cause, () => change(ydoc)),
    hosts: () => tally.total().bytes - tally.guests().bytes
  }
}
const because = (...ids: string[]): WriteCause => new Set(ids)

describe('what the host’s app writes by itself', () => {
  test.each([1, 2, 3, 4, 5, 6])('adds up with all the rest, whoever does what (%i)', (seed) => {
    const random = repeatable(seed)
    const pick = (most: number) => Math.floor(random() * most)
    const { tally, recount, guest, write, hosts } = board()
    const people = PEOPLE.map((id) => guest(id))
    const change = (doc: Y.Doc) => {
      const id = `${pick(30)}`
      const has = doc.getMap('nodes').has(id)
      const kind = pick(7)
      const value = 'x'.repeat(pick(3000))
      if (!has || kind === 0) addLayer(doc, id, ['FRAME', 'page', { text: value }])
      else if (kind === 1) removeLayer(doc, id)
      else if (kind === 2) fields(doc, 'nodes', id).delete('text')
      else if (kind === 3) nested(fields(doc, 'nodes', id), 'parents').set('page', pick(1000))
      else for (const field of ['text', 'name']) setField(doc, id, field, value)
    }
    const causes: (() => WriteCause)[] = [
      () => OWN_EDIT,
      () => UNKNOWN_CAUSE,
      () => because(PEOPLE[pick(3)]),
      () => because('sam', 'kim'),
      () => because(...PEOPLE)
    ]
    for (let step = 1; step <= 1200; step++) {
      if (pick(2) === 0) expect(people[pick(3)].send(change)).toBeNull()
      else
        write(causes[pick(causes.length)](), (doc) => {
          for (let count = pick(4); count >= 0; count--) change(doc)
        })
      if (step % 40 > 0) continue
      expect(tally.total()).toEqual(recount().total())
      const each = PEOPLE.map((id) => tally.of(id))
      const parts = [...each, tally.unassigned()]
      expect(parts.reduce((sum, part) => sum + part, 0)).toBe(tally.guests().bytes)
      for (const part of [...parts, hosts()]) expect(part).toBeGreaterThanOrEqual(0)
    }
    expect(tally.unassigned()).toBeGreaterThan(0)
  })

  test('counts for the one behind it, and never for another guest', () => {
    const { tally, guest, write, hosts } = board()
    const [sam, kim] = [guest('sam'), guest('kim')]
    for (const [person, id] of [
      [sam, 's'],
      [kim, 'k']
    ] as const)
      person.send((doc) => addLayer(doc, id, ['FRAME', 'page', { text: 'a'.repeat(20 * KB) }]))
    const kims = tally.of('kim')
    const before = { sam: tally.of('sam'), host: hosts() }
    // Over and over, as large as before: only what is remembered of it grows.
    for (let index = 0; index < 200; index++)
      write(because('sam'), (doc) => setField(doc, 'k', 'text', `${index % 2}`.repeat(20 * KB)))
    expect(tally.of('kim')).toBeLessThanOrEqual(kims)
    expect(tally.of('kim')).toBeGreaterThan(kims - KB)
    expect(tally.of('sam')).toBeGreaterThanOrEqual(before.sam + 200 * 200)
    expect(hosts()).toBe(before.host)
  })

  test('goes on counting for the guest who made it once it is written anew', () => {
    const { tally, guest, write, hosts } = board()
    guest('sam').send((doc) => addLayer(doc, 's', ['FRAME', 'page', { text: 'a'.repeat(50 * KB) }]))
    const [had, host] = [tally.of('sam'), hosts()]
    const causes: WriteCause[] = [OWN_EDIT, because('kim'), UNKNOWN_CAUSE]
    for (const cause of causes)
      write(cause, (doc) => setField(doc, 's', 'text', 'b'.repeat(50 * KB)))
    expect(tally.of('sam')).toBeGreaterThan(had - KB)
    expect(hosts()).toBeLessThan(host + KB)
    write(OWN_EDIT, (doc) => removeLayer(doc, 's'))
    expect(tally.of('sam')).toBeLessThan(5 * KB)
  })

  test('counts for the host where the host is behind it too, and evenly for several guests', () => {
    const { tally, guest, write } = board()
    guest('sam')
    guest('kim')
    const put = (id: string) => (doc: Y.Doc) => {
      for (let at = 0; at < 100; at++)
        addLayer(doc, `${id}${at}`, ['FRAME', 'page', { text: 'a'.repeat(KB) }])
    }
    write(OWN_EDIT, put('own'))
    expect(tally.guests().bytes).toBe(0)
    write(because('sam', 'kim'), put('both'))
    const [sams, kims] = [tally.of('sam'), tally.of('kim')]
    expect(Math.abs(sams - kims)).toBeLessThan(10 * KB)
    expect(sams + kims).toBe(tally.guests().bytes)
    expect(sams).toBeGreaterThan(100 * KB)
  })
})

describe('what the host’s app may write for a guest', () => {
  const small = { guest: 400 * KB, guests: 600 * KB, board: 5000 * KB, reactions: 100 * KB }
  const start = () => boardOf(documentOf({ mine: ['FRAME', 'page'] }), small)

  test('ends with that guest’s part for it, and takes none of another’s', () => {
    const { budget } = start()
    expect(budget.purse.mayWrite(101 * KB, new Set(['sam']))).toBe(false)
    expect(budget.purse.mayWrite(60 * KB, new Set(['sam']))).toBe(true)
    // What was let through a moment ago counts already.
    expect(budget.purse.mayWrite(60 * KB, new Set(['sam']))).toBe(false)
    expect(budget.purse.mayWrite(60 * KB, new Set(['kim']))).toBe(true)
  })

  test('is given back when nothing is written after all', async () => {
    const { budget } = start()
    expect(budget.purse.mayWrite(90 * KB, new Set(['sam']))).toBe(true)
    await Bun.sleep(5)
    expect(budget.purse.mayWrite(90 * KB, new Set(['sam']))).toBe(true)
  })

  test('is tried again once there is room, and only then', async () => {
    const { ydoc, tally, write } = board()
    const budget = createBudget(
      tally,
      { ...SIZE_LIMITS, ...small },
      { unbuilt: () => [], retryAfterMs: 10 }
    )
    ydoc.on('afterTransaction', budget.changed)
    const sam = because('sam') as ReadonlySet<string>
    write(sam, (doc) => addLayer(doc, 's', ['FRAME', 'page', { text: 'a'.repeat(40 * KB) }]))
    let tries = 0
    budget.purse.whenRoomier?.(() => tries++)
    expect(budget.purse.mayWrite(60 * KB, sam)).toBe(false)
    write(OWN_EDIT, (doc) => setField(doc, 'mine', 'x', 5))
    await Bun.sleep(40)
    expect(tries).toBe(0)

    for (let x = 0; x < 3; x++) write(OWN_EDIT, (doc) => setField(doc, 's', 'text', `${x}`))
    await Bun.sleep(40)
    write(OWN_EDIT, (doc) => setField(doc, 'mine', 'x', 6))
    await Bun.sleep(40)
    expect(tries).toBe(1)
  })
})

describe('a layer of an instance that loses one value and gains another', () => {
  const start = () => {
    const made = board()
    const sam = made.guest('sam')
    const value = 'a'.repeat(100 * KB)
    sam.send((doc) => {
      addLayer(doc, 'main', ['COMPONENT', 'page'])
      addLayer(doc, 'i', ['INSTANCE', 'page', { componentId: 'main' }])
      addLayer(doc, 'Ii;leaf', ['TEXT', 'i', { name: value }])
      addLayer(doc, 'other', ['TEXT', 'page', { name: value }])
    })
    return { ...made, had: made.tally.of('sam'), host: made.hosts() }
  }
  const swap = (id: string, length: number) => (doc: Y.Doc) => {
    setField(doc, id, 'name', 'b')
    setField(doc, id, 'text', 'c'.repeat(length))
  }

  test('goes on counting for the guest who had paid for the first', () => {
    const { tally, write, hosts, recount, had, host } = start()
    write(OWN_EDIT, swap('Ii;leaf', 100 * KB))
    expect(tally.of('sam')).toBeGreaterThan(had - 2 * KB)
    expect(hosts()).toBeLessThan(host + 2 * KB)
    expect(tally.total()).toEqual(recount().total())
  })

  test('counts for the host as far as it is more', () => {
    const { tally, write, hosts, had, host } = start()
    write(OWN_EDIT, swap('Ii;leaf', 300 * KB))
    expect(tally.of('sam')).toBeLessThan(had + 2 * KB)
    expect(hosts()).toBeGreaterThan(host + 200 * KB)
  })

  test('counts for the host where the layer is no copy', () => {
    const { tally, write, hosts, had, host } = start()
    write(OWN_EDIT, swap('other', 100 * KB))
    expect(tally.of('sam')).toBeLessThan(had - 90 * KB)
    expect(hosts()).toBeGreaterThan(host + 90 * KB)
  })
})
