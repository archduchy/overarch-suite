import { plainLength } from '#collab/hosting/size/cost'
import { isPlainObject } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import { createIndex } from './index-of'

/** The field of a variable's record with what it holds in each mode. */
export const MODES_FIELD = 'valuesByMode'

/** The most characters a formula joins (`MAX_FORMULA_TEXT` of the editor's variables). */
const MOST_JOINED = 1_000_000
/** The same where each of them is a line break. */
const MOST_JOINED_LINES = plainLength('\n') * MOST_JOINED
/** How many variables may stand for one another in a row; the editor follows no more either. */
const MOST_STEPS = 64
/** The characters of a number or a switch, at most, where a formula writes it out. */
const WRITTEN_OUT = 32

/** What a variable holds in one mode, as far as it says how long a text it can give. */
interface Held {
  /** The longest text in it, and all of them together, as `plainLength` counts them. */
  readonly longest: number
  readonly together: number
  readonly references: readonly string[]
  readonly isJoined: boolean
}

/** What a variable says of the texts it can give, for each mode where it gives any. */
export type TextVariable = readonly Held[]

const NO_REFERENCES: readonly string[] = []

/**
 * Finds every text and every variable in a value, without calling itself. The type a variable
 * says it has is no help: the editor follows one to the next without looking at it.
 */
function readValue(value: unknown): Held | null {
  if (typeof value === 'string') {
    const length = plainLength(value)
    return { longest: length, together: length, references: NO_REFERENCES, isJoined: false }
  }
  if (!isPlainObject(value)) return null
  const isJoined = value.expression === 'FORMULA'
  // Any other expression gives a colour, or nothing.
  if (!isJoined && 'expression' in value) return null
  let [longest, together] = [0, 0]
  const references: string[] = []
  const waiting: unknown[] = [isJoined ? value.value : value]
  while (waiting.length > 0) {
    const at = waiting.pop()
    if (typeof at === 'string') {
      const length = plainLength(at)
      longest = Math.max(longest, length)
      together += length
    } else if (typeof at === 'number' || typeof at === 'boolean') together += WRITTEN_OUT
    else if (Array.isArray(at)) for (const one of at as unknown[]) waiting.push(one)
    else if (isPlainObject(at)) {
      if (typeof at.aliasId === 'string') references.push(at.aliasId)
      else for (const one of Object.values(at)) waiting.push(one)
    }
  }
  if (longest === 0 && references.length === 0 && !isJoined) return null
  return { longest, together, references, isJoined }
}

export function readVariable(byMode: Iterable<unknown>): TextVariable | undefined {
  const held: Held[] = []
  for (const value of byMode) {
    const read = readValue(value)
    if (read) held.push(read)
  }
  return held.length > 0 ? held : undefined
}

/** The entries of a map of the document, or of a plain object in its place. */
export function entriesOf(held: unknown): Iterable<[string, unknown]> {
  if (held instanceof Y.Map) return held.entries()
  return isPlainObject(held) ? Object.entries(held) : []
}

/**
 * How long a text each variable can give, in the mode where it gives the longest. The editor
 * writes that text into every layer bound to the variable, so one short edit of a variable, or of
 * one it stands for, can take as much as all of those layers together.
 */
export function createTextVariables() {
  const variables = new Map<string, TextVariable>()
  /** The variables that refer to each one. */
  const users = createIndex()
  const lengths = new Map<string, number>()
  let longest: number | undefined

  /** As long as any can be, for variables that go round in circles or on for too long. */
  function longestOfAll(): number {
    if (longest !== undefined) return longest
    longest = 0
    for (const variable of variables.values())
      for (const held of variable)
        longest = Math.max(longest, held.longest, held.isJoined ? MOST_JOINED : 0)
    return longest
  }

  function lengthOf(id: string, open: Set<string>): number {
    const variable = variables.get(id)
    if (!variable) return WRITTEN_OUT
    const known = lengths.get(id)
    if (known !== undefined) return known
    if (open.has(id) || open.size >= MOST_STEPS) return longestOfAll()
    open.add(id)
    let most = 0
    for (const held of variable) {
      let [single, all] = [held.longest, held.together]
      for (const other of held.references) {
        const length = lengthOf(other, open)
        single = Math.max(single, length)
        all += length
      }
      most = Math.max(
        most,
        held.isJoined ? Math.max(single, Math.min(all, MOST_JOINED_LINES)) : single
      )
    }
    open.delete(id)
    lengths.set(id, most)
    return most
  }

  return {
    get: (id: string) => variables.get(id),
    /** The most characters a layer bound to a variable can be given. */
    lengthOf: (id: string) => lengthOf(id, new Set()),
    set(id: string, next: TextVariable | undefined) {
      for (const { references } of variables.get(id) ?? [])
        for (const other of references) users.remove(other, id)
      if (next) variables.set(id, next)
      else variables.delete(id)
      for (const { references } of next ?? []) for (const other of references) users.add(other, id)
      lengths.clear()
      longest = undefined
    },
    /** Variables, with all that stand for one of them. */
    withUsers(ids: Iterable<string>): ReadonlySet<string> {
      const found = new Set(ids)
      for (const id of found) for (const user of users.of(id)) found.add(user)
      return found
    }
  }
}

export type TextVariables = ReturnType<typeof createTextVariables>
