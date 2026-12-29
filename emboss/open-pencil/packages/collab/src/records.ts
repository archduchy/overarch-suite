import { isEqual, isPlainObject } from 'es-toolkit'
import * as Y from 'yjs'

/**
 * Records in a room by id, as variables and collections are. Each record is a map of its fields,
 * so peers changing different fields of one record both keep theirs.
 */
export type YRecords = Y.Map<Y.Map<unknown>>

/** A room map that holds one record's fields, as a layer's or a variable's does. */
export type YFields = Pick<Y.Map<unknown>, 'delete' | 'get' | 'has' | 'keys' | 'set'>

type WriteOptions = {
  /**
   * Fields that hold a map of their own, keyed by id or mode, written field by field in turn, so
   * peers changing different entries of one field both keep theirs.
   */
  nested?: ReadonlySet<string>
  /** Whether fields `record` lacks are removed from the room; false leaves them as they are. */
  drop?: boolean
}

/**
 * Writes the fields of `record` that differ from what the room holds, as a peer sends its edit:
 * a field another peer changed meanwhile keeps that change unless this record changes it too.
 */
export function writeRecord(
  target: YFields,
  record: object,
  { nested, drop = true }: WriteOptions = {}
): void {
  const fields = new Map<string, unknown>(Object.entries(record))
  if (drop) {
    // Collected first: deleting from a Yjs map while iterating its keys skips some.
    for (const key of Array.from(target.keys())) if (!fields.has(key)) target.delete(key)
  }
  for (const [key, value] of fields) {
    if (nested?.has(key) && isPlainObject(value)) {
      let entries = target.get(key)
      if (!(entries instanceof Y.Map)) {
        entries = new Y.Map<unknown>()
        target.set(key, entries)
      }
      writeRecord(entries as Y.Map<unknown>, value, { drop })
      continue
    }
    if (value === undefined) {
      if (target.has(key)) target.delete(key)
    } else if (!isEqual(target.get(key), value)) target.set(key, structuredClone(value))
  }
}

/** Writes `records` that differ from `sent` into the room, and removes those gone since. */
export function writeChanges<T extends object>(
  target: YRecords,
  records: ReadonlyMap<string, T>,
  sent: ReadonlyMap<string, T>,
  options?: Omit<WriteOptions, 'drop'>
): void {
  for (const id of sent.keys()) if (!records.has(id)) target.delete(id)
  for (const [id, record] of records) {
    if (isEqual(sent.get(id), record)) continue
    let ymap = target.get(id)
    if (!ymap) {
      ymap = new Y.Map<unknown>()
      target.set(id, ymap)
    }
    writeRecord(ymap, record, options)
  }
}

type Fields = Record<string, unknown>

const fieldsOf = (record: object): Fields => Object.fromEntries(Object.entries(record))

/**
 * `value`, a record as the room now holds it, but for the fields of `mine` that differ from what
 * was `sent` last. Those of `nested` fields count one by one.
 */
function withUnsentFields(
  value: Readonly<Fields>,
  mine: Readonly<Fields>,
  sent: Readonly<Fields>,
  nested: ReadonlySet<string>
): Fields {
  const merged = { ...value }
  for (const key of new Set([...Object.keys(mine), ...Object.keys(sent)])) {
    const [here, before] = [mine[key], sent[key]]
    if (isEqual(here, before)) continue
    if (nested.has(key) && isPlainObject(value[key]) && isPlainObject(here)) {
      const known = isPlainObject(before) ? before : {}
      merged[key] = withUnsentFields(value[key], here, known, nested)
    } else if (here === undefined) Reflect.deleteProperty(merged, key)
    else merged[key] = here
  }
  return merged
}

/**
 * Takes a record as the room now holds it into `target`, but for what changed there since it was
 * `sent`, and has it known as sent. It is set in place where it exists, as views may hold it, as
 * undo does.
 */
export function takeChanges<T extends object>(
  target: Map<string, T>,
  sent: Map<string, T>,
  id: string,
  value: T,
  nested: ReadonlySet<string>
): void {
  const mine = target.get(id)
  const before = sent.get(id)
  // The room's own lists are not to be changed from here, as an edit would.
  sent.set(id, structuredClone(value))
  if (!mine) {
    target.set(id, structuredClone(value))
    return
  }
  const taken = fieldsOf(value)
  const merged = before ? withUnsentFields(taken, fieldsOf(mine), fieldsOf(before), nested) : taken
  for (const key of Object.keys(mine))
    if (!Object.hasOwn(merged, key)) Reflect.deleteProperty(mine, key)
  Object.assign(mine, structuredClone(merged))
}

/** The ids of records an event batch on `records` added, changed, or removed. */
export function changedIds(records: YRecords, events: Y.YEvent<Y.Map<unknown>>[]): Set<string> {
  const ids = new Set<string>()
  for (const event of events) {
    if (event.target === records) {
      for (const key of event.changes.keys.keys()) ids.add(key)
      continue
    }
    const [id] = event.path
    if (typeof id === 'string') ids.add(id)
  }
  return ids
}
