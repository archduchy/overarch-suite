import { shallowReactive } from 'vue'

import type { PictureSession, PictureTransform } from '@open-pencil/core/pixels'
import type { Combine, EdgeLasso, Mask, Sampling, WorkerPool } from '@open-pencil/pixels'
import type { RecipeMask } from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import type { PixelBox, Placement, TileSheet } from '@open-pencil/vue/canvas/picture'

import { behindStandIn, type EditorStore } from '@/app/editor/active-store'

import { hasDrawn } from './lines'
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

/** A line laid along the edges of a thing, from point to point. */
export interface OpenTrace {
  readonly lasso: EdgeLasso
  /** How what it goes round joins the selection there is, as the first click said. */
  readonly combine: Combine
}

/** The line inside of a thing to be cut out, or the one around it. */
export type LineSide = 'inner' | 'outer'
export type DrawnLines = Readonly<Record<LineSide, readonly (readonly Vector[])[]>>

export interface LineCorner {
  readonly side: LineSide
  readonly line: number
  readonly corner: number
}

/** The two lines a thing is cut out with, while they are drawn. */
export interface OpenLines {
  /** Which of the two is drawn next. */
  readonly side: LineSide
  readonly lines: DrawnLines
  /** The corners of a line that is not closed yet. */
  readonly open: readonly Vector[]
  readonly picked: LineCorner | null
  /** What the lines were before each change. */
  readonly past: readonly DrawnLines[]
  /** Whether the picture shows as it would be cut out. */
  readonly preview: boolean
}

/** Lines put away, with the layer they were drawn on. */
export interface KeptLines extends Pick<OpenLines, 'side' | 'lines' | 'open'> {
  readonly nodeId: string
}

/** How a selection's or a mask's edge is made better. Shares go from 0 to 1. */
export interface EdgeSettings {
  smooth: number
  shift: number
  feather: number
  contrast: number
}

/** An edge being made better, which is a step only once it is applied. */
export interface OpenRefine {
  readonly of: 'selection' | 'mask'
  readonly from: Mask
  readonly settings: EdgeSettings
  /** What the settings make of it so far. */
  readonly made: Mask
}

/** Slow work under way, which can be stopped. */
export interface BusyWork {
  /** How much is done, from 0 to 1. */
  done: number
  readonly stop: () => void
}

/** What a dialog asks the person before something is done. */
export interface PictureQuestion {
  readonly about: 'flatten' | 'replace-mask' | 'forget'
  readonly yes: () => unknown
}

/** What picture mode of one document is doing; none of it is saved. */
export interface PictureMode {
  /** The picture open for painting, or null outside picture mode. */
  session: PictureSession | null
  /** While a picture is read, before it is open. */
  opening: boolean
  /** What is asked before a picture is opened or cut out. */
  question: PictureQuestion | null
  /** Whether the dialog that asks for the size of a new picture is open. */
  creating: boolean
  tool: PictureTool
  /** The tool each group shows, by its place in `TOOL_GROUPS`. */
  readonly shownTools: Map<number, PictureTool>
  transform: OpenTransform | null
  polygon: OpenPolygon | null
  trace: OpenTrace | null
  lines: OpenLines | null
  refine: OpenRefine | null
  /** What lies over the picture: a veil, a tint, or what cutting it out would give. */
  sheet: TileSheet | null
  /** Goes up when something drawn over the picture changed inside, which Vue does not see. */
  drawn: number
  /** Finishes a selection still being worked out at once; null while there is none. */
  settle: (() => void) | null
  /** The lines a layer was cut out with last, to go on from there. */
  kept: KeptLines | null
  busy: BusyWork | null
  /** Gives the workers that do slow work on the open picture. */
  workers: () => Promise<WorkerPool | null>
  /** The tiles of the open picture that are on the screen, which slow work does first. */
  onScreen: () => readonly number[]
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
  /** The same for how the layer's picture is made, as when it gets a mask. */
  recipeVersion: number
}

const modes = new WeakMap<object, PictureMode>()

export function pictureMode(store: EditorStore): PictureMode {
  const own = behindStandIn(store)
  let mode = modes.get(own)
  if (!mode) {
    mode = shallowReactive<PictureMode>({
      session: null,
      opening: false,
      question: null,
      creating: false,
      tool: 'brush',
      shownTools: shallowReactive(new Map()),
      transform: null,
      polygon: null,
      trace: null,
      lines: null,
      refine: null,
      sheet: null,
      drawn: 0,
      settle: null,
      kept: null,
      busy: null,
      workers: () => store.pictures.workers(),
      onScreen: () => [],
      abandon: null,
      press: null,
      strokeEnd: null,
      working: 0,
      selectionVersion: 0,
      recipeVersion: 0
    })
    modes.set(own, mode)
  }
  return mode
}

/** Whether a stroke or drag is under way, during which nothing else may start. */
export const isDrawing = (mode: PictureMode): boolean => mode.abandon !== null

/** Whether the lines to cut out with are being drawn. */
export const hasLines = (mode: PictureMode): boolean => mode.lines !== null

/**
 * Lets go of everything drawn over several clicks, or tried out, that is no step yet. The lines to
 * cut out with are put away, for the next time they are drawn on the same layer.
 */
export function dropDrawn(mode: PictureMode): void {
  const { session, lines: work } = mode
  // Lines put away for another layer stay until there are some to put away for this one.
  if (session && work && (hasDrawn(work) || mode.kept?.nodeId === session.nodeId)) {
    const { side, lines, open } = work
    mode.kept = { nodeId: session.nodeId, side, lines, open }
  }
  mode.polygon = null
  mode.trace = null
  mode.lines = null
  mode.refine = null
  mode.sheet = null
}

/** The mask of the open layer, as its settings stand; null without one. */
export function maskOf(mode: PictureMode): RecipeMask | null {
  return (mode.recipeVersion >= 0 && mode.session?.recipe?.mask) || null
}

export const groupOf = (tool: PictureTool): number =>
  TOOL_GROUPS.findIndex(({ tools }) => tools.includes(tool))

export function shownTool(mode: PictureMode, group: number): PictureTool {
  return mode.shownTools.get(group) ?? TOOL_GROUPS[group].tools[0]
}
