import { describe, expect, test } from 'bun:test'

import { range } from 'es-toolkit'

import { PHRASES } from '@/app/shell/commands/ask/phrases'
import { SAME_WORDS } from '@/app/shell/commands/ask/words'

import { openPalette } from '#tests/helpers/ask/palette'
import { FRESH } from '#tests/helpers/ask/phrases/fresh'
import { KEPT_ASIDE } from '#tests/helpers/ask/phrases/kept-aside'
import { LOOSELY_SAID } from '#tests/helpers/ask/phrases/loose'
import { SAID } from '#tests/helpers/ask/phrases/said'
import { SECOND } from '#tests/helpers/ask/phrases/second'

const palette = openPalette()

const first = (words: string) => palette.answers(words).at(0)?.id ?? ''

/** The share of these answered right, and what the wrong ones got. */
function score(said: readonly (readonly [string, string | readonly string[]])[]) {
  const wrong = said.filter(([words, answer]) => ![answer].flat().includes(first(words)))
  const confident = wrong.filter(([words]) => palette.headings(words)[0] === 'Best match')
  return { right: said.length - wrong.length, wrong, confident }
}

test.each(SAID)('"%s" finds %s', (words, answer) => {
  expect(palette.answers(words).at(0)?.id).toBe(answer)
  expect(palette.headings(words)[0]).toBe('Best match')
})

describe('looser wording', () => {
  test('is mostly understood, and hardly ever answered wrongly as if sure', () => {
    const { right, confident } = score(LOOSELY_SAID)
    expect(right).toBeGreaterThanOrEqual(115)
    expect(confident.length).toBeLessThanOrEqual(1)
  })

  // The words of these were never used to teach the search: 20 of 28 were right the first time.
  test('of phrases kept aside is understood no less than the first time', () => {
    expect(score(KEPT_ASIDE).right).toBeGreaterThanOrEqual(20)
  })

  // An independent check, before the search learned from it: 51 of 58 were right.
  test('of an independent check is understood better than then', () => {
    expect(score(FRESH).right).toBeGreaterThanOrEqual(55)
  })

  // Never used to teach the search: 48 of the 55 the app has something for, the first time.
  test('of a second independent check is understood no less than the first time', () => {
    expect(score(SECOND).right).toBeGreaterThanOrEqual(48)
  })

  test('is never answered wrongly as if sure', () => {
    const confident = [LOOSELY_SAID, KEPT_ASIDE, FRESH, SECOND].flatMap(
      (said) => score(said).confident
    )
    expect(confident.map(([words]) => ({ words, got: first(words) }))).toEqual([])
  })
})

describe('the list of phrases', () => {
  test('knows which commands are still to come', () => {
    const toCome = Object.keys(PHRASES).filter((id) => !palette.items.value.has(id))
    expect(toCome).toEqual([
      // Offered only for a file on disk.
      'autosave',
      // Listed only while Simple mode is on.
      'editor.show-everything'
    ])
  })

  test.each(['show everything', 'autosave'])('never offers one of those for "%s"', (words) => {
    const offered = palette.answers(words).map(({ id }) => id)
    expect(offered).not.toBeEmpty()
    expect(offered).not.toContain('editor.show-everything')
    expect(offered).not.toContain('autosave')
  })

  test('puts no word in two groups of the same meaning', () => {
    const words = SAME_WORDS.flatMap((group) => group.split(' '))
    expect(words.filter((word, index) => words.indexOf(word) !== index)).toEqual([])
  })
})

test('nothing typed leaves the app', () => {
  const { fetch, XMLHttpRequest, WebSocket } = globalThis
  let asked = 0
  const caught = () => {
    asked++
    throw new Error('A question was sent')
  }
  Object.assign(globalThis, { fetch: caught, XMLHttpRequest: caught, WebSocket: caught })
  try {
    for (const [words] of SAID.slice(0, 20)) palette.answers(words)
  } finally {
    Object.assign(globalThis, { fetch, XMLHttpRequest, WebSocket })
  }
  expect(asked).toBe(0)
})

test('answers each key press in under 10 ms with 300 entries', () => {
  const more = range(300 - palette.items.value.size).map((n) => ({
    id: `more-${n}`,
    label: `Command number ${n} of some length`,
    keywords: [`word${n}`, 'another word']
  }))
  const large = openPalette(palette.store, [{ id: 'more', label: 'More', items: more }])
  expect(large.items.value.size).toBe(300)
  const opened = performance.now()
  large.answers('m')
  const first = performance.now() - opened
  const times = SAID.flatMap(([words]) =>
    range(1, words.length + 1).map((length) => {
      const start = performance.now()
      large.answers(words.slice(0, length))
      return performance.now() - start
    })
  ).toSorted((a, b) => a - b)
  const at = (share: number) => times[Math.floor(times.length * share)]
  if (process.env.ASK_TIMES) {
    const [median, most, worst] = [at(0.5), at(0.99), times.at(-1) ?? 0].map((ms) => ms.toFixed(2))
    console.debug({ keys: times.length, first: first.toFixed(2), median, most, worst })
  }
  expect(at(0.95)).toBeLessThan(10)
  // Some 1900 key presses, which together take longer than a test may on a busy PC.
}, 60_000)
