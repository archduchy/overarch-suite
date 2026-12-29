import type { TextRange } from '@open-pencil/core/text'

import type { SpellingDictionary } from './dictionary/client'
import { spelledWords, type SpelledWord } from './words'

/** How many suggestions the menu offers, as Figma's does. */
const MAX_SUGGESTIONS = 5

export interface SpellCheckerOptions {
  /** Starts the dictionary, the first time a word needs it. */
  openDictionary: () => SpellingDictionary
  /** Whether the person added the word to their dictionary or ignores it. */
  accepts: (word: string) => boolean
  /** More words were judged, so a text drawn before may have others to underline. */
  onChecked: () => void
}

export type SpellChecker = ReturnType<typeof createSpellChecker>

/**
 * Judges words with a dictionary that answers later: a text shows the misspelled words known so
 * far, and `onChecked` says when it can show more. A word is asked about once.
 */
export function createSpellChecker({ openDictionary, accepts, onChecked }: SpellCheckerOptions) {
  /** Whether each word asked about is misspelled; undefined until the dictionary answers. */
  const verdicts = new Map<string, boolean | undefined>()
  let dictionary: SpellingDictionary | null = null
  let unasked: string[] = []
  /** Whether this dictionary's failure was reported, which each word typed would repeat. */
  let failed = false

  function opened(): SpellingDictionary {
    dictionary ??= openDictionary()
    return dictionary
  }

  async function askDictionary() {
    const words = unasked
    unasked = []
    // The checker was closed before it asked.
    if (words.length === 0) return
    const asked = opened()
    try {
      const misspelled = new Set(await asked.misspelled(words))
      if (asked !== dictionary) return
      for (const word of words) verdicts.set(word, misspelled.has(word))
      onChecked()
    } catch (error) {
      // Its words stay unjudged, and so unmarked; closing it gives up on them by intent.
      if (asked !== dictionary || failed) return
      failed = true
      console.error('[Spelling] Failed to check spelling:', error)
    }
  }

  function isMisspelled(word: string): boolean {
    if (!verdicts.has(word)) {
      verdicts.set(word, undefined)
      if (unasked.length === 0) queueMicrotask(() => void askDictionary())
      unasked.push(word)
    }
    return verdicts.get(word) === true && !accepts(word)
  }

  async function suggestions(word: string): Promise<string[]> {
    const found = await opened().suggestions(word)
    // Written with the apostrophe the word was typed with.
    const typographic = word.includes('’')
    return found
      .slice(0, MAX_SUGGESTIONS)
      .map((suggestion) => (typographic ? suggestion.replaceAll("'", '’') : suggestion))
  }

  /** Lets go of the dictionary and what it said; the next word opens it again. */
  function close() {
    const closing = dictionary
    dictionary = null
    failed = false
    unasked = []
    verdicts.clear()
    closing?.close()
  }

  return { isMisspelled, suggestions, close }
}

/**
 * The words to underline in one text while it is edited, given its caret. The word being typed
 * waits until the caret leaves it, as in Figma; a word the caret is only put into stays marked.
 */
export function createEditedTextSpelling({ isMisspelled }: Pick<SpellChecker, 'isMisspelled'>) {
  let shown: { text: string; words: SpelledWord[] } | null = null
  let typedWord: number | null = null

  return (text: string, caret: number | null): TextRange[] => {
    const typed = shown !== null && shown.text !== text
    if (shown?.text !== text) shown = { text, words: spelledWords(text) }
    const { words } = shown
    const atCaret = words.find(({ start, end }) => caret !== null && start <= caret && caret <= end)
    if (typed) typedWord = atCaret?.start ?? null
    else if (atCaret?.start !== typedWord) typedWord = null
    return words
      .filter(({ word, start }) => start !== typedWord && isMisspelled(word))
      .map(({ start, end }) => [start, end])
  }
}
