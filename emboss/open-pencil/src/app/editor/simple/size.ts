import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { axisSizing, enforcedAspectRatio, relativeSizeOf } from '@open-pencil/scene-graph/layout'

const LIMITS = ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'] as const

/**
 * Whether more than two numbers decide a layer's size: it hugs or fills, takes a share of its
 * frame, keeps to a limit or a ratio, or follows a variable. A text always does, as its box can
 * grow with what is written in it.
 */
export function hasOwnSizing(graph: SceneGraph, node: SceneNode): boolean {
  if (node.type === 'TEXT') return true
  if (enforcedAspectRatio(node) !== null) return true
  if (LIMITS.some((limit) => node[limit] !== null)) return true
  if ('width' in node.boundVariables || 'height' in node.boundVariables) return true
  return (['HORIZONTAL', 'VERTICAL'] as const).some(
    (axis) => relativeSizeOf(node, axis) !== null || axisSizing(graph, node, axis) !== 'FIXED'
  )
}
