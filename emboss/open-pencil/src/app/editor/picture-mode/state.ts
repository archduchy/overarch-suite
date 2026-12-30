import { shallowReactive } from 'vue'

import type { PictureSession, PictureTransform } from '@open-pencil/core/pixels'
import type { Combine, Sampling } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import type { PixelBox, Placement } from '@open-pencil/vue/canvas/picture'

import { behindStandIn, type EditorStore } from '@/app/editor/active-store'

import { TOOL_GROUPS, type PictureTool } from './tools'

/** Pixels lifted out of the picture, with a box around them, until they are put down. */
export interface OpenTransform {
  readonly work: PictureTransform
  readonly box: PixelBox
  readonly placed: Placement
  readonly how: Sampling
}

/** A selection drawn corner by corner, over several clicks. */
export interface OpenPolygon {
  readonly corners: readonly Vector[]
  /** How it joins the selection there is, as the first click said. */
  readonly combine: Combine
}

/** What picture mode of one document is doing; none of it is saved. */
export interface PictureMode {
  /** The picture open for painting, or null outside picture mode. */
  session: PictureSession | null
  /** While a picture is read, before it is open. */
  opening: boolean
  /** Whether the dialog that asks for the size of a new picture is open. */
  creating: boolean
  tool: PictureTool
  /** The tool each group shows, by its place in `TOOL_GROUPS`. */
  readonly shownTools: Map<number, PictureTool>
  transform: OpenTransform | null
  polygon: OpenPolygon | null
  /** Ends the stroke or drag under way as if it never was; null while there is none. */
  abandon: (() => void) | null
  /** Runs a key of picture mode, or a menu command that does the same without one; false gives it back to the editor. Null outside it. */
  press: ((id: string, event?: KeyboardEvent) => boolean) | null
  /** Where the last stroke ended, from which a click with Shift draws on. */
  strokeEnd: Vector | null
  /** Edits being worked out. */
  working: number
  /** Goes up when the selection changes, which the session itself does not tell Vue. */
  selectionVersion: number
}

const modes = new WeakMap<object, PictureMode>()

export function pictureMode(store: EditorStore): PictureMode {
  const own = behindStandIn(store)
  let mode = modes.get(own)
  if (!mode) {
    mode = shallowReactive<PictureMode>({
      session: null,
      opening: false,
      creating: false,
      tool: 'brush',
      shownTools: shallowReactive(new Map()),
      transform: null,
      polygon: null,
      abandon: null,
      press: null,
      strokeEnd: null,
      working: 0,
      selectionVersion: 0
    })
    modes.set(own, mode)
  }
  return mode
}

/** Whether a stroke or drag is under way, during which nothing else may start. */
export const isDrawing = (mode: PictureMode): boolean => mode.abandon !== null

export const groupOf = (tool: PictureTool): number =>
  TOOL_GROUPS.findIndex(({ tools }) => tools.includes(tool))

export function shownTool(mode: PictureMode, group: number): PictureTool {
  return mode.shownTools.get(group) ?? TOOL_GROUPS[group].tools[0]
}
