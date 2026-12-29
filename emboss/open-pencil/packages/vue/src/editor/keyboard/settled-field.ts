import { useEventListener } from '@vueuse/core'

/**
 * The fields that hold a value of the document: those in a part of the host's page it marks with
 * `data-document-fields`, as its side panel, and a picker's.
 */
const DOCUMENT_FIELD_SELECTOR =
  ':is([data-document-fields], [data-picker-content]) :is(input, textarea)'

/** The fields holding typing they have not committed. */
const uncommitted = new WeakSet<EventTarget>()

/** Notes which field holds uncommitted typing; Enter commits a one-line field, as leaving it does. */
export function trackUncommittedTyping(): void {
  const settle = ({ target }: Event) => {
    if (target) uncommitted.delete(target)
  }
  useEventListener(window, 'input', ({ target }) => target && uncommitted.add(target), {
    capture: true
  })
  useEventListener(window, ['focusin', 'focusout', 'change'], settle, { capture: true })
  useEventListener(
    window,
    'keydown',
    (event) => {
      if (event.code !== 'Enter' && event.code !== 'NumpadEnter') return
      if (!event.isComposing && event.target instanceof HTMLInputElement) settle(event)
    },
    { capture: true }
  )
}

/**
 * The focused field whose value the document has as it stands, or null: undo and redo act on the
 * document from it, as in Figma, while a field with uncommitted typing undoes the typing.
 */
export function settledDocumentField(): HTMLElement | null {
  const field = document.activeElement
  if (!(field instanceof HTMLElement) || !field.matches(DOCUMENT_FIELD_SELECTOR)) return null
  return uncommitted.has(field) ? null : field
}

/**
 * Leaves the settled field before undo or redo, so a value it stepped with the arrow keys is
 * committed first and it does not keep showing the value taken back.
 */
export function leaveDocumentField(): void {
  settledDocumentField()?.blur()
}
