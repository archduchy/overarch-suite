import type {
  AnnotationCategoryPreset,
  AnnotationProperty,
  MeasurementEnd,
  MeasurementOffset
} from '@open-pencil/scene-graph/annotations'
import type { Rect } from '@open-pencil/scene-graph/primitives'

/** Lines of a note's text its card shows before cutting it off. */
export const ANNOTATION_MAX_LINES = 8

/** What cards call a property and a preset category, in the interface language. */
export interface AnnotationNames {
  properties: Readonly<Record<AnnotationProperty, string>>
  categories: Readonly<Record<AnnotationCategoryPreset, string>>
}

/** A layer's note by its place in the layer's list, or a measurement of the page. */
export type AnnotationRef =
  | { kind: 'annotation'; nodeId: string; index: number }
  | { kind: 'measurement'; id: string }

/** The note an editor is open for: one a layer has, or a new one, whose `index` is null. */
export type OpenAnnotation =
  | { kind: 'annotation'; nodeId: string; index: number | null }
  | { kind: 'measurement'; id: string }

/** A measurement being placed: the edge pointed at or pressed, then the one it runs to. */
export interface MeasurementDraft {
  start: MeasurementEnd
  end: MeasurementEnd | null
  offset: MeasurementOffset
  /** Whether `start` is picked, so the next edge is the end. */
  started: boolean
}

export interface AnnotationOverlayState {
  hovered: AnnotationRef | null
  open: OpenAnnotation | null
  draft: MeasurementDraft | null
}

export function createAnnotationOverlayState(): AnnotationOverlayState {
  return { hovered: null, open: null, draft: null }
}

export interface PlacedAnnotation {
  ref: AnnotationRef
  /** Screen rectangle in CSS pixels. */
  rect: Rect
}

/** What the last overlay pass drew, topmost first. */
export type AnnotationHits = readonly PlacedAnnotation[]

export function emptyAnnotationHits(): AnnotationHits {
  return []
}
