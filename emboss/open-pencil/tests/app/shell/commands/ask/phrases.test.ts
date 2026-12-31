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
  test('is understood', () => {
    expect(score(LOOSELY_SAID).wrong).toEqual([])
  })

  // Never used to teach the search: do not tune it against these.
  test('of phrases kept aside is understood no less than the first time', () => {
    expect(score(KEPT_ASIDE).right).toBeGreaterThanOrEqual(27)
  })

  test('of the first check is understood', () => {
    expect(score(FRESH).wrong).toEqual([])
  })

  // Never used to teach the search: do not tune it against these.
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

describe('answers each key press in under 10 ms with 300 entries', () => {
  const PARTS = 4
  const more = range(300 - palette.items.value.size).map((n) => ({
    id: `more-${n}`,
    label: `Command number ${n} of some length`,
    keywords: [`word${n}`, 'another word']
  }))
  const large = openPalette(palette.store, [{ id: 'more', label: 'More', items: more }])

  const opened: number[] = []
  const times: number[] = []

  // Some 1900 key presses, typed in parts and judged together.
  test.each(range(PARTS))('typing part %i of the phrases', (part) => {
    expect(large.items.value.size).toBe(300)
    const start = performance.now()
    large.answers('m')
    opened.push(performance.now() - start)
    for (const [words] of SAID.filter((_, index) => index % PARTS === part))
      for (const length of range(1, words.length + 1)) {
        const pressed = performance.now()
        large.answers(words.slice(0, length))
        times.push(performance.now() - pressed)
      }
  })

  test('of all of them', () => {
    expect(times).toHaveLength(SAID.reduce((sum, [words]) => sum + words.length, 0))
    const sorted = times.toSorted((a, b) => a - b)
    const at = (share: number) => sorted[Math.floor(sorted.length * share)]
    if (process.env.ASK_TIMES) {
      const shown = [opened[0], at(0.5), at(0.95), at(0.99), sorted.at(-1) ?? 0]
      const [first, median, judged, most, worst] = shown.map((ms) => ms.toFixed(2))
      console.debug({ keys: times.length, first, median, judged, most, worst })
    }
    expect(at(0.95)).toBeLessThan(10)
  })
})
