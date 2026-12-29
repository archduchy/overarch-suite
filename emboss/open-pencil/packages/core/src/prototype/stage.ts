import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { layerPath } from '@open-pencil/scene-graph/behaviours'
import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'
import {
  everyAction,
  type OverlaySettings,
  type PrototypeAction,
  type PrototypeInteraction,
  type PrototypeTransition,
  type PrototypeTriggerType
} from '@open-pencil/scene-graph/prototype'

import type { ShownArea } from './place'
import type { LayerMatches } from './smart-animate'
import type { ShownVariants } from './variants'

/** A screen or overlay on show, with how far its frames are scrolled. */
export interface Shown {
  id: string
  /** Tells one showing of a layer from another, kept while its instances change variant. */
  key: number
  /** When it had come on, which After delay counts from. */
  since: number
  scroll: Map<string, Vector>
  /** The instances on it that changed variant. */
  variants: ShownVariants
  /** Set on an overlay, and only there. */
  overlay?: OpenedOverlay
}

/** How an overlay is on show. */
export interface OpenedOverlay {
  /** Where its top left corner is on the screen. */
  readonly at: Vector
  settings: OverlaySettings
  /** How it came on, which closing it plays back. */
  via: Transition | null
}

/** Everything on show: a screen and the overlays over it, the last on top. */
export interface Stage {
  screen: Shown
  overlays: Shown[]
}

/** A transition with its variables resolved. */
export interface Transition extends Pick<PrototypeTransition, 'style' | 'duration' | 'easing'> {
  seconds: number
}

/** What a transition moves between. */
export interface Move {
  from: Stage
  to: Stage
  transition: Transition
  start: number
  /** Whether it plays backwards, as going back does. */
  reversed: boolean
  /** The layers Smart animate pairs, of the surfaces it leaves and goes to. */
  smart: { from: Shown; to: Shown; matches: LayerMatches } | null
}

export interface ScrollMove {
  shown: Shown
  frameId: string
  from: Vector
  to: Vector
  transition: Transition
  start: number
}

/** An interaction held only while the pointer hovers or presses its layer. */
export interface Hold {
  kind: 'hover' | 'press'
  /** Where the pointer stays for it to last, on the screen. */
  area: Rect
  before: Stage
  past: number
  via: Transition | null
  /** The overlay it opened, over which the pointer may move too. */
  overlayKey: number | null
  /** Whether it changed an instance's variant, under which others may be hovered as well. */
  changed: boolean
}

export interface Timer {
  due: number
  /** The layer whose hover it waits on, whose leaving calls it off. */
  hoverOf: string | null
  run: (now: number) => void
}

/** Where a pointer is: on a surface, at a point from its corner, or nowhere it acts. */
export interface Spot {
  shown: Shown
  root: SceneNode
  at: Vector
}

export const CORNER: Readonly<Vector> = Object.freeze({ x: 0, y: 0 })
/** How far a pressed pointer moves before it drags rather than clicks, on the screen. */
export const DRAG_DISTANCE = 5

export const HOVER_TRIGGERS: readonly PrototypeTriggerType[] = [
  'ON_HOVER',
  'MOUSE_ENTER',
  'MOUSE_LEAVE'
]
/** What starts an interaction without a press or a key. */
const UNASKED_TRIGGERS: ReadonlySet<PrototypeTriggerType> = new Set([
  ...HOVER_TRIGGERS,
  'AFTER_TIMEOUT'
])
/** The triggers a hint outlines their layers for. */
export const HINTED_TRIGGERS: readonly PrototypeTriggerType[] = [
  'ON_CLICK',
  'DRAG',
  'ON_HOVER',
  'ON_PRESS',
  'MOUSE_ENTER',
  'MOUSE_LEAVE',
  'MOUSE_DOWN',
  'MOUSE_UP'
]

/** Whether an action is one the player carries out, whatever a conditional chooses. */
function plays(action: PrototypeAction): boolean {
  switch (action.type) {
    case 'NODE':
      return action.targetId !== null
    case 'SET_VARIABLE':
      return action.variableId !== null && action.value !== null
    case 'SET_VARIABLE_MODE':
      return action.collectionId !== null && action.modeId !== null
    default:
      return action.type === 'BACK' || action.type === 'CLOSE' || action.type === 'URL'
  }
}

function playsAny(actions: readonly PrototypeAction[]): boolean {
  for (const action of everyAction(actions)) if (plays(action)) return true
  return false
}

export function triggered(
  node: SceneNode,
  types: readonly PrototypeTriggerType[]
): PrototypeInteraction[] {
  return node.interactions.filter(
    ({ trigger, actions }) => types.includes(trigger.type) && playsAny(actions)
  )
}

export const responds = (types: readonly PrototypeTriggerType[]) => (node: SceneNode) =>
  triggered(node, types).length > 0

export const contains = (rect: Rect, at: Vector) =>
  at.x >= rect.x && at.y >= rect.y && at.x <= rect.x + rect.width && at.y <= rect.y + rect.height

/** Where a frame opened as an overlay goes on a screen, by its settings. */
export function overlayPosition(
  position: Exclude<OverlaySettings['position'], 'MANUAL'>,
  screen: Size,
  overlay: Size
): Vector {
  const across = screen.width - overlay.width
  const down = screen.height - overlay.height
  if (position === 'CENTER') return { x: across / 2, y: down / 2 }
  const y = position.startsWith('TOP') ? 0 : down
  if (position.endsWith('LEFT')) return { x: 0, y }
  return { x: position.endsWith('RIGHT') ? across : across / 2, y }
}

/** What a click came to, so the window around the prototype can answer a missed one. */
export type ClickResult = 'played' | 'missed'

export interface PrototypePlayerOptions {
  /** The screens the arrow keys move through, in order. */
  screens: readonly string[]
  /** Opens a link the prototype goes to. */
  openLink: (url: string, newTab: boolean, asked: boolean) => void
  /** The part of a screen that shows at a time; the rest is scrolled to. */
  visible?: (screen: Size) => ShownArea
  /** Counts the document's changes, so what is built from it is built again after one. */
  version?: () => number
}

/** When a layer had come on: with its screen, or with the variant around it. */
export function cameOn(graph: SceneGraph, shown: Shown, node: SceneNode): number {
  if (shown.variants.size === 0) return shown.since
  const path = layerPath(graph, shown.id, node.id)
  let latest = shown.since
  for (const [changed, { since }] of shown.variants)
    if (path === changed || path.startsWith(`${changed}/`)) latest = Math.max(latest, since)
  return latest
}

/** The layer whose hover an interaction's delay waits on. */
export function hoverOf(type: PrototypeTriggerType, node: SceneNode): string | null {
  return type === 'ON_HOVER' || type === 'MOUSE_ENTER' ? node.id : null
}

/** Opens the address an action goes to, if any, saying whether someone pressed for it. */
export function followLink(
  openLink: PrototypePlayerOptions['openLink'],
  action: PrototypeAction,
  trigger: PrototypeTriggerType
): void {
  if (action.type !== 'URL' || !action.url) return
  openLink(action.url, action.newTab ?? false, !UNASKED_TRIGGERS.has(trigger))
}
