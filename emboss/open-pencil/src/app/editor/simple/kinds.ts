import { computed, type ComputedRef } from 'vue'

import type { Fill } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'
import { fillCategory, type FillCategory } from '@open-pencil/vue/primitives/Fill'

/** What a paint can be, as its picker offers it. */
export type PaintKind = 'color' | 'gradient' | 'picture' | 'video' | 'pattern' | 'shader' | 'mesh'

/** The kinds the simple picker always offers; the rest wait behind its More. */
export const PLAIN_PAINT_KINDS: readonly PaintKind[] = ['color', 'gradient', 'picture']
const OTHER_PAINT_KINDS: readonly PaintKind[] = ['video', 'pattern', 'shader', 'mesh']

const KIND_OF_CATEGORY: Record<FillCategory, PaintKind> = {
  SOLID: 'color',
  GRADIENT: 'gradient',
  IMAGE: 'picture',
  VIDEO: 'video',
  PATTERN: 'pattern'
}

/** The kind of a paint that is no shader or mesh, which are stored as a picture of themselves. */
export function paintKind(category: FillCategory): PaintKind {
  return KIND_OF_CATEGORY[category]
}

/** The kinds at the top of the simple picker: the plain ones, and the paint's own if another. */
export function shownPaintKinds(current: PaintKind): readonly PaintKind[] {
  return PLAIN_PAINT_KINDS.includes(current) ? PLAIN_PAINT_KINDS : [...PLAIN_PAINT_KINDS, current]
}

/** The kinds behind the simple picker's More. */
export function morePaintKinds(current: PaintKind): readonly PaintKind[] {
  return OTHER_PAINT_KINDS.filter((kind) => kind !== current)
}

/** What each kind is called, in the picker and in the row of a fill. */
export function usePaintKindNames(): ComputedRef<Record<PaintKind, string>> {
  const messages = useMessages('simple')
  const panels = useMessages('panels')
  const pickers = useMessages('panels/pickers')
  return computed(() => ({
    color: messages.value.colour,
    gradient: panels.value.gradient,
    picture: messages.value.picture,
    video: pickers.value.video,
    pattern: panels.value.pattern,
    shader: panels.value.shader,
    mesh: panels.value.mesh
  }))
}

/** The words an outline goes by in the simple panel, where its colour's number is in the picker. */
export function useOutlineWords(): (outline: Fill) => string {
  const messages = useMessages('simple')
  const names = usePaintKindNames()
  return (outline) =>
    outline.type === 'SOLID'
      ? messages.value.changeColour
      : names.value[paintKind(fillCategory(outline))]
}
