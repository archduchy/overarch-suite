/** A word of a text a dictionary can judge, and where it is. */
export interface SpelledWord {
  word: string
  start: number
  end: number
}

/** Web and email addresses, whose parts are not words: with a scheme, `www.`, or a domain's end. */
const ADDRESS =
  /[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+|[^\s@]+@[^\s@]+\.[^\s@]+|\b(?:[\w-]+\.)+[a-z]{2,}\b(?:[/?#]\S*)?/giu

/** Letters with what joins them into one word; a hyphen parts two words. */
const TOKEN = /[\p{L}\p{M}\p{N}_'’]+/gu

/** Letters the English dictionary spells with; words of other scripts are left alone. */
const LATIN_WORD = /^[\p{Script=Latin}\p{M}'’]+$/u

const QUOTES = /^['’]+|['’]+$/g

function isChecked(word: string): boolean {
  // Digits, underscores, and other scripts fail the pattern; a word in capitals is an acronym.
  return word.length > 1 && LATIN_WORD.test(word) && word !== word.toUpperCase()
}

/**
 * The words of `text` to check, in order: not web addresses, words with digits, or words all in
 * capitals, as Figma skips them.
 */
export function spelledWords(text: string): SpelledWord[] {
  // Blanked rather than removed, so the words after an address keep their places.
  const prose = text.replace(ADDRESS, (address) => ' '.repeat(address.length))
  return [...prose.matchAll(TOKEN)].flatMap(({ 0: token, index }) => {
    const word = token.replace(QUOTES, '')
    if (!isChecked(word)) return []
    const start = index + token.indexOf(word)
    return [{ word, start, end: start + word.length }]
  })
}

/** How a word is looked up among the words a person added: in any case, without a possessive. */
export function personalWordKey(word: string): string {
  return word.toLowerCase().replaceAll('’', "'").replace(/'s$/, '')
}
