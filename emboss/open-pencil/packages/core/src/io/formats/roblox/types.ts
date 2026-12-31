import type { RobloxSettings } from '@open-pencil/scene-graph/plugin-data'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import type { RobloxItem, RobloxProperties } from './file/values'

/** Whether text stays text a script can change, or is drawn into pictures as it looks. */
export type RobloxTextMode = 'text' | 'pictures'

/**
 * Whether what lies behind the texts, buttons, and other parts a player uses is one picture, or
 * each part of it an object of its own.
 */
export type RobloxBackgroundMode = 'parts' | 'one'

export interface RobloxExportOptions {
  text?: RobloxTextMode
  /** `parts` unless asked for. */
  background?: RobloxBackgroundMode
  /** Picture pixels per design pixel, before the size limit. */
  scale?: 1 | 2
  /** The Roblox ids of pictures already in the person's account, by picture name. */
  pictureIds?: ReadonlyMap<string, string>
  /** Stops the export between two pictures. */
  signal?: AbortSignal
}

/** What an exported object stands for. */
export type RobloxRole =
  | 'screen'
  /** A layer's box: its fill, stroke, corners, and what it holds. */
  | 'box'
  | 'text'
  | 'picture'
  /** A see-through holder that fades what it holds as one. */
  | 'group'

export interface RobloxPicture {
  /** The name the picture has in the file, in Studio, and in `screen.json`. */
  name: string
  file: string
  width: number
  height: number
  bytes: Uint8Array
  /** Why the first of its layers is a picture. */
  why: string
  /** The layers it shows. */
  layers: string[]
}

/** A list, a grid, or a scrolled canvas: what places a box's children other than the box. */
export interface RobloxList {
  items: RobloxItem[]
  /** The box its children's shares are of: the layer's without its padding, or its whole canvas. */
  content: Rect
  /** All a scrolling frame scrolls over, which its padding is of. */
  canvas?: Rect
}

export interface RobloxTextFacts {
  /** The text as it shows, without its styling. */
  text: string
  /** The size of the letters in the exported font, in design pixels. */
  size: number
  font: string
  lines: number
}

/** One object of the exported screen, its box in the screen's pixels. */
export interface RobloxObject {
  className:
    | 'Frame'
    | 'ImageLabel'
    | 'TextLabel'
    | 'CanvasGroup'
    | 'ScrollingFrame'
    | 'TextButton'
    | 'ImageButton'
  role: RobloxRole
  nodeId: string
  name: string
  /** Its box before it is turned about its own middle. */
  box: Rect
  /** Clockwise, in degrees. */
  rotation: number
  anchor: Vector
  /** What it is besides its name and place. */
  properties: RobloxProperties
  /** Corners, strokes, gradients, shadows, and what else is not a layer. */
  modifiers: RobloxItem[]
  /** What it holds, the first at the back. */
  children: RobloxObject[]
  /** Its turn in its holder's auto layout, or by layer order. */
  order: number
  picture?: RobloxPicture
  text?: RobloxTextFacts
  list?: RobloxList
  /** What someone chose for how it is placed and sized. */
  settings?: Pick<RobloxSettings, 'sizes' | 'anchor' | 'keepsRatio' | 'uiScale'>
}

/** Something about the exported screen a person should know, by kind, with the layers it is about. */
export type RobloxNoteKind =
  /** Text drawn as a picture because of its look. */
  | 'text-as-picture'
  /** Text past the 100 pixels Roblox draws text at. */
  | 'large-text-as-picture'
  /** Slanted text in a Roblox family without a slanted face. */
  | 'no-italic'
  /** Layers that blend with what is behind them, drawn as they look over it. */
  | 'blend-as-picture'
  /** Pictures made smaller to fit Roblox's size limit. */
  | 'picture-shrunk'
  /** Hidden layers, which are left out. */
  | 'hidden-left-out'
  /** Layers drawn as pictures because Roblox has no such look. */
  | 'look-as-picture'
  /** Layers that are part of the one picture behind everything else. */
  | 'in-background'

export interface RobloxNote {
  kind: RobloxNoteKind
  layers: { id: string; name: string }[]
}

/** What pictures of twice the size bring, as Roblox keeps only so many pixels of each. */
export interface RobloxDoubling {
  /** Whether it makes any picture sharper. */
  helps: boolean
  /** Whether it leaves any short of twice the size. */
  limited: boolean
}

export interface RobloxFontSwap {
  from: string
  to: string
}
