import { omitBy, pickBy } from 'es-toolkit'
import { isEqual, isPlainObject } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { SourceMetadata } from '@open-pencil/scene-graph'

import { sourceSchema } from './schema'

/**
 * What the host's file can hold, which its app knows and a board does not: a guest may put into
 * the document only what a save of it can write.
 */
export interface FileValues {
  /** What a layer kept of its file with only what a save can write; `source` itself if all. */
  storableSource(source: SourceMetadata): SourceMetadata
  /** Whether a save can write a kept expression, one the app does not evaluate. */
  isStorableExpression(value: Record<string, unknown>): boolean
}

/**
 * What a layer kept of its file with only what the host's file can hold, or `source` itself where
 * it has nothing else. A value the document already `held` in its place stays: an edit to the
 * layer sends the whole of it again, and whoever makes it did not put that value there.
 */
export function keptWithinFile(
  source: SourceMetadata,
  held: unknown,
  file: FileValues
): SourceMetadata {
  const storable = file.storableSource(source)
  if (storable === source) return source
  const fig: unknown = source.fig
  const before = isPlainObject(held) && isPlainObject(held.fig) ? held.fig : {}
  if (!isPlainObject(fig)) return storable
  const asBefore = (now: unknown, then: unknown) =>
    isPlainObject(now) && isPlainObject(then)
      ? pickBy(now, (value, key) => Object.hasOwn(then, key) && isEqual(value, then[key]))
      : {}
  const kept = {
    ...storable,
    fig: {
      ...storable.fig,
      ...asBefore(fig, before),
      rawNodeFields: {
        ...storable.fig.rawNodeFields,
        ...asBefore(fig.rawNodeFields, before.rawNodeFields)
      }
    }
  }
  if (isEqual(kept, source)) return source
  return v.is(sourceSchema, kept) ? kept : storable
}

/**
 * What a layer kept of its file without the numbers that are none, which reading some files leaves
 * in its layout, or `source` itself without any.
 */
export function withoutOddNumbers(source: SourceMetadata): SourceMetadata {
  const { layout } = source.fig
  const isOdd = (value: unknown) => typeof value === 'number' && !Number.isFinite(value)
  if (!layout || !Object.values(layout).some(isOdd)) return source
  return { ...source, fig: { ...source.fig, layout: omitBy(layout, isOdd) } }
}

/** Ends a string in a file, so the rest of the text would be read as something else. */
const NULL_CHARACTER = '\0'
const REPLACEMENT = '\uFFFD'

/** Whether a string anywhere in plain data, a name in it too, holds a null character. */
export function holdsNull(value: unknown): boolean {
  if (typeof value === 'string') return value.includes(NULL_CHARACTER)
  if (Array.isArray(value)) return value.some(holdsNull)
  if (!isPlainObject(value)) return false
  return Object.entries(value).some(
    ([key, item]) => key.includes(NULL_CHARACTER) || holdsNull(item)
  )
}

/** Plain data with each null character replaced as a save would, or `value` itself without any. */
export function withoutNulls<T>(value: T): T
export function withoutNulls(value: unknown): unknown {
  if (!holdsNull(value)) return value
  if (typeof value === 'string') return value.replaceAll(NULL_CHARACTER, REPLACEMENT)
  if (Array.isArray(value)) return value.map((item: unknown) => withoutNulls(item))
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key.replaceAll(NULL_CHARACTER, REPLACEMENT),
      withoutNulls(item)
    ])
  )
}

/** Whether a well formed value is one that a variable of `type` can hold. */
export function fitsVariable(value: unknown, type: unknown, file: FileValues): boolean {
  switch (typeof value) {
    case 'number':
      return type === 'FLOAT' || type === 'TIMING'
    case 'boolean':
      return type === 'BOOLEAN'
    case 'string':
      return type === 'STRING'
  }
  if (!isPlainObject(value)) return false
  // What the other variable holds is its own matter, and it may be of any type or gone.
  if ('aliasId' in value) return true
  if (value.expression === 'FORMULA') return value.type === type
  if (value.expression === 'UNSUPPORTED') {
    return isPlainObject(value.value) && file.isStorableExpression(value.value)
  }
  return type === ('easing' in value ? 'EASING' : 'COLOR')
}
