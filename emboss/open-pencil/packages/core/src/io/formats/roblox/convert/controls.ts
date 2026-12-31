import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'

import { drawnBounds, holdsText, isPainted, shownChildren, standsAlone } from './looks'
import { boundsOf } from './place'

/** What people call the parts of a screen a player uses. One word each: `Buttons` holds several. */
const CONTROL_NAME = new RegExp(
  '(?:button|btn)\\b|\\b(?:' +
    [
      'slot|icon|tab|toggle|switch|check ?box|radio|slider|joystick|dropdown|input|text ?box|avatar',
      'card|badge|counter|score|timer|cursor|crosshair|search ?(?:bar|box|field)',
      '(?:health|hp|mana|xp|energy|stamina|progress|loading|scroll|level) ?bar'
    ].join('|') +
    ')\\b'
)

/** `PlayButton_2` in plain words. */
const wordsOf = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^\p{L}]+/gu, ' ')
    .toLowerCase()

export const isControlName = (name: string) => CONTROL_NAME.test(wordsOf(name))

/** A layer's own name, and those of the component it comes from. */
function namesOf(graph: SceneGraph, node: SceneNode): string[] {
  const component = node.componentId ? graph.getNode(node.componentId) : undefined
  const set = component?.parentId ? graph.getNode(component.parentId) : undefined
  return [node.name, component?.name ?? '', set?.type === 'COMPONENT_SET' ? set.name : '']
}

/** More of the screen than this is a scene, whatever it is called. */
const MOST_OF_SCREEN = 0.5
/** A shape as wide as the screen is no button, though one on a phone nearly is. */
const WIDEST = 0.97
/** Letters larger than this are a title, not what a button says. */
const LARGEST_LABEL = 100
/** The most a button's height is of the line on it. */
const TALLEST = 3.5
const LINE = 1.4
/** How far off its middle a button's words may stand, as a share of the button. */
const OFF_MIDDLE = 0.25
const OFF_DRAWN_MIDDLE = 0.1

const BOXES: ReadonlySet<SceneNode['type']> = new Set<SceneNode['type']>([
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE'
])

interface Label {
  bounds: VisualBounds
  line: number
}

const widthOf = ({ minX, maxX }: VisualBounds) => maxX - minX
const heightOf = ({ minY, maxY }: VisualBounds) => maxY - minY

/** Finds the parts of a screen a player reads or uses, which stay apart from its scenery. */
export class Controls {
  readonly #labels: Label[] = []
  readonly #screen: VisualBounds

  constructor(
    private readonly graph: SceneGraph,
    screen: SceneNode
  ) {
    this.#screen = boundsOf(getAxisAlignedWorldBounds(screen, graph))
    this.#findLabels(screen)
  }

  /** Whether a player reads or uses this layer, with all it holds. */
  has(node: SceneNode): boolean {
    if (node.type === 'TEXT') return node.text.trim() !== ''
    if (standsAlone(node)) return true
    const box = boundsOf(getAxisAlignedWorldBounds(node, this.graph))
    const share = (widthOf(box) * heightOf(box)) / (widthOf(this.#screen) * heightOf(this.#screen))
    if (share > MOST_OF_SCREEN) return false
    return (
      node.interactions.length > 0 ||
      namesOf(this.graph, node).some(isControlName) ||
      (node.type === 'INSTANCE' && holdsText(this.graph, node)) ||
      (isPainted(node) && this.#labels.some((label) => this.#isBehind(node, box, label)))
    )
  }

  #findLabels(node: SceneNode): void {
    for (const child of shownChildren(this.graph, node)) {
      if (child.type !== 'TEXT') this.#findLabels(child)
      else if (child.text.trim() && child.fontSize <= LARGEST_LABEL) {
        const bounds = drawnBounds(this.graph, child)
        if (bounds)
          this.#labels.push({ bounds, line: Math.min(heightOf(bounds), child.fontSize * LINE) })
      }
    }
  }

  /** Whether a shape closes round a line of text, as a button nobody named does. */
  #isBehind(node: SceneNode, box: VisualBounds, { bounds, line }: Label): boolean {
    const [width, height] = [widthOf(box), heightOf(box)]
    const across = Math.abs(bounds.minX + bounds.maxX - box.minX - box.maxX) / 2
    const down = Math.abs(bounds.minY + bounds.maxY - box.minY - box.maxY) / 2
    const holds =
      bounds.minX >= box.minX - line / 4 &&
      bounds.maxX <= box.maxX + line / 4 &&
      bounds.minY >= box.minY - line / 4 &&
      bounds.maxY <= box.maxY + line / 4
    if (!holds || height > line * TALLEST || width > widthOf(this.#screen) * WIDEST) return false
    if (BOXES.has(node.type) || isLayerContainer(node)) return down <= height * OFF_MIDDLE
    // A drawn shape is a button only when the words stand in its middle; hills and waves are not.
    return down <= height * OFF_DRAWN_MIDDLE && across <= width * OFF_DRAWN_MIDDLE
  }
}
