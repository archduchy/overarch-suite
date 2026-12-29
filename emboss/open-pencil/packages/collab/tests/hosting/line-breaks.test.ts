import { describe, expect, test } from 'bun:test'

import { mapOf, part } from '#collab-tests/hosting/edits'
import { addLayer, documentOf, setField } from '#collab-tests/hosting/layers'
import { boardOf, fill, KB } from '#collab-tests/hosting/sizes'
import { SIZE_LIMITS } from '#collab/hosting/size/budget'
import type * as Y from 'yjs'

const MEGABYTE = 1024 * KB
/** What saving a paragraph takes at the least, in bytes. */
const PARAGRAPH = 300

const start = () => {
  const board = boardOf(documentOf({ mine: ['TEXT', 'page', { text: 'a' }] }), SIZE_LIMITS)
  return { ...board, sam: board.guest('sam') }
}
const breaks = (count: number) => '\n'.repeat(count)

describe('a text of line breaks', () => {
  test.each(['\n', '\r\n'])('counts each paragraph (%j)', (end) => {
    const { sam, tally } = start()
    expect(sam.send((doc) => setField(doc, 'mine', 'text', end.repeat(10_000)))).toBeNull()
    expect(tally.of('sam')).toBeGreaterThanOrEqual(10_000 * PARAGRAPH)
  })

  test('is refused where it takes more than a guest has', () => {
    const { sam, tally } = start()
    expect(sam.send((doc) => setField(doc, 'mine', 'text', breaks(4_000_000)))).toBe('you')
    expect(tally.of('sam')).toBe(0)
    const { count } = fill((at) =>
      sam.send((doc) => addLayer(doc, `t${at}`, ['TEXT', 'page', { text: breaks(100_000) }]))
    )
    expect(count * 100_000 * PARAGRAPH).toBeLessThanOrEqual(SIZE_LIMITS.guest)
  })

  test('counts the same however often it is written over', () => {
    const { sam, tally, recount } = start()
    for (const count of [1000, 3000, 500, 0]) {
      sam.send((doc) => setField(doc, 'mine', 'text', `one${breaks(count)}two`))
      expect(tally.of('sam')).toBeGreaterThanOrEqual(count * PARAGRAPH)
      expect(tally.of('sam')).toBeLessThan(count * PARAGRAPH + 20 * KB)
      expect(tally.total()).toEqual(recount().total())
    }
  })

  test('counts in every layer that shows it by a variable', () => {
    const { sam, tally } = start()
    sam.send((doc) => {
      for (let at = 0; at < 100; at++)
        addLayer(doc, `t${at}`, ['TEXT', 'page', { text: 'a', boundVariables: { text: 'v' } }])
      const variable = mapOf({ id: 'v', name: 'v', type: 'STRING', collectionId: 'c' })
      variable.set('valuesByMode', mapOf({ m1: 'a' }))
      part(doc, 'variables').set('v', variable)
    })
    const had = tally.of('sam')
    const verdict = sam.send((doc) => {
      const values = (part(doc, 'variables').get('v') as Y.Map<Y.Map<unknown>>).get('valuesByMode')
      values?.set('m1', breaks(100_000))
    })
    expect(verdict).not.toBeNull()
    expect(tally.of('sam')).toBe(had)
  })
})

test('long documents of thousands of paragraphs are taken easily', () => {
  const { sam, budget, tally } = start()
  const words = 'Some words of a paragraph that goes on for two or three lines. '.repeat(4)
  const document = `${words}\n\n`.repeat(5000)
  for (let at = 0; at < 10; at++)
    expect(
      sam.send((doc) => addLayer(doc, `t${at}`, ['TEXT', 'page', { text: document }]))
    ).toBeNull()
  expect(tally.of('sam')).toBeGreaterThan(10 * document.length)
  expect(budget.shareOf('sam')).toBeLessThan(0.15)
  expect(tally.of('sam')).toBeLessThan(100 * MEGABYTE)
})
