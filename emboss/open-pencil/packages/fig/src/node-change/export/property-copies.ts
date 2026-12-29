import { variantSet } from '#fig/document/component/links'
import { uniqBy } from 'es-toolkit/array'

import type { GUID } from '@open-pencil/kiwi/fig'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { ComponentPropertyDefinition, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { instanceMainComponent } from '@open-pencil/scene-graph/instances'

import { claimNewGuid, getOrCreatePropertyGuid, type SceneNodeToKiwiContext } from './context'

/**
 * Figma reads a set's boolean, text, instance swap, and slot properties through each variant's
 * own copy of them, linked by `parentPropDefId`: the variant's layers bind to the copy, and an
 * instance of the variant assigns it. A set without the copies opens with instances that lack
 * those properties (desktop 126). OpenPencil keeps the set's properties alone, and writes the
 * copies from them, under the GUIDs the file gave them or new ones.
 */

interface SavedCopy {
  id?: GUID
  parentPropDefId?: GUID
  /** The variant the copy was read for; a duplicate of it carries the copy too. */
  keptBy?: string
}

/**
 * The copies the file gave a variant, also once its definitions are edited: the records a save
 * leaves alone still name their GUIDs.
 */
function savedCopies(node: SceneNode): SavedCopy[] {
  const saved = node.source.fig.rawNodeFields.componentPropDefs
  return Array.isArray(saved) ? (saved as SavedCopy[]) : []
}

/** The GUID the file gave a variant's copy of a set property, which it keeps outside its set too. */
function savedCopyGuid(variant: SceneNode, property: string): GUID | undefined {
  return savedCopies(variant).find(
    (copy) =>
      copy.id &&
      copy.parentPropDefId &&
      copy.keptBy === variant.id &&
      guidToString(copy.parentPropDefId) === property
  )?.id
}

/** Whether a component keeps GUIDs its file gave its copies of a set's properties. */
const hasSavedCopies = (component: SceneNode): boolean =>
  savedCopies(component).some((copy) => copy.parentPropDefId && copy.keptBy === component.id)

/**
 * The set whose properties a component copies: the one it is a variant of, or, for a variant
 * deleted while instances still use it, the one it was deleted from. A variant that defines its
 * properties itself, as one read from the internal page does, needs no set.
 */
export function copiedPropertySet(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  const set = variantSet(graph, node)
  if (set || node.type !== 'COMPONENT') return set
  if (node.componentPropertyDefinitions.some((item) => item.type !== 'VARIANT')) return undefined
  const former = graph.getNode(node.deletedFrom.at(-1) ?? '')
  return former?.type === 'COMPONENT_SET' ? former : undefined
}

const copiesProperties = (graph: SceneGraph, node: SceneNode): boolean =>
  node.type === 'COMPONENT' && (!!copiedPropertySet(graph, node) || hasSavedCopies(node))

/** The component an instance shows, if that one copies a set's properties. */
function instanceCopier(graph: SceneGraph, instance: SceneNode): SceneNode | undefined {
  if (instance.type !== 'INSTANCE') return undefined
  const main = instanceMainComponent(graph, instance)
  return main && copiesProperties(graph, main) ? main : undefined
}

/**
 * The component copying a set's properties that a layer's references name them in, found as
 * `bindingVariant` finds a variant.
 */
function bindingCopier(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  const holder = graph.closest(
    node.id,
    (each) => (each !== node && each.type === 'INSTANCE') || copiesProperties(graph, each)
  )
  return holder?.type === 'INSTANCE' ? instanceCopier(graph, holder) : holder
}

/** The properties each save has worked out for a set, by the map it keeps copy GUIDs in. */
const setPropertiesByExport = new WeakMap<
  Map<string, GUID>,
  Map<string, ComponentPropertyDefinition[]>
>()

/**
 * The properties a set is written with: its own, then any its variants define themselves, as
 * an older OpenPencil saved them. Figma keeps every variant's properties on its set (desktop 126),
 * so the set writes them all and each variant writes a copy of each but the variant properties.
 */
export function writtenSetProperties(
  context: SceneNodeToKiwiContext,
  set: SceneNode
): ComponentPropertyDefinition[] {
  let bySet = setPropertiesByExport.get(context.propertyCopyGuids)
  if (!bySet) {
    bySet = new Map()
    setPropertiesByExport.set(context.propertyCopyGuids, bySet)
  }
  let properties = bySet.get(set.id)
  if (!properties) {
    const variants = context.graph
      .getChildren(set.id)
      .flatMap((variant) =>
        variant.type === 'COMPONENT'
          ? variant.componentPropertyDefinitions.filter((item) => item.type !== 'VARIANT')
          : []
      )
    properties = uniqBy([...set.componentPropertyDefinitions, ...variants], (item) => item.id)
    bySet.set(set.id, properties)
  }
  return properties
}

/** Whether a property is one each of the set's variants copies: any but a variant property. */
function copiedProperty(
  context: SceneNodeToKiwiContext,
  set: SceneNode,
  propertyId: string
): boolean {
  return writtenSetProperties(context, set).some(
    (definition) => definition.id === propertyId && definition.type !== 'VARIANT'
  )
}

/** The GUID a variant's copy of a set property is written with. */
function copyGuid(
  context: SceneNodeToKiwiContext,
  variant: SceneNode,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  const guids = context.propertyCopyGuids
  const key = `${variant.id}\0${propertyId}`
  const known = guids.get(key)
  if (known) return known
  const property = guidToString(getOrCreatePropertyGuid(context, propertyId, localIdCounter))
  const guid =
    savedCopyGuid(variant, property) ?? claimNewGuid(1, localIdCounter, context.assignedGuidValues)
  guids.set(key, guid)
  return guid
}

/**
 * The GUIDs variants keep for the copies their file saved, which a save writes again, so the
 * counter that mints new GUIDs must start past them.
 */
export function savedPropertyCopyIds(graph: SceneGraph): string[] {
  const ids: string[] = []
  for (const node of graph.getAllNodes()) {
    if (!variantSet(graph, node) && !hasSavedCopies(node)) continue
    for (const copy of savedCopies(node))
      if (copy.id && copy.parentPropDefId) ids.push(guidToString(copy.id))
  }
  return ids
}

/** A variant's copies of its set's properties, as its `componentPropDefs`; none elsewhere. */
export function variantPropertyCopies(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  localIdCounter: { value: number }
): { id: GUID; parentPropDefId: GUID }[] | null {
  const set = copiedPropertySet(context.graph, node)
  if (!set) return null
  return writtenSetProperties(context, set).flatMap((definition) =>
    definition.type === 'VARIANT'
      ? []
      : [
          {
            id: copyGuid(context, node, definition.id, localIdCounter),
            parentPropDefId: getOrCreatePropertyGuid(context, definition.id, localIdCounter)
          }
        ]
  )
}

/** The GUID a property is named by in `variant`'s file context: its copy, if it has one. */
export function propertyGuidIn(
  context: SceneNodeToKiwiContext,
  variant: SceneNode | undefined,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  const set = variant && copiedPropertySet(context.graph, variant)
  if (variant && set && copiedProperty(context, set, propertyId))
    return copyGuid(context, variant, propertyId, localIdCounter)
  const guid = getOrCreatePropertyGuid(context, propertyId, localIdCounter)
  // Outside its set, a variant's layers, some written and some left as saved, name one GUID.
  return (variant && !set && savedCopyGuid(variant, guidToString(guid))) || guid
}

/** The GUID a layer's reference names a property with: its variant's copy, if it has one. */
export function boundPropertyGuid(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  return propertyGuidIn(context, bindingCopier(context.graph, node), propertyId, localIdCounter)
}

/** The GUID an instance assigns a property by: its component's copy, if it has one. */
export function assignedPropertyGuid(
  context: SceneNodeToKiwiContext,
  instance: SceneNode,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  return propertyGuidIn(
    context,
    instanceCopier(context.graph, instance),
    propertyId,
    localIdCounter
  )
}
