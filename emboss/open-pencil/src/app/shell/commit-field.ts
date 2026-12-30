import { onScopeDispose } from 'vue'

import { isCanvasTextInput } from '@open-pencil/vue/canvas/text-edit'

/** Open forms that write to the document only once they close, such as a layer's note. */
const openForms = new Set<() => void>()

/** Has `commitFocusedField` close this component's form, whose fields do not commit on blur. */
export function useFormCommit(commit: () => void): void {
  openForms.add(commit)
  onScopeDispose(() => openForms.delete(commit))
}

/**
 * Commits what is being typed: the focused field, such as a layer name or a number, which commit on
 * blur, and any open form. So a save writes what they show, and closing asks about it, rather than
 * going by the previous value. A value the field refuses is dropped, as by leaving it. Text edited
 * on the canvas is written to the document as it is typed and keeps its focus.
 */
export function commitFocusedField(): void {
  blurFocusedField()
  for (const commit of openForms) commit()
}

function blurFocusedField(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (!active || !(active instanceof HTMLElement) || isCanvasTextInput(active)) return
  if (active.isContentEditable || active.matches('input, textarea')) active.blur()
}
