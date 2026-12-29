import * as v from 'valibot'

import { DEFAULT_NUDGE_AMOUNTS, type NudgeAmounts } from '@open-pencil/core'

export type { NudgeAmounts }

export const defaultNudge: NudgeAmounts = { ...DEFAULT_NUDGE_AMOUNTS }

const amountSchema = v.pipe(v.number(), v.finite(), v.gtValue(0))

/** Stored nudge amounts, each falling back to its default. */
export const nudgeSchema = v.fallback(
  v.object({
    small: v.fallback(amountSchema, defaultNudge.small),
    big: v.fallback(amountSchema, defaultNudge.big)
  }),
  () => ({ ...defaultNudge })
)
