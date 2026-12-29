import type { Color, Size, Vector } from '../primitives'
import { SLIDE_TRANSITION_STYLES } from '../slides/types'
import type { Easing, VariableValue } from '../types'

/** What starts an interaction with the pointer, by Figma's names. */
export const POINTER_TRIGGERS = [
  'ON_CLICK',
  'DRAG',
  'ON_HOVER',
  'ON_PRESS',
  'MOUSE_ENTER',
  'MOUSE_LEAVE',
  'MOUSE_DOWN',
  'MOUSE_UP'
] as const
export type PointerTrigger = (typeof POINTER_TRIGGERS)[number]

/**
 * What starts an interaction. `OTHER` is one this model does not know, such as a gamepad's or a
 * video's, kept by the file's name for it so it is written back, and never played.
 */
export type PrototypeTrigger =
  | {
      type: PointerTrigger
      /** Seconds a mouse trigger waits before it acts. */
      delay?: number
    }
  /** Keys pressed together, as the browser numbers them (`KeyboardEvent.keyCode`). */
  | { type: 'ON_KEY_DOWN'; keyCodes: number[] }
  /** `delay` seconds after the screen or overlay holding the layer appears. */
  | { type: 'AFTER_TIMEOUT'; delay: number }
  | { type: 'OTHER'; kind: string }

export type PrototypeTriggerType = PrototypeTrigger['type']

/** What a link does with its destination: `CHANGE_TO` shows another variant of the component. */
export const PROTOTYPE_NAVIGATIONS = [
  'NAVIGATE',
  'OVERLAY',
  'SWAP',
  'SCROLL_TO',
  'CHANGE_TO'
] as const
export type PrototypeNavigation = (typeof PROTOTYPE_NAVIGATIONS)[number]

/** How a destination comes on: as slides do, and by scrolling to it. `NONE` is Figma's Instant. */
export const PROTOTYPE_TRANSITION_STYLES = [...SLIDE_TRANSITION_STYLES, 'SCROLL_ANIMATE'] as const
export type PrototypeTransitionStyle = (typeof PROTOTYPE_TRANSITION_STYLES)[number]

export interface PrototypeTransition {
  style: PrototypeTransitionStyle
  /** In seconds; a spring easing settles in its own time instead. */
  duration: number
  easing: Easing
  durationVariableId?: string
  easingVariableId?: string
  /** Whether a transition that moves the screens also smart animates the layers they share. */
  matchLayers?: boolean
}

/** An action that goes to a layer of the document. */
export interface PrototypeLink {
  type: 'NODE'
  /**
   * The screen, overlay, layer or variant it goes to. A layer that does not exist, as after it is
   * deleted, or null leaves the action doing nothing until the layer is back.
   */
  targetId: string | null
  navigation: PrototypeNavigation
  transition: PrototypeTransition
  /** Whether the next screen keeps how far this one was scrolled. */
  preserveScroll?: boolean
  /** Where a manually placed overlay goes, from the top left of the layer that opens it. */
  overlayOffset?: Vector
  /** How far from the layer a scroll stops. */
  scrollOffset?: Vector
}

/**
 * Gives a variable another value while the prototype plays, in the mode the layer is in. The
 * document keeps its own. Null leaves the action doing nothing until it is given one.
 */
export interface PrototypeSetVariable {
  type: 'SET_VARIABLE'
  variableId: string | null
  /** A value, another variable's, or an expression, worked out when the action plays. */
  value: VariableValue | null
}

/** Shows the page in another mode of a collection while the prototype plays. */
export interface PrototypeSetMode {
  type: 'SET_VARIABLE_MODE'
  collectionId: string | null
  modeId: string | null
}

/** Actions played when `condition` is true; a last block without one is what plays otherwise. */
export interface PrototypeBlock {
  condition: VariableValue | null
  actions: PrototypeAction[]
}

/** Plays the actions of the first block whose condition is true, as an if and its else. */
export interface PrototypeConditional {
  type: 'CONDITIONAL'
  blocks: PrototypeBlock[]
}

/**
 * What an interaction does. `OTHER` is an action this model does not know, such as playing a
 * video: `kind` is the file's name for it and `data` its record, written back as it is.
 */
export type PrototypeAction =
  | { type: 'NONE' }
  | PrototypeLink
  | { type: 'BACK' }
  | { type: 'CLOSE' }
  | { type: 'URL'; url: string; newTab?: boolean }
  | PrototypeSetVariable
  | PrototypeSetMode
  | PrototypeConditional
  | { type: 'OTHER'; kind: string; data: Record<string, unknown> }

export type PrototypeActionType = PrototypeAction['type']

/** Something a layer does when it is clicked, hovered, or the like. */
export interface PrototypeInteraction {
  /** Unique among the layer's interactions. */
  id: string
  trigger: PrototypeTrigger
  /** Played one after another; Figma's panel starts one with a single action. */
  actions: PrototypeAction[]
}

/** A top-level frame a prototype can be started from. */
export interface PrototypeFlowStart {
  name: string
  description: string
  /** Where the flow is listed among the page's, as an order key; layer order without it. */
  position?: string
}

/** Which way a frame scrolls what reaches past it. */
export const SCROLL_DIRECTIONS = ['NONE', 'HORIZONTAL', 'VERTICAL', 'BOTH'] as const
export type ScrollDirection = (typeof SCROLL_DIRECTIONS)[number]

/** What a layer does as the frame it is in scrolls. */
export const SCROLL_BEHAVIORS = ['SCROLLS', 'FIXED', 'STICKY'] as const
export type ScrollBehavior = (typeof SCROLL_BEHAVIORS)[number]

/** Where a frame sits over the screen when it is opened as an overlay. */
export const OVERLAY_POSITIONS = [
  'CENTER',
  'TOP_LEFT',
  'TOP_CENTER',
  'TOP_RIGHT',
  'BOTTOM_LEFT',
  'BOTTOM_CENTER',
  'BOTTOM_RIGHT',
  'MANUAL'
] as const
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number]

/** How a frame behaves when it is opened as an overlay, kept on that frame as in Figma. */
export interface OverlaySettings {
  position: OverlayPosition
  closeOnClickOutside: boolean
  /** What covers the screen behind the overlay, or null for nothing. */
  background: Color | null
}

/**
 * What a page's prototype plays on, by Figma's names: a device it lists, a size of one's own, or
 * `PRESENTATION`, which fills the window without a device. A page without one keeps null.
 */
export const PROTOTYPE_DEVICE_TYPES = ['PRESET', 'CUSTOM', 'PRESENTATION'] as const
export type PrototypeDeviceType = (typeof PROTOTYPE_DEVICE_TYPES)[number]

/** How a device is held: upright, or turned a quarter counterclockwise onto its side. */
export const DEVICE_ROTATIONS = ['NONE', 'CCW_90'] as const
export type DeviceRotation = (typeof DEVICE_ROTATIONS)[number]

/** The device a page's prototype plays on. */
export interface PrototypeDevice {
  type: PrototypeDeviceType
  /** The screen of a preset or a custom size, as the device stands upright. */
  size?: Size
  /**
   * Which preset it is. Figma's names are capitals, such as `APPLE_IPHONE_14_MIDNIGHT`, and this
   * app's own are lower case; one the app does not know is kept as it is.
   */
  presetIdentifier?: string
  rotation: DeviceRotation
}
