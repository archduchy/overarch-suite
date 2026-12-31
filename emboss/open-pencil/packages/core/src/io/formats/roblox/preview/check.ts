import { round } from 'es-toolkit/math'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { intersectVisualBounds, type VisualBounds } from '@open-pencil/scene-graph/geometry'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { Controls } from '#core/io/formats/roblox/convert/controls'
import { boundsOf, rectOf } from '#core/io/formats/roblox/convert/place'
import { textSizeOf } from '#core/io/formats/roblox/fitting'
import { robloxFont, robloxTextWidth } from '#core/io/formats/roblox/fonts'
import { SOFT_BREAK } from '#core/io/formats/roblox/look'

import type { CoveredBy, RobloxDevice } from './device'
import type { PlacedObject } from './lay-out'

export type PreviewProblem = CoveredBy | 'small_text' | 'labels_overlap' | 'off_screen'

/** Something on a device a player could not read or press. */
export interface PreviewFinding {
  problem: PreviewProblem
  /** The layer of the design. */
  id: string
  name: string
  /** Where, in the device's pixels. */
  box: Rect
  /** The size of its letters there. */
  textSize?: number
  /** The layer it lies on. */
  other?: { id: string; name: string }
}

interface Label {
  placed: PlacedObject
  size: number
  /** What its letters cover, and what of that shows. */
  all: VisualBounds
  letters: VisualBounds | null
  /** Its turn from the back. */
  order: number
}

/** The least of a part that has to be covered, in pixels each way. */
const TOUCHES = 1

const covers = (bounds: VisualBounds | null): bounds is VisualBounds =>
  bounds !== null && bounds.maxX - bounds.minX > TOUCHES && bounds.maxY - bounds.minY > TOUCHES

const meets = (a: VisualBounds | null, b: VisualBounds | null) =>
  a && b ? intersectVisualBounds(a, b) : null

/** The layer that holds an object's words: its own, or the one in its box. */
function wordsOf(graph: SceneGraph, { object, node }: PlacedObject): SceneNode | null {
  if (!object.text) return null
  if (node.type === 'TEXT') return node
  return (
    node.childIds.flatMap((id) => graph.getNode(id) ?? []).find(({ type }) => type === 'TEXT') ??
    null
  )
}

const ALONG = { LEFT: 0, CENTER: 0.5, RIGHT: 1, JUSTIFIED: 0 } as const
const DOWN = { TOP: 0, CENTER: 0.5, BOTTOM: 1 } as const

/** What the letters of an upright text cover by Roblox's own widths; its box for a turned one. */
function lettersOf(graph: SceneGraph, node: SceneNode): VisualBounds {
  const box = boundsOf(getAxisAlignedWorldBounds(node, graph))
  if (node.rotation !== 0) return box
  const face = robloxFont(node.fontFamily, node.fontWeight, node.italic)
  const lines = node.text.split(new RegExp(`[\\n${SOFT_BREAK}]`))
  let width = 0
  for (const line of lines)
    width = Math.max(width, robloxTextWidth(face, line.trimEnd()) * node.fontSize)
  const size = textSizeOf(node)
  const pitch = node.lineHeight?.unit === 'PIXELS' ? node.lineHeight.value : size
  const height = pitch * (lines.length - 1) + size
  const minX = box.minX + (box.maxX - box.minX - width) * ALONG[node.textAlignHorizontal]
  const minY = box.minY + (box.maxY - box.minY - height) * DOWN[node.textAlignVertical]
  return { minX, minY, maxX: minX + width, maxY: minY + height }
}

const both = (a: VisualBounds, b: VisualBounds): VisualBounds => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY)
})

/** Whether the screen's edge cuts `box`, rather than a frame it scrolls or is clipped in. */
function cutByScreen(box: VisualBounds, shown: VisualBounds | null, edge: VisualBounds): boolean {
  if (!shown) return !intersectVisualBounds(box, edge)
  return (
    (box.minX < edge.minX - TOUCHES && shown.minX <= edge.minX) ||
    (box.minY < edge.minY - TOUCHES && shown.minY <= edge.minY) ||
    (box.maxX > edge.maxX + TOUCHES && shown.maxX >= edge.maxX) ||
    (box.maxY > edge.maxY + TOUCHES && shown.maxY >= edge.maxY)
  )
}

/** Whether nothing shows through a layer's own box. */
const isSolid = ({ type: kind, fills, opacity, rotation }: SceneNode) =>
  kind !== 'TEXT' &&
  opacity === 1 &&
  rotation === 0 &&
  fills.some(({ type, visible, opacity: fill, color }) => {
    return type === 'SOLID' && visible && fill * color.a === 1
  })

const holds = (outer: VisualBounds, inner: VisualBounds) =>
  outer.minX <= inner.minX &&
  outer.minY <= inner.minY &&
  outer.maxX >= inner.maxX &&
  outer.maxY >= inner.maxY

export interface PreviewCheck {
  /** The layers of the design by id. */
  design: SceneGraph
  /** Tells the parts a player reads or uses from the scenery. */
  controls: Controls
  /** Letters below this many pixels are too small. */
  leastText: number
}

/** Finds what of a screen on a device lies under something, on top of other words, or is too small. */
export class DeviceCheck {
  readonly #found = new Map<string, PreviewFinding>()

  constructor(
    private readonly graph: SceneGraph,
    private readonly placed: readonly PlacedObject[],
    private readonly device: RobloxDevice,
    private readonly check: PreviewCheck
  ) {}

  run(): PreviewFinding[] {
    const labels = this.#labels()
    this.#findCovered(labels)
    for (const { placed, size, letters } of labels)
      if (covers(placed.shown) && letters && round(size, 1) < this.check.leastText)
        this.#add('small_text', placed, letters, { textSize: round(size, 1) })
    this.#findOverlaps(labels)
    return [...this.#found.values()]
  }

  #labels(): Label[] {
    return this.placed.flatMap((placed, order) => {
      const words = wordsOf(this.graph, placed)
      if (!words) return []
      const all = lettersOf(this.graph, words)
      const letters = meets(all, placed.shown)
      return [{ placed, size: textSizeOf(words), all, letters, order }]
    })
  }

  #add(
    problem: PreviewProblem,
    { object }: PlacedObject,
    where: VisualBounds,
    more: Pick<PreviewFinding, 'textSize' | 'other'> = {}
  ): void {
    const { nodeId: id, name } = object
    // One layer can be several objects, as the lines of a text are.
    const key = `${problem} ${id} ${more.other?.id ?? ''}`
    const before = this.#found.get(key)
    const box = rectOf(before ? both(boundsOf(before.box), where) : where)
    const layer = this.check.design.getNode(id)
    this.#found.set(key, { problem, id, name: layer?.name ?? name, box, ...more })
  }

  #findCovered(labels: readonly Label[]): void {
    const label = new Map(labels.map((one) => [one.placed, one]))
    const { screen, covered } = this.device
    const edge = boundsOf({ x: 0, y: 0, ...screen })
    for (const placed of this.placed) {
      const layer = this.check.design.getNode(placed.object.nodeId)
      if (placed.object.role === 'screen' || !layer || !this.check.controls.has(layer)) continue
      const words = label.get(placed)
      const shown = words ? words.letters : placed.shown
      const box = words?.all ?? boundsOf(getAxisAlignedWorldBounds(placed.node, this.graph))
      if (cutByScreen(box, shown, edge)) this.#add('off_screen', placed, shown ?? box)
      if (!shown) continue
      for (const { by, box: area } of covered)
        if (covers(meets(shown, boundsOf(area)))) this.#add(by, placed, shown)
    }
  }

  /** Whether something without holes lies between two labels where they meet. */
  #isApart(lower: Label, upper: Label, where: VisualBounds): boolean {
    return this.placed
      .slice(lower.order + 1, upper.order + 1)
      .some(({ node, shown }) => shown && isSolid(node) && holds(shown, where))
  }

  #findOverlaps(labels: readonly Label[]): void {
    labels.forEach((upper, index) => {
      for (const lower of labels.slice(0, index)) {
        const where = meets(lower.letters, upper.letters)
        const id = lower.placed.object.nodeId
        if (id === upper.placed.object.nodeId || !covers(where)) continue
        if (this.#isApart(lower, upper, where)) continue
        const name = this.check.design.getNode(id)?.name ?? lower.placed.object.name
        this.#add('labels_overlap', upper.placed, where, { other: { id, name } })
      }
    })
  }
}
