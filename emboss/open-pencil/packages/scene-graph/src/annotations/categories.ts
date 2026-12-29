import { parseColor } from '../color/management'
import type { SceneGraph } from '../graph'
import type { Color } from '../primitives'
import type { AnnotationCategory, AnnotationCategoryPreset, AnnotationColor } from './types'

export const ANNOTATION_COLOR_VALUES: Readonly<Record<AnnotationColor, Color>> = {
  YELLOW: parseColor('#e5a000'),
  ORANGE: parseColor('#f2782a'),
  RED: parseColor('#e03e1a'),
  PINK: parseColor('#e44ac4'),
  VIOLET: parseColor('#8638e5'),
  BLUE: parseColor('#0d88e6'),
  TEAL: parseColor('#0b8f9c'),
  GREEN: parseColor('#14ae5c')
}

/** A note without a category. */
export const DEFAULT_ANNOTATION_COLOR: Color = ANNOTATION_COLOR_VALUES.BLUE

const PRESETS: Readonly<
  Record<AnnotationCategoryPreset, { label: string; color: AnnotationColor }>
> = {
  DEVELOPMENT: { label: 'Development', color: 'BLUE' },
  INTERACTION: { label: 'Interaction', color: 'VIOLET' },
  ACCESSIBILITY: { label: 'Accessibility', color: 'GREEN' },
  CONTENT: { label: 'Content', color: 'ORANGE' },
  BEHAVIOR: { label: 'Behavior', color: 'PINK' }
}

/** The categories a document starts with, as Figma's documents do. */
export const DEFAULT_ANNOTATION_CATEGORIES: readonly AnnotationCategory[] = [
  { id: '1:0', preset: 'DEVELOPMENT' },
  { id: '1:1', preset: 'INTERACTION' },
  { id: '1:2', preset: 'ACCESSIBILITY' },
  { id: '1:3', preset: 'CONTENT' }
]

export function annotationCategories(graph: SceneGraph): readonly AnnotationCategory[] {
  const own = graph.getNode(graph.rootId)?.annotationCategories ?? []
  return own.length > 0 ? own : DEFAULT_ANNOTATION_CATEGORIES
}

export function findAnnotationCategory(
  graph: SceneGraph,
  id: string | null
): AnnotationCategory | null {
  if (id === null) return null
  return annotationCategories(graph).find((category) => category.id === id) ?? null
}

export function annotationCategoryLabel(category: AnnotationCategory): string {
  return category.preset === null ? category.label : PRESETS[category.preset].label
}

/** The color a category's notes are drawn in; the default one for a note without a category. */
export function annotationCategoryColor(category: AnnotationCategory | null): Color {
  if (!category) return DEFAULT_ANNOTATION_COLOR
  if (category.preset !== null) return ANNOTATION_COLOR_VALUES[PRESETS[category.preset].color]
  return category.customColor ?? ANNOTATION_COLOR_VALUES[category.color]
}

/** Gives a document without categories the default ones, before a note names one of them. */
export function keepAnnotationCategories(graph: SceneGraph): void {
  const root = graph.getNode(graph.rootId)
  if (!root || root.annotationCategories.length > 0) return
  graph.updateNode(root.id, {
    annotationCategories: structuredClone([...DEFAULT_ANNOTATION_CATEGORIES])
  })
}
