import { describe, expect, mock, test } from 'bun:test'

import { createDeferred } from '@open-pencil/std/async'

import { createEditedTextSpelling, createSpellChecker } from '@/app/editor/spelling/checker'

const KNOWN = new Set(['the', 'hello', 'world'])

/** A checker over a dictionary of three words, which records what it is asked. */
function spelling(personal = new Set<string>()) {
  const asked: string[][] = []
  const close = mock()
  const openDictionary = mock(() => ({
    misspelled: async (words: string[]) => {
      asked.push(words)
      return words.filter((word) => !KNOWN.has(word))
    },
    suggestions: async () => ['a', 'b', "c's", 'd', 'e', 'f'],
    close
  }))
  const checked = createDeferred<undefined>()
  const onChecked = mock(() => checked.resolve(undefined))
  const checker = createSpellChecker({
    openDictionary,
    accepts: (word) => personal.has(word),
    onChecked
  })
  return { checker, asked, openDictionary, onChecked, close, checked: checked.promise }
}

describe('spell checker', () => {
  test('opens the dictionary with the first word and asks about each word once, together', async () => {
    const { checker, asked, openDictionary, checked } = spelling()
    expect(openDictionary).not.toHaveBeenCalled()

    expect(checker.isMisspelled('helo')).toBe(false)
    checker.isMisspelled('the')
    checker.isMisspelled('helo')
    await checked

    expect(asked).toEqual([['helo', 'the']])
    expect(checker.isMisspelled('helo')).toBe(true)
    expect(checker.isMisspelled('the')).toBe(false)
    expect(asked).toHaveLength(1)
  })

  test('takes a word the person added as right at once', async () => {
    const personal = new Set<string>()
    const { checker, checked } = spelling(personal)
    checker.isMisspelled('helo')
    await checked
    personal.add('helo')
    expect(checker.isMisspelled('helo')).toBe(false)
  })

  test('offers five suggestions, with the apostrophe the word has', async () => {
    const { checker } = spelling()
    expect(await checker.suggestions('cs')).toEqual(['a', 'b', "c's", 'd', 'e'])
    expect(await checker.suggestions('c’z')).toEqual(['a', 'b', 'c’s', 'd', 'e'])
  })

  test('lets go of the dictionary when closed, also before it asked', async () => {
    const { checker, asked, openDictionary, close, checked } = spelling()
    checker.isMisspelled('helo')
    checker.close()
    await Promise.resolve()
    expect(openDictionary).not.toHaveBeenCalled()

    checker.isMisspelled('helo')
    await checked
    checker.close()
    expect(close).toHaveBeenCalledTimes(1)
    expect(asked).toEqual([['helo']])
  })
})

describe('words underlined while a text is edited', () => {
  const editedText = () =>
    createEditedTextSpelling({ isMisspelled: (word) => !KNOWN.has(word.toLowerCase()) })

  test('leaves the word being typed alone until the caret leaves it', () => {
    const ranges = editedText()
    expect(ranges('the ', 4)).toEqual([])
    expect(ranges('the wro', 7)).toEqual([])
    expect(ranges('the wrod', 8)).toEqual([])
    expect(ranges('the wrod ', 9)).toEqual([[4, 8]])
  })

  test('marks the word typed once the caret moves off it, and keeps it when it comes back', () => {
    const ranges = editedText()
    ranges('the ', 4)
    ranges('the wrod', 8)
    expect(ranges('the wrod', 1)).toEqual([[4, 8]])
    expect(ranges('the wrod', 6)).toEqual([[4, 8]])
  })

  test('marks every misspelled word of a text just opened, wherever the caret is', () => {
    expect(editedText()('helo wrold', 10)).toEqual([
      [0, 4],
      [5, 10]
    ])
  })
})
