import type { SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds, getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { canCreateInstance } from '@open-pencil/scene-graph/instances'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { assertNodeEditable } from '#core/editor/capabilities'
import { reapplyInstanceComponentProperties } from '#core/editor/components/properties'
import { prepareSlotEdits } from '#core/editor/components/slots'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'
import { instanceOverrides, resetInstanceOverrides } from '#core/figma-api/overrides'

type DefaultInstancePlacement = {
  local: Vector
  world: Vector
}

function defaultInstancePlacement(
  ctx: EditorContext,
  component: SceneNode,
  parentId: string
): DefaultInstancePlacement {
  const bounds = getAxisAlignedWorldBounds(component, ctx.graph)
  const world = { x: bounds.x + bounds.width + 40, y: bounds.y }
  const parent = ctx.graph.getNode(parentId)
  if (!parent) return { local: world, world }
  const inverse = Matrix.invert(getWorldMatrix(parent, ctx.graph))
  return { local: inverse ? Matrix.mapPoint(inverse, world) : world, world }
}

function alignInstanceWorldBounds(
  ctx: EditorContext,
  instance: SceneNode,
  parentId: string,
  target: Vector
): void {
  const bounds = getAxisAlignedWorldBounds(instance, ctx.graph)
  const worldDelta = { x: target.x - bounds.x, y: target.y - bounds.y }
  const parent = ctx.graph.getNode(parentId)
  const inverse = parent ? Matrix.invert(getWorldMatrix(parent, ctx.graph)) : null
  if (!inverse) {
    ctx.graph.updateNode(instance.id, {
      x: instance.x + worldDelta.x,
      y: instance.y + worldDelta.y
    })
    return
  }
  const origin = Matrix.mapPoint(inverse, { x: 0, y: 0 })
  const delta = Matrix.mapPoint(inverse, worldDelta)
  ctx.graph.updateNode(instance.id, {
    x: instance.x + delta.x - origin.x,
    y: instance.y + delta.y - origin.y
  })
}

export function createComponentInstanceActions(ctx: EditorContext) {
  function createInstance(
    componentId: string,
    x?: number,
    y?: number,
    parentId = ctx.state.currentPageId,
    index?: number
  ) {
    const component = ctx.graph.getNode(componentId)
    if (component?.type !== 'COMPONENT') return null
    if (!canCreateInstance(ctx.graph, componentId, parentId)) return null
    if (!prepareSlotEdits(ctx, [parentId])) return null

    return recordEdit(ctx, { label: 'Create instance', selection: 'restore' }, () => {
      const defaultPlacement = defaultInstancePlacement(ctx, component, parentId)
      const instance = ctx.graph.createInstance(componentId, parentId, {
        x: x ?? defaultPlacement.local.x,
        y: y ?? defaultPlacement.local.y
      })
      if (!instance) return null
      if (x === undefined && y === undefined) {
        alignInstanceWorldBounds(ctx, instance, parentId, defaultPlacement.world)
      }
      if (index !== undefined) ctx.graph.insertChildAt(instance.id, parentId, index)
      // The instance joins its parent's flow, and a hugging parent resizes.
      ctx.runLayoutForParents([parentId])
      ctx.setSelectedIds(new Set([instance.id]))
      return instance.id
    })
  }

  /**
   * Place an instance of a component, at `index` among its parent's children or on top of them;
   * claiming a slot it lands in is part of the same undo step.
   */
  function createInstanceFromComponent(
    componentId: string,
    x?: number,
    y?: number,
    parentId = ctx.state.currentPageId,
    index?: number
  ) {
    return ctx.undo.runBatch('Create instance', () =>
      createInstance(componentId, x, y, parentId, index)
    )
  }

  function detachInstance(selectedNode: SceneNode | undefined) {
    if (selectedNode?.type !== 'INSTANCE') return

    // Detaching gives the layers inside ids of their own, and detaching a nested instance
    // detaches the instances around it first, so the frame can take a new id: undo selects what
    // was selected, and redo the frame.
    recordEdit(ctx, { label: 'Detach instance', selection: 'restore' }, () => {
      const frame = ctx.graph.detachInstance(selectedNode.id)
      ctx.setSelectedIds(new Set([frame?.id ?? selectedNode.id]))
    })
    ctx.requestRender()
  }

  /**
   * Point instances at another component, keeping their overrides, as Figma's swap does. Locked
   * instances and places the component cannot go are left as they are. Returns those swapped.
   */
  function swapInstances(instanceIds: readonly string[], componentId: string): string[] {
    if (ctx.graph.getNode(componentId)?.type !== 'COMPONENT') return []
    const targets = instanceIds.filter((id) => {
      const node = ctx.graph.getNode(id)
      if (node?.type !== 'INSTANCE' || node.locked || node.componentId === componentId) return false
      return !node.parentId || canCreateInstance(ctx.graph, componentId, node.parentId)
    })
    if (targets.length === 0) return []
    for (const id of targets) assertNodeEditable(ctx.graph, id)

    recordEdit(ctx, { label: 'Swap instance', selection: 'keep' }, () => {
      for (const id of targets) {
        ctx.graph.swapInstanceComponent(id, componentId)
        reapplyInstanceComponentProperties(ctx, id)
        ctx.runLayoutForNode(id)
      }
    })
    ctx.requestRender()
    return targets
  }

  /** The unlocked instances among the layers whose layers differ from their component's. */
  function changedInstances(selectedNodes: readonly SceneNode[]) {
    const selected = new Set(selectedNodes.map((node) => node.id))
    return selectedNodes.filter(
      (node) =>
        node.type === 'INSTANCE' &&
        !ctx.graph.closest(node.id, (layer) => layer.locked) &&
        // An instance inside another selected one is reset with it.
        !(node.parentId && ctx.graph.closest(node.parentId, (n) => selected.has(n.id))) &&
        instanceOverrides(ctx.graph, node).length > 0
    )
  }

  function canResetInstanceChanges(selectedNodes: readonly SceneNode[]): boolean {
    return changedInstances(selectedNodes).length > 0
  }

  /** Figma's Reset all changes: instances take their component's content again. */
  function resetInstanceChanges(selectedNodes: readonly SceneNode[]) {
    const instances = changedInstances(selectedNodes)
    if (instances.length === 0) return
    recordEdit(ctx, { label: 'Reset all changes', selection: 'restore' }, () => {
      for (const { id } of instances) {
        const instance = ctx.graph.getNode(id)
        if (!instance) continue
        resetInstanceOverrides(ctx.graph, instance)
        ctx.runLayoutForNode(id)
      }
      ctx.runLayoutForParents(instances.map((node) => node.parentId ?? ctx.state.currentPageId))
      // A layer that was swapped back has gone, and the selection with it.
      ctx.setSelectedIds(
        new Set([...ctx.state.selectedIds].filter((id) => ctx.graph.getNode(id) !== undefined))
      )
    })
    ctx.requestRender()
  }

  return {
    createInstanceFromComponent,
    detachInstance,
    swapInstances,
    canResetInstanceChanges,
    resetInstanceChanges
  }
}
