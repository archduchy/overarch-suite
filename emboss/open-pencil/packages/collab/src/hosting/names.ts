import { MAX_PERSON_NAME } from './types'

/** Control characters, and the marks that turn or hide text, with which a name could pass for another. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/gu
const NAMELESS = 'Guest'

function shorten(name: string, length: number): string {
  let short = ''
  // Whole characters, so none is cut in half.
  for (const character of name) {
    if (short.length + character.length > length) break
    short += character
  }
  return short.trim()
}

/** A name as a board shows it: one line of visible text of at most `MAX_PERSON_NAME`. */
export function cleanPersonName(name: string): string {
  const seen = name.normalize('NFC').replace(/\s+/gu, ' ').replace(UNSEEN, '').trim()
  return shorten(seen, MAX_PERSON_NAME) || NAMELESS
}

/** What two names share when people would read them as the same. */
const spelling = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

/** `name` cleaned and, when someone in `taken` has it already, numbered: "Sam (2)". */
export function uniquePersonName(name: string, taken: Iterable<string>): string {
  const clean = cleanPersonName(name)
  const spellings = new Set(Array.from(taken, spelling))
  if (!spellings.has(spelling(clean))) return clean
  for (let number = 2; ; number++) {
    const suffix = ` (${number})`
    const numbered = shorten(clean, MAX_PERSON_NAME - suffix.length) + suffix
    if (!spellings.has(spelling(numbered))) return numbered
  }
}
