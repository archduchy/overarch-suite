// Moves what an instance overrides on a layer into the component layer it copies.
import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import { strokeLineChanges } from '../strokes'
import type { SceneNode } from '../types'
import { remeasureChangedText } from './content-size'
import { sourceInTargetCoordinates } from './coordinates'
import {
  INSTANCE_OVERRIDE_FIELDS,
  INSTANCE_SYNC_PROPS,
  instanceFieldOwner,
  type OverridableField
} from './fields'
import { variableModeOverrideCollection } from './overrides'
import { layerOverrideValue, recordedModeChanges } from './overrides/values'
import { copyProtection, isProtectedSyncField, syncBindingFields } from './protection'
import { copyProp, updateSyncedProps } from './synced-fields'

/** A size follows from layout and constraints, so the caller resizes the layer instead. */
const SIZE_FIELDS: ReadonlySet<string> = new Set(['width', 'height'])

/** The fields a component gives its instances, which an instance's own overrides can push to it. */
export function isPushedToComponent(field: string): boolean {
  return (INSTANCE_SYNC_PROPS as readonly string[]).includes(field)
}

/** The fields `claimed` on `layer`, with the ones that belong to them, for a push to `target`. */
function pushedFields(
  layer: SceneNode,
  target: SceneNode,
  own: (field: string) => boolean
): OverridableField[] {
  const fields = target.type === 'COMPONENT' ? INSTANCE_SYNC_PROPS : INSTANCE_OVERRIDE_FIELDS
  return fields.filter((field) => {
    if (field === 'boundVariables' || SIZE_FIELDS.has(field)) return false
    const owner = instanceFieldOwner(field)
    return isProtectedSyncField(layer, field, own) || (owner !== undefined && own(owner))
  })
}

/**
 * Gives `target`, a component or a layer in it, what `layer` shows in the fields its instance
 * `claimed`: values, bindings, and variable modes. Size, swaps, and property values are the
 * caller's. Returns the fields a target that is an instance, or a layer inside one, overrides now,
 * which the caller records (`recordInstanceOverride`).
 */
export function pushLayerOverrides(
  graph: SceneGraph,
  layer: SceneNode,
  target: SceneNode,
  claimed: ReadonlySet<string>
): string[] {
  const own = copyProtection(claimed)
  const everyBinding = own('boundVariables')
  const source = sourceInTargetCoordinates(layer, target.componentScale, target)
  const updates: Partial<SceneNode> = {}
  // The reverse of a sync: the target keeps every binding the instance does not claim.
  syncBindingFields(
    target,
    source,
    updates,
    (field) => field !== 'boundVariables' && !everyBinding && !own(field)
  )
  for (const field of pushedFields(layer, target, own))
    if (!isEqual(target[field], source[field])) copyProp(updates, source, field)
  const modes = new Map(
    [...claimed]
      .filter((field) => variableModeOverrideCollection(field) !== undefined)
      .map((field) => [field, layerOverrideValue(layer, field)])
  )
  const variableModes = recordedModeChanges(modes, target.variableModes)
  if (variableModes) updates.variableModes = variableModes
  Object.assign(updates, strokeLineChanges(target, updates))
  remeasureChangedText(updates, target)
  updateSyncedProps(graph, target, updates)
  const fields = [...claimed].filter((field) => !SIZE_FIELDS.has(field))
  return variableModes ? [...fields, 'variableModes'] : fields
}
