import type { AffineMatrix, PenPoint } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { PictureMode } from '../state'

export interface Keys {
  shift: boolean
  alt: boolean
}

/** One press of the pointer until it is let go. All points are in pixels of the picture. */
export interface Gesture {
  move: (points: readonly PenPoint[], keys: Keys) => void
  /** Shift or Alt went down or up while the pointer rests. */
  keys?: (keys: Keys) => void
  end: () => void
  /** Undoes the gesture as if it never was. */
  cancel: () => void
  /** Draws its own lines over the picture; `matrix` brings pixels to the screen. */
  draw?: (ctx: CanvasRenderingContext2D, matrix: AffineMatrix) => void
}

export interface Press {
  mode: PictureMode
  point: PenPoint
  keys: Keys
  /** How many CSS pixels a pixel of the picture takes. */
  scale: number
  /** Where a point of the picture is on screen. */
  matrix: AffineMatrix
  at: Vector
}

export type StartGesture = (press: Press) => Gesture | null
