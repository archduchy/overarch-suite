import { partition, take, uniqBy } from 'es-toolkit'

import type {
  CommandPaletteGroup,
  CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

import type { AskAnswer } from './match'
import { goBothWays, waysOf } from './ways'
import { wordsOf } from './words'

/** How many answers a question gets. */
export const MOST_ANSWERS = 8
/** Answers that score less than this share of the best one are left out. */
const WORTH_SHOWING = 0.5

export interface AskHeadings {
  best: string
  also: string
  /** Over answers none of which is sure, and over what is offered when there are none. */
  closest: string
  nothing: string
}

export interface AskSource {
  /** Everything that can be asked for, by id. */
  items: ReadonlyMap<string, CommandPaletteItem>
  search: (typed: string) => AskAnswer[]
  /** Offered when nothing fits at all. */
  fallback: readonly string[]
  headings: AskHeadings
}

/** A name as it is typed: lower case, without the dots of "Save as…". */
export function plainName(label: string): string {
  return label
    .toLowerCase()
    .replace(/…|\.{3}/g, '')
    .trim()
}

function answerGroup(id: string, label: string, items: CommandPaletteItem[]): CommandPaletteGroup {
  return { id, label, items }
}

/**
 * Orders what was found for a question. A command typed by its own name, or by how its name
 * begins, comes before every guess at what was meant, so whoever knows the names loses nothing.
 * `matches` is what the palette's own search found, best first.
 */
export function rankAnswers(
  query: string,
  matches: readonly CommandPaletteItem[],
  { items, search, fallback, headings }: AskSource
): CommandPaletteGroup[] {
  const typed = plainName(query)
  const named = [...matches, ...items.values()].filter((item) => plainName(item.label) === typed)
  const begun = matches.filter((item) => plainName(item.label).startsWith(typed))

  const answers = search(query)
  const best = answers.at(0)?.score ?? 0
  const found = answers.flatMap(({ id, score, sure }) => {
    const item = items.get(id)
    return item && score >= best * WORTH_SHOWING ? [{ item, sure }] : []
  })
  const [sure, unsure] = partition(found, (answer) => answer.sure)
  const known = [...named, ...begun, ...sure.map(({ item }) => item)]
  // Beside a sure answer, "right" for "light" is noise; without one it may be what was meant.
  const alike =
    known.length > 0 ? matches.filter((item) => plainName(item.label).includes(typed)) : matches
  const ordered = take(
    uniqBy([...known, ...unsure.map(({ item }) => item), ...alike], (item) => item.id),
    MOST_ANSWERS
  )

  // "Zoom" begins the names of both Zoom in and Zoom out: they come first, but as a guess.
  const torn =
    named.length === 0 &&
    goBothWays(
      begun.map((item) => waysOf(wordsOf(item.label))),
      waysOf(wordsOf(query))
    )
  if (known.length > 0 && !torn) {
    const [first, ...rest] = ordered
    const groups = [answerGroup('ask-best', headings.best, [first])]
    if (rest.length > 0) groups.push(answerGroup('ask-also', headings.also, rest))
    return groups
  }
  if (ordered.length > 0) return [answerGroup('ask-closest', headings.closest, ordered)]
  const offered = fallback.flatMap((id) => items.get(id) ?? [])
  return offered.length > 0 ? [answerGroup('ask-nothing', headings.nothing, offered)] : []
}
