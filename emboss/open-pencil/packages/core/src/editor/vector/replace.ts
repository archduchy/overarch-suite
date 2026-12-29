import { pick } from 'es-toolkit/object'

import type { SceneNode, VariableWidthPoint } from '@open-pencil/scene-graph'
import { copyEffects, copyFills, copyStrokes } from '@open-pencil/scene-graph/copy'

import type { EditorContext } from '#core/editor/types'
import type { VectorPathChanges } from '#core/vector/placement'

/** What a vector made from a layer keeps of it, beside its path. */
const KEPT_FIELDS = [
  'name',
  'rotation',
  'flipX',
  'flipY',
  'opacity',
  'blendMode',
  'visible',
  'isMask',
  'maskType',
  'strokeWeight',
  'strokeAlign',
  'strokeCap',
  'strokeJoin',
  'strokeMiterLimit',
  'horizontalConstraint',
  'verticalConstraint',
  'layoutPositioning'
] as const

/**
 * Creates a vector over `path` that looks and is placed as `like` does, just above it among its
 * siblings, and returns its id. Its stroke is as wide along the path as `variableWidthPoints` say.
 * Run it inside a recorded edit.
 */
export function createVectorLike(
  ctx: EditorContext,
  like: SceneNode,
  path: VectorPathChanges,
  variableWidthPoints: VariableWidthPoint[] = []
): string {
  const parentId = like.parentId ?? ctx.state.currentPageId
  const index = ctx.graph.getNode(parentId)?.childIds.indexOf(like.id) ?? -1
  const vector = ctx.graph.createNode('VECTOR', parentId, {
    ...structuredClone(pick(like, KEPT_FIELDS)),
    dashPattern: [...like.dashPattern],
    effects: copyEffects(like.effects),
    ...path,
    variableWidthPoints,
    fills: copyFills(path.fills),
    strokes: copyStrokes(path.strokes)
  })
  ctx.graph.insertChildAt(vector.id, parentId, index + 1)
  return vector.id
}
