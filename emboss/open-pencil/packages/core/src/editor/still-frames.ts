import {
  followedDrawing,
  OWN_EDIT,
  UNKNOWN_CAUSE,
  type SceneGraph,
  type WriteCause
} from '@open-pencil/scene-graph'

/**
 * Who has the still frames that a change asks for drawn. Where others can change the document,
 * whoever made a change draws them and sends them: this copy only shows what follows from a change
 * that arrived, such as a variable's new value or a font that loaded.
 */
export function frameCause(graph: SceneGraph): WriteCause {
  if (!followedDrawing(graph)) return OWN_EDIT
  return graph.isApplyingDerivedLayout && graph.cause === OWN_EDIT ? UNKNOWN_CAUSE : graph.cause
}

/** The same for a stale frame found in the document, which may be left to others. */
export const openedFrameCause = (graph: SceneGraph): WriteCause =>
  followedDrawing(graph) ? UNKNOWN_CAUSE : OWN_EDIT
