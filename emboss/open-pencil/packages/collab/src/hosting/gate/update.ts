import {
  boundedDecoder,
  OversizedUpdateError,
  upTo,
  valuesAllowedIn
} from '#collab/room/bounded-update'
import { createDecoder, readVarUint } from 'lib0/decoding'
import * as Y from 'yjs'

import type { EditCost, EditRoom } from '../size/budget'
import { HOST_LIMITS } from '../wire/limits'
import { countCost } from './cost'
import { countGaps, countOwnGaps, move, type Effort } from './effort'
import { endingOf, type Ending } from './history'
import { countPlaces } from './lists'
import { FullError, refuse, RefusalError } from './refusal'

/** A map or text of the document, as far as reading an edit needs to know it. */
type SharedType = Pick<Y.Map<unknown>, '_item' | '_map' | '_start'>

/** Where a value is: a map or a text of the shared document, or one the edit itself makes. */
export interface Place {
  /** Tells containers apart: the root's name, or the client and clock of the item that made it. */
  readonly id: string
  readonly shape: 'map' | 'text'
  /** The root's name and the keys below it, up to this container. */
  readonly path: readonly string[]
  /** What the document no longer holds, or this edit removes: whatever is in there is gone. */
  readonly gone: boolean
  /** The container in the document, or null for one this edit makes. */
  readonly type: SharedType | null
}

/** A container an edit makes, as the value of the key it is made under. */
export class NewContainer {
  constructor(
    readonly id: string,
    readonly shape: 'map' | 'text'
  ) {}
}

/** One key an edit removes, with what the document holds there now. */
export interface Removal {
  readonly place: Place
  readonly key: string
  readonly now: unknown
}

/** One key an edit sets, with what the document holds there now, or undefined. */
export interface Write extends Removal {
  readonly value: unknown
  /**
   * Whether the document holds the value once it has the edit: of values set at the same time Yjs
   * keeps one, and a guest can write one that it will not keep.
   */
  readonly lasts: () => boolean
  /** Whether it was set over what the document holds now, which whoever set it had then seen. */
  readonly follows: boolean
}

export type Reading =
  | {
      readonly kind: 'edit'
      /** The part of the edit the document lacks, which is all that was read. */
      readonly update: Uint8Array
      readonly writes: readonly Write[]
      readonly removals: readonly Removal[]
      /** Texts the edit adds to or takes from, with how many characters it adds. */
      readonly texts: readonly (Pick<Place, 'path'> & { readonly typed: number })[]
      readonly cost: EditCost
    }
  | { readonly kind: 'unchanged' }
  /** It builds on an edit that has not arrived. */
  | { readonly kind: 'early' }
  | { readonly kind: 'refused'; readonly why: string }

type Struct = ReturnType<typeof Y.decodeUpdateV2>['structs'][number]

/** Far past what any client writes; Yjs counts on clocks staying exact numbers. */
const MAX_CLOCK = 2 ** 40
/** An edit from one client: its own changes, or none and only removals. */
const MAX_CLIENTS = 1
const MAX_DEPTH = 16

const idKey = ({ client, clock }: Y.ID) => `${client}:${clock}`

/** How many people's changes an update says it holds, beside removals, told without reading any. */
const announcedClients = (update: Uint8Array): number =>
  readVarUint(new Y.UpdateDecoderV2(createDecoder(update)).restDecoder)

/** Whether an update brings changes other than removals, or cannot be read. */
export function announcesChanges(update: Uint8Array): boolean {
  try {
    return announcedClients(update) > 0
  } catch {
    return true
  }
}

/** Reads an edit as far as one may go, and one that adds something as far as there is room. */
function decode(update: Uint8Array, room: EditRoom | undefined) {
  // The host's document and the other guests take no more than this from it either.
  const most = Math.min(HOST_LIMITS.editValues, valuesAllowedIn(update))
  const fitting = room && announcedClients(update) > 0 ? room.values() : most
  try {
    return Y.decodeUpdateV2(update, boundedDecoder(upTo(Math.min(most, fitting))))
  } catch (error) {
    if (!(error instanceof OversizedUpdateError)) throw error
    if (room && fitting < most) throw new FullError(room.scarcest())
    return refuse('It holds more than one edit may')
  }
}

/** Reads an edit against the document as it is, without applying it. */
export function readEdit(
  ydoc: Y.Doc,
  clientId: number,
  update: Uint8Array,
  roots: ReadonlySet<string>,
  room?: EditRoom
): Reading {
  try {
    if (announcedClients(update) > MAX_CLIENTS) refuse('It carries changes of other people')
    let decoded = decode(update, room)
    const known = Y.getState(ydoc.store, clientId)
    const first = decoded.structs.at(0)
    if (first && first.id.client !== clientId) refuse('It carries changes of someone else')
    if (first && first.id.clock > known) return { kind: 'early' }
    let part = update
    if (first && first.id.clock < known) {
      // What the document has already is left out, so what is judged is what is passed on.
      part = Y.diffUpdateV2(update, Y.encodeStateVector(new Map([[clientId, known]])))
      decoded = Y.decodeUpdateV2(part, boundedDecoder(upTo(Infinity)))
    }
    return createReader(ydoc, clientId, roots, decoded, room?.eachPaid).read(part)
  } catch (error) {
    if (error instanceof FullError) throw error
    if (error instanceof RefusalError) return { kind: 'refused', why: error.message }
    // The decoder throws on bytes that are no update.
    return { kind: 'refused', why: 'It could not be read' }
  }
}

function createReader(
  ydoc: Y.Doc,
  clientId: number,
  roots: ReadonlySet<string>,
  { structs, ds: { clients: deleted } }: ReturnType<typeof Y.decodeUpdateV2>,
  eachPaid: EditRoom['eachPaid'] | undefined
) {
  const known = Y.getState(ydoc.store, clientId)
  /** How many of the edit's own items were come to so far, which run in the order of their clocks. */
  let reached = 0
  const placesOfTypes = new Map<SharedType, Place>()
  /** Where the edit's own items are, in the same order. */
  const placesOfOwn: (Position | null)[] = []
  const effort: Effort = { spent: 0, free: 0 }
  /** Where the edit parts items, each by the client and the clock it parts them before. */
  const parted = new Set<string>()

  /** Where an item is: its container and, in a map, its key; null for one that is gone. */
  interface Position {
    readonly place: Place
    readonly key: string | null
  }

  /** Whether this edit removes an item, all of it. */
  function isRemoved({ client, clock }: Y.ID, length = 1): boolean {
    const ranges = deleted.get(client)
    if (!ranges) return false
    let low = 0
    let high = ranges.length - 1
    while (low <= high) {
      const middle = (low + high) >>> 1
      const range = ranges[middle]
      if (clock < range.clock) high = middle - 1
      else if (clock >= range.clock + range.len) low = middle + 1
      else return clock + length <= range.clock + range.len
    }
    return false
  }

  /** Which of the edit's own items a clock is inside. */
  function indexOfOwn(clock: number): number {
    let low = 0
    let high = reached - 1
    while (low < high) {
      const middle = (low + high + 1) >>> 1
      if (structs[middle].id.clock <= clock) low = middle
      else high = middle - 1
    }
    return reached > 0 ? low : refuse('It refers to changes that are not there')
  }

  function shapeOf(type: SharedType): 'map' | 'text' {
    if (type instanceof Y.Text) return 'text'
    if (type instanceof Y.Map) return 'map'
    return refuse('It changes something of an unknown kind')
  }

  function rootPlace(name: string): Place {
    if (!roots.has(name)) refuse('It changes something of an unknown kind')
    // A root the document has not used yet has no kind; every one of them is a map.
    const type = ydoc.share.get(name)
    if (type && type.constructor !== Y.AbstractType && !(type instanceof Y.Map)) {
      refuse('It changes something of an unknown kind')
    }
    return { id: name, shape: 'map', path: [name], gone: false, type: ydoc.getMap(name) }
  }

  function placeOfType(type: SharedType): Place {
    const found = placesOfTypes.get(type)
    if (found) return found
    const item = type._item
    let place: Place
    if (!item) {
      const root = Array.from(ydoc.share).find(([, held]) => held === type)
      place = rootPlace(root?.[0] ?? '')
    } else {
      const parent = item.parent
      if (!(parent instanceof Y.AbstractType) || item.parentSub === null) {
        return refuse('It changes something of an unknown kind')
      }
      const above = placeOfType(parent)
      place = {
        id: idKey(item.id),
        shape: shapeOf(type),
        path: [...above.path, item.parentSub],
        gone: above.gone || item.deleted || isRemoved(item.id),
        type
      }
    }
    placesOfTypes.set(type, place)
    return place
  }

  /** The container an item of the document or of this edit holds; null for one that is gone. */
  function placeInside(id: Y.ID): Place | null {
    if (id.client === clientId && id.clock >= known) {
      const index = indexOfOwn(id.clock)
      const struct = structs[index]
      if (struct instanceof Y.GC) return null
      if (!(struct instanceof Y.Item)) return refuse('It leaves out changes')
      if (struct.content instanceof Y.ContentDeleted) return null
      if (!(struct.content instanceof Y.ContentType)) return refuse('It puts changes in a value')
      const at = positionOfOwn(index)
      if (!at) return null
      if (at.key === null) return refuse('It puts something in a text')
      if (at.place.path.length >= MAX_DEPTH) return refuse('It nests too deep')
      return {
        id: idKey(struct.id),
        shape: shapeOf(struct.content.type),
        path: [...at.place.path, at.key],
        gone: at.place.gone || isRemoved(struct.id),
        type: null
      }
    }
    const item = hostItem(id)
    if (!item || item.content instanceof Y.ContentDeleted) return null
    if (!(item.content instanceof Y.ContentType)) return refuse('It puts changes in a value')
    return placeOfType(item.content.type)
  }

  /** An item of the document; null for one that was removed with what it was in. */
  function hostItem(id: Y.ID): Y.Item | null {
    if (id.clock >= Y.getState(ydoc.store, id.client)) {
      return refuse('It builds on changes the board does not have')
    }
    const structAt: Y.Item | Y.GC = Y.getItem(ydoc.store, id)
    return structAt instanceof Y.Item ? structAt : null
  }

  function positionOf(id: Y.ID): Position | null {
    if (id.client === clientId && id.clock >= known) return positionOfOwn(indexOfOwn(id.clock))
    const item = hostItem(id)
    if (!item || !(item.parent instanceof Y.AbstractType)) return null
    return { place: placeOfType(item.parent), key: item.parentSub }
  }

  /** Items are placed in the order they were made, so what one builds on is placed before it. */
  function positionOfOwn(index: number): Position | null {
    return index < placesOfOwn.length ? placesOfOwn[index] : refuse('It builds on later changes')
  }

  /** Notes that an item is parted before a clock inside it, which moves what is `behind` it. */
  function part(client: number, clock: number, behind: number) {
    const at = idKey({ client, clock })
    if (parted.has(at)) return
    parted.add(at)
    move(effort, behind)
  }

  /** Has the item a clock is inside of parted there, unless one starts with it. */
  function partBefore(client: number, clock: number) {
    if (client === clientId && clock >= known) {
      const { id, constructor: kind } = structs[indexOfOwn(clock)]
      if (id.clock !== clock && kind === Y.Item) part(client, clock, reached)
      return
    }
    const list = ydoc.store.clients.get(client)
    if (!list || clock >= Y.getState(ydoc.store, client)) return
    const index = Y.findIndexSS(list, clock)
    if (list[index].id.clock !== clock && list[index] instanceof Y.Item)
      part(client, clock, list.length - index)
  }

  /** Has the items parted that an item goes in the middle of. */
  function partAround({ id: { client, clock }, origin, rightOrigin }: Y.Item) {
    // Most items follow on the one before them.
    if (origin && (origin.client !== client || origin.clock !== clock - 1))
      partBefore(origin.client, origin.clock + 1)
    if (rightOrigin) partBefore(rightOrigin.client, rightOrigin.clock)
  }

  function place(item: Y.Item): Position | null {
    const { origin, rightOrigin } = item
    partAround(item)
    if (!origin && !rightOrigin) {
      const parent: unknown = item.parent
      if (typeof parent === 'string') return { place: rootPlace(parent), key: item.parentSub }
      if (!(parent instanceof Y.ID)) return refuse('It changes nothing that is there')
      const inside = placeInside(parent)
      return inside && { place: inside, key: item.parentSub }
    }
    const left = origin && positionOf(origin)
    const right = rightOrigin && positionOf(rightOrigin)
    // Beside something that is gone, the item goes with it.
    if ((origin && !left) || (rightOrigin && !right)) return null
    const at = left ?? right
    if (!at) return null
    if (left && right && (left.place.id !== right.place.id || left.key !== right.key)) {
      return refuse('It joins changes that do not belong together')
    }
    if (at.key !== null && rightOrigin) return refuse('It reorders the history of a value')
    return at
  }

  /** The value an item holds; undefined for one that is removed already. */
  function valueOf(item: Y.Item, { place: at, key }: Position): unknown {
    const { content } = item
    if (content instanceof Y.ContentDeleted) return undefined
    if (at.shape === 'text') {
      if (key === null && content instanceof Y.ContentString) return undefined
      return refuse('It puts something other than characters in a text')
    }
    if (key === null) return refuse('It adds a value without a name')
    if (item.length !== 1 && !isRemoved(item.id, item.length))
      return refuse('It gives one name several values')
    if (content instanceof Y.ContentType) {
      return new NewContainer(idKey(item.id), shapeOf(content.type))
    }
    if (content instanceof Y.ContentAny) return content.arr[0]
    if (content instanceof Y.ContentBinary) return content.content
    return refuse('It holds a value of an unknown kind')
  }

  function currentItem(at: Place, key: string): Y.Item | null {
    const item = at.type?._map.get(key)
    return item && !item.deleted ? item : null
  }

  function currentValue(at: Place, key: string): unknown {
    const item = currentItem(at, key)
    if (!item) return undefined
    return item.content instanceof Y.ContentType
      ? item.content.type
      : item.content.getContent()[item.length - 1]
  }

  /** Where the edit's own changes end. */
  const ownEnd = () => {
    const last = structs.at(-1)
    return last ? last.id.clock + last.length : known
  }

  /** The ranges an edit removes run in order and stay within what is there once it is applied. */
  function checkRanges() {
    for (const [client, ranges] of deleted) {
      const end = client === clientId ? ownEnd() : Y.getState(ydoc.store, client)
      let from = 0
      for (const { clock, len } of ranges) {
        if (len < 1 || clock < from) refuse('It could not be read')
        from = clock + len
        if (!(from <= end)) refuse('It removes something the board does not have')
      }
    }
  }

  /** Every item of the document this edit removes that was there until now. */
  function* removedItems(): Iterable<Y.Item> {
    for (const [client, ranges] of deleted) {
      const list = ydoc.store.clients.get(client)
      const state = Y.getState(ydoc.store, client)
      for (const { clock, len } of ranges) {
        if (!list || clock >= state) break
        for (let index = Y.findIndexSS(list, clock); index < list.length; index++) {
          const struct = list[index]
          if (struct.id.clock >= clock + len) break
          if (!(struct instanceof Y.Item) || struct.deleted) continue
          if (struct.id.clock < clock) part(client, clock, list.length - index)
          const end = clock + len
          if (struct.id.clock + struct.length > end) part(client, end, list.length - index)
          yield struct
        }
      }
    }
  }

  /** Whether what an edit does to a key goes on from what the document holds under it. */
  function follows({ place: at, key, items }: Slot): boolean {
    const latest = at.type?._map.get(key)?.lastId
    const { origin } = items[0]
    return !!origin && origin.client === latest?.client && origin.clock === latest.clock
  }

  function readStructs() {
    const writes: Write[] = []
    const texts = new Map<string, Place>()
    const slots = new Map<string, Slot>()
    const strings = new Map<string, Typed>()
    /** Whether each container stays in the document, by its ID; one of this edit from the start. */
    const lasting = new Map<string, () => boolean>()
    const stays = (container: Place): boolean => {
      const known = lasting.get(container.id)
      if (known) return known()
      const item = container.type?._item
      if (!item) return container.type !== null
      let stayed = false
      if (item.parent instanceof Y.AbstractType && item.parentSub !== null) {
        const above = placeOfType(item.parent)
        stayed = ending(slots.get(slotOf(above, item.parentSub))).outcome === 'kept' && stays(above)
      }
      lasting.set(container.id, () => stayed)
      return stayed
    }
    let next = known
    for (const struct of structs) {
      if (struct instanceof Y.Skip || struct.id.clock !== next) refuse('It leaves out changes')
      if (struct.id.client !== clientId) refuse('It carries changes of someone else')
      if (struct.length < 1) refuse('It could not be read')
      next += struct.length
      if (next > MAX_CLOCK) refuse('It could not be read')
      reached++
      const at = struct instanceof Y.Item ? place(struct) : null
      placesOfOwn.push(at)
      // Yjs takes what goes in something that is gone as gone as well.
      if (!at || !(struct instanceof Y.Item)) continue
      const value = valueOf(struct, at)
      const { place: into, key } = at
      if (into.shape === 'text') {
        const typed = strings.get(into.id)
        if (typed) typed.items.push(struct)
        else strings.set(into.id, { place: into, items: [struct] })
        if (!into.gone) texts.set(into.id, into)
        continue
      }
      if (key === null) return refuse('It adds a value without a name')
      let slot = slots.get(slotOf(into, key))
      if (!slot) slots.set(slotOf(into, key), (slot = { place: into, key, items: [] }))
      slot.items.push(struct)
      if (into.gone || isGone(struct)) continue
      const within = slot
      const lasts = () => ending(within).item === struct && stays(into)
      if (value instanceof NewContainer) lasting.set(value.id, lasts)
      writes.push({
        place: into,
        key,
        value,
        now: currentValue(into, key),
        lasts,
        follows: follows(slot)
      })
    }
    return { writes, texts, slots, strings }
  }

  const isGone = (item: Y.Item) =>
    item.content instanceof Y.ContentDeleted || isRemoved(item.id, item.length)

  /** What becomes of a key the document holds something under. */
  function ending(slot: Slot | undefined): Ending {
    if (!slot) return { outcome: 'kept', item: null }
    const { place: at, key, items } = slot
    return (slot.ending ??= endingOf(items, at.type?._map.get(key) ?? null, isGone, effort))
  }

  /** Tells every item of the document that goes with the edit, whether it says so or not. */
  function eachCleared(
    slots: Iterable<Slot>,
    visit: (item: Y.Item, isInside: boolean) => void
  ): void {
    const clear = (item: Y.Item, isInside: boolean) => {
      visit(item, isInside)
      if (!(item.content instanceof Y.ContentType)) return
      const type: SharedType = item.content.type
      const clearInside = (inner: Y.Item) => {
        if (!inner.deleted && !isRemoved(inner.id, inner.length)) clear(inner, true)
      }
      for (const inner of type._map.values()) clearInside(inner)
      for (let inner = type._start; inner; inner = inner.right) clearInside(inner)
    }
    for (const item of removedItems())
      clear(item, item.parent instanceof Y.AbstractType && placeOfType(item.parent).gone)
    for (const slot of slots) {
      const item = currentItem(slot.place, slot.key)
      if (item && !isRemoved(item.id) && ending(slot).outcome !== 'kept') clear(item, false)
    }
  }

  /** Refuses an edit that would keep Yjs busy for long, here and in everybody's app. */
  function checkEffort(slots: ReadonlyMap<string, Slot>, strings: ReadonlyMap<string, Typed>) {
    for (const { clock, len } of deleted.get(clientId) ?? []) {
      if (clock + len <= known) continue
      if (clock > known) partBefore(clientId, clock)
      if (clock + len < ownEnd()) partBefore(clientId, clock + len)
    }
    for (const { place: at, items } of strings.values())
      countPlaces(items, at.type?._start ?? null, hostItem, effort)
    const lasting = new Set<Struct>()
    for (const slot of slots.values()) {
      const { item } = ending(slot)
      if (item) lasting.add(item)
    }
    const isOver = (item: Y.Item) => {
      const at = placesOfOwn[indexOfOwn(item.id.clock)]
      return at?.key === null ? isGone(item) : !lasting.has(item)
    }
    countOwnGaps(structs, isOver, effort)
    countGaps(ydoc.store, (visit) => eachCleared(slots.values(), visit), effort)
  }

  return {
    read(update: Uint8Array): Reading {
      checkRanges()
      const { writes, texts, slots, strings } = readStructs()
      checkEffort(slots, strings)
      const removals: Removal[] = []
      let removes = false
      // A value set and removed again takes the one it was set over with it.
      for (const slot of slots.values()) {
        const { place: at, key, items } = slot
        if (at.gone) continue
        if (!items.some(isGone) || !currentItem(at, key)) continue
        if (ending(slot).outcome === 'cleared')
          removals.push({ place: at, key, now: currentValue(at, key) })
      }
      for (const item of removedItems()) {
        removes = true
        const parent = item.parent
        if (!(parent instanceof Y.AbstractType)) return refuse('It could not be read')
        const at = placeOfType(parent)
        // Removed along with what it is in, which is judged by itself.
        if (at.gone) continue
        if (item.parentSub === null) {
          texts.set(at.id, at)
          continue
        }
        const key = item.parentSub
        if (ending(slots.get(slotOf(at, key))).outcome !== 'set')
          removals.push({ place: at, key, now: currentValue(at, key) })
      }
      if (structs.length === 0 && !removes) return { kind: 'unchanged' }
      const cost = countCost({
        clientId,
        eachPaid,
        isNewClient: known === 0 && structs.length > 0,
        writes,
        slots: slots.values(),
        strings: strings.values(),
        parted: parted.size,
        isContainer: (value) => value instanceof NewContainer,
        isGone,
        eachCleared
      })
      const changed = Array.from(texts.values(), ({ id, path }) => {
        const typed = strings.get(id)?.items.reduce((sum, item) => sum + item.length, 0) ?? 0
        return { path, typed }
      })
      return { kind: 'edit', update, writes, removals, texts: changed, cost }
    }
  }
}

/** A text an edit adds to, with the items it adds, in the order they were made. */
export interface Typed {
  readonly place: Place
  readonly items: Y.Item[]
}

/** A key an edit sets, with the items it sets there, in the order they were made. */
export interface Slot {
  readonly place: Place
  readonly key: string
  readonly items: Y.Item[]
  ending?: Ending
}

const slotOf = (place: Place, key: string) => `${place.id} ${key}`
