import { describe, expect, test } from 'bun:test'

import { fields, part, thread } from '#collab-tests/hosting/edits'
import { documentOf, setField } from '#collab-tests/hosting/layers'
import { pngOf } from '#collab-tests/hosting/pictures'
import { boardOf, fill, KB, type SizedGuest } from '#collab-tests/hosting/sizes'
import { SIZE_LIMITS } from '#collab/hosting/size/budget'
import type * as Y from 'yjs'

import { computeImageHash } from '@open-pencil/scene-graph/images'

const PICTURES = { guest: 20, guests: 50, board: 80 }

/** A picture of a few bytes, of which each `index` has its own. */
function put(doc: Y.Doc, index: number) {
  const bytes = pngOf(4, 3, 40)
  new DataView(bytes.buffer).setUint32(34, index)
  doc.getMap('images').set(computeImageHash(bytes), bytes)
}
const board = (own = 0) => {
  const doc = documentOf({ box: ['RECTANGLE', 'page'] })
  for (let index = 0; index < own; index++) put(doc, 100_000 + index)
  return boardOf(doc, { pictures: PICTURES })
}
const add = (who: SizedGuest, from: number) =>
  fill((index) => who.send((doc) => put(doc, from + index)))

describe('the number of pictures on a board', () => {
  test('leaves room in a file for the host’s own', () => {
    const { guest, guests, board: most } = SIZE_LIMITS.pictures
    expect(guest).toBeLessThan(guests)
    expect(guests).toBeLessThan(most)
    expect(most).toBeLessThan(65_535 * 0.7)
  })

  test('has an end for a guest, one by one and all at once', () => {
    const { guest, tally } = board()
    const sam = guest('sam')
    const all = sam.send((doc) => {
      for (let index = 0; index < 21; index++) put(doc, index)
    })
    expect(all).toBe('you')
    expect(add(sam, 0)).toEqual({ count: 20, reason: 'you' })
    expect(tally.picturesOf('sam')).toBe(20)
    // Anything else goes on, and so does a picture that is there already.
    expect(sam.send((doc) => setField(doc, 'box', 'x', 5))).toBeNull()
  })

  test('is not counted anew for someone who comes back', () => {
    const { guest } = board()
    expect(add(guest('sam'), 0).count).toBe(20)
    expect(add(guest('sam'), 100)).toEqual({ count: 0, reason: 'you' })
  })

  test('has an end for all guests, also as someone new each time', () => {
    const { guest, tally } = board()
    expect(add(guest('sam'), 0).count).toBe(20)
    expect(add(guest('kim'), 100).count).toBe(20)
    expect(add(guest('lee'), 200)).toEqual({ count: 10, reason: 'guests' })
    expect(add(guest('jo'), 300)).toEqual({ count: 0, reason: 'guests' })
    expect(tally.guests().pictures).toBe(50)
  })

  test('stays within the board’s once it is opened anew, and never stops the host', () => {
    const first = board()
    for (const [index, name] of ['sam', 'kim', 'lee'].entries()) add(first.guest(name), index * 100)
    const again = boardOf(first.ydoc, { pictures: PICTURES })
    expect(again.tally.guests().pictures).toBe(0)
    const sam = again.guest('sam')
    expect(add(sam, 1000)).toEqual({ count: 20, reason: 'you' })
    expect(add(again.guest('kim'), 2000)).toEqual({ count: 10, reason: 'board' })
    for (let index = 0; index < 20; index++) put(first.ydoc, 5000 + index)
    expect(again.tally.total().pictures).toBe(100)
    expect(again.budget.fullness()).toBeGreaterThan(1)
    expect(sam.send((doc) => setField(doc, 'box', 'x', 5))).toBeNull()
  })

  test('is what a count from scratch says, also after the host removed some', () => {
    const { guest, tally, ydoc, recount } = board(30)
    const sam = guest('sam')
    add(sam, 0)
    const images = ydoc.getMap('images')
    for (const name of Array.from(images.keys()).slice(25, 35)) images.delete(name)
    expect(tally.total().pictures).toBe(40)
    expect(tally.total()).toEqual(recount().total())
    expect(tally.guests()).toEqual(recount().guests())
    expect(tally.picturesOf('sam')).toBe(15)
    expect(add(sam, 500)).toEqual({ count: 5, reason: 'you' })
  })
})

describe('text a file spells out', () => {
  test('counts as long as that makes it', () => {
    const { guest, tally } = board()
    const sam = guest('sam')
    const sent = (text: string) => {
      const before = tally.total().sent
      expect(sam.send((doc) => setField(doc, 'box', 'name', text))).toBeNull()
      return tally.total().sent - before
    }
    sent('')
    const plain = sent('a'.repeat(1000))
    sent('')
    expect(sent('\u0001'.repeat(1000)) - plain).toBe(5000)
    sent('')
    expect(sent('\t\n\r\b\f'.repeat(200))).toBe(plain)
  })

  test('is refused where JSON of it would be longer than a text can be', () => {
    const { guest } = boardOf(documentOf({ box: ['RECTANGLE', 'page'] }), {})
    const sam = guest('sam')
    // Six times as long as it is, which is past half a billion characters.
    const text = '\u0001'.repeat(90 * KB * KB)
    expect(sam.send((doc) => setField(doc, 'box', 'name', text))).toBe('board')
    expect(sam.send((doc) => setField(doc, 'box', 'name', 'x'.repeat(KB)))).toBeNull()
  }, 60_000)

  test('has an end for all comments together, which a file holds as one', () => {
    const { ydoc, tally, recount, guest } = boardOf(documentOf({ box: ['RECTANGLE', 'page'] }), {
      comments: 100 * KB
    })
    const sam = guest('sam')
    const say = (tag: string) =>
      fill((index) => {
        const comment = thread(`${tag}${index}`, 'Sam', { text: 'word '.repeat(2000) })
        return sam.send((doc) => part(doc, 'commentThreads').set(`${tag}${index}`, comment))
      })
    expect(say('a')).toEqual({ count: 10, reason: 'board' })
    expect(tally.total().comments).toBeLessThan(100 * KB)
    expect(tally.total()).toEqual(recount().total())
    // Someone who takes one back has room for another, and all else goes on.
    expect(sam.send((doc) => part(doc, 'commentThreads').delete('a0'))).toBeNull()
    expect(say('b')).toEqual({ count: 1, reason: 'board' })
    expect(sam.send((doc) => setField(doc, 'box', 'name', 'word '.repeat(9000)))).toBeNull()
    expect(fields(ydoc, 'nodes', 'box').get('name')).toHaveLength(45_000)
  })
})
