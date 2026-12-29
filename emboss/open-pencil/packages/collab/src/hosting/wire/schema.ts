import * as v from 'valibot'

import { REFUSALS } from '../introduction/messages'
import { INVITE_SECRET_BYTES } from '../link'
import { bytesSchema } from './pack'

/** The longest name a guest may send; the host shortens it further. */
const MAX_SENT_NAME = 200

const idSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(64))
const countSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(0))
const roleSchema = v.picklist(['edit', 'view'])

const channelSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const colorSchema = v.object({
  r: channelSchema,
  g: channelSchema,
  b: channelSchema,
  a: channelSchema
})

const membershipSchema = v.object({
  id: idSchema,
  name: v.string(),
  role: roleSchema,
  mayKeepCopy: v.boolean(),
  hostName: v.string(),
  /** Hosts from before colors were handed out send none. */
  color: v.optional(colorSchema)
})

/**
 * What a guest tells the host. A `seat` numbers each time the guest opens the board, so what it
 * sent before opening it anew is told apart; `board` numbers the host's documents likewise.
 */
export const guestControlSchema = v.variant('type', [
  v.object({
    type: v.literal('hello'),
    version: v.number(),
    name: v.pipe(v.string(), v.maxLength(MAX_SENT_NAME)),
    /** Whether it takes boards past `OLD_GUEST_BOARD_LIMITS`; apps up to 1.0.1 do not say. */
    largeBoards: v.optional(v.boolean())
  }),
  v.object({
    type: v.literal('open'),
    seat: countSchema,
    board: countSchema,
    clientId: countSchema
  }),
  v.object({ type: v.literal('close'), seat: countSchema }),
  v.object({ type: v.literal('leave') })
])
export type GuestControl = v.InferOutput<typeof guestControlSchema>

export const hostControlSchema = v.variant('type', [
  v.object({ type: v.literal('door') }),
  v.object({
    type: v.literal('welcome'),
    me: membershipSchema,
    /** What brings this guest back without asking at the door again. */
    ticket: bytesSchema(INVITE_SECRET_BYTES)
  }),
  v.object({ type: v.literal('me'), me: membershipSchema }),
  /** The document the host has open, or 0 while it has none. */
  v.object({ type: v.literal('board'), board: countSchema }),
  /** The other guests with the board open. */
  v.object({ type: v.literal('peers'), seat: countSchema, peers: v.array(idSchema) }),
  v.object({
    type: v.literal('reload'),
    seat: countSchema,
    reason: v.picklist(['edit-refused', 'view-only'])
  }),
  /** Why the `reload` that follows: a board had no room for the edit. Apps up to 1.0.1 skip it. */
  v.object({
    type: v.literal('full'),
    seat: countSchema,
    reason: v.picklist(['board', 'guests', 'you', 'instances'])
  }),
  /** How full the board is, and what this guest can still add. Apps up to 1.0.1 skip it. */
  v.object({
    type: v.literal('room'),
    seat: countSchema,
    left: v.pipe(v.number(), v.minValue(0)),
    fullness: v.pipe(v.number(), v.minValue(0)),
    share: v.pipe(v.number(), v.minValue(0))
  }),
  v.object({ type: v.literal('over'), reason: v.picklist([...REFUSALS, 'declined']) })
])
export type HostControl = v.InferOutput<typeof hostControlSchema>
