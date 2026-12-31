import * as v from 'valibot'

const finiteSchema = v.pipe(v.number(), v.finite())
const nameSchema = v.pipe(v.string(), v.maxLength(1024))

/** A Roblox `UDim`: a share of the parent, then pixels. */
const udimSchema = v.tuple([finiteSchema, finiteSchema])
/** A Roblox `UDim2`: the `UDim` across, then the one down. */
const udim2Schema = v.tuple([finiteSchema, finiteSchema, finiteSchema, finiteSchema])

export type RobloxLookValue = null | boolean | number | string | RobloxLookValue[]

const lookValueSchema: v.GenericSchema<unknown, RobloxLookValue> = v.lazy(() =>
  v.union([v.null(), v.boolean(), finiteSchema, v.string(), v.array(lookValueSchema)])
)

/** What places an object in its parent, as Roblox reads it. */
const robloxPlaceSchema = v.object({
  position: udim2Schema,
  size: udim2Schema,
  anchor: v.tuple([finiteSchema, finiteSchema]),
  /** The parent's side both lengths are shares of, for a `SizeConstraint` other than both. */
  shareOf: v.optional(v.picklist(['width', 'height'])),
  /** What a `UIAspectRatioConstraint` keeps, and the side it goes by where it may outgrow its box. */
  aspect: v.optional(v.object({ ratio: finiteSchema, by: v.picklist(['fit', 'width', 'height']) })),
  least: v.optional(v.tuple([finiteSchema, finiteSchema])),
  most: v.optional(v.tuple([v.nullable(finiteSchema), v.nullable(finiteSchema)])),
  /** Design pixels per pixel of an offset: the `UIScale`s of all that holds the object. */
  unit: finiteSchema,
  /** The object's own `UIScale`. */
  scale: finiteSchema,
  /** The layout that places the object, and whether it also sizes it. */
  laidOutBy: v.optional(v.object({ className: nameSchema, sizes: v.boolean() })),
  /** The lengths the object takes from what it holds. */
  automatic: v.optional(v.picklist(['X', 'Y', 'XY'])),
  /** Its box in its parent's layer when it was read. */
  box: v.tuple([finiteSchema, finiteSchema, finiteSchema, finiteSchema]),
  /** The layer's own box then, where a text that runs out of its object made that wider. */
  shown: v.optional(v.tuple([finiteSchema, finiteSchema, finiteSchema, finiteSchema])),
  /** Its place among the layers beside it, the backmost first, and the `ZIndex` it is saved with. */
  order: finiteSchema,
  zIndex: finiteSchema,
  /** Set where a list gave the box alone, without the `Position` and `Size` that make it. */
  unsaid: v.optional(v.boolean())
})

/** The Roblox object a layer was read from, so its look can go back onto that object. */
export const robloxObjectSchema = v.object({
  /** The layer it was read into, which tells it from a copy. */
  layer: v.pipe(v.string(), v.maxLength(64)),
  /** The object's id in the file it came from; empty where the source has none. */
  referent: nameSchema,
  /** Its place from the screen down, each step by name and turn among siblings of that name. */
  path: v.pipe(
    v.array(v.object({ name: nameSchema, nth: v.pipe(v.number(), v.integer(), v.minValue(1)) })),
    v.maxLength(256)
  ),
  className: nameSchema,
  /** Whether the layer shows the object's box, its text, or its picture. */
  part: v.picklist(['screen', 'box', 'text', 'picture']),
  place: v.optional(robloxPlaceSchema),
  /** What moves the area the object's own children are placed in, in the order left, right, top, bottom. */
  padding: v.optional(v.tuple([udimSchema, udimSchema, udimSchema, udimSchema])),
  canvas: v.optional(udim2Schema),
  /** How far a scrolling window was scrolled, in its own pixels. */
  scrolled: v.optional(v.tuple([finiteSchema, finiteSchema])),
  /**
   * Whether the object's text shrinks to fit, whether its lines may end by their width alone
   * (missing in documents from before it was kept), and whether the layer shows less than is saved.
   */
  text: v.optional(
    v.object({ fits: v.boolean(), wraps: v.optional(v.boolean()), partial: v.boolean() })
  ),
  /** How many layers a screen was read into, on the screen's own layer. */
  layers: v.optional(finiteSchema),
  /** The units the object's corners and outline are saved in. */
  corner: v.picklist(['scale', 'offset']),
  stroke: v.picklist(['scaled', 'fixed', 'border']),
  /** How the layer looked when it was read, by the part of the look. */
  look: v.record(v.string(), lookValueSchema)
})

const partSchema = v.pipe(finiteSchema, v.minValue(0), v.maxValue(1))
const pixelsSchema = v.pipe(finiteSchema, v.minValue(0))

/** How an export for Roblox writes a layer, where that is not what the design alone says. */
export const robloxSettingsSchema = v.partial(
  v.object({
    /** Whether it and what it holds are placed by shares of their holder or by pixels. */
    sizes: v.picklist(['scale', 'offset']),
    anchor: v.tuple([partSchema, partSchema]),
    keepsRatio: v.boolean(),
    /** The layer's own `UIScale`; it looks as large as before. */
    uiScale: v.pipe(finiteSchema, v.minValue(0.01), v.maxValue(100)),
    /** How far from each side its nine-slice picture is cut, in the design's pixels. */
    slice: v.object({
      left: pixelsSchema,
      top: pixelsSchema,
      right: pixelsSchema,
      bottom: pixelsSchema
    }),
    button: v.boolean(),
    /**
     * Text line by line as the design breaks it, or in the layer's box with Roblox breaking its
     * lines: at a size that shrinks to fit, or at one size.
     */
    text: v.picklist(['lines', 'shrink', 'fixed']),
    /** The `TextSize`s text that shrinks to fit stays between. */
    leastText: v.pipe(finiteSchema, v.minValue(1), v.maxValue(100)),
    mostText: v.pipe(finiteSchema, v.minValue(1), v.maxValue(100))
  })
)

export type RobloxSettings = v.InferOutput<typeof robloxSettingsSchema>
export type RobloxPlace = v.InferOutput<typeof robloxPlaceSchema>
export type RobloxObjectMark = v.InferOutput<typeof robloxObjectSchema>
export type RobloxUDim = v.InferOutput<typeof udimSchema>
export type RobloxUDim2 = v.InferOutput<typeof udim2Schema>
