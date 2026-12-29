import { isPlainObject } from 'es-toolkit'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'

import type { Color } from '@open-pencil/scene-graph/primitives'

import { HOST_LIMITS } from '../wire/limits'

/** People also pass on that others left; more entries than people are not presence. */
const MAX_ENTRIES = 64
const MAX_DEPTH = 8
/** Keys that change an object itself when copied into one. */
export const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

/** A copy of parsed JSON without keys that could reach an object's prototype; undefined past the depth. */
function plainCopy(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return undefined
  if (Array.isArray(value)) return value.map((item) => plainCopy(item, depth + 1))
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !UNSAFE_KEYS.has(key))
      .map(([key, item]) => [key, plainCopy(item, depth + 1)])
  )
}

export interface GuestPresence {
  /** The presence as everyone else gets it. */
  readonly update: Uint8Array
  /** What it says, or null once the guest has none. */
  readonly state: Record<string, unknown> | null
}

/**
 * What a guest says of itself: only its own client's entry, only plain data, and always under the
 * name and in the color the host gave it. Null for anything else, which is dropped.
 */
export function readGuestPresence(
  data: Uint8Array,
  clientId: number,
  name: string,
  color?: Color
): GuestPresence | null {
  if (data.length > HOST_LIMITS.presenceBytes) return null
  try {
    const decoder = decoding.createDecoder(data)
    const count = decoding.readVarUint(decoder)
    if (count > MAX_ENTRIES) return null
    for (let index = 0; index < count; index++) {
      const client = decoding.readVarUint(decoder)
      const clock = decoding.readVarUint(decoder)
      const text = decoding.readVarString(decoder)
      if (client !== clientId) continue
      const said: unknown = plainCopy(JSON.parse(text))
      if (said !== null && !isPlainObject(said)) return null
      const state = said && {
        ...said,
        user: {
          ...(isPlainObject(said.user) ? said.user : {}),
          name,
          ...(color && { color })
        }
      }
      const update = encoding.encode((encoder) => {
        encoding.writeVarUint(encoder, 1)
        encoding.writeVarUint(encoder, client)
        encoding.writeVarUint(encoder, clock)
        encoding.writeVarString(encoder, JSON.stringify(state))
      })
      return { update, state }
    }
    return null
  } catch {
    return null
  }
}
