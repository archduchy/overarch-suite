import type { SceneGraph } from '@open-pencil/scene-graph'
import type { AnimatedLayer } from '@open-pencil/scene-graph/motion'
import type { Color, Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'
import type { SlideFrame } from '@open-pencil/scene-graph/slides'

import type { LayerMotion } from '#core/canvas/renderer/types'

import type { PlayedView } from './device'

/** One screen or overlay of a prototype as it is drawn at a moment. */
export interface PrototypeSurface {
  /** The layer drawn. */
  id: string
  /** The graph it is drawn from: the document's, or one with its instances changed. */
  graph: SceneGraph
  /** The size of what shows of the screen it is on, which is fitted to the window and clips it. */
  stage: Size
  /** Where its top left corner is on what shows of that screen. */
  at: Vector
  /** How a transition moves, fades and darkens it, by fractions of the screen. */
  frame: SlideFrame
  /** Whether it is a screen on the move, which takes the background behind it along. */
  backed?: boolean
  /** What covers what is drawn before it. */
  backdrop?: Color | null
  /** The layers scrolling or Smart animate moves and fades. */
  layers: ReadonlyMap<string, LayerMotion>
  /** The layers Smart animate changes. */
  motion?: ReadonlyMap<string, AnimatedLayer>
}

/** What a playing prototype draws at a moment, the first drawn first. */
export interface PrototypeScene {
  surfaces: PrototypeSurface[]
  /** What it plays on and how large; fitted to the window without. */
  view?: PlayedView
  /** The color around it, over black; black without. */
  background?: Color | null
}

/** An area that can be clicked, on the current screen, as its hint outlines it. */
export interface PrototypeHotspot {
  id: string
  rect: Rect
}
