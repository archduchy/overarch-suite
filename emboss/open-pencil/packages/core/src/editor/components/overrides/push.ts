import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  applyComponentPropertyValue,
  componentPropertyDefinitions,
  recordAssignmentOverride
} from '@open-pencil/scene-graph/components'
import {
  canCreateInstance,
  componentLayerAt,
  instanceMainComponent,
  isInstanceLayerId,
  isPushedToComponent,
  pushLayerOverrides,
  recordInstanceOverride
} from '@open-pencil/scene-graph/instances'
import {
  overriddenAssignmentId,
  overriddenBindingField,
  variableModeOverrideCollection
} from '@open-pencil/scene-graph/instances/overrides'
import {
  collectResizeDescendants,
  computeConstrainedResizeChanges
} from '@open-pencil/scene-graph/resize'

import { getNodeEditCapability } from '#core/editor/capabilities'
import { measurePropertyText } from '#core/editor/components/properties'
import { syncComponentsHolding } from '#core/editor/components/sync'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'
import { resetInstanceOverrides } from '#core/figma-api/overrides'
import { textAutoResizeChanges } from '#core/layout/text/auto-resize'

import { changedLayers, type ChangedLayer } from './changed'

const isSize = (field: string) => field === 'width' || field === 'height'

/** Whether an override of the instance itself is one its component can take from it. */
function pushesFromInstance(field: string): boolean {
  return (
    isPushedToComponent(field) ||
    overriddenBindingField(field) !== null ||
    variableModeOverrideCollection(field) !== undefined
  )
}

/** The changes of `instance` its component can take: not its name, place, or property values. */
function pushableLayers(graph: SceneGraph, instance: SceneNode): ChangedLayer[] {
  return changedLayers(graph, instance).flatMap((layer) => {
    const fields = [...layer.fields].filter((field) => {
      if (layer.path.length === 0) return pushesFromInstance(field)
      // Only an instance inside an instance has a size of its own.
      return !isSize(field) || layer.node.type === 'INSTANCE'
    })
    return fields.length > 0 ? [{ ...layer, fields: new Set(fields) }] : []
  })
}

/** Whether a swap in the instance, made in `component` too, would put that component in itself. */
function swapsIntoCycle(graph: SceneGraph, component: SceneNode, layers: ChangedLayer[]): boolean {
  return layers.some(({ node, fields }) => {
    const shown = fields.has('componentId') ? instanceMainComponent(graph, node) : undefined
    return shown !== undefined && !canCreateInstance(graph, shown.id, component.id)
  })
}

/** Gives a layer of the component the instance's size, placing what is inside by constraints. */
function resizeTarget(ctx: EditorContext, target: SceneNode, layer: ChangedLayer): void {
  const scale = target.componentScale / layer.node.componentScale
  const before = { width: target.width, height: target.height }
  const after = {
    width: layer.fields.has('width') ? layer.node.width * scale : before.width,
    height: layer.fields.has('height') ? layer.node.height * scale : before.height
  }
  if (before.width === after.width && before.height === after.height) return
  const originals = collectResizeDescendants(ctx.graph, target.id) ?? new Map()
  ctx.graph.updateNode(target.id, after)
  recordInstanceOverride(ctx.graph, target.id, [...layer.fields].filter(isSize))
  const placed = computeConstrainedResizeChanges(ctx.graph, target.id, before, after, originals)
  for (const [id, changes] of placed) {
    ctx.graph.updateNode(id, changes)
    if ('vectorNetwork' in changes) ctx.getRenderer()?.invalidateVectorPath(id)
  }
}

/** Gives an instance in the component the property values the instance pushed gave its copy. */
function pushAssignments(ctx: EditorContext, target: SceneNode, layer: ChangedLayer): void {
  const definitions = componentPropertyDefinitions(ctx.graph, target)
  for (const field of layer.fields) {
    const propertyId = overriddenAssignmentId(field)
    const definition = definitions.find(({ id }) => id === propertyId)
    if (!definition) continue
    const value = layer.node.componentPropertyAssignments[definition.id] ?? definition.defaultValue
    if (!applyComponentPropertyValue(ctx.graph, target.id, definition, value)) continue
    measurePropertyText(ctx, target.id, definition)
    recordAssignmentOverride(ctx.graph, target.id, definition.id)
  }
}

function pushLayer(ctx: EditorContext, component: SceneNode, layer: ChangedLayer): void {
  const { graph } = ctx
  const { node, path, fields } = layer
  // Looked up as the push reaches it: a swap or property value pushed before builds new layers.
  const target = path.length === 0 ? component : componentLayerAt(graph, path)
  if (!target) return
  if (path.length > 0 && target.type === 'INSTANCE') {
    const shown = fields.has('componentId') ? instanceMainComponent(graph, node) : undefined
    if (shown) graph.swapInstanceComponent(target.id, shown.id)
    pushAssignments(ctx, target, layer)
  }
  const claimed = new Set(
    [...fields].filter(
      (field) => field !== 'componentId' && overriddenAssignmentId(field) === undefined
    )
  )
  const own = pushLayerOverrides(graph, node, target, claimed)
  recordInstanceOverride(graph, target.id, own)
  if (target.type === 'TEXT') {
    const measured = textAutoResizeChanges(graph, target, { text: target.text })
    if (Object.keys(measured).length > 0) graph.updateNode(target.id, measured)
  }
  resizeTarget(ctx, target, layer)
}

export function createPushChangesActions(ctx: EditorContext) {
  /** What pushing the selected instance's changes would do, if it can. */
  function plannedPush(selectedNodes: readonly SceneNode[]) {
    const { graph } = ctx
    const instance = selectedNodes.length === 1 ? selectedNodes[0] : undefined
    if (instance?.type !== 'INSTANCE') return undefined
    if (graph.closest(instance.id, (layer) => layer.locked)) return undefined
    const component = instanceMainComponent(graph, instance)
    // A library's component changes in its own file, and a deleted one is not in the document.
    if (!component || !getNodeEditCapability(graph, component.id).editable) return undefined
    if (graph.closest(component.id, (layer) => layer.internalOnly)) return undefined
    const layers = pushableLayers(graph, instance)
    if (layers.length === 0 || swapsIntoCycle(graph, component, layers)) return undefined
    return { instance, component, layers }
  }

  function canPushInstanceChanges(selectedNodes: readonly SceneNode[]): boolean {
    return plannedPush(selectedNodes) !== undefined
  }

  /**
   * Figma's Push changes to main component: the component takes what the instance changes, its
   * other instances follow where they change nothing themselves, and the instance shows the same
   * with no changes left.
   */
  function pushInstanceChanges(selectedNodes: readonly SceneNode[]) {
    const push = plannedPush(selectedNodes)
    if (!push) return
    const { graph } = ctx
    const { instance, component } = push
    // An instance inside another keeps what it sets beside its component's content: its place in
    // its parent, its name, the component it shows, and its property values.
    const nested = isInstanceLayerId(instance.id)
    const keptOnRoot = (field: string) => nested && !pushesFromInstance(field)
    recordEdit(ctx, { label: 'Push changes to main component', selection: 'restore' }, () => {
      // Read before the component changes, as a swap there can bring the instance along.
      const layers = push.layers.map((layer) => ({ ...layer, node: { ...layer.node } }))
      for (const layer of layers) pushLayer(ctx, component, layer)
      ctx.runLayoutForNode(component.id)
      syncComponentsHolding(graph, [component.id])
      const live = graph.getNode(instance.id)
      if (live)
        resetInstanceOverrides(graph, live, (field, onRoot) => !onRoot || !keptOnRoot(field))
      ctx.runLayoutForNode(instance.id)
      ctx.runLayoutForParents([
        component.parentId ?? ctx.state.currentPageId,
        instance.parentId ?? ctx.state.currentPageId
      ])
      ctx.setSelectedIds(
        new Set([...ctx.state.selectedIds].filter((id) => graph.getNode(id) !== undefined))
      )
    })
    ctx.requestRender()
  }

  return { canPushInstanceChanges, pushInstanceChanges }
}
