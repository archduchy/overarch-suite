import { uniqBy } from 'es-toolkit'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { computeBounds } from '@open-pencil/scene-graph/geometry'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { EditorStore } from '@/app/editor/active-store'

/** The view following put on an agent's work, and the frames it was for. */
export interface FramedWork {
  frames: string
  view: ViewportTransform
}

/** A layer at the top of its page, section, or slide row: the frame a person reads as one. */
function isTopLayer(graph: SceneGraph, node: SceneNode): boolean {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  return parent?.type === 'CANVAS' || parent?.type === 'SECTION' || parent?.type === 'SLIDE_ROW'
}

/** The layers of `work` with none of the others inside: a call names the parent it adds to as well. */
function innermost(graph: SceneGraph, work: readonly string[]): SceneNode[] {
  const parents = new Set<string>()
  for (const id of work) {
    let parentId = graph.getNode(id)?.parentId
    while (parentId && !parents.has(parentId)) {
      parents.add(parentId)
      parentId = graph.getNode(parentId)?.parentId
    }
  }
  return work.flatMap((id) => (parents.has(id) ? [] : (graph.getNode(id) ?? [])))
}

/** Whether at least half of what could be seen of `start` to `start + length` is on screen. */
function showsSpan(start: number, length: number, screen: number): boolean {
  const seen = Math.min(start + length, screen) - Math.max(start, 0)
  return seen >= Math.min(length, screen) / 2
}

function shows(store: EditorStore, { panX, panY, zoom }: ViewportTransform, work: Rect): boolean {
  const { width, height } = store.getViewportSize()
  return (
    showsSpan(work.x * zoom + panX, work.width * zoom, width) &&
    showsSpan(work.y * zoom + panY, work.height * zoom, height)
  )
}

/**
 * The view that shows an agent's work: the top layers holding what it touched, at 100% or fitted
 * to their width, read from their top, or from the work itself where that is further down.
 * `framed` is kept while the agent stays in the same frames and what it touches can be seen there,
 * so the view rests during a long build but never misses an edit. Null for work that is no layer
 * on `pageId` here yet, such as a selection left on the page the agent's cursor just moved from.
 */
export function frameWork(
  store: EditorStore,
  work: readonly string[],
  pageId: string,
  framed: FramedWork | null
): FramedWork | null {
  const { graph } = store
  const here = work.filter((id) => graph.pageOf(id) === pageId)
  const tops = uniqBy(
    here.flatMap((id) => graph.closest(id, (node) => isTopLayer(graph, node)) ?? []),
    (node) => node.id
  )
  if (tops.length === 0) return null
  const boundsOf = (nodes: SceneNode[]) =>
    computeBounds(nodes.map((node) => getAxisAlignedWorldBounds(node, graph)))
  const bounds = boundsOf(tops)
  const touched = boundsOf(innermost(graph, here))
  const frames = `${tops.map((node) => node.id).join(',')}@${Math.round(bounds.width)}`
  if (framed?.frames === frames && shows(store, framed.view, touched)) return framed
  const fromTop = store.viewportFollowing(bounds)
  if (shows(store, fromTop, touched)) return { frames, view: fromTop }
  const { y, height } = touched
  return { frames, view: store.viewportFollowing({ ...bounds, y, height }) }
}
