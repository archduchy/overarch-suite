import * as v from 'valibot'

import { MAX_SIDE_WIDTH } from '../stroke-widths/points'

const sideSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(MAX_SIDE_WIDTH))

/** Widths along a line in parts of its weight, half of it on each side of a plain one. */
export const lineProfileSchema = v.object({
  name: v.pipe(v.string(), v.nonEmpty(), v.maxLength(80)),
  widths: v.pipe(
    v.array(
      v.object({
        position: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
        ascent: sideSchema,
        descent: sideSchema
      })
    ),
    v.minLength(1),
    v.maxLength(100)
  )
})

/** The line profiles a document keeps. */
export const lineProfilesSchema = v.pipe(v.array(lineProfileSchema), v.maxLength(200))

export type LineProfile = v.InferOutput<typeof lineProfileSchema>

/** Which layer a drawing tool made, so that the tool finds it again. */
export const drawnPartSchema = v.picklist(['GROUP_OUTLINE', 'INSIDE', 'SHADING'])

export type DrawnPart = v.InferOutput<typeof drawnPartSchema>
