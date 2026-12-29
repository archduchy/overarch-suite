import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { isPlainObject } from 'es-toolkit/predicate'

/** Half of a hash is far more than anyone can find two values for. */
const HASH_BYTES = 16
/** What is as short as its fingerprint would be is kept as it is. */
const SHORT = HASH_BYTES * 2

/** How much is spelled out before it goes into the hash. */
const PIECE = 8192

/** Stands for a plain value, and is the same only for equal ones; short however large it is. */
export function fingerprint(value: unknown): string {
  const hash = sha256.create()
  let text = ''
  const take = () => {
    hash.update(utf8ToBytes(text))
    text = ''
  }
  function spell(part: unknown): void {
    if (text.length > PIECE) take()
    if (part instanceof Uint8Array) {
      text += `bytes ${part.length} `
      take()
      hash.update(part)
    } else if (Array.isArray(part)) {
      text += `list ${part.length} `
      for (const item of part) spell(item)
    } else if (isPlainObject(part)) {
      const keys = Object.keys(part).sort()
      text += `record ${keys.length} `
      for (const key of keys) {
        spell(key)
        spell(part[key])
      }
      // This writes out half a surrogate pair, which bytes of UTF-8 cannot hold.
    } else text += `${typeof part === 'string' ? JSON.stringify(part) : String(part)} `
  }
  spell(value)
  take()
  return bytesToHex(hash.digest().subarray(0, HASH_BYTES))
}

/** A name to remember in place of `text`, which can be of any length. */
export const shortName = (text: string): string => (text.length < SHORT ? text : fingerprint(text))

/**
 * Fingerprints of the values things had before, for as many as `each` for one of them and `all`
 * together. Guests decide how many there are and how large, and what they change over and over
 * takes no room on the board, so what is kept of it has an end of its own. The oldest goes first.
 */
export function createRecent({ each, all }: { each: number; all: number }) {
  const kept = new Map<string, readonly string[]>()
  let count = 0
  return {
    has: (key: string, print: string): boolean => kept.get(key)?.includes(print) ?? false,
    holdsAny: (key: string): boolean => kept.has(key),
    add(key: string, print: string) {
      const before = kept.get(key) ?? []
      if (before.includes(print)) return
      const after = [...before, print].slice(-each)
      count += after.length - before.length
      kept.delete(key)
      kept.set(key, after)
      for (const [oldest, prints] of kept) {
        if (count <= all) return
        kept.delete(oldest)
        count -= prints.length
      }
    }
  }
}
export type Recent = ReturnType<typeof createRecent>
