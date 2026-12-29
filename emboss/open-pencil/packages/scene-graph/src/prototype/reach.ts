import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { placedLinks, type ActionPath } from './actions'
import { nextFlowName, pageFlows, screenOf } from './flows'
import { linkTargets } from './links'
import type { PrototypeFlowStart } from './types'

/** A link drawn on the canvas: the layer it leaves, its place there, and the layer it goes to. */
export interface PageLink {
  source: SceneNode
  /** Where the interaction is among the layer's. */
  interaction: number
  /** Where the action is among the interaction's, conditionals' blocks included. */
  action: ActionPath
  target: SceneNode
}

function pageOf(graph: SceneGraph, id: string): SceneNode | undefined {
  return graph.closest(id, (node) => node.type === 'CANVAS') ?? undefined
}

/**
 * The links of a page's layers that go to another layer of the page which exists. A component's
 * change to another of its variants is not one: Figma draws those only inside the set.
 */
export function pageLinks(graph: SceneGraph, pageId: string): PageLink[] {
  return graph.prototypeLinkSources().flatMap((source) => {
    if (pageOf(graph, source.id)?.id !== pageId) return []
    return source.interactions.flatMap(({ actions }, interaction) =>
      [...placedLinks(actions)].flatMap(({ link, path }) => {
        if (link.targetId === null || link.targetId === source.id) return []
        if (link.navigation === 'CHANGE_TO' && source.type !== 'COMPONENT') return []
        const target = graph.getNode(link.targetId)
        return target ? [{ source, interaction, action: path, target }] : []
      })
    )
  })
}

/** The screens a flow from `startId` can reach by its links, the start included. */
export function reachableScreens(graph: SceneGraph, startId: string): Set<string> {
  const goesTo = new Map<string, Set<string>>()
  for (const source of graph.prototypeLinkSources()) {
    const from = screenOf(graph, source.id)
    if (!from) continue
    const targets = goesTo.get(from.id) ?? new Set<string>()
    for (const id of linkTargets(source)) {
      const to = screenOf(graph, id)
      if (to) targets.add(to.id)
    }
    goesTo.set(from.id, targets)
  }
  const reached = new Set([startId])
  for (const id of reached) for (const next of goesTo.get(id) ?? []) reached.add(next)
  return reached
}

/**
 * The flow a first link starts at the screen it leaves, as in Figma: none when a flow of the page
 * already reaches the screens the linked layers are on.
 */
export function flowForLink(
  graph: SceneGraph,
  sourceIds: Iterable<string>
): { screenId: string; flowStart: PrototypeFlowStart } | null {
  for (const id of sourceIds) {
    const screen = screenOf(graph, id)
    const page = screen && pageOf(graph, screen.id)
    if (!screen || !page) continue
    const flows = pageFlows(graph, page.id)
    if (flows.some((flow) => reachableScreens(graph, flow.id).has(screen.id))) continue
    return {
      screenId: screen.id,
      flowStart: { name: nextFlowName(graph, page.id), description: '' }
    }
  }
  return null
}
