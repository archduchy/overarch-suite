import {
  mergeCauses,
  type SceneGraph,
  type SceneNode,
  type WriteCause
} from '@open-pencil/scene-graph'
import {
  layoutConnector,
  routesItself,
  type ObstacleBoxes
} from '@open-pencil/scene-graph/connectors'

import { routeShownConnector } from '#core/layout'

/** How long routing goes on before everything else gets a turn, in milliseconds. */
const SLICE_MS = 50

interface Waiting {
  /** Whether it only waits to be shown, which keeps a route it was saved with. */
  isShown: boolean
  cause: WriteCause
}

interface LateRoutingOptions {
  getGraph: () => SceneGraph
  /** Runs routing as such, so what it moves asks for no routing itself. */
  routeDuring: (route: () => void) => void
  onRouted: () => void
}

/**
 * Elbows that wait for their way around other layers, as looking for it takes a while on a crowded
 * board. They are routed a few at a time, with at least as long a pause after them, so the app goes
 * on working however many there are.
 */
export function createLateRouting({ getGraph, routeDuring, onRouted }: LateRoutingOptions) {
  const waiting = new Map<string, Waiting>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let restsUntil = 0

  function start() {
    if (timer !== null || waiting.size === 0) return
    timer = setTimeout(run, Math.max(0, restsUntil - performance.now()))
  }

  function rest(from: number) {
    const now = performance.now()
    restsUntil = now + (now - from)
  }

  function route(graph: SceneGraph, node: SceneNode, isShown: boolean, obstacles: ObstacleBoxes) {
    if (isShown) {
      graph.applyDerivedLayoutDuring(() =>
        graph.withLayoutMutations(() => routeShownConnector(graph, node))
      )
    } else {
      layoutConnector(graph, node, undefined, { obstacles })
    }
  }

  function run() {
    timer = null
    const graph = getGraph()
    const obstacles: ObstacleBoxes = new Map()
    const from = performance.now()
    try {
      routeDuring(() => {
        for (const [id, { isShown, cause }] of waiting) {
          waiting.delete(id)
          const node = graph.getNode(id)
          if (node && routesItself(node))
            graph.causedBy(cause, () => route(graph, node, isShown, obstacles))
          if (performance.now() - from > SLICE_MS) break
        }
      })
    } finally {
      rest(from)
      start()
    }
    onRouted()
  }

  return {
    add(id: string, { isShown, cause }: Waiting) {
      const known = waiting.get(id)
      waiting.set(id, {
        isShown: isShown && (known?.isShown ?? true),
        cause: known ? mergeCauses(known.cause, cause) : cause
      })
      start()
    },
    /** Counts what was routed since `from` as a slice, which a pause follows. */
    rest,
    /** Whether others' changes have to wait for the pause after what was routed last. */
    isResting: () => waiting.size > 0 || performance.now() < restsUntil,
    clear() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      waiting.clear()
    }
  }
}
