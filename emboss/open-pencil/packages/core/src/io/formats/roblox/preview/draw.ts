import { groupBy } from 'es-toolkit/array'

import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import type { Color, Rect } from '@open-pencil/scene-graph/primitives'

import type { PreviewFinding } from './check'
import type { CoveredBy, RobloxDevice } from './device'

/** Stands for the game's world behind the screen. */
const WORLD: Color = { r: 0.45, g: 0.56, b: 0.66, a: 1 }
const SHEET: Color = { r: 0.12, g: 0.12, b: 0.13, a: 1 }
const INK: Color = { r: 1, g: 1, b: 1, a: 1 }
const AREA: Color = { r: 0.1, g: 0.45, b: 1, a: 1 }
const MARK: Color = { r: 0.95, g: 0.1, b: 0.15, a: 1 }

const AREA_NAMES: Record<Exclude<CoveredBy, 'camera'>, string> = {
  top_bar: 'Roblox top bar',
  thumbstick: 'Thumbstick',
  jump_button: 'Jump'
}

const GAP = 24
const TITLE = 16
const TITLE_ROOM = 28
const SMALL = 11
const TAG = 16

const paint = (color: Color, opacity = 1): Fill => ({
  type: 'SOLID',
  color,
  opacity,
  visible: true
})

/** The sheet the devices are drawn on, one below the other. */
export class PreviewSheet {
  readonly id: string
  #next = GAP
  #width = 0

  constructor(
    private readonly graph: SceneGraph,
    page: string
  ) {
    this.id = graph.createNode('FRAME', page, {
      name: 'Preview',
      fills: [paint(SHEET)],
      clipsContent: true
    }).id
  }

  /** Adds the device's screen, as large as it is, and hands it to be filled. */
  addDevice({ name, screen, radius }: RobloxDevice): SceneNode {
    const { width, height } = screen
    const line = { x: GAP, y: this.#next, width }
    this.#text(this.id, `${name}, ${width} × ${height}`, TITLE, line, 'LEFT')
    const node = this.graph.createNode('FRAME', this.id, {
      name,
      x: GAP,
      y: this.#next + TITLE_ROOM,
      width,
      height,
      cornerRadius: radius,
      fills: [paint(WORLD)],
      clipsContent: true
    })
    this.#next += TITLE_ROOM + height + GAP
    this.#width = Math.max(this.#width, width)
    this.graph.updateNode(this.id, { width: this.#width + 2 * GAP, height: this.#next })
    return node
  }

  /** Lays what covers the screen over it, and a numbered box round each finding. */
  mark(device: SceneNode, { covered }: RobloxDevice, findings: readonly PreviewFinding[]): void {
    for (const { by, box } of covered) {
      if (by === 'camera') continue
      this.#box(device.id, box, { name: by, fills: [paint(AREA, 0.18)] })
      this.#outline(device.id, box, AREA, 1)
      const { width } = box
      const line = { x: box.x, y: box.y + 4, width }
      this.#text(device.id, AREA_NAMES[by], SMALL, line, 'CENTER')
    }
    for (const { by, box } of covered) {
      if (by !== 'camera') continue
      const cornerRadius = Math.min(box.width, box.height) / 2
      this.#box(device.id, box, { name: by, fills: [paint(BLACK)], cornerRadius })
    }
    const marks = findings.map(({ box }, index) => ({ box, number: index + 1 }))
    for (const same of Object.values(groupBy(marks, ({ box }) => `${box.x} ${box.y}`)))
      this.#tag(
        device,
        same[0].box,
        same.map(({ number }) => number)
      )
  }

  #tag(device: SceneNode, box: Rect, numbers: readonly number[]): void {
    this.#outline(device.id, box, MARK, 2)
    const text = numbers.join(' ')
    const width = text.length * 7 + 8
    const tag = {
      x: Math.min(Math.max(0, box.x - 2), device.width - width),
      y: box.y >= TAG ? box.y - TAG : box.y + box.height,
      width,
      height: TAG
    }
    this.#box(device.id, tag, { name: `Mark ${text}`, fills: [paint(MARK)] })
    this.#text(device.id, text, SMALL, { ...tag, y: tag.y + 1 }, 'CENTER')
  }

  #box(holder: string, box: Rect, props: Partial<SceneNode>): void {
    this.graph.createNode('RECTANGLE', holder, { ...box, ...props })
  }

  #outline(holder: string, box: Rect, color: Color, weight: number): void {
    this.#box(holder, box, {
      name: 'Outline',
      fills: [],
      strokes: [{ ...paint(color), type: 'SOLID', weight, align: 'OUTSIDE' }]
    })
  }

  #text(
    holder: string,
    text: string,
    fontSize: number,
    line: Omit<Rect, 'height'>,
    textAlignHorizontal: SceneNode['textAlignHorizontal']
  ): void {
    this.graph.createNode('TEXT', holder, {
      ...line,
      name: text,
      text,
      fontSize,
      textAlignHorizontal,
      height: fontSize * 1.3,
      fills: [paint(INK)],
      textAutoResize: 'NONE'
    })
  }
}
