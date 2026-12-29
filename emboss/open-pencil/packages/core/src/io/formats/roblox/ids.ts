import { pictureNameKey } from './pictures/names'

/** What a pasted list of pictures and their Roblox ids holds, against the pictures asked for. */
export interface PictureIdReading {
  /** The ids found, by picture name. */
  ids: Map<string, string>
  /** Lines with a number whose name is no picture of this screen. */
  unmatched: string[]
  /** Pictures no line names. */
  missing: string[]
}

/** The shortest number taken for an asset id, so a size or a count in a line is not. */
const SHORTEST_ID = 6
const ID = new RegExp(`(?:^|\\D)(\\d{${SHORTEST_ID},20})(?!\\d)`, 'g')
/** An id that says so, which wins over any other number in its line. */
const NAMED_ID = /(?:rbxassetid:\/\/|assets?\/|[?&]id=|asset ?id\W{0,3})(\d{4,20})/i
/** A line of the script for Studio beside its list; the screen's name in it may hold a number. */
const SCRIPT_LINE = /^local \w+ = /
const EXTENSION = /\.(?:png|jpe?g|bmp|tga)\b/gi

/** `text` as names are compared: without case, file ending, and signs between words. */
const key = (text: string) => pictureNameKey(text.replace(EXTENSION, ' '))

const ADDRESS = /https?:\/\/\S+/gi
/** What a list says beside a name and its number: long numbers, and the words for them. */
const BESIDE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:rbxassetid|asset|id|name|\\d{${SHORTEST_ID},})(?![\\p{L}\\p{N}])`,
  'gu'
)

/** The words of `text` that could name a picture. */
const bare = (text: string) => key(key(text).replace(BESIDE, ' '))

type Fit = 'exact' | 'loose' | 'another'

/**
 * How a line fits the picture it names: it says only that name, or more besides, or it is about
 * another picture of the same name, as `Coin 2` is where there is only `Coin`.
 */
function fitOf(line: string, name: string): Fit {
  const words = bare(line)
  const wanted = bare(name)
  if (words === wanted) return 'exact'
  const numbered = words.startsWith(`${wanted} `) && /^ \d{1,2}$/.test(words.slice(wanted.length))
  return numbered ? 'another' : 'loose'
}

function idIn(line: string, names: readonly string[]): string | null {
  const named = NAMED_ID.exec(line)
  if (named) return named[1]
  // A picture's own name may hold a long number; that is not its id.
  const own = names.filter((name) => key(line).includes(key(name)))
  const numbers = [...line.matchAll(ID)].map((match) => match[1])
  const foreign = numbers.filter((number) => !own.some((name) => name.includes(number)))
  return foreign.at(-1) ?? null
}

/** The picture a line names: the longest name in it, so `Coin 2` is not taken for `Coin`. */
function nameIn(line: string, names: readonly string[]): string | null {
  const words = ` ${key(line)} `
  const found = names.filter((name) => words.includes(` ${key(name)} `))
  return found.reduce<string | null>(
    (best, name) => (best === null || key(name).length > key(best).length ? name : best),
    null
  )
}

/**
 * Reads pasted lines for the ids of `names`. What Studio copies has not been seen, so any line
 * with a picture's name and a number counts, whatever else it holds, and so does a name on one line
 * with its number alone on the next.
 */
export function readPictureIds(pasted: string, names: readonly string[]): PictureIdReading {
  const ids = new Map<string, string>()
  const unmatched: string[] = []
  /** The lines with more than a name and its number that gave a picture its id. */
  const loose = new Map<string, string>()
  let waiting: { name: string; line: string } | null = null
  const take = (name: string, id: string, said: string, line: string) => {
    const exact = fitOf(said, name) === 'exact'
    const earlier = loose.get(name)
    if (!exact && ids.has(name) && earlier === undefined) {
      unmatched.push(line)
      return
    }
    if (exact && earlier !== undefined) unmatched.push(earlier)
    if (exact) loose.delete(name)
    else loose.set(name, line)
    ids.set(name, id)
  }
  for (const raw of pasted.split(/\r\n|\r|\n|;/)) {
    const line = raw.trim()
    if (!line || SCRIPT_LINE.test(line)) continue
    const id = idIn(line, names)
    const withoutId = id ? line.replace(id, ' ') : line
    const found = nameIn(withoutId, names)
    // An address may end in the picture's name again.
    const said = line.replace(ADDRESS, ' ').replace(id ?? '', ' ')
    const name = found && fitOf(said, found) !== 'another' ? found : null
    if (name && id) take(name, id, said, line)
    else if (name) {
      waiting = { name, line }
      continue
    } else if (id) {
      const alone = !/\p{L}/u.test(withoutId.replace(/rbxassetid|https?|assets?|id/gi, ''))
      if (waiting && alone) take(waiting.name, id, waiting.line, `${waiting.line} ${line}`)
      else unmatched.push(line)
    }
    waiting = null
  }
  return { ids, unmatched, missing: names.filter((name) => !ids.has(name)) }
}
