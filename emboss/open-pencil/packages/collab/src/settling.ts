// What becomes of values an app worked out from somebody else's change, once things go quiet: the
// app that keeps the room writes them into it, and every other shows what the room holds.
import { isEqual } from 'es-toolkit'

import {
  drawAgain,
  mergeCauses,
  OWN_EDIT,
  type SceneGraph,
  type WriteCause
} from '@open-pencil/scene-graph'

import type { LayerFields } from './followed'
import type { EditScope } from './graph-events'
import { createLocalEdit, type LocalEdit } from './shared-tree/sync'

/** What someone else's change has this app write into the room, for whoever is behind it. */
export interface RoomPurse {
  /** Whether so many bytes can still go to these. */
  mayWrite(bytes: number, cause: ReadonlySet<string>): boolean
  /**
   * Counts large values that such a write puts in place of others. The room forgets those, but
   * everyone is sent the new ones each time, however often somebody changes what they come from.
   */
  payAgain?(bytes: number, cause: ReadonlySet<string>): void
  /** Has something done, now and then, once what `mayWrite` refused fits. */
  whenRoomier?(tryAgain: () => void): void
}

interface Pause {
  readonly quietMs: number
  readonly longestMs: number
}

/** An app sends what follows from its person's change at once; one that does not is given a while. */
const WRITING: Pause = { quietMs: 1000, longestMs: 3000 }
/**
 * Whoever keeps the room has written by then, on a slow connection too, so nobody sees a value go
 * back to what it was and come again.
 */
const SHOWING: Pause = { quietMs: 4000, longestMs: 15_000 }
/** What a room keeps of a value beside the value itself, which it holds about three times. */
const BYTES_PER_FIELD = 400
const COPIES = 3

/** How much longer a value is than what counts for replacing one of any size. */
const beyondField = (value: unknown) =>
  value === undefined ? 0 : Math.max(0, JSON.stringify([value]).length - BYTES_PER_FIELD)

interface Note {
  readonly fields: Set<string>
  cause: WriteCause
  readonly since: number
  last: number
}

/** Remembers fields of layers, and hands over those that nothing new came for in a while. */
function createNotes(
  { quietMs, longestMs }: Pause,
  take: (notes: ReadonlyMap<string, Note>) => void,
  mayTake: () => boolean = () => true
) {
  const noted = new Map<string, Note>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const dueAt = ({ since, last }: Note) => Math.min(last + quietMs, since + longestMs)

  function run() {
    timer = undefined
    const now = performance.now()
    const due = new Map<string, Note>()
    if (mayTake()) for (const [id, note] of noted) if (dueAt(note) <= now) due.set(id, note)
    for (const id of due.keys()) noted.delete(id)
    if (due.size > 0) take(due)
    if (noted.size === 0) return
    let next = Infinity
    for (const note of noted.values()) next = Math.min(next, dueAt(note))
    timer ??= setTimeout(run, next > now ? next - now : quietMs)
  }

  return {
    note(layerId: string, fields: Iterable<string>, cause: WriteCause) {
      const now = performance.now()
      const note = noted.get(layerId) ?? { fields: new Set<string>(), cause, since: now, last: now }
      noted.set(layerId, note)
      for (const field of fields) note.fields.add(field)
      note.cause = mergeCauses(note.cause, cause)
      note.last = now
      timer ??= setTimeout(run, quietMs)
    },
    stop() {
      clearTimeout(timer)
      timer = undefined
      noted.clear()
    }
  }
}

interface SettlerOptions {
  getGraph: () => SceneGraph
  purse: RoomPurse
  /** The value the room holds for a field of a layer, as it would be written now, and as it is. */
  compare: (layerId: string, field: string) => { now: unknown; held: unknown } | null
  /** The fields of a layer that this app shows another value for than it told the room. */
  followedIn: (layerId: string) => ReadonlySet<string> | undefined
  write: (edit: LocalEdit, scope: EditScope) => void
  /** Whether this app may not write now, as while it shows an earlier version. */
  isPaused: () => boolean
}

/**
 * Makes sure of what follows from a guest's change, such as the route of a connector to a layer the
 * guest moved, or the width of layers bound to a variable. Whatever still differs from the room
 * after a while is written here, for that guest, as far as there is room. It stays as it is on this
 * screen otherwise.
 */
export function createSettler({
  getGraph,
  purse,
  compare,
  followedIn,
  write,
  isPaused
}: SettlerOptions) {
  let redraw: ReturnType<typeof setTimeout> | undefined
  const notes = createNotes(WRITING, settle, () => !isPaused())

  function settle(noted: ReadonlyMap<string, Note>) {
    const graph = getGraph()
    const byCause = new Map<ReadonlySet<string>, Map<string, Set<string>>>()
    for (const [id, { fields, cause }] of noted) {
      const followed = followedIn(id)
      if (!followed || !graph.getNode(id) || cause === OWN_EDIT) continue
      const differing = new Set<string>()
      let bytes = 0
      let again = 0
      for (const field of fields) {
        const values = followed.has(field) ? compare(id, field) : null
        if (!values || isEqual(values.now, values.held)) continue
        differing.add(field)
        bytes += BYTES_PER_FIELD + COPIES * JSON.stringify([values.now]).length
        again += Math.min(beyondField(values.now), beyondField(values.held))
      }
      if (differing.size === 0 || !purse.mayWrite(bytes, cause)) continue
      if (again > 0) purse.payAgain?.(again, cause)
      const key = [...byCause.keys()].find((known) => isEqual(known, cause)) ?? cause
      byCause.set(key, (byCause.get(key) ?? new Map()).set(id, differing))
    }
    for (const [cause, only] of byCause) {
      const edit = createLocalEdit()
      for (const id of only.keys()) edit.changed.add(id)
      write(edit, { cause, only })
    }
  }

  function drawOnceWritable() {
    redraw = undefined
    if (isPaused()) awaitWriting()
    else drawAgain(getGraph())
  }

  function awaitWriting() {
    redraw ??= setTimeout(drawOnceWritable, WRITING.quietMs)
  }

  return {
    note: notes.note,
    /** Has what is drawn for others tried again once this app may write. */
    awaitWriting,
    stop() {
      clearTimeout(redraw)
      notes.stop()
    }
  }
}

/**
 * Has an app that does not keep the room show what the room holds. What it worked out from a change
 * is what everybody is about to see, and nothing more: the room can have got another value since,
 * such as one given by hand.
 */
export function createFollower(show: (fields: LayerFields) => void) {
  return createNotes(SHOWING, (noted) =>
    show(new Map(Array.from(noted, ([id, { fields }]) => [id, fields])))
  )
}
