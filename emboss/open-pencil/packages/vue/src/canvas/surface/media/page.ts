import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  mediaSourceOf,
  videoPlaybackOf,
  type MediaSource,
  type ResolvedVideoPlayback
} from '@open-pencil/scene-graph/media'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

/**
 * A layer shown with everything under it, such as a page, a frame, or a surface of a playing
 * prototype.
 */
export interface MediaRoot {
  id: string
  /** The graph it is drawn from, when that is not the document's own. */
  graph?: SceneGraph
}

/** What a presenting canvas shows: a deck's slides, or the screen and overlays of a prototype. */
export type PresentedMedia =
  | { slides: readonly MediaRoot[] }
  | { surfaces: readonly PresentedSurface[] }

/** A screen or overlay of a prototype, as its scene describes it. */
export interface PresentedSurface extends MediaRoot {
  graph: SceneGraph
  /** Where its top left corner is on the screen. */
  at: Vector
  /** How far scrolling or a transition moves the layers it moves. */
  layers: ReadonlyMap<string, Vector>
}

export function presentedRoots(scene: PresentedMedia): readonly MediaRoot[] {
  return 'surfaces' in scene ? scene.surfaces : scene.slides
}

/** A clip or GIF painted under some layers, with the layers that paint it. */
export interface PageMedia extends MediaSource {
  playback: ResolvedVideoPlayback
  nodeIds: Set<string>
  /** Where those layers are, on the page. */
  bounds: Rect[]
}

/**
 * How one clip plays that several paints show, since it has one player: it starts and repeats when
 * any of them asks for it, and is silent only when all of them are.
 */
function together(a: ResolvedVideoPlayback, b: ResolvedVideoPlayback): ResolvedVideoPlayback {
  return {
    ...a,
    autoplay: a.autoplay || b.autoplay,
    loop: a.loop || b.loop,
    muted: a.muted && b.muted
  }
}

function addMedia(graph: SceneGraph, node: SceneNode, found: Map<string, PageMedia>) {
  for (const paint of [...node.fills, ...node.strokes]) {
    const source = paint.visible ? mediaSourceOf(paint, graph.images) : null
    if (!source) continue
    const playback = videoPlaybackOf(paint)
    const entry = found.get(source.hash)
    if (entry) entry.playback = together(entry.playback, playback)
    const media = entry ?? { ...source, playback, nodeIds: new Set<string>(), bounds: [] }
    media.nodeIds.add(node.id)
    media.bounds.push(graph.getAbsoluteBounds(node.id))
    found.set(source.hash, media)
  }
}

/** Each clip and GIF shown under `roots`, by its hash; what a hidden layer holds stays silent. */
export function mediaUnder(
  document: SceneGraph,
  roots: Iterable<MediaRoot>
): Map<string, PageMedia> {
  const found = new Map<string, PageMedia>()
  for (const { id, graph = document } of roots) {
    const visit = (node: SceneNode) => {
      if (!node.visible) return
      addMedia(graph, node, found)
      for (const child of graph.getChildren(node.id)) visit(child)
    }
    const root = graph.getNode(id)
    if (root) visit(root)
  }
  return found
}

/** Whether a layer paints a video that waits for a click, as all do when motion is reduced. */
export function waitsForClick(node: SceneNode, still: boolean): boolean {
  return [...node.fills, ...node.strokes].some(
    (paint) =>
      paint.type === 'VIDEO' && paint.visible && (still || !videoPlaybackOf(paint).autoplay)
  )
}

/**
 * The layers of a prototype whose box holds a point of its screen and that `accepts` takes, the
 * ones on top first.
 */
export function presentedLayersAt(
  surfaces: readonly PresentedSurface[],
  point: Vector,
  accepts: (node: SceneNode) => boolean
): SceneNode[] {
  const found: SceneNode[] = []
  for (const { id, graph, at, layers } of surfaces.toReversed()) {
    const root = graph.getNode(id)
    if (!root) continue
    const corner = graph.getAbsolutePosition(id)
    const visit = (node: SceneNode, moved: Vector) => {
      if (!node.visible) return
      const by = layers.get(node.id)
      const offset = by ? { x: moved.x + by.x, y: moved.y + by.y } : moved
      for (const child of graph.getChildren(node.id).toReversed()) visit(child, offset)
      if (!accepts(node)) return
      const box = graph.getAbsoluteBounds(node.id)
      const x = point.x - at.x + corner.x - offset.x - box.x
      const y = point.y - at.y + corner.y - offset.y - box.y
      if (x >= 0 && y >= 0 && x <= box.width && y <= box.height) found.push(node)
    }
    visit(root, { x: 0, y: 0 })
  }
  return found
}
