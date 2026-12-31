import * as v from 'valibot'

/** A colour as a script writes one. */
export const colorSchema = v.union([
  v.string(),
  v.object({ r: v.number(), g: v.number(), b: v.number(), a: v.number() })
])
