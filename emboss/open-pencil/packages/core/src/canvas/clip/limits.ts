import { isEmptyObject } from 'es-toolkit/predicate'

import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { blurReach, widestBlurRadius } from '@open-pencil/scene-graph/blur'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import {
  clippedChildren,
  isVisibleMask,
  maskRuns,
  type ClippedChildren
} from '@open-pencil/scene-graph/masks'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import {
  createPatternSourceLookup,
  resolvedPatternSourceIds
} from '@open-pencil/scene-graph/paints'
import { shownMediaHashes } from '@open-pencil/scene-graph/transfer'

/** What hides a part of a layer: the layer it, or one it is in, is clipped to, or masks beside it. */
export interface PictureLimit {
  readonly kind: 'base' | 'masks'
  /** The base, or the masks, which let through what any one of them does. */
  readonly ids: readonly string[]
  /** Maps the axes of the layer with the picture onto those `ids` are placed in. */
  readonly fromLayer: Mat3
  /** How far effects between the two spread a pixel, so one past the edge has a part in the look. */
  readonly reach: number
}

/** A fill that shows a picture, and all that hides parts of it. */
export interface PicturePlace {
  readonly node: SceneNode
  readonly fill: Fill
  readonly limits: readonly PictureLimit[]
}

/** The pictures of a document that only show in part. */
export interface LimitedPictures {
  /** Every place a picture has, by its name. */
  readonly places: ReadonlyMap<string, readonly PicturePlace[]>
  /** The layers of those of which can't be told what shows, by the picture's name. */
  readonly unclear: ReadonlyMap<string, readonly SceneNode[]>
}

/** Whether something can make a hidden layer show: a variable, or a property of its component. */
export const canBeShown = ({
  visible,
  boundVariables,
  componentPropertyReferences
}: SceneNode): boolean =>
  visible ||
  'visible' in boundVariables ||
  componentPropertyReferences.some(({ field }) => field === 'VISIBLE')

/** How far a layer's effects spread what it holds; null for one that can bring it anywhere. */
function effectReach({ effects }: SceneNode): number | null {
  let blur = 0
  let shadow = 0
  let texture = 0
  for (const effect of effects) {
    if (!effect.visible) continue
    if (effect.type === 'GLASS' || effect.type === 'SHADER') return null
    if (effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR')
      blur = Math.max(blur, blurReach(widestBlurRadius(effect)))
    else if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      const moved = Math.hypot(effect.offset.x, effect.offset.y)
      shadow = Math.max(shadow, blurReach(effect.radius) + Math.abs(effect.spread) + moved)
    } else if (effect.type === 'TEXTURE') texture = Math.max(texture, effect.radius)
  }
  return blur + shadow + texture
}

/** Whether a timeline or a presentation moves or changes a layer by itself. */
const isAnimated = (node: SceneNode): boolean =>
  node.animation !== null || node.motionPresets.length > 0 || !isEmptyObject(node.keyframeTracks)

/** What the layers of a subtree do to what lies behind them, and whether any of it moves. */
interface Subtree {
  /** How far a background blur brings what is behind it; null for one that can from anywhere. */
  backdrop: number | null
  isAnimated: boolean
}

/** What the pictures of one document are limited by. */
class Limits {
  private readonly rows = new Map<string, { ids: string[]; clips: ClippedChildren | null }>()
  private readonly subtrees = new Map<string, Subtree>()

  constructor(private readonly graph: SceneGraph) {}

  private row(parent: SceneNode) {
    let row = this.rows.get(parent.id)
    if (!row) {
      const order = paintOrder(parent)
      const clips = clippedChildren(this.graph, order)
      row = { ids: order.filter((id) => !clips?.clipped.has(id)), clips }
      this.rows.set(parent.id, row)
    }
    return row
  }

  private canBeHidden(id: string): boolean {
    const node = this.graph.getNode(id)
    return node !== undefined && canBeShown({ ...node, visible: false })
  }

  private subtree(id: string): Subtree {
    const known = this.subtrees.get(id)
    if (known) return known
    const node = this.graph.getNode(id)
    const result: Subtree = { backdrop: 0, isAnimated: node !== undefined && isAnimated(node) }
    const add = (reach: number | null) => {
      result.backdrop =
        reach === null || result.backdrop === null ? null : Math.max(reach, result.backdrop)
    }
    for (const effect of node?.effects ?? []) {
      if (!effect.visible) continue
      if (effect.type === 'GLASS' || effect.type === 'SHADER') add(null)
      if (effect.type === 'BACKGROUND_BLUR') add(blurReach(widestBlurRadius(effect)))
    }
    for (const childId of node?.childIds ?? []) {
      const child = this.subtree(childId)
      add(child.backdrop)
      result.isAnimated ||= child.isAnimated
    }
    this.subtrees.set(id, result)
    return result
  }

  /**
   * What hides parts of `member` in its parent: the layers that do, and those drawn with it. Null
   * where a variable can hide its masks, which shows more of it.
   */
  private around(member: SceneNode, parent: SceneNode) {
    const { ids, clips } = this.row(parent)
    const found: Array<Pick<PictureLimit, 'kind' | 'ids'> & { beside: readonly string[] }> = []
    let drawn = member.id
    for (const [base, over] of clips?.over ?? []) {
      if (!over.includes(member.id)) continue
      found.push({ kind: 'base', ids: [base], beside: over })
      drawn = base
    }
    // Masks right on a page mask nothing.
    if (parent.parentId === this.graph.rootId) return found
    const isMask = (id: string) => {
      const node = this.graph.getNode(id)
      return node !== undefined && isVisibleMask(node)
    }
    const at = ids.indexOf(drawn)
    const run = maskRuns(ids, isMask).find(({ maskedStart, end }) => at >= maskedStart && at < end)
    const masks = run ? ids.slice(run.start, run.maskedStart) : []
    if (run && masks.every((id) => this.canBeHidden(id))) return null
    if (run) {
      const beside = ids
        .slice(run.maskedStart, run.end)
        .flatMap((id) => [id, ...(clips?.over.get(id) ?? [])])
      found.push({ kind: 'masks', ids: masks, beside })
    }
    return found
  }

  /** How far background blurs of any of these layers reach; null for one from anywhere. */
  private backdropOf(ids: readonly string[]): number | null {
    return ids.reduce<number | null>((most, id) => {
      const { backdrop } = this.subtree(id)
      return most === null || backdrop === null ? null : Math.max(most, backdrop)
    }, 0)
  }

  /** Whether what hides parts of `member` moves by itself, or scrolls while it doesn't. */
  private moveApart(member: SceneNode, parent: SceneNode, ids: readonly string[]): boolean {
    const scrolls = parent.scrollDirection !== 'NONE'
    return ids.some(
      (id) =>
        this.subtree(id).isAnimated ||
        (scrolls && this.graph.getNode(id)?.scrollBehavior !== member.scrollBehavior)
    )
  }

  /**
   * All that hides parts of a layer, up to the page or to `top`, which a pattern repeats by
   * itself. Null where that can't be told, as for a layer that moves under its mask.
   */
  of(node: SceneNode, top?: string): PictureLimit[] | null {
    const limits: PictureLimit[] = []
    let isClear = true
    let reach = 0
    let fromLayer: Mat3 = Matrix.identity()
    let moves = false
    let member = node
    while (member.id !== top) {
      const parent = member.parentId ? this.graph.getNode(member.parentId) : undefined
      if (!parent || parent.id === this.graph.rootId) break
      // What a mask shows is never seen itself.
      if (isVisibleMask(member)) return null
      const spread = effectReach(member)
      if (spread === null) isClear = false
      else reach += spread
      moves ||= isAnimated(member) || (member !== node && member.scrollDirection !== 'NONE')
      fromLayer = Matrix.multiply(getNodeLocalMatrix(member), fromLayer)
      const around = this.around(member, parent)
      if (!around) return null
      for (const { kind, ids, beside } of around) {
        const backdrop = this.backdropOf(beside)
        if (moves || !isClear || backdrop === null || this.moveApart(member, parent, ids))
          return null
        reach += backdrop
        limits.push({ kind, ids, fromLayer, reach })
      }
      member = parent
    }
    return limits
  }
}

const isPlacedPicture = (fill: Fill): boolean =>
  fill.visible && fill.type === 'IMAGE' && !!fill.imageHash && !fill.animatedImageHash

const addTo = <T>(map: Map<string, T[]>, name: string, item: T) => {
  const items = map.get(name)
  if (items) items.push(item)
  else map.set(name, [item])
}

/** The layers patterns repeat, each drawn by itself there, without what hides parts of it. */
function patternSources(graph: SceneGraph): Set<string> {
  const find = createPatternSourceLookup(graph)
  return new Set([...graph.nodes.values()].flatMap((node) => resolvedPatternSourceIds(node, find)))
}

/**
 * The pictures of which masks or clipping hide something wherever the `shown` layers have them. A
 * picture that shows whole somewhere is not among them, as nothing of it is hidden.
 */
export function limitedPictures(graph: SceneGraph, shown: Iterable<SceneNode>): LimitedPictures {
  const limits = new Limits(graph)
  const sources = patternSources(graph)
  const places = new Map<string, PicturePlace[]>()
  const unclear = new Map<string, SceneNode[]>()
  const inStyles = new Set<string>()
  const whole = new Set<string>()

  const addPlace = (node: SceneNode, names: readonly string[], top?: string) => {
    const found = limits.of(node, top)
    if (found?.length === 0) {
      for (const name of names) whole.add(name)
      return
    }
    const fills = found ? node.fills.filter(isPlacedPicture) : []
    for (const fill of fills)
      if (found) addTo(places, fill.imageHash ?? '', { node, fill, limits: found })
    const others = shownMediaHashes({
      ...node,
      fills: node.fills.filter((fill) => !fills.includes(fill))
    })
    for (const name of new Set(others)) addTo(unclear, name, node)
  }

  for (const node of shown) {
    const names = shownMediaHashes(node)
    if (names.length === 0) continue
    if (node.sharedStyleType !== null) {
      for (const name of names) inStyles.add(name)
      continue
    }
    addPlace(node, names)
    if (sources.size === 0) continue
    for (let at: SceneNode | undefined = node; at; at = graph.getNode(at.parentId ?? ''))
      if (sources.has(at.id)) addPlace(node, names, at.id)
  }
  for (const name of whole) {
    places.delete(name)
    unclear.delete(name)
  }
  // One place that isn't clear keeps the picture whole for all; so does a style, which any layer
  // can have.
  for (const [name, found] of places) {
    if (!unclear.has(name) && !inStyles.has(name)) continue
    for (const { node } of found) addTo(unclear, name, node)
    places.delete(name)
  }
  return { places, unclear }
}
