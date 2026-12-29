/** The most one message on the introduction service holds. */
export const MAX_INTRODUCTION_BYTES = 32 * 1024
/** Names one try of one guest, so answers find the guest that asked and repeats are told apart. */
export const INTRODUCTION_ID_BYTES = 16

/** What the host says to a guest it does not connect to. */
export const REFUSALS = ['replaced', 'removed', 'limits', 'full', 'version', 'ended'] as const
export type Refusal = (typeof REFUSALS)[number]

/** What the sealed descriptions of a connection are bound to. */
export const OFFER_PURPOSE = 'offer'
export const ANSWER_PURPOSE = 'answer'
