import * as v from 'valibot'

import { recipeSchema } from '@open-pencil/scene-graph/pictures'

/** Where a painted layer was, for one the reopened document does not have. */
const placeSchema = v.object({
  page: v.string(),
  name: v.string(),
  x: v.number(),
  y: v.number(),
  width: v.number(),
  height: v.number()
})

/** From here on a painted layer shows `name`: a state of the journal, a stored image, or nothing. */
const showsSchema = v.object({
  kind: v.literal('shows'),
  node: v.string(),
  name: v.nullable(v.string()),
  /**
   * How that picture is made, in the same note, so one never comes back without the other. Its
   * own pixels are not in the journal then: they are made again from those of the recipe.
   */
  recipe: v.optional(recipeSchema),
  /** What it showed before its first note. */
  before: v.optional(v.string()),
  recipeBefore: v.optional(recipeSchema),
  /** The name its pixels give it, kept when the state itself is left out. */
  content: v.optional(v.string()),
  /** The same for `before`. */
  contentBefore: v.optional(v.string()),
  place: v.optional(placeSchema)
})

/** Everything noted up to here is in the document's own file. */
const savedSchema = v.object({ kind: v.literal('saved') })

/** The file is all there. One that is still being copied from an older file has no such note. */
const wholeSchema = v.object({ kind: v.literal('whole') })

const pictureNoteSchema = v.variant('kind', [showsSchema, savedSchema, wholeSchema])

export type PicturePlace = v.InferOutput<typeof placeSchema>
export type ShowsNote = v.InferOutput<typeof showsSchema>
export type PictureNote = v.InferOutput<typeof pictureNoteSchema>

/** A note as written by this version; one from another is left out. */
export function noteOf(note: unknown): PictureNote | null {
  const parsed = v.safeParse(pictureNoteSchema, note)
  return parsed.success ? parsed.output : null
}
