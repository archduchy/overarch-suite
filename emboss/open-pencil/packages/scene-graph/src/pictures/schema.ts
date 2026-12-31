import * as v from 'valibot'

const imageNameSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(128))

/**
 * A picture that was edited, such as one whose background was removed: `image` is the hash of the
 * picture the paint shows, and `original` that of the picture as it was before.
 */
export const pictureOriginalSchema = v.object({
  image: imageNameSchema,
  original: imageNameSchema,
  /** Tells the last entry of a list from the first, which names the same picture: files keep one. */
  isLast: v.optional(v.literal(true))
})

export type PictureOriginal = v.InferOutput<typeof pictureOriginalSchema>

/** What one recipe may hold, so that no file can make reading it slow. */
export const RECIPE_LIMITS = { steps: 32, images: 64, text: 64 * 1024, reach: 16_384 } as const

const recipeNamesSchema = v.pipe(
  v.array(imageNameSchema),
  v.minLength(1),
  v.maxLength(RECIPE_LIMITS.images)
)

/**
 * What every version of a recipe says in the same way, whatever else it holds: the finished picture
 * the layer shows, and every picture it cannot do without. The rest is kept as it came.
 */
export const storedRecipeSchema = v.pipe(
  v.looseObject({
    version: v.pipe(v.number(), v.integer(), v.minValue(1)),
    shown: imageNameSchema,
    images: recipeNamesSchema
  }),
  v.check(({ shown, images }) => images.includes(shown))
)

export type StoredRecipe = v.InferOutput<typeof storedRecipeSchema>

const shareSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const kindSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(64))
const edgeSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(RECIPE_LIMITS.reach))

const recipeMaskSchema = v.strictObject({
  image: imageNameSchema,
  on: v.boolean(),
  density: shareSchema,
  feather: v.pipe(v.number(), v.minValue(0), v.maxValue(250)),
  linked: v.boolean()
})

const recipeStepSchema = v.strictObject({
  id: kindSchema,
  type: kindSchema,
  settings: v.unknown(),
  on: v.boolean(),
  opacity: shareSchema,
  blend: kindSchema,
  mask: v.optional(imageNameSchema)
})

/**
 * How a layer's picture is made from its untouched pixels. Every part names its pictures, and
 * `images` lists them all; the finished one, `shown`, is what the layer's fill holds.
 */
export const recipeSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    /** The finished picture. While a fill of the layer holds it, the recipe fits. */
    shown: imageNameSchema,
    /** Every picture named here, `shown` among them. */
    images: recipeNamesSchema,
    /** The untouched or painted pixels everything else works on. */
    source: imageNameSchema,
    /** The picture as it was before anything was done to it, when that is known. */
    original: v.optional(imageNameSchema),
    /** How much larger than the source the finished picture is, in its pixels. */
    pad: v.optional(
      v.strictObject({ left: edgeSchema, top: edgeSchema, right: edgeSchema, bottom: edgeSchema })
    ),
    bend: v.optional(
      v.strictObject({
        type: kindSchema,
        settings: v.unknown(),
        field: v.optional(imageNameSchema)
      })
    ),
    steps: v.optional(v.pipe(v.array(recipeStepSchema), v.maxLength(RECIPE_LIMITS.steps))),
    mask: v.optional(recipeMaskSchema),
    /**
     * Where the source comes from the last cut-out, which frees the colours along the edge from the
     * background: what was cut, and the source as the cut made it. The next cut starts from there.
     */
    cut: v.optional(v.strictObject({ from: imageNameSchema, made: imageNameSchema })),
    look: v.optional(v.strictObject({ settings: v.unknown(), patterns: v.array(imageNameSchema) })),
    /** Only in files: the fill there is clipped to the layer below, and this one is whole. */
    clip: v.optional(v.strictObject({ unclipped: imageNameSchema }))
  }),
  v.check((recipe) => {
    const listed = new Set(recipe.images)
    return [
      recipe.shown,
      recipe.source,
      recipe.original,
      recipe.bend?.field,
      recipe.mask?.image,
      recipe.cut?.from,
      recipe.cut?.made,
      recipe.clip?.unclipped,
      ...(recipe.steps ?? []).map((step) => step.mask),
      ...(recipe.look?.patterns ?? [])
    ].every((name) => name === undefined || listed.has(name))
  })
)

export type LayerRecipe = v.InferOutput<typeof recipeSchema>
export type RecipeMask = v.InferOutput<typeof recipeMaskSchema>
export type RecipeStep = v.InferOutput<typeof recipeStepSchema>
