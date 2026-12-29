import { describe, expect, test } from 'bun:test'

import { goAgainst, waysOf } from '@/app/shell/commands/ask/ways'
import { wordsOf } from '@/app/shell/commands/ask/words'

import { openPalette } from '#tests/helpers/ask/palette'
import { BOTH_WAYS, OPPOSITES } from '#tests/helpers/ask/phrases/opposites'

const palette = openPalette()

const first = (said: string) => palette.answers(said).at(0)?.id
const isSure = (said: string) => palette.headings(said)[0] === 'Best match'

describe.each(Object.entries(OPPOSITES))('%s', (_, [one, other]) => {
  const cases = [
    ...one.said.map((said) => [said, one.answers] as const),
    ...other.said.map((said) => [said, other.answers] as const)
  ]
  test.each(cases)('"%s" goes the right way', (said, answers) => {
    expect(answers).toContain(first(said) ?? '')
  })
})

describe('a command for both ways', () => {
  test.each(
    BOTH_WAYS.flatMap(([answer, words]) => words.split(', ').map((said) => [said, answer] as const))
  )('"%s" finds %s', (said, answer) => {
    expect(first(said)).toBe(answer)
    expect(isSure(said)).toBe(true)
  })
})

describe('what an independent check found', () => {
  test.each([
    ['undo that', 'edit.undo'],
    ['undo this', 'edit.undo'],
    ['how do I undo', 'edit.undo'],
    ['hide layer', 'selection.toggleVisibility'],
    ['zom out', 'zoom-out'],
    ['remove background colour', 'show.colour'],
    ['send to friend', 'show.share'],
    ['add a page', 'show.page-add'],
    ['share the design', 'show.share']
  ])('"%s" is answered with %s', (said, answer) => {
    expect(first(said)).toBe(answer)
    expect(isSure(said)).toBe(true)
  })

  test('"how do I get this onto my computer as a picture" saves one and never brings one in', () => {
    expect(first('how do I get this onto my computer as a picture')).toBe('export-png')
  })

  test('"the picture is covering my title" is about what lies on top', () => {
    expect(['selection.bringToFront', 'selection.sendToBack']).toContain(
      first('the picture is covering my title') ?? ''
    )
  })
})

test('either of two opposites that come equally close is only a guess', () => {
  // Nothing typed says which way.
  for (const said of ['zoom', 'align', 'flip', 'align the edges']) {
    expect({ said, sure: isSure(said) }).toEqual({ said, sure: false })
  }
})

test.each(['print', 'print this', 'add a sound', 'play some music', 'make a table'])(
  '"%s", which the app does not have, is not taken for a slip',
  (said) => {
    expect(isSure(said)).toBe(false)
  }
)

describe('the way a text goes', () => {
  const against = (a: string, b: string) => goAgainst(waysOf(wordsOf(a)), waysOf(wordsOf(b)))

  test.each([
    ['undo', 'redo'],
    ['undo', 'undo the undo'],
    ['show', 'hide'],
    ['show it', "don't show it"],
    ['from my computer', 'onto my computer'],
    ['import', 'export'],
    ['bigger', 'smaller'],
    ['bigger', 'too big'],
    ['bold', 'not bold'],
    ['to the front', 'to the back'],
    ['it is behind the box', 'put it behind the box'],
    ['group', 'ungroup'],
    ['add a border', 'remove the border'],
    ['zoom in', 'zoom out'],
    ['too dark', 'dark']
  ])('is told apart for "%s" and "%s"', (a, b) => {
    expect(against(a, b)).toBe(true)
    expect(against(b, a)).toBe(true)
    expect(against(a, a)).toBe(false)
  })
})
