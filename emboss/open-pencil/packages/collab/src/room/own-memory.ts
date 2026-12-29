import { isPlainObject } from 'es-toolkit/predicate'

/** Below this, engines copy a part of a string rather than point into the whole. */
const SHORTEST_PART = 13

/**
 * A string with memory of its own. A part of a longer string keeps all of that in memory for as
 * long as it is held, as the ID of a layer would the whole edit it came with.
 */
export function ownText(text: string): string {
  if (text.length < SHORTEST_PART) return text
  // This writes every character out, half a surrogate pair too, which bytes of UTF-8 cannot hold.
  // eslint-disable-next-line unicorn/prefer-structured-clone -- a clone may share the characters.
  const copy: unknown = JSON.parse(JSON.stringify(text))
  return typeof copy === 'string' ? copy : text
}

/** The same for bytes, which would keep the whole message they are a part of. */
export const ownBytes = (bytes: Uint8Array): Uint8Array =>
  bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()

/** The same for all bytes in a value; its strings have been read one by one. */
export function withOwnBytes(value: unknown): unknown {
  if (value instanceof Uint8Array) return ownBytes(value)
  if (Array.isArray(value)) return value.map(withOwnBytes)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withOwnBytes(item)]))
}
