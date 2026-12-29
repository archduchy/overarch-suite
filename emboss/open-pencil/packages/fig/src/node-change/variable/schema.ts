import * as v from 'valibot'

import type { VariableDataEntry } from '@open-pencil/kiwi/fig/codec'

export const guidSchema = v.looseObject({
  sessionID: v.pipe(v.number(), v.integer(), v.minValue(0)),
  localID: v.pipe(v.number(), v.integer(), v.minValue(0))
})
/** How a record names a variable or a collection: by its record, by its library key, or both. */
export const referenceSchema = v.looseObject({
  guid: v.optional(guidSchema),
  assetRef: v.optional(v.looseObject({ key: v.string(), version: v.optional(v.string()) }))
})
/** A value, a variable, or an expression of them, at any depth. */
export const dataSchema: v.GenericSchema<VariableDataEntry> = v.lazy(() =>
  v.looseObject({
    dataType: v.optional(v.string()),
    resolvedDataType: v.optional(v.string()),
    value: v.optional(
      v.looseObject({
        alias: v.optional(referenceSchema),
        mapValue: v.optional(
          v.looseObject({
            values: v.optional(
              v.array(
                v.looseObject({
                  key: v.optional(v.string()),
                  guidKey: v.optional(guidSchema),
                  value: v.optional(dataSchema)
                })
              )
            )
          })
        ),
        colorArrayValue: v.optional(v.looseObject({ colors: v.optional(v.array(dataSchema)) })),
        fontStyleValue: v.optional(
          v.looseObject({
            asString: v.optional(dataSchema),
            asFloat: v.optional(dataSchema),
            asVariations: v.optional(dataSchema)
          })
        ),
        boolValue: v.optional(v.boolean()),
        floatValue: v.optional(v.number()),
        textValue: v.optional(v.string()),
        colorValue: v.optional(
          v.looseObject({ r: v.number(), g: v.number(), b: v.number(), a: v.number() })
        ),
        expressionValue: v.optional(
          v.looseObject({
            expressionFunction: v.string(),
            expressionArguments: v.optional(v.array(dataSchema))
          })
        )
      })
    )
  })
)
