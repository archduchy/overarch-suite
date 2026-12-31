const STOPS = 'input, button, [tabindex="0"]'

/**
 * Tab from a number field of a dialog. The field takes its input away as soon as the focus leaves
 * it, which the dialog mistakes for lost focus and answers by taking the focus itself. Moved from
 * here, the focus has arrived before the input goes.
 */
export function tabOn(event: KeyboardEvent): void {
  const { target, shiftKey } = event
  if (event.key !== 'Tab' || !(target instanceof HTMLInputElement)) return
  const dialog = target.closest('[role="dialog"]')
  const stops = [...(dialog?.querySelectorAll<HTMLElement>(STOPS) ?? [])].filter(
    (stop) => stop.tabIndex === 0 && !stop.matches(':disabled') && stop.checkVisibility()
  )
  const next = stops.at((stops.indexOf(target) + (shiftKey ? -1 : 1)) % stops.length)
  if (!next || next === target) return
  event.preventDefault()
  next.focus()
}

/**
 * The keys of a number field that is asked for in a dialog of its own. Escape closes the dialog and
 * Enter answers it, at the first press: the field would keep both for its own editing.
 */
export function answerKeys(event: KeyboardEvent, close: () => void): void {
  const { key, target } = event
  if (event.isComposing || !(target instanceof HTMLInputElement)) return
  if (key === 'Tab') tabOn(event)
  if (key !== 'Escape' && key !== 'Enter') return
  event.preventDefault()
  event.stopPropagation()
  if (key === 'Escape') {
    close()
    return
  }
  const submit = target.form?.querySelector<HTMLButtonElement>('button[type="submit"]')
  // Leaving the field is what takes over the number typed in it.
  submit?.focus()
  submit?.click()
}
