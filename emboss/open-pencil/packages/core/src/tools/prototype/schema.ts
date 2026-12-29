import * as v from 'valibot'

import { PROTOTYPE_NAVIGATIONS } from '@open-pencil/scene-graph/prototype'
import { MOTION_DIRECTIONS, SLIDE_TRANSITION_KINDS } from '@open-pencil/scene-graph/slides'
import { motionSpecSchema } from '@open-pencil/scene-graph/variables'

import { VALUE_FORMATS } from '#core/tools/variables/values'

const plainActionSchema = v.strictObject({
  do: v.pipe(
    v.picklist([
      ...PROTOTYPE_NAVIGATIONS,
      'BACK',
      'CLOSE',
      'URL',
      'SET_VARIABLE',
      'SET_VARIABLE_MODE',
      'CONDITIONAL'
    ]),
    v.description(
      'NAVIGATE to a screen, open it as an OVERLAY, SWAP the open overlay for it, SCROLL_TO a ' +
        'layer of this screen, CHANGE_TO another variant, go BACK, CLOSE the overlay, open a URL, ' +
        'SET_VARIABLE, SET_VARIABLE_MODE of a collection, or a CONDITIONAL with blocks'
    )
  ),
  target: v.optional(
    v.pipe(v.string(), v.description('ID of the frame, layer or variant it goes to'))
  ),
  url: v.optional(v.string()),
  animation: v.optional(
    v.pipe(
      v.picklist([...SLIDE_TRANSITION_KINDS, 'SCROLL_ANIMATE']),
      v.description(
        'NONE (instant) if omitted. SMART_ANIMATE moves layers of the same name between screens; ' +
          'SCROLL_ANIMATE is for SCROLL_TO'
      )
    )
  ),
  direction: v.optional(
    v.pipe(v.picklist(MOTION_DIRECTIONS), v.description('Which way it moves; LEFT if omitted'))
  ),
  ...motionSpecSchema.entries,
  keepScroll: v.optional(
    v.pipe(v.boolean(), v.description('Keep the scroll position on the next screen'))
  ),
  variable: v.optional(
    v.pipe(v.string(), v.description('For SET_VARIABLE, the variable ID or name'))
  ),
  value: v.optional(
    v.pipe(v.string(), v.description(`What it is set to, or give formula: ${VALUE_FORMATS}`))
  ),
  formula: v.optional(
    v.pipe(
      v.string(),
      v.description(
        'An expression it is set to, worked out as the action plays, with variables in braces, ' +
          'such as {count} + 1, not {open}, or {other}'
      )
    )
  ),
  collection: v.optional(
    v.pipe(v.string(), v.description('For SET_VARIABLE_MODE, the collection ID or name'))
  ),
  mode: v.optional(v.pipe(v.string(), v.description('For SET_VARIABLE_MODE, the mode ID or name')))
})

/** An action as `set_interactions` takes it. */
export interface ActionSpec extends v.InferOutput<typeof plainActionSchema> {
  blocks?: BlockSpec[]
}
export interface BlockSpec {
  if?: string
  actions: ActionSpec[]
}

const blockSchema: v.GenericSchema<BlockSpec> = v.strictObject({
  if: v.optional(
    v.pipe(
      v.string(),
      v.description('A formula that gives true or false, such as {count} >= 3 and not {done}')
    )
  ),
  actions: v.array(v.lazy(() => actionSchema))
})
export const actionSchema: v.GenericSchema<ActionSpec> = v.strictObject({
  ...plainActionSchema.entries,
  blocks: v.optional(
    v.pipe(
      v.array(blockSchema),
      v.minLength(1),
      v.description(
        'For CONDITIONAL: the first block whose if is true plays its actions. A last block ' +
          'without an if is the else'
      )
    )
  )
})
