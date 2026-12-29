import * as v from 'valibot'

import { bytesSchema, bytesUpToSchema } from '../wire/pack'
import { INTRODUCTION_ID_BYTES, MAX_INTRODUCTION_BYTES, REFUSALS } from './messages'

const PUBLIC_KEY_BYTES = 65
const SIGNATURE_BYTES = 64

const introductionSchema = bytesSchema(INTRODUCTION_ID_BYTES)
const publicKeySchema = bytesSchema(PUBLIC_KEY_BYTES)

/** A guest asks whether the host is there, then sends how to connect, sealed to the host alone. */
export const guestMessageSchema = v.variant('type', [
  v.object({ type: v.literal('knock'), version: v.number(), introduction: introductionSchema }),
  v.object({
    type: v.literal('offer'),
    introduction: introductionSchema,
    publicKey: publicKeySchema,
    offer: bytesUpToSchema(MAX_INTRODUCTION_BYTES)
  })
])

/** Whether the host takes a guest, signed as the host's. */
export const replySchema = v.variant('kind', [
  v.object({ kind: v.literal('here'), publicKey: publicKeySchema }),
  v.object({ kind: v.literal('refused'), reason: v.picklist(REFUSALS) })
])

/** What the host sends: a packed reply, or its sealed half of the connection. */
export const hostMessageSchema = v.object({
  about: v.picklist(['reply', 'answer']),
  introduction: introductionSchema,
  body: bytesUpToSchema(MAX_INTRODUCTION_BYTES),
  publicKey: publicKeySchema,
  signature: bytesSchema(SIGNATURE_BYTES)
})
