import * as v from 'valibot'

import { MAX_DEVICE_SIDE } from '@open-pencil/scene-graph/prototype'

import { DEVICE_GROUPS } from '#core/prototype/device'

const sideSchema = v.pipe(v.number(), v.finite(), v.minValue(1), v.maxValue(MAX_DEVICE_SIDE))
/** The names of the devices to choose from. */
export const DEVICE_NAMES = DEVICE_GROUPS.flatMap(({ presets }) => presets.map(({ name }) => name))

/** The device of a page as `set_prototype_frames` takes it. */
export const deviceSpecSchema = v.pipe(
  v.nullable(
    v.strictObject({
      preset: v.optional(
        v.pipe(
          v.string(),
          v.description(
            `PRESENTATION to fill the window without a device, or: ${DEVICE_NAMES.join(', ')}`
          )
        )
      ),
      width: v.optional(v.pipe(sideSchema, v.description('With height, for a size of its own'))),
      height: v.optional(sideSchema),
      turned: v.optional(v.pipe(v.boolean(), v.description('Whether it lies on its side')))
    })
  ),
  v.description('What the page plays on, a preset or a width and height; null for no device')
)
export type DeviceSpec = v.InferOutput<typeof deviceSpecSchema>

/** The color around a page's prototypes as `set_prototype_frames` takes it. */
export const backgroundSpecSchema = v.pipe(
  v.nullable(v.string()),
  v.description(
    'Color around the device, and behind a screen that does not fill it, such as #1E1E1E; null for black'
  )
)
