import * as decoding from 'lib0/decoding'
import * as Y from 'yjs'

import { ownBytes, ownText, withOwnBytes } from './own-memory'

/** How deep a value may hold others; past this, reading it runs out of stack. */
const MAX_DEPTH = 100
/** What lib0 marks a value holding others with, and one holding bytes or characters. */
const KIND = { bytes: 116, list: 117, record: 118, text: 119 } as const
/** The kinds of content no document here uses: old JSON lists, and documents within a document. */
const UNUSED_CONTENT: ReadonlySet<number> = new Set([2, 9])
const CONTENT_BITS = 31
/** What a change counts for beside the value in it, as it takes that much more memory. */
const CHANGE_COST = 4
/** How much is asked for at once: little at first, as most edits are small. */
const FIRST_SHARE = 16
const LARGEST_SHARE = 8192
/** Names of fields come again with every layer, so short strings are used again: this many. */
const NAMES = { most: 1000, length: 64 } as const

/** Thrown while reading an update that spells more than its reader takes. */
export class OversizedUpdateError extends Error {
  override name = 'OversizedUpdateError'
}

function skip(decoder: decoding.Decoder, bytes: number) {
  if (decoder.pos + bytes > decoder.arr.length) throw new Error('The update ends too early')
  decoder.pos += bytes
}

/**
 * The changes and values one update may spell. A few bytes can spell so many that reading them
 * takes minutes and all the memory there is. What the app writes comes to about one for every
 * four bytes, and any value takes at least one, so far more than that is no document's.
 * The exception is a layer dragged while offline: half an hour of it, each change like the last,
 * pack into a few hundred bytes, which is what the base is for.
 */
const UPDATE_VALUES = { base: 1_000_000, perByte: 2, most: 16_000_000 } as const
export const valuesAllowedIn = ({ length }: Uint8Array): number =>
  Math.min(UPDATE_VALUES.most, UPDATE_VALUES.base + length * UPDATE_VALUES.perByte)

/** Allows `most` in all, for a reader with no allowance to spend from. */
export function upTo(most: number): (amount: number) => boolean {
  let left = most
  return (amount) => (left -= amount) >= 0
}

/**
 * A decoder that gives up once `allows` has no more for the changes, removals, and values an
 * update spells. Each is counted before it is built: two bytes spell an empty record, which takes
 * thirty times that in memory, and a repeated change takes none at all.
 *
 * What it reads has memory of its own. Yjs would have an ID or a picture point into the update it
 * came with, which then stays in memory for as long as they do, also what was long deleted.
 */
export function boundedDecoder(allows: (amount: number) => boolean): typeof Y.UpdateDecoderV2 {
  return class BoundedDecoder extends Y.UpdateDecoderV2 {
    #left = 0
    #share = FIRST_SHARE
    /** Whether the value counted last holds bytes. */
    #holdsBytes = false
    readonly #names = new Map<string, string>()

    #own(text: string): string {
      if (text.length > NAMES.length) return ownText(text)
      const known = this.#names.get(text)
      if (known !== undefined) return known
      const own = ownText(text)
      if (this.#names.size < NAMES.most) this.#names.set(own, own)
      return own
    }

    #spend(amount = 1) {
      this.#left -= amount
      if (this.#left >= 0) return
      if (!allows(this.#share)) throw new OversizedUpdateError('The update spells too many values')
      this.#left += this.#share
      this.#share = Math.min(LARGEST_SHARE, this.#share * 2)
    }

    /** Moves past a value, counting it and all it holds. */
    #pass(depth: number) {
      this.#spend()
      if (depth > MAX_DEPTH) throw new OversizedUpdateError('The update nests too deep')
      const decoder = this.restDecoder
      const kind = decoder.arr.at(decoder.pos)
      if (kind === KIND.list || kind === KIND.record) {
        skip(decoder, 1)
        const length = decoding.readVarUint(decoder)
        for (let index = 0; index < length; index++) {
          if (kind === KIND.record) skip(decoder, decoding.readVarUint(decoder))
          this.#pass(depth + 1)
        }
      } else if (kind === KIND.bytes || kind === KIND.text) {
        if (kind === KIND.bytes) this.#holdsBytes = true
        skip(decoder, 1)
        skip(decoder, decoding.readVarUint(decoder))
      } else decoding.readAny(decoder)
    }

    #count() {
      const start = this.restDecoder.pos
      this.#holdsBytes = false
      this.#pass(0)
      this.restDecoder.pos = start
    }

    override readAny() {
      this.#count()
      const value: unknown = super.readAny()
      return this.#holdsBytes ? withOwnBytes(value) : value
    }

    override readBuf() {
      return ownBytes(super.readBuf())
    }

    override readString() {
      return this.#own(super.readString())
    }

    override readKey() {
      return this.#own(super.readKey())
    }

    override readJSON() {
      this.#count()
      const value: unknown = super.readJSON()
      return this.#holdsBytes ? withOwnBytes(value) : value
    }

    override readInfo() {
      this.#spend(CHANGE_COST)
      const info = super.readInfo()
      if (UNUSED_CONTENT.has(info & CONTENT_BITS))
        throw new Error('The update holds unknown content')
      return info
    }

    override resetDsCurVal() {
      this.#spend()
      super.resetDsCurVal()
    }

    override readDsClock() {
      this.#spend()
      return super.readDsClock()
    }
  }
}
