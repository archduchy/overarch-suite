import type { SceneGraph } from '@open-pencil/scene-graph'
import { maySpecDraw, type SpecDrawing } from '@open-pencil/scene-graph/specs'
import { sleep } from '@open-pencil/std/timing'

/** How long what others change goes on before a spec is drawn again for it, once for all of that. */
export const FOLLOWED_REDRAW = { quietMs: 1000, longestMs: 3000 } as const

/** How long drawing keeps everything else waiting at a time. */
const LONGEST_STRETCH_MS = 10

/** Waits a moment between two pieces of work whenever they have gone on for long. */
export function createBreaks(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < LONGEST_STRETCH_MS) return
    await sleep(0)
    since = performance.now()
  }
}

/** Draws a block of a spec as so much, and says whether it did. */
export type SpecWriter = (size: SpecDrawing, draw: () => void) => boolean

/**
 * Draws parts of a spec by `run`, where they fit, for whoever is behind what the graph changes for
 * now: reading a block takes a moment, and by then something else may be going on.
 */
export function specWriter(
  graph: SceneGraph,
  run: (draw: () => void) => void = (draw) => draw()
): SpecWriter {
  const { cause } = graph
  return (size, draw) =>
    graph.causedBy(cause, () => {
      if (!maySpecDraw(graph, size)) return false
      run(() => graph.drawForAllDuring(draw))
      return true
    })
}
