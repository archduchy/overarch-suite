import * as v from 'valibot'

import { nodeIdInputSchema } from '#core/tools/schema'

export const layerIdsSchema = v.pipe(
  v.array(nodeIdInputSchema),
  v.minLength(1),
  v.description('Layer IDs')
)

/** A name with something in it; a pattern, as clients are told a tool's arguments as JSON Schema. */
export const nameSchema = v.pipe(v.string(), v.regex(/\S/))
