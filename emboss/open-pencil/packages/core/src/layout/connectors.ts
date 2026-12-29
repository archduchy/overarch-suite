import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  connectorRoute,
  connectorSublayers,
  layoutConnector,
  routesItself
} from '@open-pencil/scene-graph/connectors'

import { sizeAutoResizingText } from './text/auto-resize'

/** How long elbows may look for a way around other layers in one go, in milliseconds. */
export const ROUTING_MS = 200

/**
 * Routes these connectors in turn. Once that has taken `ms`, the elbows that look for a way around
 * other layers go to `later` instead: a crowded board can hold hundreds that take a while each. The
 * others take next to no time.
 */
export function routeInTime(
  connectors: Iterable<SceneNode>,
  route: (connector: SceneNode) => void,
  later: (connector: SceneNode) => void,
  ms = ROUTING_MS
): void {
  const end = performance.now() + ms
  for (const connector of connectors) {
    if (routesItself(connector) && performance.now() > end) later(connector)
    else route(connector)
  }
}

/**
 * Routes each connector that has no route yet, as one read from a file that saved none, once its
 * label is measured, as FigJam routes such a connector when it opens. A saved route is kept,
 * unless it is an elbow's that runs through a layer it now goes around, as FigJam would not. Those
 * there is no time for go to `later`, or else stay as they are.
 */
export function routeShownConnectors(
  graph: SceneGraph,
  rootId: string,
  later: (connector: SceneNode) => void = () => undefined
): void {
  const connectors = graph
    .flattenTree(rootId)
    .flatMap(({ node }) => (node.type === 'CONNECTOR' ? [node] : []))
  routeInTime(connectors, (connector) => routeShownConnector(graph, connector), later)
}

/** Routes a connector as it is first shown, where it has no route to keep. */
export function routeShownConnector(graph: SceneGraph, connector: SceneNode): void {
  const line = connectorSublayers(graph, connector)?.line
  if (!line) return
  const saved = (line.vectorNetwork?.vertices.length ?? 0) > 0
  if (saved && !connectorRoute(graph, connector)?.around) return
  // A label that was saved with its route has its size, which others on a shared board show too.
  if (!saved) sizeAutoResizingText(graph, connector.id)
  layoutConnector(graph, connector)
}
