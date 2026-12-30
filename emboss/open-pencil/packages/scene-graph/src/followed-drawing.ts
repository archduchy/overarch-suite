import type { WriteCause } from './cause'
import type { SceneGraph } from './graph'
import { isFollowedFrame, storedImages } from './images'
import { shaderEffectImages } from './shaders/model'

/**
 * What the app may draw by itself where others can change the document. A few characters of theirs
 * can stand for a table of all variables, and one small shader can sit on any number of layers.
 */
export interface FollowedDrawing {
  /**
   * Whether something may be drawn now as layers and texts of so many bytes, which the others are
   * sent at once, for those behind it.
   */
  mayDraw(bytes: number, cause: WriteCause): boolean
  /** The same for a picture this copy of the document keeps to itself; it counts from then on. */
  mayKeep(bytes: number): boolean
}

/** What the still frames drawn here for others' changes take. */
function followedFrameBytes(graph: SceneGraph): number {
  let bytes = 0
  // Painted pictures are none of those, and going through them would pack each as a file.
  for (const image of storedImages(graph.images).values())
    if (isFollowedFrame(image)) bytes += image.length
  return bytes
}

/** Lets go of those that no layer shows any more, as they can be drawn again. */
function dropUnusedFrames(graph: SceneGraph): void {
  const unused = new Set<string>()
  for (const [name, image] of storedImages(graph.images))
    if (isFollowedFrame(image)) unused.add(name)
  if (unused.size === 0) return
  for (const node of graph.getAllNodes()) {
    for (const paint of [...node.fills, ...node.strokes]) unused.delete(paint.imageHash ?? '')
    for (const name of shaderEffectImages(node.effects)) unused.delete(name)
  }
  for (const name of unused) graph.images.delete(name)
}

const limits = new WeakMap<SceneGraph, FollowedDrawing>()
const waiting = new WeakMap<SceneGraph, Map<string, () => void>>()

/** What is still drawn of what others left behind once a document is shared no more. */
const AFTERWARDS_BYTES = 64 * 1024 * 1024
const afterwards = new WeakMap<SceneGraph, number>()

/** Has the app ask before it draws, while a document is shared. Returns what ends this. */
export function limitFollowedDrawing(graph: SceneGraph, limit: FollowedDrawing): () => void {
  limits.set(graph, limit)
  drawAgain(graph)
  return () => {
    if (limits.get(graph) !== limit) return
    limits.delete(graph)
    afterwards.set(graph, AFTERWARDS_BYTES)
    drawAgain(graph)
  }
}

/** Tries again what could not be drawn. */
export function drawAgain(graph: SceneGraph): void {
  const drawings = waiting.get(graph)
  waiting.delete(graph)
  for (const draw of drawings?.values() ?? []) draw()
}

/**
 * Has something tried again that might not be drawn, such as once there is room or the document is
 * shared no more; of each name, the last.
 */
export function whenDrawingAnew(graph: SceneGraph, name: string, draw: () => void): void {
  waiting.set(graph, (waiting.get(graph) ?? new Map()).set(name, draw))
}

export const followedDrawing = (graph: SceneGraph): FollowedDrawing | undefined => limits.get(graph)

/** Whether what others are behind may be drawn as so many bytes; once nobody else is here, so much. */
export function mayDrawFollowed(graph: SceneGraph, bytes: number, cause: WriteCause): boolean {
  const limit = limits.get(graph)
  if (limit) return limit.mayDraw(bytes, cause)
  const room = afterwards.get(graph)
  if (room === undefined) return true
  if (bytes > room) return false
  afterwards.set(graph, room - bytes)
  return true
}

/** How often pictures that nothing shows any more are looked for, once there is no room. */
const RECLAIM_EVERY_MS = 3000

/**
 * Has everything drawn in a document come to at most so many bytes, whoever is behind it, and the
 * pictures kept for it, whenever they were drawn, to as many.
 */
export function drawingAllowance(graph: SceneGraph, bytes: number): FollowedDrawing {
  let drawn = 0
  dropUnusedFrames(graph)
  let kept = followedFrameBytes(graph)
  let reclaimed = -Infinity
  function reclaim() {
    if (performance.now() - reclaimed < RECLAIM_EVERY_MS) return
    dropUnusedFrames(graph)
    kept = followedFrameBytes(graph)
    reclaimed = performance.now()
  }
  return {
    mayDraw(more) {
      if (drawn + more > bytes) return false
      drawn += more
      return true
    },
    mayKeep(more) {
      if (kept + more > bytes) reclaim()
      if (kept + more > bytes) return false
      kept += more
      return true
    }
  }
}
