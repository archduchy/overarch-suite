import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'

export interface ScreenChoice {
  id: string
  name: string
  /** Picked on the canvas, inside or beside the page's screens. */
  selected: boolean
}

export interface ScreenChoices {
  screens: ScreenChoice[]
  /** The one to start with: what is selected, or else the page's first screen. */
  first: string | null
}

const holdsScreens = (node: SceneNode) => node.type === 'SECTION'

/** The page's screens: its frames, also those lying in sections. */
function pageScreens(graph: SceneGraph, parentId: string): SceneNode[] {
  return graph.getChildren(parentId).flatMap((node) => {
    if (!node.visible) return []
    if (holdsScreens(node)) return pageScreens(graph, node.id)
    return isLayerContainer(node) && node.type !== 'GROUP' ? [node] : []
  })
}

/** The screen that holds `node`, or null for a layer outside every screen. */
function screenAround(
  graph: SceneGraph,
  node: SceneNode,
  screens: ReadonlySet<string>
): string | null {
  for (let at: SceneNode | undefined = node; at;) {
    if (screens.has(at.id)) return at.id
    at = at.parentId ? graph.getNode(at.parentId) : undefined
  }
  return null
}

/** What can be exported for Roblox from the page in view, given what is selected on it. */
export function screenChoices(
  graph: SceneGraph,
  pageId: string,
  selectedIds: ReadonlySet<string>
): ScreenChoices {
  const frames = pageScreens(graph, pageId)
  const ids = new Set(frames.map((node) => node.id))
  const screens = frames.map(({ id, name }) => ({ id, name, selected: false }))
  const selection = [...selectedIds].flatMap((id) => graph.getNode(id) ?? [])
  const around = selection.map((node) => screenAround(graph, node, ids)).find((id) => id !== null)
  const [only] = selection
  const single = selection.length === 1 && !ids.has(only.id) && !holdsScreens(only) ? only : null
  if (single) screens.push({ id: single.id, name: single.name, selected: true })
  return { screens, first: around ?? single?.id ?? screens.at(0)?.id ?? null }
}
