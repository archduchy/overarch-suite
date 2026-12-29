import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

/**
 * Why a layer shows nothing: its own color is hidden, or what it holds is, or it has no color or
 * words yet.
 */
export type NothingShownReason = 'color-hidden' | 'layers-hidden' | 'empty'

/** A layer that shows nothing, so there is no screen to make of it. */
export class NothingShownError extends Error {
  constructor(
    readonly layer: string,
    readonly reason: NothingShownReason
  ) {
    super(`"${layer}" shows nothing, so there is nothing to export`)
    this.name = 'NothingShownError'
  }
}

const hidesColor = (node: SceneNode) =>
  [...node.fills, ...node.strokes].some((paint) => !paint.visible)

function hidesLayers(graph: SceneGraph, node: SceneNode): boolean {
  return graph
    .getChildren(node.id)
    .some((child) => !child.visible || hidesColor(child) || hidesLayers(graph, child))
}

function reasonFor(graph: SceneGraph, node: SceneNode): NothingShownReason {
  if (hidesLayers(graph, node)) return 'layers-hidden'
  return hidesColor(node) ? 'color-hidden' : 'empty'
}

export function nothingShown(graph: SceneGraph, node: SceneNode): NothingShownError {
  return new NothingShownError(node.name, reasonFor(graph, node))
}
