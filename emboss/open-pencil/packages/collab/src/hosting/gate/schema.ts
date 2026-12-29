import { isPlainObject } from 'es-toolkit/predicate'
import * as v from 'valibot'

import { finiteNumberSchema, vectorSchema } from '@open-pencil/scene-graph/primitives'

export const recordSchema = v.custom<Record<string, unknown>>(isPlainObject)

/** What a layer kept of its file, with every part of it in place; what each holds is the file's. */
export const sourceSchema = v.looseObject({
  format: v.nullable(v.literal('fig')),
  id: v.nullable(v.string()),
  orderKey: v.nullable(v.string()),
  editedFields: v.array(v.string()),
  fig: v.looseObject({
    rawSize: v.nullable(vectorSchema),
    rawTransform: v.nullable(recordSchema),
    rawNodeFields: recordSchema,
    layout: v.nullable(recordSchema),
    symbolOverrides: v.array(recordSchema),
    componentPropAssignments: v.array(recordSchema),
    hiddenSlotAssignments: v.array(recordSchema),
    derivedSymbolData: v.array(recordSchema),
    derivedSymbolDataLayoutVersion: v.nullable(finiteNumberSchema),
    uniformScaleFactor: v.nullable(finiteNumberSchema)
  })
})
