import type { Color, Vector } from '../primitives'

/** What an annotation can pin of its layer, by the names Figma's Plugin API gives them. */
export const ANNOTATION_PROPERTIES = [
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'fills',
  'strokes',
  'strokeWeight',
  'cornerRadius',
  'opacity',
  'effects',
  'textStyleId',
  'fontFamily',
  'fontStyle',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textAlignHorizontal',
  'layoutMode',
  'alignItems',
  'itemSpacing',
  'padding',
  'gridRowCount',
  'gridColumnCount',
  'gridRowGap',
  'gridColumnGap',
  'gridRowAnchorIndex',
  'gridColumnAnchorIndex',
  'gridRowSpan',
  'gridColumnSpan',
  'mainComponent'
] as const

export type AnnotationProperty = (typeof ANNOTATION_PROPERTIES)[number]

/** A note for developers on a layer: its text, and the layer's properties it shows. */
export interface LayerAnnotation {
  text: string
  /** Shown with the values the layer has now. */
  properties: AnnotationProperty[]
  /** One of the document's annotation categories. */
  categoryId: string | null
  /** The text with formatting as Figma saved it, kept until the text changes. */
  figRichText?: string
  /** Where Figma placed the note beside the layer. */
  figOffset?: Vector
}

export const ANNOTATION_COLORS = [
  'YELLOW',
  'ORANGE',
  'RED',
  'PINK',
  'VIOLET',
  'BLUE',
  'TEAL',
  'GREEN'
] as const

export type AnnotationColor = (typeof ANNOTATION_COLORS)[number]

export type AnnotationCategoryPreset =
  | 'ACCESSIBILITY'
  | 'BEHAVIOR'
  | 'CONTENT'
  | 'DEVELOPMENT'
  | 'INTERACTION'

/** What a note is about. A preset one takes its name and color from the preset. */
export type AnnotationCategory =
  | { id: string; preset: AnnotationCategoryPreset }
  | {
      id: string
      preset: null
      label: string
      color: AnnotationColor
      customColor?: Color
    }

export const MEASUREMENT_SIDES = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'] as const
export type MeasurementSide = (typeof MEASUREMENT_SIDES)[number]

export interface MeasurementEnd {
  nodeId: string
  side: MeasurementSide
}

/**
 * Where a measurement's line runs across the layer it starts from: within it, from -1 at its top
 * or left edge through 0 at the middle to 1 at the other edge, or outside it, by a distance past
 * its bottom or right edge, or past the opposite one when negative.
 */
export type MeasurementOffset =
  | { type: 'INNER'; relative: number }
  | { type: 'OUTER'; fixed: number }

/** A distance between two layers' edges, kept on their page and drawn while it is open. */
export interface LayerMeasurement {
  /** `session:local`, as Figma's GUID for it. */
  id: string
  start: MeasurementEnd
  /** On the same axis as `start`. */
  end: MeasurementEnd
  offset: MeasurementOffset
  /** Shown instead of the distance; empty shows the distance. */
  freeText: string
  /** The layer `end` is on by the path Figma saved, for one inside an instance. */
  figEndPath?: string[]
}
