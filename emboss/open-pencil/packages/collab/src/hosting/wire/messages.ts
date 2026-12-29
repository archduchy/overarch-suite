import { COLLAB_ACTIONS } from '#collab/room/protocol'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import type * as v from 'valibot'

import { packMessage, unpackMessage, type Packable } from './pack'
import type { GuestControl, HostControl } from './schema'

/** The room channels that travel between guest and host, in the order the wire numbers them. */
const ROOM_ACTIONS = [
  COLLAB_ACTIONS.yjsUpdate,
  COLLAB_ACTIONS.syncStep1,
  COLLAB_ACTIONS.syncReply,
  COLLAB_ACTIONS.awareness,
  COLLAB_ACTIONS.agentPreview
] as const
export type RoomAction = (typeof ROOM_ACTIONS)[number]

/** What a room message carries for the host itself, which has no guest's ID. */
export const HOST_PEER = 'host'

export interface RoomMessage {
  readonly seat: number
  readonly action: RoomAction
  /** Who a message to a guest comes from, and whom one to the host is for; empty for everyone. */
  readonly peer: string
  readonly data: Uint8Array
}

const CONTROL = 0
const ROOM = 1

function encodeMessage(kind: number, write: (encoder: encoding.Encoder) => void): Uint8Array {
  return encoding.encode((encoder) => {
    encoding.writeUint8(encoder, kind)
    write(encoder)
  })
}

export function encodeControl(message: (GuestControl | HostControl) & Packable): Uint8Array {
  return encodeMessage(CONTROL, (encoder) =>
    encoding.writeUint8Array(encoder, packMessage(message))
  )
}

export function encodeRoomMessage({ seat, action, peer, data }: RoomMessage): Uint8Array {
  return encodeMessage(ROOM, (encoder) => {
    encoding.writeVarUint(encoder, seat)
    encoding.writeUint8(encoder, ROOM_ACTIONS.indexOf(action))
    encoding.writeVarString(encoder, peer)
    encoding.writeUint8Array(encoder, data)
  })
}

export type Received<Control> =
  | { readonly kind: 'control'; readonly control: Control }
  | { readonly kind: 'room'; readonly room: RoomMessage }

/**
 * Reads a message from the other side; null for anything that is not one. One about the visit
 * longer than `maxControlBytes` is left packed, as a short one can unpack to millions of values.
 */
export function decodeMessage<Control>(
  schema: v.GenericSchema<unknown, Control>,
  message: Uint8Array,
  maxControlBytes: number
): Received<Control> | null {
  if (message.at(0) === CONTROL) {
    if (message.length > maxControlBytes) return null
    const control = unpackMessage(schema, message.subarray(1))
    return control && { kind: 'control', control }
  }
  if (message.at(0) !== ROOM) return null
  try {
    const decoder = decoding.createDecoder(message.subarray(1))
    const seat = decoding.readVarUint(decoder)
    const action = ROOM_ACTIONS.at(decoding.readUint8(decoder))
    const peer = decoding.readVarString(decoder)
    if (!action) return null
    return {
      kind: 'room',
      room: { seat, action, peer, data: decoding.readTailAsUint8Array(decoder) }
    }
  } catch {
    return null
  }
}

/** Whether a channel of the room is one that travels over a hosted board's connections. */
export function isRoomAction(namespace: string): namespace is RoomAction {
  return (ROOM_ACTIONS as readonly string[]).includes(namespace)
}

/** Messages of which only a client's last one matters. */
export const latestKey = (action: RoomAction, peer: string) =>
  action === COLLAB_ACTIONS.awareness ? `${action} ${peer}` : undefined
