import type {
  AffineMatrix,
  Brush,
  Mask,
  PenPoint,
  Sampling,
  TileEdit,
  TileGrid
} from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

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

/** One layer's picture, open for painting. */
export interface PictureSession {
  readonly nodeId: string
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
   * returns what to change; it may take its time. Rejects when the picture changed meanwhile.
   */
  apply: (
    label: string,
    edit: (grid: TileGrid, selection: Mask | null) => TileEdit | Promise<TileEdit>
  ) => Promise<void>
  beginTransform: (options?: { copy?: boolean; label?: string }) => PictureTransform
  colorAt: (x: number, y: number) => PixelColor
  /** Where a point of the page lands on the picture, in pixels; outside it for one beside it. */
  toPixel: (point: Vector) => Vector
  toCanvas: (point: Vector) => Vector
  subscribe: (listener: (event: PictureEvent) => void) => () => void
  /** Ends the session; what was painted stays, and a stroke in progress ends as it is. */
  close: () => Promise<void>
}
