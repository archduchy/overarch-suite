import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { overrideTarget, overriddenFields } from '@open-pencil/scene-graph/instances'
import {
  overriddenAssignmentId,
  overriddenBindingField,
  variableModeOverrideCollection
} from '@open-pencil/scene-graph/instances/overrides'

import {
  drivenByKeptProperty,
  editedFields,
  ownedSlotProperties,
  resetScope
} from '#core/figma-api/overrides'

/** A layer an instance changes, and the override fields that still differ from its component. */
export interface ChangedLayer {
  node: SceneNode
  /** The layer's path in the instance its changes are listed for; empty for that layer itself. */
  path: readonly string[]
  fields: ReadonlySet<string>
}

const claimsEntry = (field: string): boolean =>
  overriddenBindingField(field) !== null || variableModeOverrideCollection(field) !== undefined

/**
 * What an instance, or a layer inside one, overrides on itself and the layers below it, in layer
 * order. Leaves out slot content an instance owns and what component properties set, as a reset
 * does.
 */
export function changedLayers(graph: SceneGraph, root: SceneNode): ChangedLayer[] {
  const base = overrideTarget(graph, root)
  if (!base) return []
  const scope = resetScope(graph, root)
  const changed: ChangedLayer[] = []
  for (const id of scope.layers) {
    const node = graph.getNode(id)
    const target = node && overrideTarget(graph, node)
    if (!node || target?.owner.id !== base.owner.id) continue
    const recorded = overriddenFields(graph, node)
    if (recorded.size === 0) continue
    const slots = node.type === 'INSTANCE' ? ownedSlotProperties(graph, node) : undefined
    const edited = new Set(editedFields(graph, node, root))
    const fields = [...recorded].filter((field) => {
      // A claim on one binding or mode counts whatever it holds, as Figma lists it.
      if (!edited.has(field) && !claimsEntry(field)) return false
      const property = overriddenAssignmentId(field)
      if (property !== undefined && slots?.has(property)) return false
      return !drivenByKeptProperty(graph, scope, node, field)
    })
    if (fields.length > 0)
      changed.push({ node, path: target.path.slice(base.path.length), fields: new Set(fields) })
  }
  return changed
}
