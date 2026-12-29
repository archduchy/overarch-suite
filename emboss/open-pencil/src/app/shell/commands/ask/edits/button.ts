import { insertionPlace } from '@open-pencil/core'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { contrastRatio, parseColor, readableForeground } from '@open-pencil/scene-graph/color'
import { WHITE } from '@open-pencil/scene-graph/constants'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import { isGeneratedFrame, layerMoves } from '@open-pencil/scene-graph/generated'
import { inLayoutFlow } from '@open-pencil/scene-graph/layout'
import type { Color } from '@open-pencil/scene-graph/primitives'

import type { EditorStore } from '@/app/editor/active-store'

import { editPicked, layersMayChange, type AskOutcome } from './picked'

/** The layer's name, and the word on a button made from nothing. */
export interface ButtonWords {
  name: string
  text: string
  /** The undo step's label. */
  step: string
}

const BUTTON_BLUE = parseColor('#1d4ed8')
const BUTTON_GREY = parseColor('#e5e7eb')
/** The contrast at which text of normal size reads well (WCAG AA). */
const READABLE = 4.5
const ROOM_BESIDE = 20
const ROOM_ABOVE = 10
/** About the size of a new button, to put it in the middle before its text is measured. */
const NEW_BUTTON = { width: 92, height: 40 }

/** What every button gets: its text in the middle with room around it, growing with the text. */
const BUTTON_LAYOUT = {
  primaryAxisSizing: 'HUG',
  counterAxisSizing: 'HUG',
  primaryAxisAlign: 'CENTER',
  counterAxisAlign: 'CENTER',
  paddingLeft: ROOM_BESIDE,
  paddingRight: ROOM_BESIDE,
  paddingTop: ROOM_ABOVE,
  paddingBottom: ROOM_ABOVE
} as const satisfies Partial<SceneNode>

function paint(color: Color): Fill {
  return { type: 'SOLID', color: { ...color }, opacity: 1, visible: true }
}

function solidColor({ fills }: Pick<SceneNode, 'fills'>): Color | null {
  const shown = fills.findLast((fill) => fill.visible)
  return shown?.type === 'SOLID' ? shown.color : null
}

/** Blue where the texts read well on it, else light grey, so no text has to change its colour. */
function backgroundFor(store: EditorStore, contents: readonly SceneNode[]): Fill {
  const reads = (id: string): boolean => {
    const node = store.graph.getNode(id)
    if (!node) return true
    const color = node.childIds.length === 0 ? solidColor(node) : null
    if (color && contrastRatio(color, BUTTON_BLUE) < READABLE) return false
    return node.childIds.every(reads)
  }
  return paint(contents.every(({ id }) => reads(id)) ? BUTTON_BLUE : BUTTON_GREY)
}

function addWord(store: EditorStore, frameId: string, text: string, color: Color): void {
  const id = store.createShape('TEXT', 0, 0, 1, 1, frameId, text)
  store.updateNode(id, {
    text,
    fontSize: 16,
    fontWeight: 500,
    textAutoResize: 'WIDTH_AND_HEIGHT',
    fills: [paint(color)]
  })
}

function newButton(store: EditorStore, words: ButtonWords): AskOutcome {
  const view = store.viewportCanvasCenter()
  const place = insertionPlace(store, NEW_BUTTON, store.screenToCanvas(view.x, view.y))
  if (!store.acceptsChildren(place.parentId)) return 'unsuited'
  store.recordEdit({ label: words.step, selection: 'restore' }, () => {
    const { width, height } = NEW_BUTTON
    const [x, y] = [Math.round(place.x), Math.round(place.y)]
    const id = store.createShape('FRAME', x, y, width, height, place.parentId, words.name)
    addWord(store, id, words.text, WHITE)
    store.updateNode(id, {
      ...BUTTON_LAYOUT,
      layoutMode: 'HORIZONTAL',
      cornerRadius: 8,
      fills: [paint(BUTTON_BLUE)]
    })
    store.select([id])
  })
  return 'done'
}

/** The rectangle the other layers sit on, as a hand-made button has, or the only one picked. */
function boxAround(store: EditorStore, nodes: readonly SceneNode[]): SceneNode | null {
  const boundsOf = (node: SceneNode) =>
    getAxisAlignedBoundsInParent([node], node.parentId ?? store.state.currentPageId, store.graph)
  const holdsOthers = (box: SceneNode) => {
    const around = boundsOf(box)
    return nodes.every((node) => {
      const { x, y, width, height } = boundsOf(node)
      const [middleX, middleY] = [x + width / 2 - around.x, y + height / 2 - around.y]
      return middleX >= 0 && middleX <= around.width && middleY >= 0 && middleY <= around.height
    })
  }
  return nodes.find((node) => node.type === 'RECTANGLE' && holdsOthers(node)) ?? null
}

/** Turns the rectangle itself into the button, so it keeps its place, size and look. */
function buttonFromBox(
  store: EditorStore,
  words: ButtonWords,
  box: SceneNode,
  contents: SceneNode[]
): void {
  const { id, width, height } = box
  store.updateNode(id, { type: 'FRAME', name: words.name, clipsContent: false })
  const inner = contents.length > 1 ? store.wrapLayersInAutoLayout(contents) : contents.at(0)?.id
  if (inner) store.graph.reparentNode(inner, id)
  else addWord(store, id, words.text, readableForeground(solidColor(box) ?? WHITE))
  store.updateNode(id, {
    ...BUTTON_LAYOUT,
    layoutMode: 'HORIZONTAL',
    minWidth: width,
    minHeight: height
  })
  store.select([id])
}

/** Puts a new box around the layers, which stay where they are when nothing arranges them. */
function buttonAround(store: EditorStore, words: ButtonWords, nodes: SceneNode[]): boolean {
  const fill = backgroundFor(store, nodes)
  const id = store.wrapLayersInAutoLayout(nodes)
  const frame = id ? store.graph.getNode(id) : undefined
  if (!frame) return false
  const parent = frame.parentId ? store.graph.getNode(frame.parentId) : undefined
  const arranged = parent !== undefined && parent.layoutMode !== 'NONE' && inLayoutFlow(frame)
  store.updateNode(frame.id, {
    ...BUTTON_LAYOUT,
    name: words.name,
    cornerRadius: 8,
    fills: [fill],
    ...(!arranged && { x: frame.x - ROOM_BESIDE, y: frame.y - ROOM_ABOVE })
  })
  return true
}

/** Whether the layer was made a button before, or by hand in the same way. */
function isButton(node: SceneNode, { name }: ButtonWords): boolean {
  return node.type === 'FRAME' && node.layoutMode !== 'NONE' && node.name === name
}

/**
 * Makes the picked layers a button, as one undo step: a rectangle becomes the button with what is
 * on it, anything else gets a box around it, and with nothing picked there is a new one.
 */
export function makeButton(store: EditorStore, words: ButtonWords): AskOutcome {
  if (!layersMayChange(store)) return 'view-only'
  if (store.state.selectedIds.size === 0) return newButton(store, words)
  const fits = (node: SceneNode) =>
    layerMoves(node) &&
    node.type !== 'SECTION' &&
    node.type !== 'SLICE' &&
    (!isGeneratedFrame(node) || node.type === 'SHAPE_WITH_TEXT')
  return editPicked(store, fits, (nodes) => {
    if (nodes.every((node) => isButton(node, words))) return 'already'
    const parentId = nodes[0].parentId
    if (nodes.some((node) => node.parentId !== parentId)) return 'apart'
    if (parentId && !store.acceptsChildren(parentId)) return 'unsuited'
    const box = boxAround(store, nodes)
    return store.recordEdit({ label: words.step, selection: 'restore' }, () => {
      if (box) {
        const contents = nodes.filter((node) => node !== box)
        buttonFromBox(store, words, box, contents)
        return 'done'
      }
      return buttonAround(store, words, nodes) ? 'done' : 'unsuited'
    })
  })
}
