import * as v from 'valibot'

const imageNameSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(128))

/**
 * A picture that was edited, such as one whose background was removed: `image` is the hash of the
 * picture the paint shows, and `original` that of the picture as it was before.
 */
export const pictureOriginalSchema = v.object({
  image: imageNameSchema,
  original: imageNameSchema
})

export type PictureOriginal = v.InferOutput<typeof pictureOriginalSchema>
