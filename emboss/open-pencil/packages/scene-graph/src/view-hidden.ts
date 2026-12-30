import type { SceneGraph } from './graph'

/**
 * Layers put out of sight on the canvas without changing the document: "Hide the others". They are
 * neither drawn nor hit there. Nothing here is saved or exported, which draw and write the layers
 * as the document has them.
 */
interface ViewHidden {
  pages: Map<string, ReadonlySet<string>>
  /** Every page's layers together; layer ids are unique across pages. */
  all: ReadonlySet<string>
}

const views = new WeakMap<SceneGraph, ViewHidden>()

/** The layers out of sight, or nothing when there are none; a lookup, made once per frame. */
export function viewHiddenLayers(graph: SceneGraph): ReadonlySet<string> | undefined {
  return views.get(graph)?.all
}

export function isViewHidden(graph: SceneGraph, nodeId: string): boolean {
  return views.get(graph)?.all.has(nodeId) === true
}

/** Whether "Hide the others" is on for a page. */
export function hasViewHidden(graph: SceneGraph, pageId: string): boolean {
  return views.get(graph)?.pages.has(pageId) === true
}

/**
 * Every layer of a page that is neither one of `keep`, nor inside one, nor around one: the
 * outermost of each such branch, since hiding a layer hides what is in it.
 */
export function layersBeside(
  graph: SceneGraph,
  pageId: string,
  keep: ReadonlySet<string>
): Set<string> {
  const around = new Set<string>()
  for (const id of keep) {
    let parentId = graph.getNode(id)?.parentId
    while (parentId && parentId !== pageId && !around.has(parentId)) {
      around.add(parentId)
      parentId = graph.getNode(parentId)?.parentId
    }
  }
  const beside = new Set<string>()
  const walk = (parentId: string) => {
    for (const child of graph.getChildren(parentId)) {
      if (keep.has(child.id)) continue
      if (around.has(child.id)) walk(child.id)
      else beside.add(child.id)
    }
  }
  walk(pageId)
  return beside
}

/** Puts a page's layers out of sight, or with `null` brings all of that page's back. */
export function setViewHidden(
  graph: SceneGraph,
  pageId: string,
  ids: ReadonlySet<string> | null
): void {
  const pages = new Map(views.get(graph)?.pages)
  if (ids) pages.set(pageId, ids)
  else pages.delete(pageId)
  if (pages.size === 0) views.delete(graph)
  else views.set(graph, { pages, all: new Set([...pages.values()].flatMap((set) => [...set])) })
}
