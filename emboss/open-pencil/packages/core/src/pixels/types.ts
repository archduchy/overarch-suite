import type {
  AffineMatrix,
  Brush,
  Mask,
  PenPoint,
  Sampling,
  TileEdit,
  TileGrid,
  WorkOptions
} from '@open-pencil/pixels'
import type { LayerRecipe, RecipeMask } from '@open-pencil/scene-graph/pictures'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { RecipeActions } from './recipe/actions'
import type { PartName } from './recipe/parts'

/** Red, green, blue and alpha of one pixel, 0 to 255, not premultiplied. */
export type PixelColor = readonly [r: number, g: number, b: number, a: number]

export interface StrokeOptions extends Brush {
  /** What the undo step is called; "Paint" or "Erase" without it. */
  label?: string
}

/** A stroke while the pen is down. Its points are in pixels of the picture. */
export interface PictureStroke {
  add: (points: readonly PenPoint[]) => void
  /** A straight line, without the brush's smoothing. */
  line: (from: PenPoint, to: PenPoint) => void
  /** Ends the stroke as one undo step; one that changed nothing leaves none. */
  end: () => void
  /** Puts the exact pixels back that were there before. */
  cancel: () => void
}

/** The selected pixels, or the whole picture, while they are moved, scaled, turned or skewed. */
export interface PictureTransform {
  /** `matrix` takes the pixels from where they were lifted, never from the last preview. */
  setMatrix: (matrix: AffineMatrix, how: Sampling) => void
  commit: () => void
  cancel: () => void
}

/**
 * What a session tells: its pixels changed, by painting or by undo; its selection did; or it
 * ended, on purpose or because its layer went.
 */
export type PictureEvent = 'pixels' | 'selection' | 'closed'

export interface ApplyOptions extends Pick<WorkOptions, 'signal'> {
  /** Betters the edge a cut-out left, so the next cut starts without it. Painting stays. */
  isCleanup?: boolean
}

/** One layer's picture, open for painting. */
export interface PictureSession {
  readonly nodeId: string
  /** What is painted on: the layer's own pixels or its mask, a grey picture of the same size. */
  readonly part: PartName
  /** How the picture the layer shows is made; null when it is only the painted pixels. */
  readonly recipe: LayerRecipe | null
  /** The layer's mask, and everything else that is not painted. Each is one undo step. */
  readonly recipes: Pick<RecipeActions, keyof RecipeActions>
  readonly width: number
  readonly height: number
  /** The pixels as they are now, unfinished stroke included. Read only: change them with `apply`. */
  readonly grid: TileGrid
  readonly closed: boolean
  /** Whether a stroke or a transform is not an undo step yet. */
  readonly drawing: boolean
  /** Whether anything done to the picture is no undo step yet, such as a fill being worked out. */
  readonly unfinished: boolean
  readonly selection: Mask | null
  setSelection: (mask: Mask | null, label: string) => void
  beginStroke: (options: StrokeOptions) => PictureStroke
  /**
   * Changes pixels as one undo step. `edit` gets a copy of the grid that shares its tiles and
   * returns what to change; it may take its time. Rejects when the picture changed meanwhile, and
   * once `signal` says so, with nothing changed.
   */
  apply: (
    label: string,
    edit: (grid: TileGrid, selection: Mask | null) => TileEdit | Promise<TileEdit>,
    options?: ApplyOptions
  ) => Promise<void>
  /** The pixels the layer shows, its mask worked in; those of the mask while that is open. */
  shownPixels: () => TileGrid
  /** Shows the mask with other settings, as while a slider moves; null shows it as it is again. */
  previewMask: (mask: Pick<RecipeMask, 'on' | 'density' | 'feather'> | null) => void
  beginTransform: (options?: { copy?: boolean; label?: string }) => PictureTransform
  colorAt: (x: number, y: number) => PixelColor
  /** Where a point of the page lands on the picture, in pixels; outside it for one beside it. */
  toPixel: (point: Vector) => Vector
  toCanvas: (point: Vector) => Vector
  subscribe: (listener: (event: PictureEvent) => void) => () => void
  /** Ends a stroke in progress and resolves once every change so far is in the document. */
  rest: () => Promise<void>
  /** Ends the session; what was painted stays, and a stroke in progress ends as it is. */
  close: () => Promise<void>
}
