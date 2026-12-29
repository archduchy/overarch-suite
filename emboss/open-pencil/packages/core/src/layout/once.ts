import type { SceneGraph } from '@open-pencil/scene-graph'

import { computeLayoutsAround } from '#core/layout'

/** The layers to lay out once the edit of several layers under way is done, by its graph. */
const waiting = new WeakMap<SceneGraph, Set<string>>()

/** Lays out `id`, or leaves it to the edit of several layers under way (`layOutOnce`). */
export function layOutLayer(graph: SceneGraph, id: string): void {
  const later = waiting.get(graph)
  if (later) later.add(id)
  else computeLayoutsAround(graph, [id])
}

/**
 * Runs an edit of several layers and lays out what it touched once, after all of them: siblings
 * share the frame around them, and laying it out again for each one takes a time that grows with
 * the square of their number. `settle` runs that layout, as to record it; an edit that throws lays
 * nothing out, as its caller takes it back. One inside another leaves its layout to the outer one.
 */
export function layOutOnce<T>(
  graph: SceneGraph,
  edit: () => T,
  settle: (layOut: () => void) => void = (layOut) => layOut()
): T {
  if (waiting.has(graph)) return edit()
  const ids = new Set<string>()
  waiting.set(graph, ids)
  let result: T
  try {
    result = edit()
  } finally {
    waiting.delete(graph)
  }
  settle(() => computeLayoutsAround(graph, ids))
  return result
}
