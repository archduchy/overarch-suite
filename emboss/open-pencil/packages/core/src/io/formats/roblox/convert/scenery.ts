import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'

import { absoluteRenderBounds } from '#core/geometry/render-bounds'

import { Controls } from './controls'
import {
  castsWhatItHolds,
  cutsTurned,
  hasWholeLayerEffect,
  holdsText,
  isDrawing,
  isPainted,
  paintedBounds,
  pictureRuns,
  shownChildren
} from './looks'
import { blends } from './paint'
import { overlaps } from './place'

/** What of a screen goes into one picture behind everything else. */
export interface Scenery {
  screen: SceneNode
  /** Layers that are in it with all they hold. */
  whole: ReadonlySet<string>
  /** Containers whose own look alone is in it. */
  looks: ReadonlySet<string>
  /** What to change on the screen's layers so that it draws the picture alone. */
  without: ReadonlyMap<SceneNode, Partial<SceneNode>>
  /** The outermost layers that are in it whole, to tell the person. */
  named: SceneNode[]
}

/** Roblox sets text in its own fonts, which run a little wider or narrower than the design's. */
const TEXT_ROOM = 0.12

/** Whether a container becomes an object holding others, and not one picture. */
function opens(graph: SceneGraph, node: SceneNode): boolean {
  return (
    isLayerContainer(node) &&
    node.opacity >= 1 &&
    !blends(node) &&
    !hasWholeLayerEffect(node) &&
    !castsWhatItHolds(node) &&
    !isDrawing(graph, node) &&
    !cutsTurned(graph, node)
  )
}

/**
 * Walks a screen from back to front and gathers what can be one picture behind the rest: all but
 * the parts a player uses, and all but what lies over such a part, which would slip behind it.
 */
class SceneryWalk {
  readonly whole = new Set<string>()
  readonly looks = new Set<string>()
  readonly without = new Map<SceneNode, Partial<SceneNode>>()
  readonly #staying: VisualBounds[] = []
  readonly #controls: Controls

  constructor(
    private readonly graph: SceneGraph,
    screen: SceneNode
  ) {
    this.#controls = new Controls(graph, screen)
  }

  /** Whether something with these bounds has only scenery behind it. */
  #clear(bounds: VisualBounds): boolean {
    return !this.#staying.some((other) => overlaps(other, bounds))
  }

  #stay(node: SceneNode, bounds: VisualBounds): void {
    const room = node.type === 'TEXT' ? (bounds.maxX - bounds.minX) * TEXT_ROOM : 0
    this.#staying.push({ ...bounds, minX: bounds.minX - room, maxX: bounds.maxX + room })
  }

  layer(node: SceneNode): void {
    if (!node.visible || node.type === 'SLICE' || node.opacity <= 0) return
    const used = this.#controls.has(node)
    if (!used && opens(this.graph, node)) {
      this.container(node)
      return
    }
    this.#together([node], used)
  }

  container(node: SceneNode): void {
    this.#ownLook(node)
    const children = paintOrder(node).flatMap((id) => this.graph.getNode(id) ?? [])
    const runs = pictureRuns(this.graph, children)
    let next = 0
    for (const { start, end, clips } of runs) {
      for (; next < start; next++) this.layer(children[next])
      const layers = children.slice(start, end)
      this.#together(
        layers,
        layers.some((child) => this.#holdsUsed(child)),
        // What is clipped to a layer shows only where that one does.
        clips ? layers.slice(0, 1) : layers
      )
      next = end
    }
    for (; next < children.length; next++) this.layer(children[next])
  }

  /** Whether a layer that shows is one a player uses, or holds one. */
  #holdsUsed(node: SceneNode): boolean {
    return (
      node.visible &&
      (this.#controls.has(node) ||
        shownChildren(this.graph, node).some((child) => this.#holdsUsed(child)))
    )
  }

  /** Layers that go into the picture together or not at all; `covering` are those that take room. */
  #together(layers: readonly SceneNode[], used: boolean, covering = layers): void {
    const drawn = covering.flatMap((node) => {
      const bounds = absoluteRenderBounds(this.graph, node)
      return bounds ? [{ node, bounds }] : []
    })
    const joins =
      !used &&
      drawn.every(({ bounds }) => this.#clear(bounds)) &&
      !layers.some((node) => node.visible && (holdsText(this.graph, node) || this.#holdsUsed(node)))
    if (joins) {
      for (const { id } of layers) this.whole.add(id)
      return
    }
    for (const { node, bounds } of drawn) this.#stay(node, bounds)
    for (const node of layers) this.without.set(node, { visible: false })
  }

  #ownLook(node: SceneNode): void {
    if (!isPainted(node)) return
    const bounds = paintedBounds(this.graph, node)
    if (!bounds) return
    if (this.#clear(bounds)) {
      this.looks.add(node.id)
      return
    }
    this.#stay(node, bounds)
    this.without.set(node, { fills: [], strokes: [], effects: [] })
  }

  /** Whether all a container shows is in the picture; its layers count one by one until then. */
  #allIn(node: SceneNode): boolean {
    if (this.whole.has(node.id)) return true
    if (!isLayerContainer(node) || (isPainted(node) && !this.looks.has(node.id))) return false
    const shown = shownChildren(this.graph, node)
    if (shown.length === 0 && !isPainted(node)) return false
    return shown.every((child) => this.#allIn(child))
  }

  /** The outermost layers of `node` that are in the picture with all they hold. */
  outermost(node: SceneNode): SceneNode[] {
    return shownChildren(this.graph, node).flatMap((child) =>
      this.#allIn(child) ? [child] : this.outermost(child)
    )
  }
}

/** What of the screen can be one picture behind the rest, or null when there is nothing to part. */
export function findScenery(graph: SceneGraph, screen: SceneNode): Scenery | null {
  if (!opens(graph, screen) || screen.scrollDirection !== 'NONE') return null
  const walk = new SceneryWalk(graph, screen)
  walk.container(screen)
  if (walk.whole.size === 0) return null
  const named = walk.outermost(screen)
  for (const { id } of named) walk.whole.add(id)
  const { whole, looks, without } = walk
  return { screen, whole, looks, without, named }
}
