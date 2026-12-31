import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type {
  RobloxObjectMark,
  RobloxPlace,
  RobloxUDim2
} from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import {
  float,
  int,
  type RobloxProperties,
  type RobloxValue
} from '#core/io/formats/roblox/file/values'
import { lookOf, sameLook, type LookPart } from '#core/io/formats/roblox/look'
import { robloxMark, unitOf } from '#core/io/formats/roblox/read/layers'
import { areaOf, placeIn, positionFor, sizeFor, sizeIn } from '#core/io/formats/roblox/read/layout'
import { LeftOut } from '#core/io/formats/roblox/read/notes'

import { lookChange, type ModifierChange } from './look'

/** What changes on one object of the game's screen: its look, never its name or what it does. */
export interface ObjectChange {
  referent: string
  path: RobloxObjectMark['path']
  className: string
  set: RobloxProperties
  modifiers: ModifierChange[]
}

export interface ScreenChanges {
  /** The screen the design was read from. */
  screen: Pick<RobloxObjectMark, 'path' | 'className' | 'referent'>
  changes: ObjectChange[]
  /** What the design has that does not go back, each line with the layers it is about. */
  notWritten: string[]
}

/** How far a layer may be from its object's place and count as there. */
const SAME_PLACE = 0.05

const same = (a: number, b: number) => Math.abs(a - b) <= SAME_PLACE
const keyOf = ({ path, part }: RobloxObjectMark) =>
  JSON.stringify([part, path.map(({ name, nth }) => [name, nth])])

const samePath = (a: RobloxObjectMark['path'], b: RobloxObjectMark['path']) =>
  a.length === b.length && a.every((step, at) => step.name === b[at].name && step.nth === b[at].nth)

const udim2 = ([xScale, xOffset, yScale, yOffset]: RobloxUDim2): RobloxValue => ({
  type: 'UDim2',
  value: { x: { scale: xScale, offset: xOffset }, y: { scale: yScale, offset: yOffset } }
})

interface Marked {
  node: SceneNode
  mark: RobloxObjectMark
}

/** Whether what holds an object is as large as it was read. */
const keepsSize = ({ node, mark: { place } }: Marked) =>
  !place || (same(node.width, place.box[2]) && same(node.height, place.box[3]))

/** An object's new box beside how Roblox places it. */
interface Placed {
  place: RobloxPlace
  area: ReturnType<typeof areaOf>
  box: Rect
}

class ChangeCollector {
  readonly leftOut = new LeftOut()
  readonly #changes = new Map<string, ObjectChange>()
  /** The layer that stands for each part of each object. */
  readonly #layers = new Map<string, Marked>()
  readonly #graph: SceneGraph

  constructor(graph: SceneGraph) {
    this.#graph = graph
  }

  get changes(): ObjectChange[] {
    return [...this.#changes.values()].filter(
      ({ set, modifiers }) => Object.keys(set).length > 0 || modifiers.length > 0
    )
  }

  get found(): number {
    return this.#layers.size
  }

  /** Finds the layer of each object; of several that say they are one, the one it was read into. */
  collect(root: SceneNode): void {
    const waiting = [...root.childIds]
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      const node = this.#graph.getNode(id)
      if (!node) continue
      for (const child of node.childIds) waiting.push(child)
      const mark = robloxMark(node)
      if (!mark || mark.part === 'screen') continue
      const key = keyOf(mark)
      const other = this.#layers.get(key)
      if (!other || mark.layer === node.id) this.#layers.set(key, { node, mark })
    }
  }

  #stands(node: SceneNode, mark: RobloxObjectMark): boolean {
    return this.#layers.get(keyOf(mark))?.node === node
  }

  #change({ referent, path, className }: RobloxObjectMark): ObjectChange {
    const key = JSON.stringify(path.map(({ name, nth }) => [name, nth]))
    const known = this.#changes.get(key)
    if (known) return known
    const change: ObjectChange = { referent, path, className, set: {}, modifiers: [] }
    this.#changes.set(key, change)
    return change
  }

  /** Follows the layers in `holder`, whose own object is `mark`'s. */
  walk(holder: SceneNode, mark: RobloxObjectMark): void {
    const inner: Marked[] = []
    for (const id of holder.childIds) {
      const node = this.#graph.getNode(id)
      if (!node) continue
      const own = robloxMark(node)
      if (!own || !this.#stands(node, own)) {
        this.leftOut.add(
          'New layers have no object in the game yet; export them as a screen of their own',
          node
        )
        continue
      }
      inner.push({ node, mark: own })
    }
    this.#order(inner)
    for (const each of inner) {
      this.#compare(each, { node: holder, mark })
      if (each.node.childIds.length > 0) this.walk(each.node, each.mark)
    }
  }

  /** Another order of the layers, as the `ZIndex` of all objects beside each other. */
  #order(layers: readonly Marked[]): void {
    const boxes = layers.filter(({ mark }) => mark.place)
    const orders = boxes.map(({ mark }) => mark.place?.order ?? 0)
    if (orders.every((order, at) => at === 0 || order > orders[at - 1])) return
    boxes.forEach(({ mark }, index) => {
      if (mark.place?.zIndex !== index + 1) this.#change(mark).set.ZIndex = int(index + 1)
    })
  }

  #compare({ node, mark }: Marked, holder: Marked): void {
    const { leftOut } = this
    const whole =
      mark.part === 'box' || holder.mark.part === 'screen' || !samePath(mark.path, holder.mark.path)
    const home = whole && holder.mark.part !== 'screen' ? holder.mark.path : []
    const moved = whole && !samePath(mark.path.slice(0, -1), home)
    if (moved) leftOut.add('Layers moved into another layer keep their old place in the game', node)
    const unit = mark.place ? unitOf(mark) : unitOf(holder.mark)
    const { look: now, lost } = lookOf(node, mark, unit)
    for (const reason of Object.values(lost)) leftOut.add(`Not written, as ${reason}`, node)
    const kept = Object.fromEntries(
      Object.entries(now).map(([part, value]) => [
        part,
        part in lost ? (mark.look[part] ?? null) : value
      ])
    )
    this.#refuse(node, mark, kept, whole)
    const box = this.#boxOf(node, mark)
    const before = mark.place?.box
    const resized =
      before !== undefined && !(same(box.width, before[2]) && same(box.height, before[3]))
    const change = lookChange({
      mark,
      now: kept,
      whole,
      resized,
      shorter: Math.min(box.width, box.height) / unit
    })
    const target = this.#change(mark)
    Object.assign(target.set, change.set)
    for (const modifier of change.modifiers) target.modifiers.push(modifier)
    if (!mark.place) this.#fixed(node, mark, holder)
    else if (!moved) this.#place(node, { ...mark, place: mark.place }, box, holder)
  }

  /** Takes out of a look what no property says, and names it. */
  #refuse(
    node: SceneNode,
    mark: RobloxObjectMark,
    now: Partial<Record<LookPart, unknown>>,
    whole: boolean
  ): void {
    const { leftOut } = this
    const changed = (part: LookPart) =>
      !sameLook(mark.look[part] ?? null, (now[part] ?? null) as never)
    const keep = (part: LookPart, reason: string) => {
      if (!changed(part)) return
      leftOut.add(reason, node)
      now[part] = mark.look[part] ?? null
    }
    keep('picture', 'A new picture has to be uploaded first; export it as a screen of its own')
    if (mark.text?.partial) keep('text', 'A text with styles inside it, or a hint, keeps its words')
    if (mark.part === 'text' && !whole) {
      keep('visible', 'Hide the text of a box by clearing it; its layer alone cannot be hidden')
      keep('rotation', 'The text of a box turns only with the box')
      keep('gradient', 'A gradient on the text of a box would colour the box too')
    }
    if (mark.part === 'box' && changed('gradient') && this.#hasText(node, mark)) {
      keep(
        'gradient',
        'A gradient on a box with text colours the text too, so the box keeps its fill'
      )
      now.fill = mark.look.fill ?? null
    }
    if (mark.text?.fits && changed('textSize') && Number(now.textSize) > Number(mark.look.textSize))
      leftOut.add('Text that shrinks to fit grows only as far as its box lets it', node)
  }

  /** Whether the object of a box also writes text, which shares its gradient. */
  #hasText({ childIds }: SceneNode, { path }: RobloxObjectMark): boolean {
    return childIds.some((id) => {
      const child = this.#graph.getNode(id)
      const own = child && robloxMark(child)
      return own?.part === 'text' && !own.place && samePath(own.path, path) && child?.text !== ''
    })
  }

  /** The object's box where the layer stands now, its text having no part in it. */
  #boxOf({ x, y, width, height }: SceneNode, { place }: RobloxObjectMark): Rect {
    if (!place?.shown) return { x, y, width, height }
    const [left, top, wide, tall] = place.shown
    const [boxX, boxY, boxWidth, boxHeight] = place.box
    return {
      x: boxX + x - left,
      y: boxY + y - top,
      width: Math.max(0, boxWidth + width - wide),
      height: Math.max(0, boxHeight + height - tall)
    }
  }

  /** A text or picture inside a box, which fills the box and has no place of its own. */
  #fixed(node: SceneNode, mark: RobloxObjectMark, holder: Marked): void {
    const area = areaOf(holder.node.width, holder.node.height, unitOf(holder.mark), {
      padding: mark.part === 'text' ? holder.mark.padding : undefined
    })
    const middle = (from: number, length: number) => from + length / 2
    const centred =
      same(middle(node.x, node.width), middle(area.x, area.width)) &&
      same(middle(node.y, node.height), middle(area.y, area.height))
    if (keepsSize(holder) && !centred && node.width <= area.width + SAME_PLACE)
      this.leftOut.add(
        'The text or picture inside a box fills it, so its own place is not written',
        node
      )
  }

  #place(
    node: SceneNode,
    mark: RobloxObjectMark & { place: RobloxPlace },
    box: Rect,
    holder: Marked
  ): void {
    const { place } = mark
    const { leftOut } = this
    const unit = unitOf(holder.mark)
    const area = areaOf(holder.node.width, holder.node.height, unit, holder.mark)
    const [x, y, width, height] = place.box
    const holderKept = keepsSize(holder)
    const sizeKept = same(box.width, width) && same(box.height, height)
    const placeKept = same(box.x, x) && same(box.y, y)
    if (place.laidOutBy) {
      if (!placeKept && holderKept)
        leftOut.add(`Objects a ${place.laidOutBy.className} places keep their place in it`, node)
      if (sizeKept) return
      if (place.laidOutBy.sizes) {
        leftOut.add(`Objects a ${place.laidOutBy.className} sizes keep their size`, node)
        return
      }
    }
    if (holderKept && sizeKept && placeKept) return
    if (place.unsaid) {
      if (!sizeKept || !placeKept)
        leftOut.add('The list gave no Position and Size, so these objects keep theirs', node)
      return
    }
    const target = this.#change(mark)
    if (place.automatic && !sizeKept)
      leftOut.add('Objects that grow with what they hold keep that size', node)
    else this.#resize(node, target, { place, area, box })
    if (place.laidOutBy) return
    const there = placeIn(
      {
        ...place,
        size: [0, box.width / place.unit, 0, box.height / place.unit],
        scale: 1,
        aspect: undefined,
        least: undefined,
        most: undefined
      },
      area
    )
    if (!same(there.x, box.x) || !same(there.y, box.y))
      target.set.Position = udim2(positionFor(place, area, box))
  }

  #resize(node: SceneNode, target: ObjectChange, { place, area, box }: Placed): void {
    const [wide, tall] = sizeIn(place, area)
    if (same(wide, box.width) && same(tall, box.height)) return
    if (this.#limits(place, box)) {
      this.leftOut.add('A UISizeConstraint keeps the object at its old size', node)
      return
    }
    target.set.Size = udim2(sizeFor(place, area, box.width, box.height))
    const ratio = box.width / Math.max(box.height, SAME_PLACE)
    if (place.aspect && Math.abs(ratio - place.aspect.ratio) > SAME_PLACE / 10)
      target.modifiers.push({
        className: 'UIAspectRatioConstraint',
        set: { AspectRatio: float(ratio) },
        create: null,
        modifiers: []
      })
  }

  #limits({ least, most, unit, scale }: RobloxPlace, { width, height }: Rect): boolean {
    const [wide, tall] = [width / (unit * scale), height / (unit * scale)]
    return (
      (least !== undefined && (wide < least[0] - SAME_PLACE || tall < least[1] - SAME_PLACE)) ||
      (most !== undefined &&
        (wide > (most[0] ?? Infinity) + SAME_PLACE || tall > (most[1] ?? Infinity) + SAME_PLACE))
    )
  }
}

/** What a design read from a Roblox screen changed on it, as the smallest change of each object. */
export function screenChanges(graph: SceneGraph, rootId: string): ScreenChanges {
  const root = graph.getNode(rootId)
  const mark = root && robloxMark(root)
  if (!root || mark?.part !== 'screen')
    throw new Error(
      'This layer was not read from a Roblox screen. Name the outermost layer that import_roblox_screen made.'
    )
  const collector = new ChangeCollector(graph)
  collector.collect(root)
  collector.walk(root, mark)
  const { width, height } = mark.look as { width?: number; height?: number }
  if ((width ?? root.width) !== root.width || (height ?? root.height) !== root.height)
    collector.leftOut.add('The size of the screen itself is the player’s', root)
  const lines = collector.leftOut.lines
  const gone = (mark.layers ?? 0) - collector.found
  if (gone > 0)
    lines.push(
      `${gone} ${gone === 1 ? 'layer was' : 'layers were'} deleted; what they stood for stays in the game. Hide a layer to hide its object`
    )
  const { path, className, referent } = mark
  return { screen: { path, className, referent }, changes: collector.changes, notWritten: lines }
}
