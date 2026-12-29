import { MINUTE_MS } from '@open-pencil/std/timing'

import { quotedName } from '@/app/ai/quoted-name'

/**
 * What agents hear after the editor ended unexpectedly and started again, or the person closed the
 * window with unsaved work. Each session hears it once, with the first answer it gets, whichever command that answers.
 */

export interface UnexpectedRestart {
  /** The person closed or reloaded the window. */
  byPerson?: boolean
  /** Open again with their unsaved changes; `was` is the id before, when it could not stay. */
  restored: readonly { id: string; name: string; was?: string }[]
  /** Unsaved work left on Home, for the person to open. */
  waiting: readonly string[]
  /** Open before and not any more. */
  closed: readonly { name: string; path: string | null }[]
  /** Which document each session worked on; undefined when the page before left no word of it. */
  sessions?: readonly string[]
}

interface AgentIdentity {
  session: string
  resumes?: string
}

/** Later on, agents that start know nothing of the editor before. */
const TELL_FOR_MS = 30 * MINUTE_MS
/** The documents worth naming; more are only counted. */
const MAX_NAMED = 10

let restart: (UnexpectedRestart & { at: number; told: Set<string> }) | null = null

/** Notes that this page started after one that ended unexpectedly, and what became of its documents. */
export function noteUnexpectedRestart(what: UnexpectedRestart): void {
  restart = { ...what, at: Date.now(), told: new Set() }
}

const isRecent = (at: number) => Date.now() - at <= TELL_FOR_MS

function list<T>(items: readonly T[], label: (item: T) => string): string {
  const labels = items.slice(0, MAX_NAMED).map(label)
  if (items.length > MAX_NAMED) labels.push(`${items.length - MAX_NAMED} more`)
  return labels.join(', ')
}

function describe({ byPerson, restored, waiting, closed }: UnexpectedRestart): string {
  const parts = [
    byPerson
      ? 'The person closed or reloaded the Emboss window, and its documents with it.'
      : 'Emboss ended unexpectedly and started again.'
  ]
  if (restored.length > 0) {
    const documents = list(
      restored,
      ({ id, name, was }) => `${quotedName(name)} (${was ? `${was}, now ` : ''}${id})`
    )
    parts.push(
      `Open again with their unsaved changes, of which the last seconds may be missing: ${documents}.`
    )
  }
  if (waiting.length > 0) {
    parts.push(`Unsaved work the person can open on Home: ${list(waiting, quotedName)}.`)
  }
  const saved = closed.filter(({ path }) => path !== null)
  if (saved.length > 0) {
    const documents = list(
      saved,
      ({ name, path }) => `${quotedName(name)} (${JSON.stringify(path)})`
    )
    parts.push(`Closed, open them again with open_document: ${documents}.`)
  }
  const unsaved = closed.filter(({ path }) => path === null)
  if (unsaved.length > 0) {
    parts.push(`Closed, with no file on disk: ${list(unsaved, ({ name }) => quotedName(name))}.`)
  }
  if (parts.length === 1) parts.push('It had no unsaved changes to bring back.')
  return parts.join(' ')
}

/** What to tell this session with its next answer, which it then has heard. */
export function takeRestartNews({ session, resumes }: AgentIdentity): string | undefined {
  if (!restart) return undefined
  const { told, sessions = [], at } = restart
  const ids = resumes ? [session, resumes] : [session]
  const heard = ids.some((id) => told.has(id))
  told.add(session)
  if (heard || (!isRecent(at) && !ids.some((id) => sessions.includes(id)))) return undefined
  return describe(restart)
}

/** The sessions that began with this page here, and so did nothing in the one before. */
const startedHere = new Set<string>()

export function noteSessionStart(session: string): void {
  startedHere.add(session)
}

/**
 * Whether a session with no known document may have worked on one before the restart: the page
 * ended as it was creating it, or left no word.
 */
export function restartLost(session: string): boolean {
  return restart !== null && !startedHere.has(session) && isRecent(restart.at)
}

/** Whether sessions worked on documents in the page this one took over from. */
let sessionsBefore = false

export function noteSessionsBefore(): void {
  sessionsBefore = true
}

export function tookOverSessions(): boolean {
  return sessionsBefore
}

export function resetRestartNewsForTests(): void {
  sessionsBefore = false
  restart = null
  startedHere.clear()
}
