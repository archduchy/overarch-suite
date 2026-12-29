import * as Y from 'yjs'

/**
 * What parts of a shared document take in the memory of the app that holds it, in bytes, measured
 * with Yjs in Chromium and rounded up. The bytes an edit is sent in say nothing of this: a few of
 * them can spell millions of values.
 */
const BYTES = {
  /** One change in the history of a value, which stays when the value goes. */
  change: 200,
  /** The first change under a key, which adds the key to its map. */
  key: 40,
  /** A name nothing else in the document goes by, as an ID is; names of fields are shared. */
  name: 110,
  string: 24,
  number: 23,
  list: 40,
  record: 64,
  field: 8,
  container: 250,
  /** What the editor makes of a layer, beside the values it copies. */
  layer: 5000,
  /** What is remembered of a layer after it is gone. */
  layerId: 1000,
  /** A client that never changed the document before. */
  client: 700,
  /** What saving makes of a paragraph, which takes far more than the line break that ends it. */
  paragraph: 300
} as const

/** The document and the editor's own copy of it each hold every value. */
export const COPIES = 2
/** What is sent of the document beside its text and pictures, for each change and each value. */
const SENT = { change: 8, value: 5 } as const

/** What something takes. */
export interface Cost {
  /** Memory. */
  bytes: number
  /** What it counts for when someone reads it anew (`room/bounded-update.ts`). */
  values: number
  /** Its part, about, of the message by which someone gets the whole board, before packing. */
  sent: number
  /** How many pictures and videos: each is a file of its own in the saved one, however small. */
  pictures: number
  /** The part of `sent` that is in comments, which a saved file holds in one text. */
  comments: number
}

export const noCost = (): Cost => ({ bytes: 0, values: 0, sent: 0, pictures: 0, comments: 0 })

/** The parts of a document that count in ways of their own. */
export interface CountedParts {
  readonly layers: unknown
  readonly pictures: unknown
  readonly comments: unknown
}

export const countedParts = (ydoc: Y.Doc): CountedParts => ({
  layers: ydoc.getMap('nodes'),
  pictures: ydoc.getMap('images'),
  comments: ydoc.getMap('commentThreads')
})

const NOT_LATIN = /[^\0-\u00ff]/
const NOT_PLAIN = /[^\0-\u007f]/
/** Control characters that JSON spells in six, unlike a tab or the end of a line. */
// oxlint-disable-next-line no-control-regex -- control characters are what it looks for.
const SPELLED_OUT = /[\0-\u0007\u000b\u000e-\u001f]/

/**
 * How many characters more a text is once it is spelled as JSON, as much of a saved file is. One
 * text holds half a billion of them at most, and a file with a longer one could not be saved.
 */
function spelledOut(text: string): number {
  if (!SPELLED_OUT.test(text)) return 0
  let more = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code < 0x20 && (code < 8 || code === 11 || code > 13)) more += 5
  }
  return more
}

/** How many characters of a text are sent in more than one byte. */
function countNotPlain(text: string): number {
  if (!NOT_PLAIN.test(text)) return 0
  let count = 0
  for (let at = 0; at < text.length; at++) if (text.charCodeAt(at) > 0x7f) count++
  return count
}

function countLineBreaks(text: string): number {
  let count = 0
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++
  return count
}

/** How many characters without a line break take as much as a text. */
export const plainLength = (text: string): number =>
  text.length + (countLineBreaks(text) * BYTES.paragraph) / (2 * COPIES)

/** Adds what a string takes: two bytes for each character unless all are in the oldest set. */
function addText(cost: Cost, value: string, copies = 1): void {
  const isPlain = !NOT_PLAIN.test(value)
  const width = isPlain || !NOT_LATIN.test(value) ? 1 : 2
  cost.bytes += copies * (BYTES.string + value.length * width)
  cost.bytes += countLineBreaks(value) * BYTES.paragraph
  cost.sent += value.length * (isPlain ? 1 : width + 1) + spelledOut(value)
}

/** Adds what a plain value takes, in every copy there is of it. */
export function addValue(cost: Cost, value: unknown): void {
  cost.values++
  cost.sent += SENT.value
  if (typeof value === 'string') addText(cost, value, COPIES)
  else if (Array.isArray(value)) {
    cost.bytes += COPIES * BYTES.list
    for (const item of value as unknown[]) addValue(cost, item)
  } else if (value instanceof Uint8Array) {
    cost.bytes += COPIES * (BYTES.list + value.length)
    cost.sent += value.length
  } else if (typeof value === 'object' && value !== null) {
    cost.bytes += COPIES * BYTES.record
    for (const field of Object.keys(value)) {
      cost.bytes += COPIES * Math.max(BYTES.field, field.length)
      cost.sent += field.length
      addValue(cost, Reflect.get(value, field))
    }
  } else cost.bytes += COPIES * BYTES.number
}

/** Adds what a new map or text takes before anything is in it. */
export function addContainer(cost: Cost, isLayer: boolean): void {
  cost.bytes += BYTES.container + (isLayer ? BYTES.layer : 0)
}

export function addCharacters(cost: Cost, characters: string): void {
  cost.bytes += COPIES * characters.length * 2
  cost.sent += characters.length + 2 * countNotPlain(characters) + spelledOut(characters)
}

/** Where a change is: directly in a part of the document, in a record of one, or further down. */
export interface Spot {
  readonly key: string | null
  /** Containers around it, a part of the document counting as the first. */
  readonly depth: number
  readonly isLayer: boolean
  /** Whether nothing was under the key before it. */
  readonly isFirst: boolean
}

/** What a change to a value counts for in reading an update. */
const CHANGE_VALUES = 4
/** Fields of records have names that all of them share. */
const FIELDS_DEPTH = 2

/** Adds what `changes` changes in a row take, whatever they set, for as long as their map lasts. */
export function addHistory(
  cost: Cost,
  { key, depth, isLayer, isFirst }: Spot,
  changes: number
): void {
  cost.bytes += BYTES.change * changes
  cost.values += CHANGE_VALUES * changes
  cost.sent += SENT.change * changes
  if (!isFirst || key === null) return
  addText(cost, key)
  cost.bytes += BYTES.key + (depth === FIELDS_DEPTH ? 0 : BYTES.name)
  if (isLayer) cost.bytes += BYTES.layerId
}

/** Adds what `parts` more items in the history of a text take, as edits inside it part others. */
export function addParts(cost: Cost, parts: number): void {
  cost.bytes += BYTES.change * parts
  cost.values += CHANGE_VALUES * parts
  cost.sent += SENT.change * parts
}

export function addClient(cost: Cost): void {
  cost.bytes += BYTES.client
}

type ItemParent = Y.AbstractType<unknown>
const parentOf = (item: Y.Item) => (item.parent instanceof Y.AbstractType ? item.parent : null)

function depthOf(parent: ItemParent): number {
  const above = parent._item && parentOf(parent._item)
  if (!above) return 1
  return above._item ? FIELDS_DEPTH + 1 : FIELDS_DEPTH
}

/** Whether an item of a text goes on where another ends, so Yjs can make one item of the two. */
export const goesOn = (left: Y.Item, right: Y.Item): boolean =>
  right.origin !== null &&
  Y.compareIDs(right.origin, left.lastId) &&
  Y.compareIDs(right.rightOrigin, left.rightOrigin) &&
  right.id.client === left.id.client &&
  right.id.clock === left.id.clock + left.length

/** Whether an item of a text is one with the item before it, or is a moment after an edit. */
export const isJoined = (item: Y.Item): boolean =>
  item.left !== null && item.left.deleted === item.deleted && goesOn(item.left, item)

/** Which of the changes, or characters, an item stands for are meant. */
export interface ItemRange {
  readonly start: number
  readonly end: number
}

/** Adds what an item of the document takes beside its content. */
export function addItemHistory(
  cost: Cost,
  item: Y.Item,
  { layers }: CountedParts,
  { start, end }: ItemRange = { start: 0, end: item.length }
): void {
  const parent = parentOf(item)
  if (!parent) return
  const { parentSub: key, origin } = item
  // Yjs makes one item of those of a run, a moment after an edit.
  if (key === null && (start > 0 || isJoined(item))) return
  const spot = {
    key,
    depth: key === null || origin ? 0 : depthOf(parent),
    isLayer: parent === layers,
    isFirst: origin === null && start === 0
  }
  // Changes of one key that are over become one item, which others may still part again.
  addHistory(cost, spot, key === null ? 1 : end - start)
}

/** Whether an item is anywhere in a part of the document. */
function isIn(item: Y.Item, part: unknown): boolean {
  let parent = parentOf(item)
  while (parent?._item) parent = parentOf(parent._item)
  return parent === part
}

/** Adds what an item of the document holds, which goes with it. */
export function addItemContent(
  cost: Cost,
  item: Y.Item,
  { layers, pictures, comments }: CountedParts,
  range?: ItemRange
): void {
  const { content } = item
  if (!content.isCountable()) return
  const { sent } = cost
  if (content instanceof Y.ContentAny) {
    const values = range ? content.arr.slice(range.start, range.end) : content.arr
    for (const value of values) addValue(cost, value)
  }
  if (content instanceof Y.ContentBinary) addValue(cost, content.content)
  else if (content instanceof Y.ContentString)
    addCharacters(cost, content.str.slice(range?.start, range?.end))
  else if (content instanceof Y.ContentType) addContainer(cost, item.parent === layers)
  if (item.parent === pictures) cost.pictures++
  if (cost.sent !== sent && isIn(item, comments)) cost.comments += cost.sent - sent
}
