import { describe, expect, test } from 'bun:test'

import { personalWordKey, spelledWords } from '@/app/editor/spelling/words'

const checked = (text: string) => spelledWords(text).map(({ word }) => word)

describe('words to check', () => {
  test('gives each word and where it is, without the quotes around it', () => {
    expect(spelledWords("say 'helo' don't")).toEqual([
      { word: 'say', start: 0, end: 3 },
      { word: 'helo', start: 5, end: 9 },
      { word: "don't", start: 11, end: 16 }
    ])
  })

  test('parts words at a hyphen and at a line break', () => {
    expect(checked('well-knwon\nwords')).toEqual(['well', 'knwon', 'words'])
  })

  test('leaves out words with digits, words in capitals, and single letters', () => {
    expect(checked('v2 mp3s NASA a I snake_case Ok')).toEqual(['Ok'])
  })

  test('leaves out web and email addresses and keeps the places of what follows', () => {
    const text =
      'see https://exmaple.com/pth?q=wrod or www.foo or me@exmaple.org or figma.com/fle now'
    expect(checked(text)).toEqual(['see', 'or', 'or', 'or', 'now'])
    expect(spelledWords(text).at(-1)?.start).toBe(text.indexOf('now'))
  })

  test('leaves out words of other scripts and keeps accented ones', () => {
    expect(checked('Привет 你好 café')).toEqual(['café'])
  })
})

test('a word a person added is found in any case and with a possessive', () => {
  expect(personalWordKey('Figjam’s')).toBe(personalWordKey('figjam'))
})
