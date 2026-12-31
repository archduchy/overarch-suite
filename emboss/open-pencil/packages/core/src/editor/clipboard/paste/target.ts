import type { NodeType, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { readIcon } from '@open-pencil/scene-graph/icons'
import { createsComponentCycle, cycleSafeParent } from '@open-pencil/scene-graph/instances'
import { indexAboveClipped } from '@open-pencil/scene-graph/masks'
import Matrix from '@open-pencil/scene-graph/matrix'
import { CONTAINER_TYPES } from '@open-pencil/scene-graph/node-defaults'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { acceptingParent } from '#core/editor/components/slots'
import type { EditorContext } from '#core/editor/types'
import { canvasRootId } from '#core/editor/views'

/**
 * Where ordinary paste, inserts, and file drops go; replacement paste uses its target's parent.
 * Never the locked part of an instance, only its slots, and never a locked or hidden layer or
 * anything in one: what is outside it takes them.
 */
export function resolvePasteTarget(ctx: Pick<EditorContext, 'graph' | 'state'>): string {
  return acceptingParent(ctx, outsideLockedAndHidden(ctx.graph, pasteTargetCandidate(ctx)))
}

/** The layer itself, or the parent of the outermost locked or hidden layer around it. */
function outsideLockedAndHidden(graph: SceneGraph, id: string): string {
  let outside = id
  graph.closest(id, (node) => {
    if ((node.locked || !node.visible) && node.type !== 'CANVAS' && node.parentId)
      outside = node.parentId
    return false
  })
  return outside
}

/** The one layer selected, unless it lies outside the container being edited. */
function loneSelection(ctx: Pick<EditorContext, 'graph' | 'state'>): SceneNode | null {
  const [id, ...rest] = ctx.state.selectedIds
  if (!id || rest.length > 0) return null
  const entered = ctx.state.enteredContainerId
  if (entered && (id === entered || !ctx.graph.isDescendant(id, entered))) return null
  return ctx.graph.getNode(id) ?? null
}

function pasteTargetCandidate(ctx: Pick<EditorContext, 'graph' | 'state'>): string {
  const root = ctx.state.enteredContainerId ?? canvasRootId(ctx.graph, ctx.state)
  const node = loneSelection(ctx)
  if (!node) return root
  // A layer selected off the slide on the stage is hidden there, so the paste stays on the stage.
  if (root !== ctx.state.currentPageId && !ctx.graph.isWithin(node.id, root)) return root
  // An icon is one drawing, so the next one goes beside it, never among its paths.
  if (CONTAINER_TYPES.has(node.type) && node.type !== 'CANVAS' && !readIcon(node)) return node.id
  return node.parentId ?? root
}

/**
 * The place among `parentId`'s children directly above the selected layer, or above the one the
 * selected layer is inside, where Figma puts what is added beside it: in an auto layout it follows
 * that layer in the flow. Layers clipped to it stay so, below what is added. Undefined, for on top of them all, with no such layer or none above it.
 */
export function indexAboveSelection(
  ctx: Pick<EditorContext, 'graph' | 'state'>,
  parentId: string
): number | undefined {
  const node = loneSelection(ctx)
  const child = node && ctx.graph.closest(node.id, (layer) => layer.parentId === parentId)
  const parent = ctx.graph.getNode(parentId)
  if (!child || !parent) return undefined
  const { childIds } = parent
  const index = indexAboveClipped(ctx.graph, parent, childIds.indexOf(child.id) + 1)
  return index === childIds.length ? undefined : index
}

/**
 * Where a copy goes that belongs above the child at `top`: a clipped one directly there, so it is
 * clipped to the same layer, and any other above what is clipped there already.
 */
export function indexAboveCopied(graph: SceneGraph, copyId: string, top: number): number {
  const copy = graph.getNode(copyId)
  const parent = copy?.parentId ? graph.getNode(copy.parentId) : undefined
  if (!copy || !parent || isClippedToBelow(copy)) return top + 1
  return indexAboveClipped(graph, parent, top + 1)
}

/** Puts layers just added to `parentId` at `index`, in order; those that went elsewhere stay there. */
export function placeAtIndex(
  graph: SceneGraph,
  created: readonly string[],
  parentId: string,
  index: number | undefined
): void {
  if (index === undefined) return
  const added = created.filter((id) => graph.getNode(id)?.parentId === parentId)
  for (const [offset, id] of added.entries()) graph.insertChildAt(id, parentId, index + offset)
}

/**
 * Where a paste with nothing selected goes, as Figma pastes it: back into the frame or section
 * the layers were copied out of, while it still exists on this page and takes layers. Null for
 * top-level layers, layers from several places, or a parent that is gone.
 */
export function sourcePasteTarget(
  ctx: Pick<EditorContext, 'graph' | 'state'>,
  sourceIds: readonly (string | null)[]
): string | null {
  const [id, ...rest] = sourceIds
  if (!id || rest.some((other) => other !== id)) return null
  if (ctx.state.selectedIds.size > 0 || ctx.state.enteredContainerId) return null
  if (!ctx.graph.getNode(id) || ctx.graph.pageOf(id) !== ctx.state.currentPageId) return null
  // With a slide on the stage, layers go back only to a place on it, where they can be seen.
  const root = canvasRootId(ctx.graph, ctx.state)
  if (root !== ctx.state.currentPageId && id !== root && !ctx.graph.isDescendant(id, root)) {
    return null
  }
  return acceptingParent(ctx, id) === id ? id : null
}

/** Layers that take a paste, except of themselves: a main component's copies are its instances. */
const PASTED_BESIDE_ITSELF = new Set<NodeType>(['FRAME', 'GROUP', 'SECTION'])

/**
 * The parent of the selected layer when that is one of `copyIds`, the layers on the clipboard and
 * what was pasted from it: a frame still selected after Copy, or after the paste before, gets the
 * next copy beside it, never inside itself.
 */
function besideOwnCopy(
  ctx: Pick<EditorContext, 'graph' | 'state'>,
  copyIds: ReadonlySet<string>
): string | null {
  const node = loneSelection(ctx)
  if (!node?.parentId || !copyIds.has(node.id)) return null
  // The slide on the stage takes the paste itself: its row is the deck's.
  if (node.id === canvasRootId(ctx.graph, ctx.state)) return null
  if (!PASTED_BESIDE_ITSELF.has(node.type)) return null
  return acceptingParent(ctx, outsideLockedAndHidden(ctx.graph, node.parentId))
}

/**
 * Where a paste goes before cycles are checked: a replaced layer's parent, the frame a paste with
 * nothing selected came from (`returningTo`), the parent of a selected layer that is itself one
 * of the copies (`copyIds`), or the selection's paste target.
 */
export function requestedPasteTarget(
  ctx: Pick<EditorContext, 'graph' | 'state'>,
  sourceIds: readonly (string | null)[],
  replacedParentId: string | null,
  atCursor: boolean,
  copyIds: ReadonlySet<string> = new Set()
): { requestedTarget: string; returningTo: string | null } {
  const returningTo = replacedParentId || atCursor ? null : sourcePasteTarget(ctx, sourceIds)
  const beside = atCursor ? null : besideOwnCopy(ctx, copyIds)
  return {
    requestedTarget: replacedParentId ?? returningTo ?? beside ?? resolvePasteTarget(ctx),
    returningTo
  }
}

type PastedTree = SceneNode & { children?: PastedTree[] }

/**
 * Whether a pasted component is one of this document's own, still in place: one deleted to the
 * internal page or copied from another document pastes as a new component.
 */
export function livePastedComponent(
  graph: SceneGraph,
  node: PastedTree,
  sameDocument: boolean
): boolean {
  if (!sameDocument || node.type !== 'COMPONENT') return false
  if (graph.getNode(node.id)?.type !== 'COMPONENT') return false
  const pageId = graph.pageOf(node.id)
  return !pageId || !graph.getNode(pageId)?.internalOnly
}

/**
 * The set a live variant pasted onto itself, or into its own layers, goes into as a new variant:
 * Figma pastes a main component beside itself, and beside a variant is its set.
 */
function ownVariantSet(
  graph: SceneGraph,
  targetId: string,
  liveComponentIds: ReadonlySet<string>
): string | null {
  for (const id of liveComponentIds) {
    if (targetId !== id && !graph.isDescendant(targetId, id)) continue
    const parentId = graph.getNode(id)?.parentId
    if (parentId && graph.getNode(parentId)?.type === 'COMPONENT_SET') return parentId
  }
  return null
}

/**
 * The document's components that pasted instances point at, with the live components that paste
 * as instances of themselves; other copied components are new ones.
 */
function pastedComponentIds(
  graph: SceneGraph,
  trees: readonly PastedTree[],
  liveComponentIds: ReadonlySet<string> = new Set()
): string[] {
  const copied = new Set<string>()
  const referenced = new Set<string>()
  const visit = (node: PastedTree) => {
    if (liveComponentIds.has(node.id)) {
      referenced.add(node.id)
      return
    }
    copied.add(node.id)
    if (node.type === 'INSTANCE' && node.componentId) referenced.add(node.componentId)
    for (const child of node.children ?? []) visit(child)
  }
  for (const tree of trees) visit(tree)
  return [...referenced].filter((id) => !copied.has(id) && graph.getNode(id)?.type === 'COMPONENT')
}

/**
 * Where a paste lands without a component containing itself: a live variant pasted onto itself
 * tries its own set first, a set target checks snapshot subtrees because variants are tree-copied
 * there, and climbing past a set re-checks live components as instances.
 */
export function cycleSafePasteTarget(
  graph: SceneGraph,
  requestedTarget: string,
  trees: readonly PastedTree[],
  liveComponentIds: ReadonlySet<string>
): string {
  const candidateTarget = ownVariantSet(graph, requestedTarget, liveComponentIds) ?? requestedTarget
  if (graph.getNode(candidateTarget)?.type !== 'COMPONENT_SET') {
    return cycleSafeParent(
      graph,
      candidateTarget,
      pastedComponentIds(graph, trees, liveComponentIds)
    )
  }
  const copiedIds = pastedComponentIds(graph, trees)
  if (copiedIds.every((id) => !createsComponentCycle(graph, id, candidateTarget))) {
    return candidateTarget
  }
  const instanceIds = pastedComponentIds(graph, trees, liveComponentIds)
  const safe = graph.closest(
    candidateTarget,
    (node) =>
      node.id !== candidateTarget &&
      node.type !== 'COMPONENT_SET' &&
      instanceIds.every((id) => !createsComponentCycle(graph, id, node.id))
  )
  return safe?.id ?? candidateTarget
}

/** A canvas point in the coordinates of the layer pasted into, where its new children sit. */
export function parentLocalPoint(
  ctx: Pick<EditorContext, 'graph'>,
  parentId: string,
  x: number,
  y: number
): Vector {
  const parent = ctx.graph.getNode(parentId)
  if (!parent) return { x, y }
  const inverse = Matrix.invert(getWorldMatrix(parent, ctx.graph))
  return inverse ? Matrix.mapPoint(inverse, { x, y }) : { x, y }
}
