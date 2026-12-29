import type { SceneNode } from '@open-pencil/scene-graph'

import type { MaterializedInstance } from './materialize-instance'
import type { InstanceOccurrence } from './occurrence/types'

export interface MaterializedComponentOccurrence {
  occurrence: InstanceOccurrence
  materialized: MaterializedInstance
}

/**
 * Leaves out of a new occurrence the component layers no loaded layer stands for, deleted before
 * the checkpoint a session resumed from. A layer deleted, moved, or regrouped since still names its
 * copy, so the copy is built as the file has it and the sync after it moves or removes it, as it
 * does the copies on pages loaded before the edit, with what the instance overrides on it.
 */
export function leaveOutUnbuiltLayers(
  target: InstanceOccurrence,
  components: ReadonlyMap<string, MaterializedComponentOccurrence>
): void {
  if (target.mainComponentId === null) {
    for (const child of target.children) leaveOutUnbuiltLayers(child, components)
    return
  }
  const component = components.get(target.mainComponentId)
  if (!component) throw new Error(`Missing component occurrence ${target.mainComponentId}`)
  const { nodes } = component.materialized
  // Walk the component's own layers, frames inside it included, beside the instance's.
  const visit = (current: InstanceOccurrence, source: InstanceOccurrence): void => {
    const sourceChildren = new Map(source.children.map((child) => [child.sourceId, child]))
    current.children = current.children.filter((child) => {
      const counterpart = sourceChildren.get(child.sourceId)
      return counterpart !== undefined && nodes.has(counterpart)
    })
    for (const child of current.children) {
      const counterpart = sourceChildren.get(child.sourceId)
      // Nested instances answer to their own components; slot content is the instance's own.
      if (child.mainComponentId !== null || child.slotContentId || !counterpart) {
        leaveOutUnbuiltLayers(child, components)
      } else visit(child, counterpart)
    }
  }
  visit(target, component.occurrence)
}

/**
 * Pair each child of a target occurrence with the child of its source occurrence that has
 * the same source identity. Both sides describe one component's children, so identities
 * are unique on the source side and every target child has a counterpart.
 */
function* pairSourceChildren(
  target: InstanceOccurrence,
  source: InstanceOccurrence
): Generator<[child: InstanceOccurrence, counterpart: InstanceOccurrence]> {
  const bySource = new Map<string, InstanceOccurrence>()
  for (const child of source.children) {
    if (bySource.has(child.sourceId)) throw new Error(`Ambiguous source child ${child.sourceId}`)
    bySource.set(child.sourceId, child)
  }
  for (const child of target.children) {
    const counterpart = bySource.get(child.sourceId)
    if (!counterpart) throw new Error(`Missing source child ${child.sourceId}`)
    yield [child, counterpart]
  }
}

/**
 * A built definition's layers under the occurrences of an enclosing tree, which may have read the
 * definition separately on another page. Layers deleted since a resumed checkpoint are left out,
 * as the checkpoint leaves them out.
 */
export function mapMaterializedComponentNodes(
  target: InstanceOccurrence,
  component: MaterializedComponentOccurrence
): ReadonlyMap<InstanceOccurrence, SceneNode> {
  const nodes = new Map<InstanceOccurrence, SceneNode>()
  const visit = (current: InstanceOccurrence, source: InstanceOccurrence): void => {
    const node = component.materialized.nodes.get(source)
    if (!node) return
    nodes.set(current, node)
    for (const [child, counterpart] of pairSourceChildren(current, source))
      visit(child, counterpart)
  }
  visit(target, component.occurrence)
  return nodes
}

/** Whether every layer under `target` has its counterpart under `source`, built already. */
function sameMaterializedChildren(
  target: InstanceOccurrence,
  source: InstanceOccurrence,
  nodes: ReadonlyMap<InstanceOccurrence, SceneNode>
): boolean {
  const bySource = new Map(source.children.map((child) => [child.sourceId, child]))
  return target.children.every((child) => {
    const counterpart = bySource.get(child.sourceId)
    if (!counterpart || !nodes.has(counterpart)) return false
    return child.mainComponentId !== null || sameMaterializedChildren(child, counterpart, nodes)
  })
}

/**
 * The component layer an occurrence copies, and the instance whose copies it is among: the one
 * expanded against the component that holds the layer.
 */
export interface SourceChild {
  id: string
  scope: InstanceOccurrence
}

/** Match children within one component occurrence, never across instance boundaries. */
export function mapInstanceSourceChildren(
  instance: InstanceOccurrence,
  components: ReadonlyMap<string, MaterializedComponentOccurrence>
): ReadonlyMap<InstanceOccurrence, SourceChild> {
  const result = new Map<InstanceOccurrence, SourceChild>()
  const matchChildren = (
    target: InstanceOccurrence,
    source: InstanceOccurrence,
    nodes: ReadonlyMap<InstanceOccurrence, SceneNode>,
    scope: InstanceOccurrence
  ): void => {
    for (const [child, counterpart] of pairSourceChildren(target, source)) {
      const node = nodes.get(counterpart)
      if (!node) throw new Error(`Unmaterialized source child ${counterpart.sourceId}`)
      result.set(child, { id: node.id, scope })
      if (child.mainComponentId !== null) {
        expand(child)
        matchSlotContentOf(child, counterpart, nodes, scope)
      } else if (child.slotContentId) for (const content of child.children) visit(content)
      else matchChildren(child, counterpart, nodes, scope)
    }
  }
  /**
   * Content a nested instance's slot shows because the component holding it assigned that
   * content: the instance shows copies of the component's layers, as Figma addresses them. Content
   * the instance assigned itself names another content frame, and is the instance's own.
   */
  const matchSlotContentOf = (
    target: InstanceOccurrence,
    source: InstanceOccurrence,
    nodes: ReadonlyMap<InstanceOccurrence, SceneNode>,
    scope: InstanceOccurrence
  ): void => {
    const bySource = new Map(source.children.map((child) => [child.sourceId, child]))
    for (const child of target.children) {
      const counterpart = bySource.get(child.sourceId)
      if (!counterpart) continue
      if (child.slotContentId === undefined) matchSlotContentOf(child, counterpart, nodes, scope)
      else if (
        child.slotContentId === counterpart.slotContentId &&
        sameMaterializedChildren(child, counterpart, nodes)
      )
        matchChildren(child, counterpart, nodes, scope)
    }
  }
  const expand = (target: InstanceOccurrence): void => {
    if (target.mainComponentId === null) throw new Error('Expected instance occurrence')
    const component = components.get(target.mainComponentId)
    if (!component) throw new Error(`Missing component occurrence ${target.mainComponentId}`)
    matchChildren(target, component.occurrence, component.materialized.nodes, target)
  }
  const visit = (target: InstanceOccurrence): void => {
    if (target.mainComponentId !== null) expand(target)
    else for (const child of target.children) visit(child)
  }
  visit(instance)
  return result
}
