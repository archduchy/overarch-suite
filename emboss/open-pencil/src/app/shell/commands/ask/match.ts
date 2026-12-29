import { maxBy, sumBy, takeWhile, uniq } from 'es-toolkit'

import { isAboutDrawing } from './about'
import { goAgainst, goBothWays, waysOf, type Ways } from './ways'
import { FILLER, KNOWN_SPELLINGS, meaningOf, NOISE, NOT_HERE, tellingWords, wordsOf } from './words'

export interface AskEntry {
  id: string
  /** The name it is shown by, which is one more way to ask for it. */
  label: string
  says: readonly string[]
  /** It changes the app and nothing in the design. */
  aboutApp?: boolean
  /** It only adds something, and never takes anything away. */
  onlyMakes?: boolean
}

export interface AskAnswer {
  id: string
  /** From 0 to 1: how much of what was typed it covers, and how much of the phrase was typed. */
  score: number
  /** Whether it counts as what the person meant, and not only as close to it. */
  sure: boolean
}

/** From this score on an answer can be sure. */
const SURE = 0.68
/** What an answer keeps of its score when it goes the other way than what was typed. */
const OTHER_WAY = 0.6
/** What it keeps when a way was typed and it does not speak of that: "to the back" is not "move". */
const NO_WAY = 0.85
/** What an answer that deletes keeps when a deletion was only told of. */
const TAKES_MORE = 0.4
/** What an answer about the app keeps when something in the design was spoken of. */
const OTHER_SUBJECT = 0.6
/** The pairs that say so much of what is wanted that an answer has to speak of them. */
const TELLING_PAIRS = ['undo', 'bring in', 'front', 'apart', 'closer'] as const
/** How near the best answer two opposites may come before none is sure. */
const TOO_NEAR = 0.08

/** How much of a score is the share of the typed words covered; the rest is the phrase's. */
const TYPED_SHARE = 0.65
/** What decides between two phrases of the same meaning: how much of the very wording is the same. */
const SAME_WORDING = 0.03
/** What a word counts for when it was guessed from its first letters, or from a slip. */
const UNFINISHED = 0.85
const MISSPELLED = 0.9
/** A slip in a short word says less: "shop" is one letter from "show", and a word of its own. */
const MISSPELLED_SHORT = 0.6
/** Up to this length a wrong letter makes one word into another more often than it is a slip. */
const LONGEST_SHORT = 5
const SHORTEST_UNFINISHED = 2
const SHORTEST_MISSPELLED = 4

/** Small words that tell two phrases apart, as "zoom in" and "zoom out", and mean little alone. */
const SMALL_WORDS: ReadonlySet<string> = new Set(
  'on in up out off over into each other one more all again back'.split(' ')
)
const SMALL_WORD = 0.4
/** What is worked on: in "make the picture round" the picture says less than round does. */
const THINGS: ReadonlySet<string> = new Set(
  (
    'text picture square circle shape box page screen design layer project letter icon title ' +
    'button rectangle triangle star arrow frame'
  )
    .split(' ')
    .map(meaningOf)
)
const THING = 0.55
const isThing = (meaning: string): boolean => THINGS.has(meaning)
/** What a phrase about another thing keeps: "turn into a picture" for "turn into a circle". */
const OTHER_THING = 0.85
/** How much of a phrase has to be typed for it to be sure: "longer" is not "no longer together". */
const HALF = 0.5
/** A word in no phrase at all: what is asked for may be something the editor does not have. */
const UNKNOWN_WORD = 0.85
/** How much a word found in many phrases loses against one found in few. */
const COMMON_LOSS = 0.4
/** A filler word, or a word said twice, that a phrase cannot do without. */
const QUIET_WORD = 0.4

interface Saying {
  entry: number
  weight: number
  words: readonly string[]
  /** The things it is about. */
  things: readonly string[]
  ways: Ways
}

interface Phrase {
  entry: number
  words: readonly string[]
  /** What has to be typed for it, each once. */
  meanings: readonly string[]
}

/** A word that is passed over in most phrases, as one that this phrase needs. */
const quiet = (word: string): string => `·${word}`
const isQuiet = (meaning: string): boolean => meaning.startsWith('·')

/** The filler words of a text and the words it says again, which only some phrases ask for. */
function quietWords(words: readonly string[]): string[] {
  const said = new Set<string>()
  return uniq(
    words.flatMap((word) => {
      if (FILLER.has(word)) return NOISE.has(word) ? [] : [quiet(word)]
      const meaning = meaningOf(word)
      if (said.has(meaning)) return [quiet(`${meaning} again`)]
      said.add(meaning)
      return []
    })
  )
}

/**
 * Without their filler, "undo the undo" is "undo", "too bright" is "light", and "do it for me" is
 * nothing at all. A phrase that shrinks to what another entry says outright, or to small words
 * alone, keeps its filler, so that it is found by all of its words and not by what is left of it.
 */
function keepShrunk(phrases: readonly Phrase[]): Phrase[] {
  const keyOf = ({ meanings }: Phrase): string => meanings.toSorted().join(' ')
  const dropped = ({ words, meanings }: Phrase): number => words.length - meanings.length
  const outright = new Map<string, Phrase>()
  for (const phrase of phrases) {
    const before = outright.get(keyOf(phrase))
    if (!before || dropped(phrase) < dropped(before)) outright.set(keyOf(phrase), phrase)
  }
  return phrases.map((phrase) => {
    const { entry, words, meanings } = phrase
    const owner = outright.get(keyOf(phrase))
    const says = meanings.some((meaning) => !SMALL_WORDS.has(meaning))
    const taken = owner && owner.entry !== entry && dropped(owner) < dropped(phrase)
    if (says && !taken) return phrase
    const kept = quietWords(words)
    return { ...phrase, meanings: [...meanings, ...(kept.length > 0 ? kept : words.map(quiet))] }
  })
}

/** Whether a phrase is about things, and none of them is one that was typed. */
function areOthers(typed: readonly string[], things: readonly string[]): boolean {
  if (typed.length === 0) return false
  return things.length > 0 && !things.some((meaning) => typed.includes(meaning))
}

function wayShare(typed: Ways, said: Ways): number {
  if (typed.size === 0) return 1
  // Who tells that something was deleted wants it back, and nothing else taken away.
  if (typed.get('take away') === -1) {
    if (said.get('take away') === 1) return TAKES_MORE
    if (!said.has('take away')) return OTHER_WAY
  }
  if (goAgainst(typed, said)) return OTHER_WAY
  return TELLING_PAIRS.some((pair) => typed.has(pair) && !said.has(pair)) ? NO_WAY : 1
}

/**
 * The way each entry goes: that of its name, unless one of its phrases goes the other way too, as
 * those of Show/Hide do.
 */
function waysOfEntries(entries: readonly AskEntry[]): Ways[] {
  return entries.map(({ label, says, onlyMakes }) => {
    const own = new Map(waysOf(wordsOf(label)))
    if (onlyMakes) own.set('remove', -1)
    for (const said of says) {
      for (const [pair, way] of waysOf(wordsOf(said))) {
        if (own.get(pair) === -way) own.delete(pair)
      }
    }
    return own
  })
}

/** A typed word, spelled as it was meant, and the meanings it may have, each with how surely. */
interface Reading {
  word: string
  meant: ReadonlyMap<string, number>
}

function sameLetters(a: string, b: string): boolean {
  const sorted = (word: string) => word.split('').toSorted().join('')
  return sorted(a) === sorted(b)
}

/** How surely a word was meant to be another one: 0 when it is not one slip away from it. */
function slipOf(word: string, spelling: string): number {
  if (spelling.length < SHORTEST_MISSPELLED - 1 || !oneSlipApart(word, spelling)) return 0
  if (word.length < SHORTEST_MISSPELLED) {
    return spelling.length > word.length && spelling[0] === word[0] ? MISSPELLED_SHORT : 0
  }
  // A short word with another letter in it is often a word of its own: "sound" and "round".
  const other = spelling.length === word.length && word.length <= LONGEST_SHORT
  const swapped = other && sameLetters(word, spelling)
  return word.length === SHORTEST_MISSPELLED || (other && !swapped) ? MISSPELLED_SHORT : MISSPELLED
}

/** Whether two spellings differ by one letter more, less, or other, or by two swapped. */
export function oneSlipApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  let start = 0
  while (start < short.length && short[start] === long[start]) start++
  if (short.length < long.length) return short.slice(start) === long.slice(start + 1)
  if (short.slice(start + 1) === long.slice(start + 1)) return true
  return (
    short[start] === long[start + 1] &&
    short[start + 1] === long[start] &&
    short.slice(start + 2) === long.slice(start + 2)
  )
}

/**
 * Prepares the entries for searching and returns the search: everyday words in, the entries they
 * may mean out, best first. Works on the words alone, here in the app.
 */
export function createAskSearch(entries: readonly AskEntry[]): (typed: string) => AskAnswer[] {
  /** The meanings of each phrase, with those of an entry's name as one more. */
  const phrases = keepShrunk(
    entries.flatMap(({ label, says }, entry) =>
      [label, ...says].map((said) => ({
        entry,
        words: wordsOf(said),
        meanings: uniq(tellingWords(said).map(meaningOf))
      }))
    )
  )
  const entryWays = waysOfEntries(entries)
  const phrasesWith = new Map<string, number[]>()
  phrases.forEach(({ meanings }, index) => {
    for (const meaning of meanings) {
      const found = phrasesWith.get(meaning)
      if (found) found.push(index)
      else phrasesWith.set(meaning, [index])
    }
  })

  const weightOf = (meaning: string): number => {
    if (isQuiet(meaning)) return QUIET_WORD
    const found = phrasesWith.get(meaning)?.length
    if (!found) return UNKNOWN_WORD
    const common = Math.log(found) / Math.log(phrases.length + 1)
    let kind = 1
    if (SMALL_WORDS.has(meaning)) kind = SMALL_WORD
    else if (THINGS.has(meaning)) kind = THING
    return kind * (1 - COMMON_LOSS * common)
  }
  const sayings: Saying[] = phrases.map(({ entry, words, meanings }) => ({
    entry,
    words,
    things: meanings.filter(isThing),
    weight: sumBy(meanings, weightOf),
    ways: new Map([...entryWays[entry], ...waysOf(words)])
  }))

  /** Every spelling a typed word can be guessed as, with what it means, by its first letter. */
  const spellings = new Map<string, string>()
  const used = [...KNOWN_SPELLINGS, ...entries.flatMap(({ label, says }) => [label, ...says])]
  for (const word of used.flatMap(wordsOf)) {
    const meaning = meaningOf(word)
    if (phrasesWith.has(meaning)) spellings.set(word, meaning)
  }

  function read(word: string, unfinished: boolean): Reading {
    const meaning = meaningOf(word)
    if (phrasesWith.has(meaning)) return { word, meant: new Map([[meaning, 1]]) }
    const meant = new Map<string, number>()
    if (unfinished && word.length >= SHORTEST_UNFINISHED) {
      for (const [spelling, meaning] of spellings) {
        if (spelling.startsWith(word)) meant.set(meaning, UNFINISHED)
      }
    }
    if (meant.size > 0 || word.length < SHORTEST_MISSPELLED - 1) return { word, meant }
    if (NOT_HERE.has(word)) return { word, meant }
    let aimedAt = word
    for (const [spelling, meaning] of spellings) {
      const sureness = slipOf(word, spelling)
      if (sureness === 0) continue
      if (meant.size === 0) aimedAt = spelling
      meant.set(meaning, sureness)
    }
    return { word: aimedAt, meant }
  }

  return (typed) => {
    const typedWords = wordsOf(typed)
    const allWords = new Set(typedWords)
    const telling = new Set(tellingWords(typed))
    const lastTyped = /\s$/.test(typed) ? undefined : typedWords.at(-1)
    const readings = [...telling].map((word) => read(word, word === lastTyped))
    const aimedAt = new Map([...telling].map((word, index) => [word, readings[index].word]))
    const meantWords = typedWords.map((word) => aimedAt.get(word) ?? word)
    const typedWays = waysOf(meantWords)
    const aboutDrawing = isAboutDrawing(meantWords)
    const typedQuiet = quietWords(typedWords).filter((meaning) => phrasesWith.has(meaning))
    const typedWeight =
      telling.size > 0
        ? sumBy(
            readings,
            ({ meant }) =>
              maxBy([...meant.keys()].map(weightOf), (weight) => weight) ?? UNKNOWN_WORD
          )
        : sumBy(typedQuiet, weightOf)

    /** For each phrase, what the typed words cover of it; a meaning typed twice counts once. */
    const covered = new Map<number, Map<string, number>>()
    const cover = (meaning: string, sureness: number) => {
      for (const phrase of phrasesWith.get(meaning) ?? []) {
        const found = covered.get(phrase) ?? new Map<string, number>()
        found.set(meaning, Math.max(found.get(meaning) ?? 0, sureness * weightOf(meaning)))
        covered.set(phrase, found)
      }
    }
    for (const { meant } of readings) {
      for (const [meaning, sureness] of meant) cover(meaning, sureness)
    }
    for (const meaning of typedQuiet) cover(meaning, 1)

    const best = new Map<number, { score: number; whole: boolean }>()
    const typedThings = readings.flatMap(({ meant }) => [...meant.keys()].filter(isThing))
    for (const [phrase, found] of covered) {
      const { entry, weight, words: wording, things, ways } = sayings[phrase]
      const sum = sumBy([...found.values()], (value) => value)
      const loud = sumBy([...found], ([meaning, value]) => (isQuiet(meaning) ? 0 : value))
      // Filler alone says something only as the whole of a phrase, as "do it for me" does.
      if (loud === 0 && (telling.size > 0 || sum < weight)) continue
      const share = Math.min(1, (telling.size > 0 ? loud : sum) / typedWeight)
      const alike =
        wording.filter((word) => allWords.has(word)).length /
        Math.max(wording.length, allWords.size)
      const meant = TYPED_SHARE * share + (1 - TYPED_SHARE) * Math.min(1, sum / weight)
      const same = (1 - SAME_WORDING) * meant + SAME_WORDING * alike
      const subject = aboutDrawing && entries[entry].aboutApp ? OTHER_SUBJECT : 1
      const thing = areOthers(typedThings, things) ? OTHER_THING : 1
      const score = same * subject * thing * wayShare(typedWays, ways)
      if (score > (best.get(entry)?.score ?? 0))
        best.set(entry, { score, whole: sum >= weight * HALF })
    }
    const ordered = [...best].toSorted(([, a], [, b]) => b.score - a.score)
    const near = takeWhile(ordered, ([, { score }]) => score >= ordered[0][1].score - TOO_NEAR)
    const torn = goBothWays(
      near.map(([entry]) => entryWays[entry]),
      typedWays
    )
    return ordered.map(([entry, { score, whole }]) => ({
      id: entries[entry].id,
      score,
      sure: score >= SURE && whole && !torn
    }))
  }
}
